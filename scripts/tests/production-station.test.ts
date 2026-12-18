import "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyPreRead, computeMetrics, csvCell, decidePost, normalizeUid, parseQr, parseReading, reasonText, requestId, seqValue, sha256Hex, summarize,
  StationInputError, nfcUrlFor, qrUrlFor,
} from "../../lib/production/station-rules";

// SmartNFC Core · P3b — reglas puras de la estación (sin base de datos). Datos ficticios.
const O = "https://www.smartnfc.cl";
const CODE = "ABCDEFGHJKMNPQRSTWXYZ234567", OTHER = "ZYXWTSRQPNMKJHGFEDCBA765432";
const EXPECTED = nfcUrlFor(O, CODE);
const ok = (uid: string, records: { recordType: string; data: string }[]) => ({ ok: true as const, uid, records });
const UID = "04:a1:b2:c3:d4:e5:f6";

test("QR: solo la URL QR Pet; la URL NFC y otros textos se distinguen", () => {
  assert.deepEqual(parseQr(qrUrlFor(O, CODE)), { kind: "PET_QR", origin: O, code: CODE });
  assert.equal(parseQr(EXPECTED).kind, "PET_NFC");
  for (const bad of ["", "hola", `${O}/pet/${CODE}`, `${O}/pet/${CODE}?s=qr&x=1`, `javascript:alert(1)`, "x".repeat(600), 42, null]) assert.equal(parseQr(bad).kind, "INVALID");
});

test("lectura previa: vacía, esperada, otra identidad SmartNFC o contenido ajeno", () => {
  assert.equal(classifyPreRead(ok(UID, []), EXPECTED), "BLANK");
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "empty", data: "" }]), EXPECTED), "BLANK");
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "url", data: EXPECTED }]), EXPECTED), "EXPECTED");
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "url", data: nfcUrlFor(O, OTHER) }]), EXPECTED), "OTHER_IDENTITY");
  // La URL esperada acompañada de otro registro NO es "esperada": hay contenido adicional.
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "url", data: EXPECTED }, { recordType: "text", data: "x" }]), EXPECTED), "OTHER_IDENTITY");
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "url", data: "https://example.com/x" }]), EXPECTED), "FOREIGN");
  assert.equal(classifyPreRead(ok(UID, [{ recordType: "text", data: "Juan Pérez" }]), EXPECTED), "FOREIGN");
});

test("resumen almacenable: sin contenido completo de chips ajenos (solo SHA-256 y código SmartNFC reconocido)", () => {
  const foreign = summarize(ok(UID, [{ recordType: "text", data: "Juan Pérez +56 9 1234 5678" }]));
  assert.equal(foreign.readCode, null);
  assert.equal(foreign.contentSha256, sha256Hex("Juan Pérez +56 9 1234 5678"));
  assert.ok(!JSON.stringify(foreign).includes("Juan"));
  const pet = summarize(ok(UID, [{ recordType: "url", data: nfcUrlFor(O, OTHER) }]));
  assert.equal(pet.readCode, OTHER);
  assert.equal(pet.recordCount, 1);
});

test("decisión posterior: APROBADO solo con 1 registro url idéntico y UID presente y coincidente", () => {
  assert.deepEqual(decidePost(ok(UID, [{ recordType: "url", data: EXPECTED }]), EXPECTED, UID), { result: "APPROVED", reasons: [] });
  assert.equal(decidePost(ok(UID, [{ recordType: "url", data: EXPECTED + "x" }]), EXPECTED, UID).result, "REJECTED");
  assert.deepEqual(decidePost(ok(UID, [{ recordType: "url", data: EXPECTED }, { recordType: "url", data: EXPECTED }]), EXPECTED, UID).reasons, ["RECORD_COUNT:2"]);
  assert.deepEqual(decidePost(ok(UID, [{ recordType: "text", data: EXPECTED }]), EXPECTED, UID).reasons, ["RECORD_TYPE"]);
  assert.deepEqual(decidePost(ok("04:00:00:00:00:00:01", [{ recordType: "url", data: EXPECTED }]), EXPECTED, UID), { result: "REJECTED", reasons: ["UID_MISMATCH"] });
  // UID ausente en cualquiera de las lecturas → revisión (piloto), nunca aprobación.
  assert.deepEqual(decidePost(ok("", [{ recordType: "url", data: EXPECTED }]), EXPECTED, UID), { result: "REVIEW", reasons: ["UID_MISSING"] });
  assert.deepEqual(decidePost(ok(UID, [{ recordType: "url", data: EXPECTED }]), EXPECTED, null), { result: "REVIEW", reasons: ["UID_MISSING"] });
  assert.equal(decidePost({ ok: false, errorName: "NetworkError" }, EXPECTED, UID).result, "REVIEW");
});

test("entrada del navegador: tamaño y forma acotados; UID normalizado", () => {
  assert.equal(normalizeUid("04:A1:B2:C3:D4:E5:F6"), UID);
  for (const bad of ["", "zz", "04", "04:a1", "04-a1-b2-c3", 5, null]) assert.equal(normalizeUid(bad), "");
  const r = parseReading({ ok: true, uid: "04:A1:B2:C3:D4:E5:F6", records: [{ recordType: "url", data: EXPECTED }] });
  assert.deepEqual(r, { ok: true, uid: UID, records: [{ recordType: "url", data: EXPECTED }] });
  assert.deepEqual(parseReading({ ok: false, errorName: "rm -rf" }), { ok: false, errorName: "Error" });
  assert.throws(() => parseReading({ ok: true, records: Array(9).fill({ recordType: "url", data: "x" }) }), StationInputError);
  assert.throws(() => parseReading({ ok: true, records: [{ recordType: "url", data: "x".repeat(401) }] }), StationInputError);
  assert.throws(() => parseReading({ ok: true, records: [{ recordType: { a: 1 }, data: "x" }] }), StationInputError);
  assert.throws(() => parseReading("APROBADO"), StationInputError);
  assert.throws(() => requestId("x"), StationInputError);
  assert.throws(() => seqValue(-1), StationInputError);
  assert.throws(() => seqValue(1.5), StationInputError);
});

test("indicadores: categorías separadas; simulados excluidos; rechazo de calidad solo sobre verificaciones", () => {
  const t = (m: number) => new Date(Date.UTC(2026, 11, 16, 10, m));
  const row = (result: string, extra: Partial<Parameters<typeof computeMetrics>[0][number]> = {}) =>
    ({ result, kind: "STANDARD", startedAt: t(0), closedAt: t(1), simulated: false, skuCode: "PET-STD-PM", sessionId: "s1", reachedPostRead: true, ...extra });
  const m = computeMetrics([
    row("APPROVED"), row("APPROVED", { startedAt: t(1), closedAt: t(3) }), row("REJECTED"),
    row("BLOCKED_PRE_WRITE", { reachedPostRead: false }), row("CANCELLED", { reachedPostRead: false }), row("INTERRUPTED", { reachedPostRead: false }),
    row("REVIEW", { kind: "REPROCESS_VERIFY" }), row("APPROVED", { simulated: true }),
  ]);
  assert.equal(m.attempts, 7);
  assert.equal(m.approved, 2);
  assert.equal(m.qualityRejected, 1);
  assert.equal(m.preventiveBlocks, 1);
  assert.equal(m.cancelled, 1);
  assert.equal(m.interrupted, 1);
  assert.equal(m.reprocessAttempts, 1);
  assert.equal(m.qualityRejectionRate, 1 / 4); // 4 intentos llegaron a la verificación
  assert.equal(m.medianApprovedMs, 60_000);
  assert.equal(m.approvedPerHour, 2 / (3 / 60));
  assert.deepEqual(computeMetrics([row("APPROVED", { simulated: true })]).approvedPerHour, null);
});

test("CSV seguro frente a fórmulas; textos para el operador", () => {
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("-1+2"), "'-1+2");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("04:a1:b2"), "04:a1:b2");
  assert.match(reasonText("RECORD_COUNT:2"), /2 registros/);
  assert.match(reasonText("UID_MISSING"), /revisión/);
});

test("horas de producción: siempre en America/Santiago, con independencia de la zona del servidor", async () => {
  const t = await import("../../lib/production/time");
  assert.equal(t.chileIso("2026-12-16T19:49:35.958Z"), "2026-12-16 16:49:35"); // verano, UTC−3
  assert.equal(t.chileIso("2026-07-01T12:00:00Z"), "2026-07-01 08:00:00"); // invierno, UTC−4
  assert.equal(t.chileTime("2026-12-16T19:49:35.958Z"), "16:49:35");
  assert.match(t.chileDateTime("2026-12-16T19:49:35.958Z"), /^16-12-2026,? 16:49$/);
});

test("indicadores: el escaneo repetido de una unidad aprobada no es incidencia preventiva", () => {
  const base = { kind: "STANDARD", startedAt: new Date(0), closedAt: new Date(1000), simulated: false, skuCode: "X", sessionId: "s", reachedPostRead: false };
  const m = computeMetrics([{ ...base, result: "BLOCKED_PRE_WRITE", reasons: ["ALREADY_APPROVED"] }, { ...base, result: "BLOCKED_PRE_WRITE", reasons: ["CHIP_OF_OTHER_UNIT"] }]);
  assert.equal(m.preventiveBlocks, 1); assert.equal(m.duplicateScans, 1); assert.equal(m.perSku[0].blocked, 1);
  assert.match(reasonText("ALREADY_APPROVED"), /ya está aprobada/);
});
