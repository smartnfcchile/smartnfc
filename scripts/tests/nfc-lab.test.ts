import "./helpers/test-database";
// SmartNFC Core · P3a — laboratorio NFC. Pruebas de SOFTWARE (simuladas): no prueban hardware NFC real.
// Cubren la lógica de decisión, la exclusión de códigos comerciales, el registro exportable, el PDF de 5 QR y el servidor.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { decodeQr, pageText, readPdf, rebuild } from "./helpers/pdf-qr";
import { isPublicCodeShape } from "../../lib/pet/codes";
import {
  LAB_IDENTITIES, classifyError, classifyPreRead, csvCell, evaluate, interruptedEntry, isRealAlphabetCode, logToCsv, normalizeReading, resolveIdentity,
} from "../nfc-lab/lab-core.mjs";
import { renderLabSheet } from "../nfc-lab/make-lab-sheet";
import { createLabServer } from "../nfc-lab/serve.mjs";

const [U1, U2] = LAB_IDENTITIES;
const blank = (serial = "04:a1") => normalizeReading({ serialNumber: serial, records: [] });
const withUrl = (url: string, serial = "04:a1") => normalizeReading({ serialNumber: serial, records: [{ recordType: "url", data: url }] });
const pre = (r: ReturnType<typeof normalizeReading>, id = U1) => ({ ok: true, at: 1000, reading: r, classification: classifyPreRead(r, id).state });
const base = (over: Record<string, unknown> = {}) => ({
  identity: U1, source: "QR", mode: "WRITE", pre: pre(blank()), write: { ok: true, at: 2000 }, removalConfirmedAt: 3000,
  post: { ok: true, at: 4000, reading: withUrl(U1.nfcUrl) }, ...over,
});

test("identidades: 5 ficticias, deterministas e imposibles como códigos comerciales", () => {
  assert.equal(LAB_IDENTITIES.length, 5);
  assert.deepEqual(LAB_IDENTITIES.map(i => i.label), ["LAB-P3A-0001", "LAB-P3A-0002", "LAB-P3A-0003", "LAB-P3A-0004", "LAB-P3A-0005"]);
  for (const i of LAB_IDENTITIES) {
    assert.equal(i.publicCode.length, 27, "misma longitud que un código real");
    assert.equal(isPublicCodeShape(i.publicCode), false, "el validador comercial real lo rechaza");
    assert.equal(isRealAlphabetCode(i.publicCode), false);
    assert.equal(i.nfcUrl, i.qrUrl.replace("?s=qr", "?s=nfc"));
    assert.ok(Buffer.byteLength(i.nfcUrl) < 100, "cabe holgadamente en NTAG213 (144 bytes de usuario)");
  }
});

test("QR: acepta solo la URL QR de laboratorio; rechaza otros lotes, comerciales, variantes y entradas vacías", () => {
  assert.deepEqual(resolveIdentity(U1.qrUrl), { ok: true, identity: U1, source: "QR" });
  const realLike = "https://www.smartnfc.cl/pet/ABCDEFGHJKMNPQRSTWXYZ234567?s=qr";
  assert.equal(resolveIdentity(realLike).reason, "OTHER_BATCH", "un código comercial nunca se acepta");
  assert.equal(resolveIdentity(U1.nfcUrl).reason, "WRONG_VARIANT");
  assert.equal(resolveIdentity("https://www.smartnfc.cl/pet/XXXX?s=qr").reason, "OTHER_BATCH");
  assert.equal(resolveIdentity("https://evil.example/pet/x").reason, "UNKNOWN");
  assert.equal(resolveIdentity("").reason, "EMPTY");
  assert.equal(resolveIdentity("0001").reason, "UNKNOWN", "un número suelto solo se acepta en modo manual");
  assert.equal(resolveIdentity("x".repeat(400)).reason, "INVALID");
});

test("entrada manual: marcada como MANUAL y nunca produce APROBADO", () => {
  for (const v of ["1", "0001", "lab-p3a-0001", U1.publicCode]) assert.deepEqual(resolveIdentity(v, { manual: true }), { ok: true, identity: U1, source: "MANUAL" });
  assert.equal(resolveIdentity("6", { manual: true }).ok, false);
  const r = evaluate(base({ source: "MANUAL" }));
  assert.equal(r.result, "SOLO DIAGNÓSTICO");
  assert.match(r.notes.join(), /no hay evidencia de lectura del QR físico/);
});

test("contenido previo: virgen, igual a la esperada, otra identidad u otra información", () => {
  assert.equal(classifyPreRead(blank(), U1).state, "BLANK");
  assert.equal(classifyPreRead(normalizeReading({ records: [{ recordType: "empty" }] }), U1).state, "BLANK");
  assert.equal(classifyPreRead(withUrl(U1.nfcUrl), U1).state, "SAME");
  const other = classifyPreRead(withUrl(U2.nfcUrl), U1);
  assert.equal(other.state, "OTHER"); assert.match(other.message, /LAB-P3A-0002/);
  assert.equal(classifyPreRead(withUrl("https://example.com"), U1).state, "OTHER");
  assert.equal(classifyPreRead(normalizeReading({ records: [{ recordType: "url", data: U1.nfcUrl }, { recordType: "text", data: "x" }] }), U1).state, "OTHER");
});

test("[SIMULADO] escritura y lectura correctas → APROBADO; UID ausente se informa sin aprobar ni rechazar por sí solo", () => {
  const ok = evaluate(base());
  assert.deepEqual([ok.result, ok.reasons], ["APROBADO", []]);
  const noUid = evaluate(base({ post: { ok: true, at: 4000, reading: withUrl(U1.nfcUrl, "") } }));
  assert.equal(noUid.result, "APROBADO"); assert.match(noUid.notes.join(), /UID no disponible/);
});

test("[SIMULADO] la escritura exitosa nunca basta: sin verificación, sin retiro o con lectura previa al retiro → RECHAZADO", () => {
  assert.equal(evaluate(base({ post: null })).result, "RECHAZADO");
  assert.equal(evaluate(base({ post: { ok: false, error: "Chip ilegible" } })).result, "RECHAZADO");
  assert.match(evaluate(base({ removalConfirmedAt: null })).reasons.join(), /No se confirmó el retiro/);
  assert.match(evaluate(base({ post: { ok: true, at: 2500, reading: withUrl(U1.nfcUrl) } })).reasons.join(), /anterior a la confirmación de retiro/);
  assert.match(evaluate(base({ write: { ok: true, at: 5000 } })).reasons.join(), /no es posterior a la escritura/);
});

test("[SIMULADO] discrepancias impiden aprobar: chip incorrecto, URL diferente, registros extra, tipo distinto, escritura fallida", () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ post: { ok: true, at: 4000, reading: withUrl(U1.nfcUrl, "04:ff") } }, /Chip distinto/],
    [{ post: { ok: true, at: 4000, reading: withUrl(U2.nfcUrl) } }, /URL leída distinta/],
    [{ post: { ok: true, at: 4000, reading: withUrl(`${U1.nfcUrl}&x=1`) } }, /URL leída distinta/],
    [{ post: { ok: true, at: 4000, reading: normalizeReading({ serialNumber: "04:a1", records: [{ recordType: "url", data: U1.nfcUrl }, { recordType: "text", data: "x" }] }) } }, /exactamente 1 registro/],
    [{ post: { ok: true, at: 4000, reading: normalizeReading({ serialNumber: "04:a1", records: [{ recordType: "absolute-url", data: U1.nfcUrl }] }) } }, /se esperaba «url»/],
    [{ post: { ok: true, at: 4000, reading: blank() } }, /se leyeron 0/],
    [{ write: { ok: false, at: 2000, error: "La transferencia falló" } }, /Escritura fallida/],
    [{ mode: "VERIFY", pre: pre(blank()) }, /solo procede si el chip ya contenía/],
  ];
  for (const [over, re] of cases) { const r = evaluate(base(over)); assert.equal(r.result, "RECHAZADO"); assert.match(r.reasons.join(" "), re); }
});

test("[SIMULADO] chip previamente programado con la URL esperada: solo verificación; reprocesamiento señalado", () => {
  const r = evaluate(base({ mode: "VERIFY", write: null, pre: pre(withUrl(U1.nfcUrl)) }));
  assert.equal(r.result, "APROBADO");
  assert.match(evaluate(base({ previouslyApproved: true })).notes.join(), /reprocesamiento/);
});

test("errores Web NFC: cancelación, permisos, sin NFC, NFC desactivado, transferencia, ilegible, tiempo agotado", () => {
  const m = (name: string) => classifyError(Object.assign(new Error("x"), { name })).code;
  assert.deepEqual(["AbortError", "NotAllowedError", "NotSupportedError", "NotReadableError", "NetworkError", "ReadError", "TimeoutError", "Weird"].map(m),
    ["CANCELLED", "NOT_ALLOWED", "NOT_SUPPORTED", "NOT_READABLE", "TRANSFER_FAILED", "UNREADABLE", "TIMEOUT", "ERROR"]);
});

test("interrupción: queda registrada como INTERRUMPIDO con estado desconocido del chip", () => {
  const e = interruptedEntry({ id: "u1", step: "escritura", label: U1.label, publicCode: U1.publicCode, source: "QR", mode: "WRITE", writeStatus: "en curso" }, "2026-12-15T00:00:00Z", "SIMULACIÓN");
  assert.equal(e.result, "INTERRUMPIDO"); assert.match(e.reasons[0], /estado desconocido/); assert.equal(e.environment, "SIMULACIÓN");
});

test("registro exportable: CSV con marca de laboratorio, entorno por fila y celdas seguras frente a fórmulas", () => {
  for (const [i, o] of [["=1+1", "'=1+1"], ["+x", "'+x"], [" -2", "' -2"], ["@a", "'@a"], ["a,b", '"a,b"'], ['q"', '"q"""'], ["ok", "ok"]]) assert.equal(csvCell(i), o);
  const csv = logToCsv([{ id: "1", at: "2026-12-15T00:00:00Z", environment: "SIMULACIÓN", label: U1.label, publicCode: U1.publicCode, source: "QR", result: "APROBADO", reasons: [], notes: ["=HYPERLINK(1)"] }], "SIMULACIÓN");
  assert.ok(csv.startsWith("﻿# LABORATORIO P3a")); assert.match(csv, /SIMULACIÓN/); assert.match(csv, /'=HYPERLINK/); assert.ok(csv.endsWith("\r\n"));
  assert.match(csv, /# Entorno: SIMULACIÓN — ningún resultado de este archivo proviene de hardware real/);
  assert.throws(() => logToCsv([{ id: "1", at: "x", environment: "HARDWARE REAL", result: "APROBADO" }], "SIMULACIÓN"), /mezcla entornos/);
  assert.throws(() => logToCsv([], undefined), /Entorno del registro no indicado/);
});

test("PDF de laboratorio: 5 QR vectoriales decodificables, en orden, sin imágenes y con la marca de laboratorio", async () => {
  const bytes = await renderLabSheet(20);
  const { pages, images, latin } = readPdf(bytes);
  assert.equal(images, 0);
  const qrs = pages.flatMap(p => p.groups.filter(g => g.k === 1)).map(g => { const r = rebuild(g.rects); return decodeQr(r.size, r.grid).text; });
  assert.deepEqual(qrs, LAB_IDENTITIES.map(i => i.qrUrl));
  assert.match(pageText(pages[0]), /LABORATORIO P3a — NO COMERCIALIZAR/);
  assert.doesNotMatch(latin, /activation|privateCode|codigo_privado/i);
  assert.deepEqual(await renderLabSheet(20), bytes, "reproducible byte a byte");
});

test("servidor: solo loopback, solo los archivos del laboratorio, CSP estricta, sin credenciales ni base de datos", async () => {
  for (const f of ["lab-core.mjs", "lab-ui.mjs", "index.html", "serve.mjs"]) {
    const src = readFileSync(`scripts/nfc-lab/${f}`, "utf8");
    assert.doesNotMatch(src, /DATABASE_URL|prisma|postgres|NEXTAUTH|secret|password|\.makeReadOnly\(/i, `${f}: sin credenciales, base de datos ni bloqueo`);
    assert.doesNotMatch(src, /https?:\/\/(?!www\.smartnfc\.cl|localhost|example\.com|evil\.example)/, `${f}: sin servicios externos`);
  }
  const srv = createLabServer();
  await new Promise<void>(r => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address() as AddressInfo;
  try {
    const home = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    assert.equal(home.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await home.text(), /<script>(?!<\/script>)|<script type="module">/, "sin scripts en línea (CSP)");
    for (const p of ["/lab-core.mjs", "/lab-ui.mjs"]) assert.equal((await fetch(`http://127.0.0.1:${port}${p}`)).status, 200);
    for (const p of ["/serve.mjs", "/make-lab-sheet.ts", "/../../.env", "/%2e%2e/%2e%2e/.env", "/package.json"]) assert.equal((await fetch(`http://127.0.0.1:${port}${p}`)).status, 404, p);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`, { method: "POST" })).status, 404);
  } finally { srv.close(); }
});
