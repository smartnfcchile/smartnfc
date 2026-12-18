import "./helpers/test-database";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import { cardQrText, parseCardManifest, reconcileSha256 } from "../../lib/production/activation-card";
import { generateCards, inspectInputs, type GenerationMode } from "../../lib/production/card-generation";
import { cardKeyId, createCardKey, deriveCardCode, parseCardKey, parsePrivateCsv as kitParsePrivateCsv } from "../../lib/production/card-kit";
import { cardKeyIdFromBytes, deriveCardCodeV2, loadCardKeyFile, normalizeActivationCode } from "../../lib/production/card-protocol";
import { manifestFromSerials, PET_CODE_ALPHABET, serializeManifest } from "../../lib/production/pet-manifest";
import { normalizeCode } from "../../lib/pet/codes";
import { normalizePrivateFileText } from "../../lib/production/private-file";

// SmartNFC Core · E1.3 — generador gráfico de tarjetas: protocolo P3c v2 sin cambios, validaciones, salidas y aislamiento.
// Todo es FICTICIO y en memoria: claves de LABORATORIO creadas en la prueba, códigos aleatorios, sin base de datos.
const rnd = (n: number) => Array.from({ length: n }, () => PET_CODE_ALPHABET[Math.floor(Math.random() * PET_CODE_ALPHABET.length)]).join("");
const toCsv = (header: string[], rows: string[][], notice: string[]) => // mismo formato que lib/pet/inventory.ts (toCsv)
  "﻿" + [...notice.map(n => `# ${n}`), header.join(","), ...rows.map(r => r.join(","))].join("\r\n") + "\r\n";

/** Lote ficticio con el mismo formato de archivos que el asistente E1.2: archivo privado + manifiesto P2a. */
async function fixture(n = 100, ref = `PET-COM-20261217-${rnd(6)}`, label = "Lote ficticio E1.3") {
  const units = Array.from({ length: n }, () => ({ publicCode: rnd(27), activationCode: rnd(16) })).sort((a, b) => (a.publicCode < b.publicCode ? -1 : 1));
  const manifest = await manifestFromSerials({ ref, label, units: units.map((u, i) => ({ serial: i + 1, publicCode: u.publicCode })) });
  const privateCsvText = toCsv(["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"], units.map(u => [ref, label, u.publicCode, u.activationCode, "COMMERCIAL"]),
    ["CONFIDENCIAL: códigos privados de activación.", "No lo envíes al fabricante."]);
  const privateSha = createHash("sha256").update(normalizePrivateFileText(privateCsvText), "utf8").digest("hex");
  return { ref, label, units, manifest, manifestText: serializeManifest(manifest), privateCsvText, privateSha };
}
const LAB = createCardKey("LAB", "pruebas E1.3");
/** Texto de las páginas: pdf-lib comprime cada stream (Flate) y escribe el texto como cadenas hexadecimales. */
function pdfPagesText(bytes: Uint8Array) {
  const raw = Buffer.from(bytes); const out: string[] = []; let i = 0;
  while ((i = raw.indexOf("stream", i)) >= 0) {
    let s = i + 6; if (raw[s] === 0x0d) s++; if (raw[s] === 0x0a) s++;
    const e = raw.indexOf("endstream", s); if (e < 0) break;
    try { out.push(inflateSync(raw.subarray(s, e)).toString("latin1")); } catch { /* stream sin comprimir o no textual */ }
    i = e + 9;
  }
  return out.join("\n").toUpperCase();
}
const pdfHasText = (bytes: Uint8Array, t: string) => pdfPagesText(bytes).includes(`<${Buffer.from(t, "latin1").toString("hex").toUpperCase()}>`);
const INITIAL: GenerationMode = { kind: "INITIAL", firstGenerationConfirmed: true };

test("protocolo P3c v2 intacto: vectores fijos y equivalencia exacta con el generador de consola", async () => {
  // Vectores calculados con card-kit.ts ANTES de E1.3 (clave = 32 bytes 0x07). Si cambian, cambió el protocolo.
  const raw = Buffer.alloc(32, 7);
  const keyText = JSON.stringify({ format: "smartnfc.activation-card-key", version: 1, keyId: cardKeyId(raw), purpose: "LAB", label: "vector", createdAt: "", key: raw.toString("hex") });
  const web = await loadCardKeyFile(keyText);
  assert.equal(web.keyId, "67b6db3993bead95"); assert.equal(await cardKeyIdFromBytes(raw), "67b6db3993bead95");
  const pub = "ABCDEFGHJKMNPQRSTWXYZ234567", act = "23456789ABCDEFGH";
  assert.equal(await deriveCardCodeV2(web, act, pub, 1), "PE8SPQ456ZZQ95GT8YSQW8CWB6");
  assert.equal(await deriveCardCodeV2(web, "2345-6789-abcd-efgh", pub, 2), "7D6H2C2WZ2Y2825XC6GBP8RKAF");
  assert.equal(await deriveCardCodeV2(web, act, pub, 99), "PPBHSKH7YCKQ3M6NNDCTPAG3ER");
  // 300 vectores aleatorios: misma salida que la implementación de consola (node:crypto).
  const k = parseCardKey(LAB.fileText), w = await loadCardKeyFile(LAB.fileText);
  for (let i = 0; i < 300; i++) {
    const a = rnd(16), p = rnd(27), s = 1 + (i % 99);
    assert.equal(await deriveCardCodeV2(w, a, p, s), deriveCardCode(k, a, p, s));
  }
  for (const s of ["ab-cd ef12", "XYZ-23", "ñandú 9", ""]) assert.equal(normalizeActivationCode(s), normalizeCode(s));
  await assert.rejects(deriveCardCodeV2(w, rnd(15), pub, 1), /forma inválida/);
  await assert.rejects(deriveCardCodeV2(w, act, rnd(26), 1), /forma inválida/);
  await assert.rejects(deriveCardCodeV2(w, act, pub, 0), /tarjeta inválido/);
  await assert.rejects(deriveCardCodeV2(w, act, pub, 100), /tarjeta inválido/);
});

test("archivo de clave: mismas reglas que la consola; alterado o inválido se rechaza; la clave no queda exportable", async () => {
  const w = await loadCardKeyFile(LAB.fileText);
  assert.equal(w.keyId, LAB.key.keyId); assert.equal(w.purpose, "LAB"); assert.equal(w.hmac.extractable, false);
  const o = JSON.parse(LAB.fileText);
  await assert.rejects(loadCardKeyFile(JSON.stringify({ ...o, key: o.key.replace(/^./, (c: string) => (c === "0" ? "1" : "0")) })), /alterado/);
  await assert.rejects(loadCardKeyFile(JSON.stringify({ ...o, purpose: "OTRO" })), /Propósito/);
  await assert.rejects(loadCardKeyFile(JSON.stringify({ ...o, version: 2 })), /inválido/);
  await assert.rejects(loadCardKeyFile("no es json"), /inválido/);
  await assert.rejects(loadCardKeyFile(JSON.stringify({ ...o, key: "zz" })), /inválido/);
  assert.equal((await loadCardKeyFile(`﻿${LAB.fileText}`)).keyId, LAB.key.keyId, "tolera la BOM de Windows");
});

test("generación inicial de 100 tarjetas: manifiesto P3c válido, idéntico al de consola; PDF; evidencia sin secretos", async () => {
  const f = await fixture(100);
  const now = new Date("2026-12-18T12:00:00.000Z");
  const g = await generateCards({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL, now, buildSha256: "b".repeat(64) });
  assert.equal(g.summary.cards, 100); assert.equal(g.summary.numbering, "0001–0100"); assert.equal(g.summary.fictitious, true);
  const parsed = await parseCardManifest(g.cardManifest.text, { approvedSha256: g.cardManifest.sha256 });
  assert.ok(parsed.ok, JSON.stringify(parsed));
  const m = parsed.value;
  assert.equal(m.kind, "INITIAL"); assert.equal(m.batch.ref, f.ref); assert.equal(m.productionManifestSha256, f.manifest.sha256);
  assert.deepEqual(m.derivation, { version: 2, keyId: LAB.key.keyId, keyPurpose: "LAB" });
  // Cada huella coincide con la tarjeta que calcularía el generador de consola para la misma unidad.
  const kit = parseCardKey(LAB.fileText);
  for (const c of m.cards) {
    const u = f.manifest.units[c.serial - 1], act = f.units.find(x => x.publicCode === u.publicCode)!.activationCode;
    assert.equal(c.publicCode, u.publicCode); assert.equal(c.cardSeq, 1);
    assert.equal(c.reconcileSha256, await reconcileSha256(deriveCardCode(kit, act, u.publicCode, 1)));
  }
  // Lo impreso corresponde a lo importable: mismo número de chapita, código privado de esa unidad y QR SNFCCARD2.
  for (const p of g.printCards) {
    const u = f.manifest.units[p.serial - 1];
    assert.equal(p.serialText, u.label.slice(-4)); assert.equal(p.activationCode, f.units.find(x => x.publicCode === u.publicCode)!.activationCode);
    assert.equal(await reconcileSha256(p.cardCode), m.cards[p.serial - 1].reconcileSha256);
    assert.match(cardQrText(p.cardCode), /^SNFCCARD2:[A-Z0-9]{26}$/); assert.ok(!cardQrText(p.cardCode).includes(u.publicCode) && !cardQrText(p.cardCode).includes(p.activationCode));
  }
  // PDF: 10 páginas (2 × 5 por A4), marca de ficticio, huella registrada en la evidencia.
  const pdf = Buffer.from(g.pdf.bytes).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-")); assert.equal((pdf.match(/\/Type \/Page\b/g) ?? []).length, 10);
  assert.ok(pdfHasText(g.pdf.bytes, "FICTICIO \x97 NO V\xC1LIDO"), "las tarjetas de laboratorio llevan la marca de ficticio");
  assert.ok(pdfHasText(g.pdf.bytes, f.units[0].activationCode.match(/.{4}/g)!.join(" ")), "el PDF confidencial lleva el código privado impreso");
  // 100 tarjetas únicas, numeradas 0001–0100, una por unidad.
  assert.deepEqual(g.printCards.map(p => p.serialText), Array.from({ length: 100 }, (_, i) => String(i + 1).padStart(4, "0")));
  assert.equal(new Set(g.printCards.map(p => p.cardCode)).size, 100); assert.equal(new Set(g.printCards.map(p => p.activationCode)).size, 100);
  assert.equal(new Set(m.cards.map(x => x.reconcileSha256)).size, 100);
  // Hojas A4 exactas (210 × 297 mm).
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(g.pdf.bytes);
  assert.equal(doc.getPageCount(), 10);
  for (const pg of doc.getPages()) { assert.ok(Math.abs(pg.getWidth() - 595.276) < 0.01); assert.ok(Math.abs(pg.getHeight() - 841.89) < 0.01); }
  // Evidencia: huellas y comprobaciones, NINGÚN código privado, código de conciliación ni la clave.
  const ev = JSON.parse(g.evidence.text);
  assert.equal(ev.format, "smartnfc.activation-card-generation-evidence"); assert.equal(ev.herramienta.buildSha256, "b".repeat(64));
  assert.equal(ev.huellas.manifiestoTarjetasSha256, g.cardManifest.sha256); assert.equal(ev.huellas.pdfTarjetasSha256, g.pdf.sha256);
  assert.equal(ev.huellas.manifiestoFabricacionSha256, f.manifest.sha256); assert.equal(ev.tarjetas.cantidad, 100); assert.equal(ev.ficticio, true);
  const secrets = [...f.units.map(u => u.activationCode), ...g.printCards.map(p => p.cardCode), JSON.parse(LAB.fileText).key];
  for (const pub of [g.cardManifest.text, g.evidence.text]) for (const s of secrets) assert.ok(!pub.includes(s), "un archivo público contiene un secreto");
  assert.match(g.pdf.filename, /^TARJETAS-IMPRENTA-CONFIDENCIAL-PET-COM-/); assert.match(g.cardManifest.filename, /^TARJETAS-MANIFIESTO-PUBLICO-/); assert.match(g.evidence.filename, /^EVIDENCIA-GENERACION-TARJETAS-/);
  // Determinista: mismos archivos y misma fecha → mismo manifiesto (la reimpresión no cambia tarjetas).
  const again = await generateCards({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL, now });
  assert.equal(again.cardManifest.sha256, g.cardManifest.sha256);
  // El archivo privado leído por la consola y por la herramienta es el mismo.
  const kp = kitParsePrivateCsv(f.privateCsvText); assert.ok(kp.ok); assert.equal(kp.rows.length, 100);
});

test("validaciones: archivos incompatibles, incompletos, duplicados o alterados se rechazan sin generar nada", async () => {
  const f = await fixture(20), other = await fixture(20);
  const ins = (o: Partial<{ keyText: string; privateCsvText: string; manifestText: string; mode: GenerationMode; confirmedPrivateFileSha256: string }>) =>
    inspectInputs({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL, ...o });
  const rejects = async (o: Parameters<typeof ins>[0], re: RegExp) => {
    const r = await ins(o); assert.equal(r.ok, false, `debía rechazar: ${re}`); if (!r.ok) assert.match(r.errors.join(" "), re);
    await assert.rejects(generateCards({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL, ...o }), re);
  };
  assert.equal((await ins({})).ok, true);
  const lines = f.privateCsvText.split("\r\n"), dataIdx = lines.findIndex(l => l.startsWith(f.ref));
  const priv = (fn: (l: string[]) => string[]) => fn([...lines]).join("\r\n");
  await rejects({ manifestText: other.manifestText }, /lote .* no corresponden/);
  await rejects({ privateCsvText: other.privateCsvText }, /lote .* no corresponden/);
  await rejects({ privateCsvText: priv(l => l.filter((_x, i) => i !== dataIdx)) }, /19 códigos y el lote tiene 20/);
  await rejects({ privateCsvText: priv(l => { l.splice(dataIdx, 0, `${f.ref},${f.label},${rnd(27)},${rnd(16)},COMMERCIAL`); return l; }) }, /21 códigos/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx] = l[dataIdx].replace(/,([A-Z0-9]{27}),/, `,${rnd(27)},`); return l; }) }, /no están en el archivo privado/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx + 1] = l[dataIdx + 1].replace(/,([A-Z0-9]{16}),COMMERCIAL$/, `,${l[dataIdx].split(",")[3]},COMMERCIAL`); return l; }) }, /privados repetidos/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx + 1] = l[dataIdx].replace(/,([A-Z0-9]{16}),COMMERCIAL$/, `,${rnd(16)},COMMERCIAL`); return l; }) }, /público repetido/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx] = l[dataIdx].replace(f.label, "Otro nombre"); return l; }) }, /identificación/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx] = l[dataIdx].replace(/COMMERCIAL$/, "LAB"); return l; }) }, /comercial/);
  await rejects({ privateCsvText: priv(l => { l[dataIdx] = l[dataIdx].replace(/,([A-Z0-9]{16}),COMMERCIAL$/, `,${rnd(15)},COMMERCIAL`); return l; }) }, /forma inválida/);
  await rejects({ privateCsvText: f.privateCsvText.replace("codigo_privado", "codigo") }, /Encabezado/);
  // Código privado alterado (misma forma, mismo lote, sin duplicados): solo la huella registrada en SmartNFC lo detecta.
  const altered = priv(l => { const x = l[dataIdx].split(","); x[3] = x[3].slice(0, -1) + (x[3].endsWith("A") ? "B" : "A"); l[dataIdx] = x.join(","); return l; });
  await rejects({ privateCsvText: altered }, /no es el original registrado en SmartNFC/);
  await rejects({ confirmedPrivateFileSha256: "" }, /Copia la huella del archivo privado/);
  await rejects({ confirmedPrivateFileSha256: other.privateSha }, /no es el original registrado/);
  // La huella se acepta con mayúsculas o espacios alrededor (copiada a mano), pero debe ser la misma.
  assert.equal((await ins({ confirmedPrivateFileSha256: `  ${f.privateSha.toUpperCase()} ` })).ok, true);
  // Abrir y guardar el CSV con otro fin de línea o sin BOM no lo invalida (misma normalización que E1.2).
  assert.equal((await ins({ privateCsvText: f.privateCsvText.replace(/\r\n/g, "\n") })).ok, true);
  const mj = JSON.parse(f.manifestText);
  await rejects({ manifestText: JSON.stringify({ ...mj, units: mj.units.map((u: { serial: number }, i: number) => (i === 3 ? { ...u, serial: 5 } : u)) }) }, /Manifiesto de fabricación/);
  await rejects({ manifestText: f.manifestText.replace(f.label, "Lote ficticio E1.4") }, /alterado/);
  await rejects({ manifestText: f.privateCsvText }, /privados/);
  await rejects({ keyText: LAB.fileText.replace(/"key": "./, m => m.slice(0, -1) + (m.endsWith("0") ? "1" : "0")) }, /alterado/);
  await rejects({ mode: { kind: "INITIAL", firstGenerationConfirmed: false } }, /primera generación/);
  await rejects({ mode: { kind: "REPLACEMENT", serial: 21, cardSeq: 2, reason: "DAMAGED", damagedDestroyed: true } }, /chapita inválido/);
  await rejects({ mode: { kind: "REPLACEMENT", serial: 3, cardSeq: 1, reason: "DAMAGED", damagedDestroyed: true } }, /2 o superior/);
  await rejects({ mode: { kind: "REPLACEMENT", serial: 3, cardSeq: 2, reason: "DAMAGED" } }, /destruida/);
  await rejects({ mode: { kind: "REPLACEMENT", serial: 3, cardSeq: 2, reason: "LOST" } }, /cuarentena/);
});

test("reposición: una sola tarjeta con número ≥ 2, distinta de la anterior; manifiesto REPLACEMENT válido", async () => {
  const f = await fixture(12);
  const g1 = await generateCards({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL });
  for (const [reason, extra] of [["DAMAGED", { damagedDestroyed: true }], ["LOST", { quarantineReleased: true }]] as const) {
    const g = await generateCards({ keyText: LAB.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText,
      mode: { kind: "REPLACEMENT", serial: 7, cardSeq: 2, reason, ...extra } });
    const p = await parseCardManifest(g.cardManifest.text); assert.ok(p.ok);
    assert.equal(p.value.kind, "REPLACEMENT"); assert.deepEqual(p.value.cards.map(c => [c.serial, c.cardSeq]), [[7, 2]]);
    assert.notEqual(g.printCards[0].cardCode, g1.printCards[6].cardCode, "la tarjeta nueva tiene otro código de conciliación");
    assert.equal(g.printCards[0].activationCode, g1.printCards[6].activationCode, "el código privado de la chapita no cambia");
    assert.match(g.pdf.filename, /-REPOSICION-0007-T2\.pdf$/);
    assert.match(JSON.parse(g.evidence.text).reposicion.motivo, reason === "DAMAGED" ? /DAÑADA/ : /EXTRAVIADA/);
  }
});

test("clave equivocada pero válida: se ve su huella y produce otras tarjetas; la verificación con la clave correcta lo detecta", async () => {
  const f = await fixture(5);
  const other = createCardKey("LAB", "otra clave de laboratorio");
  const ins = await inspectInputs({ keyText: other.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL });
  assert.ok(ins.ok); if (ins.ok) assert.equal(ins.summary.keyId, other.key.keyId);
  const g = await generateCards({ keyText: other.fileText, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL });
  const right = parseCardKey(LAB.fileText);
  for (const c of g.cardManifest.value.cards) {
    const act = f.units.find(u => u.publicCode === c.publicCode)!.activationCode;
    assert.notEqual(c.reconcileSha256, await reconcileSha256(deriveCardCode(right, act, c.publicCode, 1)));
  }
  assert.equal(g.cardManifest.value.derivation.keyId, other.key.keyId);
});

test("clave de PRODUCCIÓN: tarjetas sin marca de ficticio (clave ficticia en memoria, desde su respaldo cifrado E1.4)", async () => {
  const f = await fixture(3);
  // Desde E1.4 la clave de producción solo existe cifrada; en claro se rechaza (production-card-key-custody.test.ts).
  const { createKeyCeremony } = await import("../../lib/production/card-key-custody");
  const prod = await createKeyCeremony({ purpose: "PRODUCTION", label: "FICTICIA solo en memoria para la prueba" });
  const g = await generateCards({ keyText: prod.backups[0].text, keyPassphrase: prod.backups[0].passphrase, privateCsvText: f.privateCsvText, confirmedPrivateFileSha256: f.privateSha, manifestText: f.manifestText, mode: INITIAL });
  assert.equal(g.summary.fictitious, false); assert.ok(!pdfPagesText(g.pdf.bytes).includes(Buffer.from("FICTICIO", "latin1").toString("hex").toUpperCase()));
  assert.equal(JSON.parse(g.cardManifest.text).derivation.keyPurpose, "PRODUCTION");
});

test("PDF de tarjetas: tarjeta 85,6 × 54 mm, QR de 16 mm con zona de silencio libre; códigos anchos se ajustan y siguen legibles", async () => {
  const { renderCardsPdf } = await import("../../lib/production/card-pdf");
  // Peores casos de ancho (W y M son los caracteres más anchos del alfabeto) y un caso estrecho.
  const cards = ["WWWWWWWWWWWWWWWW", "MMMMMMMMMMMMMMMM", "WMWMWMWMWMWMWMWM", "2345234523452345"].map((act, i) => ({ serial: i + 1, serialText: String(i + 1).padStart(4, "0"), cardSeq: 99,
    activationCode: act, cardCode: "W".repeat(26) }));
  // renderCardsPdf verifica cada texto: dentro de la tarjeta y fuera de la zona de silencio del QR (si no, lanza error).
  const bytes = await renderCardsPdf({ batchRef: "PET-COM-20261218-WWWWWW", fictitious: true, keyId: "0123456789abcdef", keyPurpose: "LAB", cards });
  const text = pdfPagesText(bytes);
  // Contornos de corte: 4 rectángulos de 85,6 × 54 mm (242,65 × 153,07 pt).
  assert.equal((text.match(/\n242\.645\d* 153\.070\d* L\n242\.645\d* 0 L\nH\nS/g) ?? []).length, 4, "contorno de corte de cada tarjeta");
  // El código de caracteres estrechos queda a 12 pt; los anchos se reducen, nunca por debajo de 9 pt.
  const sizes = [...text.matchAll(/ ([\d.]+) TF\n24 TL\n[^\n]+ TM\n<((?:57|4D|32)[0-9A-F]{36})> TJ/g)].map(m => Number(m[1]));
  assert.ok(sizes.length === 4 && sizes.every(z => z >= 9 && z <= 12), JSON.stringify(sizes)); assert.equal(Math.max(...sizes), 12);
});

test("herramienta compilada: HTML único, sin red ni almacenamiento, CSP restrictiva y protocolo incluido", async () => {
  const b = await import(pathToFileURL(join(__dirname, "..", "..", "tools", "generador-tarjetas", "build.mjs")).href) as { compile: () => Promise<{ html: string; buildSha256: string; htmlSha256: string }> };
  const { html, buildSha256, htmlSha256 } = await b.compile();
  assert.equal((await b.compile()).htmlSha256, htmlSha256, "compilación reproducible");
  const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  for (const d of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-src 'none'", "worker-src 'none'"]) assert.ok(csp.includes(d), d);
  assert.ok(!/https?:/.test(csp));
  assert.ok(!/<(script|link|img|iframe)[^>]+(src|href)=/i.test(html), "sin recursos externos");
  for (const api of ["localStorage", "sessionStorage", "indexedDB", "document.cookie", "sendBeacon", "XMLHttpRequest", "WebSocket", "serviceWorker", "fetch(", "importScripts", "caches.open"])
    assert.ok(!html.includes(api), `la herramienta no debe usar ${api}`);
  assert.equal((html.match(/<script>/g) ?? []).length, 1); assert.ok(html.includes(buildSha256));
  assert.ok(html.includes("smartnfc.card.v") && html.includes("SNFCCARD") && html.includes("Instrucciones paso a paso"));
});
