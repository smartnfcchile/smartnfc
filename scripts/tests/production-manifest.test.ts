import "./helpers/test-database";
// SmartNFC Core · P2a — manifiesto público de fabricación. Solo datos ficticios; sin base de datos ni red.
import { FAKE_LABEL, fakeCodes, fakePublicCsv, shuffleCsvRows } from "./helpers/production-fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import {
  MANIFEST_FORMAT, PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH, PRIVATE_FILE_ERROR, createManifest, crossCheck, isCommercialRef,
  isPetPublicCode, parseManifest, parsePetPublicCsv, petNfcUrl, petQrUrl, serializeManifest, sha256Hex, splitCsv,
} from "../../lib/production/pet-manifest";

const REF = "PET-COM-20991231-DEMO01";
const ok = <T,>(r: { ok: true; value: T } | { ok: false; errors: { message: string }[] }) => {
  if (!r.ok) assert.fail(r.errors.map(e => e.message).join(" | "));
  return r.value;
};
const errorsOf = (r: { ok: boolean; errors?: { message: string }[] }) => (r.ok ? [] : r.errors!.map(e => e.message));

test("las reglas del módulo puro coinciden con lib/pet (código, URL y referencia de lote)", async () => {
  const codes = await import("../../lib/pet/codes");
  const inv = await import("../../lib/pet/inventory");
  assert.equal(PET_PUBLIC_CODE_LENGTH, codes.PUBLIC_CODE_LENGTH);
  const [code] = fakeCodes(1, 99);
  assert.equal(isPetPublicCode(code), codes.isPublicCodeShape(code));
  for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
    const probe = ch.repeat(PET_PUBLIC_CODE_LENGTH);
    assert.equal(isPetPublicCode(probe), codes.isPublicCodeShape(probe), `carácter ${ch}`);
  }
  assert.equal(PET_CODE_ALPHABET.length, 29);
  assert.equal(petQrUrl(code), inv.tagUrl(code, "qr"));
  assert.equal(petNfcUrl(code), inv.tagUrl(code, "nfc"));
  assert.ok(isCommercialRef(inv.batchRef("cxyzabc123", new Date("2026-12-15T10:00:00Z"), "COMMERCIAL")));
  assert.equal(isCommercialRef("PET-COM-20261315-ABCDEF"), false, "mes 13");
  assert.equal(isCommercialRef(inv.batchRef("cxyzabc123", new Date(), "LAB")), false);
});

test("CSV público real (exportador Pet) de 5 unidades → manifiesto numerado 1…5 en orden del código público", async () => {
  const { csv, ref, codes } = await fakePublicCsv(5, 11);
  assert.equal(ref, REF);
  const parsed = ok(parsePetPublicCsv(csv, { expectedCount: 5 }));
  assert.equal(parsed.label, FAKE_LABEL);
  const m = await createManifest(parsed);
  assert.equal(m.format, MANIFEST_FORMAT);
  assert.deepEqual(m.units.map(u => u.publicCode), [...codes].sort());
  assert.deepEqual(m.units.map(u => u.serial), [1, 2, 3, 4, 5]);
  assert.equal(m.units[0].label, `${REF}-0001`);
  assert.equal(m.units[4].nfcUrl, petNfcUrl(m.units[4].publicCode));
  // El orden coincide con el orden de filas del CSV público exportado.
  assert.deepEqual(parsed.rows.map(r => r.publicCode), m.units.map(u => u.publicCode));
});

test("filas desordenadas producen exactamente la misma numeración y la misma huella", async () => {
  const { csv } = await fakePublicCsv(100, 12);
  const a = await createManifest(ok(parsePetPublicCsv(csv)));
  const b = await createManifest(ok(parsePetPublicCsv(shuffleCsvRows(csv))));
  assert.equal(a.sha256, b.sha256);
  assert.equal(serializeManifest(a), serializeManifest(b));
});

test("exportaciones repetidas: serialización byte a byte idéntica y huella verificable", async () => {
  const { csv } = await fakePublicCsv(100, 13);
  const one = serializeManifest(await createManifest(ok(parsePetPublicCsv(csv))));
  const two = serializeManifest(await createManifest(ok(parsePetPublicCsv(csv))));
  assert.equal(one, two);
  const back = ok(await parseManifest(one));
  assert.equal(serializeManifest(back), one);
  assert.equal(await sha256Hex(one), await sha256Hex(two));
});

test("reutilizar un manifiesto aprobado conserva cada número aunque el CSV llegue en otro orden", async () => {
  const { csv } = await fakePublicCsv(100, 14);
  const approved = await createManifest(ok(parsePetPublicCsv(csv)));
  const reloaded = ok(await parseManifest(serializeManifest(approved), { approvedSha256: approved.sha256 }));
  const reordered = ok(parsePetPublicCsv(shuffleCsvRows(csv, 3)));
  assert.deepEqual(crossCheck(reloaded, reordered), []);
  for (const u of approved.units) assert.equal(reloaded.units[u.serial - 1].publicCode, u.publicCode);
});

test("CSV con códigos duplicados se rechaza", async () => {
  const { csv } = await fakePublicCsv(5, 15);
  const lines = csv.split("\r\n");
  const dataIdx = lines.findIndex(l => l.startsWith(REF));
  lines.splice(dataIdx + 1, 0, lines[dataIdx]);
  const errs = errorsOf(parsePetPublicCsv(lines.join("\r\n")));
  assert.ok(errs.some(e => e.includes("duplicado")), errs.join("|"));
});

test("URL inválidas, de otro código o de dominios no autorizados se rechazan", async () => {
  const { csv, codes } = await fakePublicCsv(5, 16);
  const code = [...codes].sort()[0];
  const cases: [string, string][] = [
    [`https://www.smartnfc.cl/pet/${code}?s=nfc`, `https://evil.example/pet/${code}?s=nfc`],
    [`https://www.smartnfc.cl/pet/${code}?s=qr`, `https://smartnfc-pet-lab.vercel.app/pet/${code}?s=qr`],
    [`https://www.smartnfc.cl/pet/${code}?s=qr`, "no-es-una-url"],
    [`https://www.smartnfc.cl/pet/${code}?s=qr`, `https://www.smartnfc.cl/pet/${[...codes].sort()[1]}?s=qr`],
  ];
  const expected = ["dominio no autorizado", "dominio no autorizado", "no es una URL", "no corresponde"];
  cases.forEach(([from, to], i) => {
    const errs = errorsOf(parsePetPublicCsv(csv.replace(from, to)));
    assert.ok(errs.some(e => e.includes(expected[i])), `${i}: ${errs.join("|")}`);
  });
});

test("CSV mal formado, encabezado ajeno, lote LAB, lote mezclado y cantidad esperada se rechazan", async () => {
  const { csv } = await fakePublicCsv(5, 17);
  assert.ok(errorsOf(parsePetPublicCsv("")).length);
  assert.ok(errorsOf(parsePetPublicCsv(csv.replace(REF, `"${REF}`))).some(e => e.includes("mal formado")));
  assert.ok(errorsOf(parsePetPublicCsv(csv.replace("codigo_publico", "codigo"))).some(e => e.includes("Encabezado")));
  assert.ok(errorsOf(parsePetPublicCsv(csv.replaceAll("PET-COM-", "PET-LAB-"))).some(e => e.includes("laboratorio")));
  assert.ok(errorsOf(parsePetPublicCsv(csv.replace(/\r\nPET-COM-20991231-DEMO01,(.*)$/m, "\r\nPET-COM-20991231-OTRO01,$1"))).some(e => e.includes("otro lote")));
  assert.ok(errorsOf(parsePetPublicCsv(csv.replace(",COMMERCIAL", ",LAB"))).some(e => e.includes("COMMERCIAL")));
  assert.ok(errorsOf(parsePetPublicCsv(csv, { expectedCount: 100 })).some(e => e.includes("se esperaban 100")));
  assert.ok(!("error" in splitCsv('a,"b,c",d\r\n')));
});

test("un archivo de códigos PRIVADOS se rechaza sin procesarse", async () => {
  const fakePrivate = "﻿# CONFIDENCIAL: códigos privados de activación. Se entregan una sola vez y no pueden recuperarse.\r\n" +
    "lote,identificacion,codigo_publico,codigo_privado,tipo\r\n" + `${REF},X,${fakeCodes(1, 1)[0]},${fakeCodes(1, 2, 16)[0]},COMMERCIAL\r\n`;
  assert.deepEqual(errorsOf(parsePetPublicCsv(fakePrivate)), [PRIVATE_FILE_ERROR]);
  assert.deepEqual(errorsOf(await parseManifest(fakePrivate)), [PRIVATE_FILE_ERROR]);
});

test("estados distintos de UNASSIGNED generan aviso, no se ocultan ni renumeran", async () => {
  const { csv } = await fakePublicCsv(5, 18, { statuses: ["UNASSIGNED", "RETIRED", "UNASSIGNED", "UNASSIGNED", "UNASSIGNED"] });
  const r = parsePetPublicCsv(csv);
  assert.ok(r.ok);
  assert.equal(r.value.rows.length, 5);
  assert.ok(r.warnings.some(w => w.message.includes("1 unidades")));
});

test("manifiesto alterado: cambio de código, URL, numeración duplicada, huecos u orden se detectan", async () => {
  const { csv } = await fakePublicCsv(5, 19);
  const m = await createManifest(ok(parsePetPublicCsv(csv)));
  const text = serializeManifest(m);
  const json = () => JSON.parse(text);
  const swapCodes = json(); [swapCodes.units[0].publicCode, swapCodes.units[1].publicCode] = [swapCodes.units[1].publicCode, swapCodes.units[0].publicCode];
  [swapCodes.units[0].qrUrl, swapCodes.units[1].qrUrl] = [swapCodes.units[1].qrUrl, swapCodes.units[0].qrUrl];
  [swapCodes.units[0].nfcUrl, swapCodes.units[1].nfcUrl] = [swapCodes.units[1].nfcUrl, swapCodes.units[0].nfcUrl];
  const dupSerial = json(); dupSerial.units[1].serial = 1;
  const badUrl = json(); badUrl.units[2].qrUrl = badUrl.units[2].qrUrl.replace("www.smartnfc.cl", "smartnfc.example");
  const reordered = json(); reordered.units.reverse();
  const label = json(); label.batch.label = "OTRO";
  const cases: [unknown, string][] = [
    [swapCodes, "alterado"], [dupSerial, "duplicado"], [badUrl, "URL QR"], [reordered, "orden de fabricación"], [label, "alterado"],
  ];
  for (const [doc, msg] of cases) {
    const errs = errorsOf(await parseManifest(JSON.stringify(doc)));
    assert.ok(errs.some(e => e.includes(msg)), `${msg}: ${errs.join("|")}`);
  }
  assert.ok(errorsOf(await parseManifest(text, { approvedSha256: "0".repeat(64) })).some(e => e.includes("huella aprobada")));
  assert.ok(errorsOf(await parseManifest("{no json")).length);
});

test("contraste manifiesto ↔ CSV: unidad faltante, sobrante u otro lote", async () => {
  const { csv } = await fakePublicCsv(6, 20);
  const csv6 = ok(parsePetPublicCsv(csv));
  const m5 = await createManifest({ ...csv6, rows: csv6.rows.slice(0, 5) });
  assert.ok(crossCheck(m5, csv6).some(i => i.message.includes("ausente en el manifiesto")));
  const m6 = await createManifest(csv6);
  assert.ok(crossCheck(m6, { ...csv6, rows: csv6.rows.slice(1) }).some(i => i.message.includes("no está en el CSV")));
  assert.ok(crossCheck(m6, { ...csv6, ref: "PET-COM-20991231-OTRO01" })[0].message.includes("lote"));
});

test("el manifiesto no contiene códigos privados ni campos personales", async () => {
  const { csv } = await fakePublicCsv(100, 21);
  const text = serializeManifest(await createManifest(ok(parsePetPublicCsv(csv))));
  assert.doesNotMatch(text, /privad|activation|email|phone|telefono|nombre|owner/i);
  assert.deepEqual(Object.keys(JSON.parse(text).units[0]), ["serial", "label", "publicCode", "qrUrl", "nfcUrl"]);
});
