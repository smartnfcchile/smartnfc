import "./helpers/test-database";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import {
  buildCardManifest, cardQrText, CARD_CODE_LENGTH, isCardCode, parseCardManifest, parseCardScan, reconcileSha256, serializeCardManifest,
} from "../../lib/production/activation-card";
import { cardKeyId, createCardKey, deriveCardCode as derive, parseCardKey, parsePrivateCsv, renderCardsPdf, type CardKey } from "../../lib/production/card-kit";
import { PET_CODE_ALPHABET } from "../../lib/production/pet-manifest";

// SmartNFC Core · P3c — reglas puras de la tarjeta de activación (sin base de datos). Códigos 100 % ficticios.
const ROOT = join(__dirname, "..", "..");
const rnd = (n: number) => Array.from({ length: n }, () => PET_CODE_ALPHABET[Math.floor(Math.random() * PET_CODE_ALPHABET.length)]).join("");
const PUB = () => rnd(27);
const KEY: CardKey = createCardKey("LAB", "pruebas unitarias").key;
const deriveCardCode = (act: string, pub: string, seq: number, k: CardKey = KEY) => derive(k, act, pub, seq);
const DER = { version: 2, keyId: KEY.keyId, keyPurpose: "LAB" as const };

test("clave de tarjetas: 256 bits, huella pública, archivo verificado; alterarla se detecta", () => {
  const { key, fileText } = createCardKey("PRODUCTION", "prueba");
  assert.equal(key.key.length, 32); assert.equal(key.keyId, cardKeyId(key.key)); assert.match(key.keyId, /^[0-9a-f]{16}$/);
  const back = parseCardKey(fileText);
  assert.equal(back.keyId, key.keyId); assert.equal(back.purpose, "PRODUCTION"); assert.ok(back.key.equals(key.key));
  const o = JSON.parse(fileText); o.key = o.key.replace(/^./, (c: string) => (c === "0" ? "1" : "0"));
  assert.throws(() => parseCardKey(JSON.stringify(o)), /alterado/);
  assert.throws(() => parseCardKey(JSON.stringify({ ...JSON.parse(fileText), purpose: "OTRO" })), /Propósito/);
  assert.throws(() => createCardKey("OTRO" as never, ""), /Propósito/);
  assert.notEqual(createCardKey("LAB", "").key.keyId, key.keyId);
});

test("derivación v2: sin la clave no se reproduce; otra clave da otro código, con el mismo código privado", () => {
  const act = rnd(16), pub = PUB();
  const other = createCardKey("LAB", "otra").key;
  assert.notEqual(deriveCardCode(act, pub, 1), deriveCardCode(act, pub, 1, other));
});

test("derivación: determinista, depende del código privado, del código público y del n.º de tarjeta; sin forma de código privado", async () => {
  const act = rnd(16), pub = PUB();
  const a = deriveCardCode(act, pub, 1);
  assert.equal(a, deriveCardCode(act.toLowerCase().replace(/(.{4})/g, "$1-"), pub, 1), "normaliza el código privado");
  assert.equal(a.length, CARD_CODE_LENGTH); assert.ok(isCardCode(a));
  assert.notEqual(a, deriveCardCode(rnd(16), pub, 1));
  assert.notEqual(a, deriveCardCode(act, PUB(), 1));
  assert.notEqual(a, deriveCardCode(act, pub, 2), "la tarjeta de reposición tiene otro código");
  assert.ok(!a.includes(act) && !a.includes(pub));
  assert.throws(() => deriveCardCode("CORTO", pub, 1)); assert.throws(() => deriveCardCode(act, pub, 0));
  // Distribución razonable: 2.000 derivaciones sin colisiones.
  const set = new Set(Array.from({ length: 2000 }, () => deriveCardCode(rnd(16), PUB(), 1)));
  assert.equal(set.size, 2000);
});

test("QR de tarjeta: solo SNFCCARD1:<código>; la chapita, un código privado o basura se clasifican sin devolver su contenido", () => {
  const code = deriveCardCode(rnd(16), PUB(), 1);
  assert.deepEqual(parseCardScan(cardQrText(code)), { kind: "CARD", code });
  assert.deepEqual(parseCardScan(` ${cardQrText(code)}\n`), { kind: "CARD", code });
  assert.equal(parseCardScan(`https://www.smartnfc.cl/pet/${PUB()}?s=qr`).kind, "PET_URL");
  const priv = rnd(16);
  for (const t of [priv, priv.toLowerCase(), priv.replace(/(.{4})(?!$)/g, "$1-")]) assert.deepEqual(parseCardScan(t), { kind: "LOOKS_PRIVATE" });
  for (const t of ["", "SNFCCARD2:", `SNFCCARD2:${code}X`, `SNFCCARD2:${code.slice(0, -1)}I`, "https://example.com", 42, null, "x".repeat(300)]) assert.equal(parseCardScan(t).kind, "INVALID");
  assert.equal(parseCardScan(`SNFCCARD1:${code}`).kind, "OBSOLETE", "las tarjetas de la derivación v1 (retirada) se reconocen y rechazan");
  assert.ok(!cardQrText(code).startsWith("http"), "no es una URL: no abre nada ni sirve para activar");
});

test("manifiesto de tarjetas: huella canónica, alteraciones, duplicados, reglas de reposición y rechazo de archivos privados", async () => {
  const cards = await Promise.all([1, 2, 3].map(async s => ({ serial: s, publicCode: PUB(), cardSeq: 1, reconcileSha256: await reconcileSha256(deriveCardCode(rnd(16), PUB(), 1)) })));
  const m = await buildCardManifest({ kind: "INITIAL", derivation: DER, batch: { ref: "PET-COM-20261217-TESTAB" }, productionManifestSha256: "a".repeat(64), generatedAt: new Date().toISOString(), cards: [...cards].reverse() });
  assert.deepEqual(m.cards.map(c => c.serial), [1, 2, 3], "orden canónico");
  const text = serializeCardManifest(m);
  const ok = await parseCardManifest(text, { approvedSha256: m.sha256.toUpperCase() });
  assert.ok(ok.ok);
  assert.match(JSON.stringify(await parseCardManifest(text, { approvedSha256: "b".repeat(64) })), /huella aprobada no coincide/);
  assert.match(JSON.stringify(await parseCardManifest(text.replace(cards[0].reconcileSha256, "0".repeat(64)))), /alterado/);
  const dup = { ...m, cards: [m.cards[0], { ...m.cards[1], reconcileSha256: m.cards[0].reconcileSha256 }] };
  assert.match(JSON.stringify(await parseCardManifest(JSON.stringify(dup))), /repetido/);
  const extra = { ...m, cards: [{ ...m.cards[0], activationCode: rnd(16) }] };
  assert.match(JSON.stringify(await parseCardManifest(JSON.stringify(extra))), /privados|campos inválidos/);
  assert.match(JSON.stringify(await parseCardManifest(`# CONFIDENCIAL: códigos privados de activación\n${text}`)), /privados/);
  assert.match(JSON.stringify(await parseCardManifest("lote,identificacion,codigo_publico,codigo_privado,tipo\n")), /privados/);
  const repl = await buildCardManifest({ kind: "REPLACEMENT", derivation: DER, batch: { ref: m.batch.ref }, productionManifestSha256: m.productionManifestSha256, generatedAt: m.generatedAt, cards: [{ ...cards[0], cardSeq: 2 }] });
  assert.ok((await parseCardManifest(serializeCardManifest(repl))).ok);
  const badRepl = await buildCardManifest({ kind: "REPLACEMENT", derivation: DER, batch: { ref: m.batch.ref }, productionManifestSha256: m.productionManifestSha256, generatedAt: m.generatedAt, cards: [{ ...cards[0], cardSeq: 1 }] });
  assert.match(JSON.stringify(await parseCardManifest(serializeCardManifest(badRepl))), /reposición/);
  const badInit = await buildCardManifest({ kind: "INITIAL", derivation: DER, batch: { ref: m.batch.ref }, productionManifestSha256: m.productionManifestSha256, generatedAt: m.generatedAt, cards: [{ ...cards[0], cardSeq: 2 }] });
  assert.match(JSON.stringify(await parseCardManifest(serializeCardManifest(badInit))), /inicial/);
  assert.equal(m.derivation.keyId, KEY.keyId); assert.ok(!text.includes(KEY.key.toString("hex")), "el manifiesto no contiene la clave");
  const v1 = JSON.parse(text); v1.version = 1;
  assert.match(JSON.stringify(await parseCardManifest(JSON.stringify(v1))), /versión retirada/);
  const noDer = JSON.parse(text); delete noDer.derivation;
  assert.match(JSON.stringify(await parseCardManifest(JSON.stringify(noDer))), /Derivación inválida/);
  const tampered = JSON.parse(text); tampered.derivation.keyPurpose = "PRODUCTION";
  assert.match(JSON.stringify(await parseCardManifest(JSON.stringify(tampered))), /alterado/, "el propósito de la clave está cubierto por la huella");
  assert.ok(!text.includes("codigo") && !/[A-Z2-9]{16}"/.test(text.replace(/"publicCode": "[^"]+"/g, "")), "el manifiesto no contiene códigos de 16 caracteres");
});

test("CSV privado: lee el formato exportado por SmartNFC (BOM, avisos #), rechaza encabezados ajenos y duplicados", () => {
  const rows = [[PUB(), rnd(16)], [PUB(), rnd(16)]];
  const csv = "﻿# CONFIDENCIAL: códigos privados de activación.\r\n# Guárdalo de forma segura.\r\nlote,identificacion,codigo_publico,codigo_privado,tipo\r\n" +
    rows.map(([p, a]) => `PET-COM-20261217-TESTAB,Prueba,${p},${a},COMMERCIAL`).join("\r\n") + "\r\n";
  const r = parsePrivateCsv(csv);
  assert.ok(r.ok); assert.equal(r.rows.length, 2); assert.equal(r.rows[1].activationCode, rows[1][1]);
  assert.equal(parsePrivateCsv("lote,identificacion,codigo_publico,url_nfc,url_qr\r\n").ok, false);
  assert.equal(parsePrivateCsv(csv + `PET-COM-20261217-TESTAB,Prueba,${rows[0][0]},${rnd(16)},COMMERCIAL\r\n`).ok, false);
});

test("PDF de tarjetas: 10 tarjetas por A4, QR de conciliación vectorial y marca FICTICIO", async () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({ serial: i + 1, serialText: String(i + 1).padStart(4, "0"), cardSeq: 1, activationCode: rnd(16), cardCode: deriveCardCode(rnd(16), PUB(), 1) }));
  const bytes = await renderCardsPdf({ batchRef: "PET-COM-20261217-TESTAB", fictitious: true, keyId: KEY.keyId, keyPurpose: "LAB", cards });
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 2);
  assert.ok(bytes.length > 10_000);
});

test("aislamiento: el kit con códigos privados y la clave de tarjetas solo lo importan los generadores fuera de línea", () => {
  const importers = (mod: string) => {
    const offenders: string[] = []; const re = new RegExp(`(from|import|require)\\s*\\(?\\s*["'][^"']*${mod}["']`);
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        if (n === "node_modules" || n.startsWith(".")) continue;
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mts|js|mjs)$/.test(n) && re.test(readFileSync(p, "utf8"))) offenders.push(relative(ROOT, p).replace(/\\/g, "/"));
      }
    };
    for (const d of ["app", "lib", "components", "scripts", "tools"]) { try { walk(join(ROOT, d)); } catch { /* carpeta inexistente */ } }
    return offenders.sort();
  };
  assert.deepEqual(importers("card-kit"), ["scripts/production/activation-cards.mts", "scripts/tests/production-card-generator-integration.test.ts", "scripts/tests/production-card-generator.test.ts",
    "scripts/tests/production-card-key-custody.test.ts", "scripts/tests/production-card-key-registry.test.ts", "scripts/tests/production-core-retire.test.ts", "scripts/tests/production-new-batch.test.ts",
    "scripts/tests/production-reconcile-integration.test.ts", "scripts/tests/production-reconcile.test.ts"]);
  // E1.3: núcleo isomórfico (clave + códigos privados) y generación gráfica. Nunca desde app/ ni desde la conciliación.
  assert.deepEqual(importers("card-protocol"), ["lib/production/card-generation.ts", "lib/production/card-key-custody.ts", "lib/production/card-kit.ts", "scripts/tests/production-card-generator.test.ts"]);
  assert.deepEqual(importers("card-generation"), ["scripts/tests/production-card-generator-integration.test.ts", "scripts/tests/production-card-generator.test.ts",
    "scripts/tests/production-card-key-custody.test.ts", "scripts/tests/production-card-key-registry.test.ts", "tools/generador-tarjetas/app.ts"]);
  // E1.4: custodia de la clave (genera, cifra y descifra). Solo herramientas sin conexión y pruebas; nunca app/.
  assert.deepEqual(importers("card-key-custody"), ["lib/production/card-generation.ts", "scripts/tests/production-card-generator.test.ts",
    "scripts/tests/production-card-key-custody.test.ts", "scripts/tests/production-card-key-registry.test.ts", "tools/ceremonia-clave/app.ts"]);
  const rc = readFileSync(join(ROOT, "lib/production/reconcile.ts"), "utf8");
  assert.ok(!/activationCode|hashActivationCode|PET_ACTIVATION_PEPPER/.test(rc), "la conciliación no toca códigos privados");
});
