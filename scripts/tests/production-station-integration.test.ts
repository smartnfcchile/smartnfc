import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · P3b — estación de programación y control de calidad sobre PostgreSQL DESECHABLE.
// Recepción, flujo completo, bloqueos preventivos registrados, UID, cortes de red, vencimientos, idempotencia,
// concurrencia, reproceso, invariantes de la base, simulación y permisos. Datos 100 % ficticios.
// Las "lecturas NFC" de estas pruebas son entradas construidas por la prueba (no hardware).
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("Core P3b: estación de programación y control de calidad", { skip: !allowed, timeout: 900_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  delete process.env.VERCEL_ENV;
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const st = require("../../lib/production/station") as typeof import("../../lib/production/station");
  const actions = require("../../app/superadmin/produccion/station-actions") as typeof import("../../app/superadmin/produccion/station-actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Core P3b ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `core-p3b-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), SA2 = await mk("root2", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };

  const registered = async (quantity: number, sku = "PET-STD-PM") => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    let created: Awaited<ReturnType<typeof repo.createTagBatchWithId>>;
    try { created = await repo.createTagBatchWithId({ label: `Core P3b ${sfx} ${randomUUID().slice(0, 4)}`, quantity, kind: "COMMERCIAL" }, db); }
    finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
    const parsed = pm.parsePetPublicCsv((await inv.exportBatchPublic(created.batchId, db)).csv);
    assert.ok(parsed.ok);
    const m = await pm.createManifest(parsed.value);
    const r = await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    const target = (await db.productSku.findUniqueOrThrow({ where: { sku } })).id;
    const serials = Array.from({ length: quantity }, (_, i) => i + 1);
    const p = await core.previewSkuAssignment(r.batchId, { mode: "serials", serials }, target, db);
    await core.applySkuAssignment({ batchId: r.batchId, selection: { mode: "serials", serials }, targetSkuId: target, token: p.token, actorUserId: SA.userId }, db);
    const units = await db.productUnit.findMany({ where: { batchId: r.batchId }, orderBy: { serial: "asc" }, select: { id: true, serial: true, petTagId: true, petTag: { select: { publicCode: true } } } });
    const b = await db.productionBatch.findUniqueOrThrow({ where: { id: r.batchId } });
    return { batchId: r.batchId, petBatchId: created.batchId, origin: b.manifestOrigin, units: units.map(u => ({ id: u.id, serial: u.serial, petTagId: u.petTagId!, code: u.petTag!.publicCode })) };
  };
  type B = Awaited<ReturnType<typeof registered>>;
  const qr = (b: B, serial: number) => `${b.origin}/pet/${b.units[serial - 1].code}?s=qr`;
  const nfc = (b: B, serial: number) => `${b.origin}/pet/${b.units[serial - 1].code}?s=nfc`;
  const receive = (b: B) => st.recordReception({ batchId: b.batchId, receivedQuantity: b.units.length, notes: "Recepción de prueba", actorUserId: SA.userId }, db);
  const open = async (b: B, method: "WEB_NFC" | "SIMULATED" = "WEB_NFC", actor = SA) =>
    (await st.openSession({ batchId: b.batchId, method, deviceLabel: "Prueba", userAgent: null, actorUserId: actor.userId }, db)).sessionId;
  let uidN = 0;
  const newUid = () => `04:${(++uidN).toString(16).padStart(2, "0")}:${sfx.slice(0, 2)}:${sfx.slice(2, 4)}:${sfx.slice(4, 6)}:${sfx.slice(6, 8)}:aa`;
  const reading = (uid: string, url?: string) => ({ ok: true as const, uid, records: url ? [{ recordType: "url", data: url }] : [] });
  const rq = () => randomUUID();
  const status = async (b: B, serial: number) => (await db.productUnit.findUniqueOrThrow({ where: { id: b.units[serial - 1].id } })).productionStatus;
  const unit = (b: B, serial: number) => db.productUnit.findUniqueOrThrow({ where: { id: b.units[serial - 1].id } });
  type Step = import("../../lib/production/station").StepResponse;
  const ctx = (sid: string, s: Step) => ({ sessionId: sid, attemptId: s.attemptId, requestId: rq(), seq: s.seq, actorUserId: SA.userId });

  /** Flujo normal completo (QR → lectura previa → autorización → escritura → retiro → verificación). */
  const happy = async (b: B, sid: string, serial: number, uid = newUid(), post?: (s: Step) => Parameters<typeof st.submitPostRead>[0]["reading"]) => {
    let s = await st.scanQr({ sessionId: sid, qrText: qr(b, serial), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(sid, s), reading: reading(uid) }, db);
    assert.equal(s.mayWrite, true, JSON.stringify(s));
    s = await st.authorizeWrite(ctx(sid, s), db);
    assert.equal(s.writeUrl, nfc(b, serial));
    s = await st.reportWrite({ ...ctx(sid, s), ok: true, errorName: "" }, db);
    s = await st.confirmRemoval(ctx(sid, s), db);
    return st.submitPostRead({ ...ctx(sid, s), reading: post ? post(s) : reading(uid, nfc(b, serial)) }, db);
  };
  /** Huella de las chapitas Pet de un lote (todas sus columnas): la estación no debe modificarlas. */
  const petTagHash = async (b: B) => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t WHERE t."batchId" = ${b.petBatchId}`)[0].h;
  const sqlFails = async (p: Promise<unknown>, re: RegExp) => { await assert.rejects(p, (e: Error) => re.test(e.message) || assert.fail(e.message)); };

  const A = await registered(12);
  const tagHash0 = await petTagHash(A);

  await t.test("recepción: incompleta no habilita; completa y conciliada habilita; sin recepción la base rechaza RECEIVED", async () => {
    await assert.rejects(open(A), /recepción completa/);
    const partial = await st.recordReception({ batchId: A.batchId, receivedQuantity: 11, notes: "falta 1", actorUserId: SA.userId }, db);
    assert.equal(partial.complete, false);
    await assert.rejects(open(A), /recepción completa/);
    const C = await registered(2);
    await sqlFails(db.$executeRaw`UPDATE "ProductionBatch" SET "status" = 'RECEIVED' WHERE "id" = ${C.batchId}`, /recepción completa y conciliada/);
    await assert.rejects(st.recordReception({ batchId: A.batchId, receivedQuantity: -1, notes: null, actorUserId: SA.userId }, db), /inválida/);
    assert.equal((await receive(A)).complete, true);
    assert.equal((await db.productionBatch.findUniqueOrThrow({ where: { id: A.batchId } })).status, "RECEIVED");
    await assert.rejects(receive(A), /ya tiene una recepción completa/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductionBatchReception" WHERE "batchId" = ${A.batchId}`, /no se modifican ni se eliminan/);
  });

  const S = await open(A);

  await t.test("flujo completo: APROBADO solo tras QR, lectura previa, autorización, retiro y relectura; SKU bloqueado desde la autorización", async () => {
    let s = await st.scanQr({ sessionId: S, qrText: qr(A, 1), requestId: rq(), actorUserId: SA.userId }, db);
    assert.equal(s.unit?.serial, 1); assert.equal(s.unit?.skuCode, "PET-STD-PM"); assert.equal(s.unit?.expectedUrl, nfc(A, 1));
    const uid = newUid();
    s = await st.submitPreRead({ ...ctx(S, s), reading: reading(uid) }, db);
    assert.equal(await status(A, 1), "REGISTERED");
    s = await st.authorizeWrite(ctx(S, s), db);
    // Antes de la escritura física: PROGRAMMING, UID reservado y SKU bloqueado por el trigger de P1.
    assert.equal(await status(A, 1), "PROGRAMMING");
    assert.equal((await unit(A, 1)).chipUid, uid);
    const other = (await db.productSku.findUniqueOrThrow({ where: { sku: "PET-STD-PH" } })).id;
    await sqlFails(db.productUnit.update({ where: { id: A.units[0].id }, data: { skuId: other } }), /SKU solo puede corregirse/);
    s = await st.reportWrite({ ...ctx(S, s), ok: true, errorName: "" }, db);
    assert.equal(await status(A, 1), "PROGRAMMED");
    // Sin retiro no se puede verificar.
    await assert.rejects(st.submitPostRead({ ...ctx(S, s), reading: reading(uid, nfc(A, 1)) }, db), /confirma el retiro/);
    s = await st.confirmRemoval(ctx(S, s), db);
    s = await st.submitPostRead({ ...ctx(S, s), reading: reading(uid, nfc(A, 1)) }, db);
    assert.equal(s.result, "APPROVED");
    assert.equal(await status(A, 1), "QC_APPROVED");
    const ev = await db.productQcEvent.findMany({ where: { attemptId: s.attemptId }, orderBy: { seq: "asc" } });
    assert.deepEqual(ev.map(e => e.type), ["QR", "PRE_READ", "WRITE_AUTHORIZED", "WRITE_RESULT", "REMOVAL", "POST_READ", "CLOSE"]);
  });

  await t.test("bloqueos preventivos registrados: QR desconocido, de otro lote, URL NFC, inválido", async () => {
    const OTHER_BATCH = await registered(1);
    const cases: [string, string][] = [
      [`${A.origin}/pet/ZZZZZZZZZZZZZZZZZZZZZZZZZZZ?s=qr`, "QR_UNKNOWN"],
      [qr(OTHER_BATCH, 1), "QR_OTHER_BATCH"],
      [nfc(A, 2), "QR_IS_NFC_URL"],
      ["texto cualquiera", "QR_INVALID"],
      [`https://otro.example/pet/${A.units[1].code}?s=qr`, "QR_UNKNOWN"],
    ];
    for (const [text, reason] of cases) {
      const s = await st.scanQr({ sessionId: S, qrText: text, requestId: rq(), actorUserId: SA.userId }, db);
      assert.equal(s.result, "BLOCKED_PRE_WRITE"); assert.deepEqual(s.reasons, [reason]); assert.equal(s.unit, null);
    }
    assert.equal(await status(OTHER_BATCH as B, 1), "REGISTERED");
    assert.equal(await status(A, 2), "REGISTERED");
  });

  await t.test("identidad cruzada (caso de la prueba física): QR 0003 con chip programado como 0001 → bloqueado, registrado y en revisión", async () => {
    const chip1 = (await unit(A, 1)).chipUid!;
    let s = await st.scanQr({ sessionId: S, qrText: qr(A, 3), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S, s), reading: reading(chip1, nfc(A, 1)) }, db);
    assert.equal(s.result, "BLOCKED_PRE_WRITE"); assert.deepEqual(s.reasons, ["CHIP_OF_OTHER_UNIT"]);
    assert.equal(await status(A, 3), "QC_REVIEW");
    assert.equal((await unit(A, 1)).productionStatus, "QC_APPROVED"); // la otra unidad no se toca
    // Otra identidad SmartNFC en un chip no asociado, y contenido ajeno.
    s = await st.scanQr({ sessionId: S, qrText: qr(A, 4), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S, s), reading: reading(newUid(), nfc(A, 9)) }, db);
    assert.deepEqual(s.reasons, ["OTHER_IDENTITY"]); assert.equal(await status(A, 4), "QC_REVIEW");
    s = await st.scanQr({ sessionId: S, qrText: qr(A, 5), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S, s), reading: { ok: true, uid: newUid(), records: [{ recordType: "text", data: "Juan Pérez, dato personal ficticio" }] } }, db);
    assert.deepEqual(s.reasons, ["FOREIGN_CONTENT"]);
    const stored = JSON.stringify(await db.productQcEvent.findMany({ where: { attemptId: s.attemptId } }));
    assert.ok(!stored.includes("Juan"), "no se guarda el contenido de chips ajenos");
  });

  await t.test("UID ausente en la lectura previa o en la posterior → revisión, nunca aprobación", async () => {
    let s = await st.scanQr({ sessionId: S, qrText: qr(A, 6), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S, s), reading: reading("") }, db);
    assert.equal(s.result, "REVIEW"); assert.deepEqual(s.reasons, ["UID_MISSING"]); assert.equal(await status(A, 6), "QC_REVIEW");
    const r = await happy(A, S, 7, newUid(), () => reading("", nfc(A, 7)));
    assert.equal(r.result, "REVIEW"); assert.equal(await status(A, 7), "QC_REVIEW");
  });

  await t.test("discrepancias en la verificación → RECHAZADO (URL distinta, chip distinto)", async () => {
    const r1 = await happy(A, S, 8, newUid(), () => reading("", "x")); // forma inválida: UID ausente y URL distinta
    assert.equal(r1.result, "REJECTED"); assert.equal(await status(A, 8), "QC_REJECTED");
    const u9 = newUid();
    const r2 = await happy(A, S, 9, u9, () => reading(newUid(), nfc(A, 9)));
    assert.equal(r2.result, "REJECTED"); assert.deepEqual(r2.reasons, ["UID_MISMATCH"]);
  });

  const B2 = await registered(12); const tagHashB2 = await petTagHash(B2); await receive(B2); const S2 = await open(B2);

  await t.test("cortes de red: antes de escribir no cambia nada; escritura autorizada sin confirmación → revisión, nunca REGISTERED", async () => {
    // Corte inmediatamente ANTES de escribir (sin autorización): el intento vence, la unidad sigue REGISTERED.
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 1), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    await db.$executeRaw`UPDATE "ProductQcAttempt" SET "expiresAt" = now() - interval '1 second', "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`;
    await assert.rejects(st.authorizeWrite(ctx(S2, s), db), /venció/);
    assert.equal(await status(B2, 1), "REGISTERED");
    // Escritura autorizada cuya confirmación nunca llega: vence la autorización → INTERRUMPIDO + QC_REVIEW.
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 2), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    s = await st.authorizeWrite(ctx(S2, s), db);
    await db.$executeRaw`UPDATE "ProductQcAttempt" SET "writeAuthExpiresAt" = now() - interval '1 second', "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`;
    await assert.rejects(st.reportWrite({ ...ctx(S2, s), seq: s.seq + 1, ok: true, errorName: "" }, db), /venció/);
    assert.equal(await status(B2, 2), "QC_REVIEW");
    const a = await db.productQcAttempt.findUniqueOrThrow({ where: { id: s.attemptId } });
    assert.equal(a.result, "INTERRUPTED"); assert.deepEqual(a.reasons, ["INTERRUPTED_AFTER_WRITE_AUTH"]);
    // Corte inmediatamente DESPUÉS de escribir (PROGRAMMED): vence el intento → revisión.
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 3), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    s = await st.authorizeWrite(ctx(S2, s), db);
    s = await st.reportWrite({ ...ctx(S2, s), ok: true, errorName: "" }, db);
    await db.$executeRaw`UPDATE "ProductQcAttempt" SET "expiresAt" = now() - interval '1 second', "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`;
    await st.expireStale(db, { sessionId: S2 });
    assert.equal(await status(B2, 3), "QC_REVIEW");
    // Escritura fallida y cancelación después de autorizar → revisión.
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 4), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    s = await st.authorizeWrite(ctx(S2, s), db);
    s = await st.reportWrite({ ...ctx(S2, s), ok: false, errorName: "NetworkError" }, db);
    assert.deepEqual(s.reasons, ["WRITE_FAILED"]); assert.equal(await status(B2, 4), "QC_REVIEW");
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 5), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    s = await st.authorizeWrite(ctx(S2, s), db);
    s = await st.cancelAttempt(ctx(S2, s), db);
    assert.equal(s.result, "REVIEW"); assert.deepEqual(s.reasons, ["CANCELLED_AFTER_WRITE_AUTH"]);
    // Cancelación ANTES de autorizar: unidad intacta.
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 6), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.cancelAttempt(ctx(S2, s), db);
    assert.equal(s.result, "CANCELLED"); assert.equal(await status(B2, 6), "REGISTERED");
  });

  await t.test("reanudación: una escritura autorizada sin resultado NO se reanuda (revisión); otros pasos sí", async () => {
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 7), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(newUid()) }, db);
    const resumed = await st.sessionState(S2, SA.userId, db);
    assert.ok(resumed.valid && resumed.resumed?.attemptId === s.attemptId && resumed.resumed.step === "PRE_READ");
    s = await st.authorizeWrite(ctx(S2, s), db);
    const after = await st.sessionState(S2, SA.userId, db);
    assert.ok(after.valid && after.interrupted?.result === "INTERRUPTED" && !after.resumed);
    assert.equal(await status(B2, 7), "QC_REVIEW");
  });

  await t.test("idempotencia y acciones antiguas: mismo requestId devuelve lo mismo; secuencia vieja se rechaza", async () => {
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 8), requestId: rq(), actorUserId: SA.userId }, db);
    const uid = newUid();
    const c = ctx(S2, s);
    const first = await st.submitPreRead({ ...c, reading: reading(uid) }, db);
    const again = await st.submitPreRead({ ...c, reading: reading(uid) }, db);
    assert.deepEqual(again, first);
    await assert.rejects(st.submitPreRead({ ...c, requestId: rq(), reading: reading(uid) }, db), /antigua o repetida/);
    s = first;
    const auth = ctx(S2, s);
    const a1 = await st.authorizeWrite(auth, db);
    const a2 = await st.authorizeWrite(auth, db); // doble pulsación / reintento de red
    assert.deepEqual(a2, a1);
    assert.equal(await db.productQcEvent.count({ where: { attemptId: s.attemptId, type: "WRITE_AUTHORIZED" } }), 1);
    const w = ctx(S2, a1);
    const r1 = await st.reportWrite({ ...w, ok: true, errorName: "" }, db);
    assert.deepEqual(await st.reportWrite({ ...w, ok: true, errorName: "" }, db), r1);
    // Escaneo repetido con el mismo requestId no crea un segundo intento.
    const sid = rq();
    await st.cancelAttempt(ctx(S2, r1), db);
    const q1 = await st.scanQr({ sessionId: S2, qrText: qr(B2, 9), requestId: sid, actorUserId: SA.userId }, db);
    const q2 = await st.scanQr({ sessionId: S2, qrText: qr(B2, 9), requestId: sid, actorUserId: SA.userId }, db);
    assert.equal(q1.attemptId, q2.attemptId);
    // Una sola operación abierta por sesión.
    await assert.rejects(st.scanQr({ sessionId: S2, qrText: qr(B2, 10), requestId: rq(), actorUserId: SA.userId }, db));
    await st.cancelAttempt(ctx(S2, q1), db);
  });

  await t.test("concurrencia: dos dispositivos con la misma unidad; dos unidades con el mismo UID", async () => {
    const C = await registered(4); await receive(C);
    const s1 = await open(C), s2 = await open(C);
    const [x, y] = await Promise.allSettled([
      st.scanQr({ sessionId: s1, qrText: qr(C, 1), requestId: rq(), actorUserId: SA.userId }, db),
      st.scanQr({ sessionId: s2, qrText: qr(C, 1), requestId: rq(), actorUserId: SA.userId }, db),
    ]);
    const results = [x, y].map(r => r.status === "fulfilled" ? (r.value.result ?? "OPEN") : "ERROR");
    assert.equal(results.filter(r => r === "OPEN").length, 1, JSON.stringify(results));
    assert.ok(results.some(r => r === "BLOCKED_PRE_WRITE" || r === "ERROR"));
    assert.equal(await db.productQcAttempt.count({ where: { unitId: C.units[0].id, closedAt: null } }), 1);
    for (const sid of [s1, s2]) { const o = await db.productQcAttempt.findFirst({ where: { sessionId: sid, closedAt: null } }); if (o) await st.cancelAttempt({ sessionId: sid, attemptId: o.id, requestId: rq(), seq: o.seq, actorUserId: SA.userId }, db); }
    // Mismo UID para dos unidades distintas, autorizaciones simultáneas.
    const shared = newUid();
    let p = await st.scanQr({ sessionId: s1, qrText: qr(C, 2), requestId: rq(), actorUserId: SA.userId }, db);
    let q = await st.scanQr({ sessionId: s2, qrText: qr(C, 3), requestId: rq(), actorUserId: SA.userId }, db);
    p = await st.submitPreRead({ ...ctx(s1, p), reading: reading(shared) }, db);
    q = await st.submitPreRead({ ...ctx(s2, q), reading: reading(shared) }, db);
    const [ra, rb] = await Promise.all([st.authorizeWrite(ctx(s1, p), db), st.authorizeWrite(ctx(s2, q), db)]);
    const outcomes = [ra, rb].map(r => r.step === "WRITE_AUTHORIZED" ? "AUTH" : r.reasons.join());
    assert.deepEqual(outcomes.slice().sort(), ["AUTH", "UID_RESERVED_ELSEWHERE"].sort(), JSON.stringify(outcomes));
    assert.equal(await db.productUnit.count({ where: { chipUid: shared } }), 1);
  });

  await t.test("reproceso: sin autorización se bloquea; la aprobación histórica deja de valer al iniciar; un solo uso; vencida no sirve", async () => {
    await assert.rejects(st.grantReprocess({ batchId: B2.batchId, serial: 11, kind: "REPROCESS_VERIFY", reason: "motivo suficiente", actorUserId: SA.userId }, db), /aprobadas, en revisión o rechazadas/);
    const uid = newUid();
    assert.equal((await happy(B2, S2, 11, uid)).result, "APPROVED");
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 11), requestId: rq(), actorUserId: SA.userId }, db);
    // Requisito del propietario (P3b.1): una unidad YA APROBADA sin autorización se informa como ALREADY_APPROVED (aviso, no riesgo);
    // sigue bloqueada antes de escribir, sin consumir nada y con el intento auditado. Las demás siguen exigiendo autorización.
    assert.equal(s.result, "BLOCKED_PRE_WRITE"); assert.deepEqual(s.reasons, ["ALREADY_APPROVED"]); assert.equal(await status(B2, 11), "QC_APPROVED");
    await assert.rejects(st.grantReprocess({ batchId: B2.batchId, serial: 11, kind: "REPROCESS_VERIFY", reason: "corto", actorUserId: SA.userId }, db), /obligatorio/);
    await st.grantReprocess({ batchId: B2.batchId, serial: 11, kind: "REPROCESS_VERIFY", reason: "Reverificación de muestra de calidad", actorUserId: SA.userId }, db);
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 11), requestId: rq(), actorUserId: SA.userId }, db);
    assert.equal(s.result, null);
    assert.equal(await status(B2, 11), "QC_REVIEW", "la aprobación histórica deja de estar vigente");
    // Reproceso fallido (URL distinta): la unidad NO recupera la aprobación anterior.
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(uid, nfc(B2, 11)) }, db);
    assert.equal(s.verifyOnly, true);
    await assert.rejects(st.authorizeWrite(ctx(S2, s), db), /no autorizada/);
    s = await st.confirmRemoval(ctx(S2, s), db);
    s = await st.submitPostRead({ ...ctx(S2, s), reading: reading(uid, nfc(B2, 10)) }, db);
    assert.equal(s.result, "REJECTED"); assert.equal(await status(B2, 11), "QC_REJECTED");
    // Un solo uso.
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 11), requestId: rq(), actorUserId: SA.userId }, db);
    assert.deepEqual(s.reasons, ["NEEDS_REPROCESS_GRANT"]);
    // Autorización vencida no sirve.
    await db.$executeRaw`INSERT INTO "ProductQcReprocessGrant" ("id","unitId","kind","reason","grantedByUserId","createdAt","expiresAt")
      VALUES (${`g-${sfx}`}, ${B2.units[10].id}, 'REPROCESS_VERIFY', 'Autorización ya vencida de prueba', ${SA.userId}, now() - interval '2 hours', now() - interval '1 hour')`;
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 11), requestId: rq(), actorUserId: SA.userId }, db);
    assert.deepEqual(s.reasons, ["NEEDS_REPROCESS_GRANT"]);
    // Verificación nueva exitosa con autorización vigente → aprobada otra vez (el mismo chip).
    await st.grantReprocess({ batchId: B2.batchId, serial: 11, kind: "REPROCESS_VERIFY", reason: "Segunda verificación autorizada", actorUserId: SA.userId }, db);
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 11), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(uid, nfc(B2, 11)) }, db);
    s = await st.confirmRemoval(ctx(S2, s), db);
    s = await st.submitPostRead({ ...ctx(S2, s), reading: reading(uid, nfc(B2, 11)) }, db);
    assert.equal(s.result, "APPROVED"); assert.equal(await status(B2, 11), "QC_APPROVED");
    assert.ok((await db.productQcAttempt.count({ where: { unitId: B2.units[10].id } })) >= 6, "se conservan todos los intentos");
  });

  await t.test("reproceso B (escritura fallida) y caso C (UID de otra unidad): B se completa, C sigue bloqueado", async () => {
    // B2#4 quedó en revisión por escritura fallida; su UID quedó reservado.
    const u4 = await unit(B2, 4);
    await st.grantReprocess({ batchId: B2.batchId, serial: 4, kind: "REPROCESS_REWRITE", reason: "Reintento tras escritura fallida", actorUserId: SA.userId }, db);
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 4), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(u4.chipUid!) }, db);
    s = await st.authorizeWrite(ctx(S2, s), db);
    s = await st.reportWrite({ ...ctx(S2, s), ok: true, errorName: "" }, db);
    s = await st.confirmRemoval(ctx(S2, s), db);
    s = await st.submitPostRead({ ...ctx(S2, s), reading: reading(u4.chipUid!, nfc(B2, 4)) }, db);
    assert.equal(s.result, "APPROVED");
    // Caso C: con autorización, un chip cuyo UID pertenece a otra unidad sigue bloqueado.
    await st.grantReprocess({ batchId: B2.batchId, serial: 5, kind: "REPROCESS_REWRITE", reason: "Intento de apropiar UID ajeno", actorUserId: SA.userId }, db);
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 5), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: reading(u4.chipUid!) }, db);
    assert.deepEqual(s.reasons, ["CHIP_OF_OTHER_UNIT"]); assert.equal(await status(B2, 5), "QC_REVIEW");
    assert.equal((await unit(B2, 4)).productionStatus, "QC_APPROVED");
  });

  await t.test("la base exige los invariantes aunque la aplicación se salte las reglas", async () => {
    const approved = await db.productQcAttempt.findFirstOrThrow({ where: { unitId: A.units[0].id, result: "APPROVED" } });
    const u2 = A.units[1];
    // Aprobar una unidad con el intento aprobado de OTRA unidad.
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'QC_APPROVED', "qcAttemptId" = ${approved.id} WHERE "id" = ${u2.id}`, /intento real más reciente de esta misma unidad/);
    // Cambiar estado sin intento, o volver a REGISTERED.
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'PROGRAMMED' WHERE "id" = ${u2.id}`, /no permitida|asociarse a un intento/);
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'REGISTERED' WHERE "id" = ${A.units[0].id}`, /no permitida/);
    // Aprobación histórica: B2#11 tiene intentos aprobados anteriores, pero el actual es el más reciente.
    const old = await db.productQcAttempt.findFirstOrThrow({ where: { unitId: B2.units[10].id, result: "APPROVED" }, orderBy: { attemptNo: "asc" } });
    await db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'QC_REVIEW', "qcAttemptId" = (SELECT "id" FROM "ProductQcAttempt" WHERE "unitId" = ${B2.units[10].id} ORDER BY "attemptNo" DESC LIMIT 1) WHERE "id" = ${B2.units[10].id}`.catch(() => undefined);
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'QC_APPROVED', "qcAttemptId" = ${old.id} WHERE "id" = ${B2.units[10].id}`, /más reciente|no permitida/);
    // Aprobar un intento usando eventos de OTRA operación: el intento abierto sin evidencia propia no puede cerrarse APPROVED.
    const D = await registered(2); await receive(D); const sd = await open(D);
    let s = await st.scanQr({ sessionId: sd, qrText: qr(D, 1), requestId: rq(), actorUserId: SA.userId }, db);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "result" = 'APPROVED', "closedAt" = now(), "step" = 'CLOSED', "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`, /falta evidencia/);
    await sqlFails(db.$executeRaw`INSERT INTO "ProductQcEvent" ("id","attemptId","seq","type","ok") VALUES (${`e-${sfx}`}, ${s.attemptId}, 99, 'POST_READ', true)`, /consecutiva/);
    s = await st.cancelAttempt(ctx(sd, s), db);
    // Inmutabilidad: intentos cerrados, eventos, sesiones, eliminación, UID.
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "reasons" = ARRAY['x'], "seq" = "seq" + 1 WHERE "id" = ${approved.id}`, /cerrado es inmutable/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductQcAttempt" WHERE "id" = ${approved.id}`, /no se eliminan/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcEvent" SET "ok" = true WHERE "attemptId" = ${approved.id}`, /no se modifican/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductQcEvent" WHERE "attemptId" = ${approved.id}`, /no se modifican/);
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "chipUid" = NULL WHERE "id" = ${A.units[0].id}`, /no se reasigna/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductionStationSession" WHERE "id" = ${S}`, /no se eliminan/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcReprocessGrant" SET "reason" = 'otro motivo cualquiera' WHERE "unitId" = ${B2.units[10].id}`, /no se modifican/);
  });

  await t.test("simulación: completa el flujo pero nunca cambia unidades ni reserva UID; no existe en producción", async () => {
    const E = await registered(3); await receive(E);
    const sim = await open(E, "SIMULATED");
    const r = await happy(E, sim, 1);
    assert.equal(r.result, "APPROVED"); assert.equal(r.simulated, true);
    const u = await unit(E, 1);
    assert.equal(u.productionStatus, "REGISTERED"); assert.equal(u.chipUid, null);
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'QC_APPROVED', "qcAttemptId" = ${r.attemptId}, "chipUid" = '04:00:00:00:00:00:99' WHERE "id" = ${u.id}`, /intento real/);
    const ov = await st.getStationOverview(E.batchId, db);
    assert.equal(ov!.metrics.attempts, 0, "los intentos simulados no cuentan en los indicadores");
    assert.equal(ov!.counts.QC_APPROVED, 0);
    process.env.VERCEL_ENV = "production";
    try { await assert.rejects(open(E, "SIMULATED"), /no está disponible en producción/); } finally { delete process.env.VERCEL_ENV; }
    // Sesión de otro operador.
    await assert.rejects(st.scanQr({ sessionId: sim, qrText: qr(E, 2), requestId: rq(), actorUserId: SA2.userId }, db), /otro operador/);
  });

  await t.test("lectura previa fallida: 3 errores → bloqueo; cancelación de la lectura → cancelado", async () => {
    let s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 12), requestId: rq(), actorUserId: SA.userId }, db);
    for (let i = 0; i < 3; i++) s = await st.submitPreRead({ ...ctx(S2, s), reading: { ok: false, errorName: "ReadError" } }, db);
    assert.equal(s.result, "BLOCKED_PRE_WRITE"); assert.ok(s.reasons.includes("PRE_READ_FAILED")); assert.equal(await status(B2, 12), "REGISTERED");
    s = await st.scanQr({ sessionId: S2, qrText: qr(B2, 12), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(S2, s), reading: { ok: false, errorName: "AbortError" } }, db);
    assert.equal(s.result, "CANCELLED");
  });

  await t.test("sesión vencida no reanuda ni continúa", async () => {
    const F = await registered(2); await receive(F); const sf = await open(F);
    let s = await st.scanQr({ sessionId: sf, qrText: qr(F, 1), requestId: rq(), actorUserId: SA.userId }, db);
    s = await st.submitPreRead({ ...ctx(sf, s), reading: reading(newUid()) }, db);
    s = await st.authorizeWrite(ctx(sf, s), db);
    // Simula el vencimiento de la sesión (solo en esta base desechable: se desactiva el trigger para retroceder fechas).
    await db.$executeRawUnsafe(`ALTER TABLE "ProductionStationSession" DISABLE TRIGGER "ProductionStationSession_guard"`);
    try { await db.$executeRaw`UPDATE "ProductionStationSession" SET "startedAt" = now() - interval '9 hours', "expiresAt" = now() - interval '1 hour' WHERE "id" = ${sf}`; }
    finally { await db.$executeRawUnsafe(`ALTER TABLE "ProductionStationSession" ENABLE TRIGGER "ProductionStationSession_guard"`); }
    const state = await st.sessionState(sf, SA.userId, db);
    assert.equal(state.valid, false);
    await assert.rejects(st.reportWrite({ ...ctx(sf, s), ok: true, errorName: "" }, db), /venció|cerrado/);
    assert.equal(await status(F, 1), "QC_REVIEW");
  });

  await t.test("idempotencia: clave reutilizada con otros parámetros se rechaza; reintentos antiguos no ejecutan nada", async () => {
    const G = await registered(4); await receive(G); const sg = await open(G);
    const REUSED = /reutilizada con parámetros distintos/;
    // QR: misma clave, otro QR.
    const k = rq();
    let s = await st.scanQr({ sessionId: sg, qrText: qr(G, 1), requestId: k, actorUserId: SA.userId }, db);
    await assert.rejects(st.scanQr({ sessionId: sg, qrText: qr(G, 2), requestId: k, actorUserId: SA.userId }, db), REUSED);
    assert.equal(await db.productQcAttempt.count({ where: { sessionId: sg } }), 1, "no se creó un segundo intento");
    // Lectura previa: misma clave y secuencia, otra lectura (otro UID).
    const uid = newUid(), c1 = ctx(sg, s);
    const first = await st.submitPreRead({ ...c1, reading: reading(uid) }, db);
    await assert.rejects(st.submitPreRead({ ...c1, reading: reading(newUid()) }, db), REUSED);
    await assert.rejects(st.submitPreRead({ ...c1, reading: reading(uid, nfc(G, 3)) }, db), REUSED);
    assert.deepEqual(await st.submitPreRead({ ...c1, reading: reading(uid) }, db), first, "el reintento idéntico devuelve lo mismo");
    s = await st.authorizeWrite(ctx(sg, first), db);
    // Resultado de escritura: misma clave, éxito vs. fallo.
    const c3 = ctx(sg, s);
    s = await st.reportWrite({ ...c3, ok: true, errorName: "" }, db);
    await assert.rejects(st.reportWrite({ ...c3, ok: false, errorName: "NetworkError" }, db), REUSED);
    assert.equal(await status(G, 1), "PROGRAMMED", "el fallo tardío con clave reutilizada no envió la unidad a revisión");
    // Reintento ANTIGUO (clave de un paso ya superado, mismos parámetros): no se ejecuta.
    await assert.rejects(st.submitPreRead({ ...c1, reading: reading(uid) }, db), /antigua o repetida/);
    await assert.rejects(st.authorizeWrite(ctx(sg, first), db), /antigua o repetida/);
    s = await st.confirmRemoval(ctx(sg, s), db);
    const c5 = ctx(sg, s);
    const closed = await st.submitPostRead({ ...c5, reading: reading(uid, nfc(G, 1)) }, db);
    assert.equal(closed.result, "APPROVED");
    // Intento cerrado: la clave del cierre repite la misma respuesta; con otra lectura se rechaza; claves viejas no reabren.
    assert.deepEqual(await st.submitPostRead({ ...c5, reading: reading(uid, nfc(G, 1)) }, db), closed);
    await assert.rejects(st.submitPostRead({ ...c5, reading: reading(newUid(), "https://example.com") }, db), REUSED);
    await assert.rejects(st.cancelAttempt({ ...c5, requestId: rq() }, db), /ya está cerrado/);
    await assert.rejects(st.reportWrite({ ...c3, ok: true, errorName: "" }, db), /ya está cerrado/);
    assert.equal(await status(G, 1), "QC_APPROVED");
    const evs = await db.productQcEvent.count({ where: { attemptId: closed.attemptId } });
    assert.equal(evs, 7, "ningún reintento agregó evidencia");
  });

  await t.test("caché de idempotencia en la base: no puede contar otro resultado ni reescribirse tras el cierre", async () => {
    const a = await db.productQcAttempt.findFirstOrThrow({ where: { batchId: A.batchId, result: "APPROVED", unitId: { not: null } } });
    const resp = a.lastResponse as Record<string, unknown>;
    assert.equal(resp.result, "APPROVED"); assert.equal(resp.seq, a.seq);
    const forged = JSON.stringify({ ...resp, result: "REJECTED" });
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${forged}::jsonb WHERE "id" = ${a.id}`, /inconsistente/);
    // Aun siendo coherente, la respuesta de un intento cerrado ya está fijada.
    const same = JSON.stringify({ ...resp, messages: ["texto alterado"] });
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${same}::jsonb WHERE "id" = ${a.id}`, /respuesta ya fijada/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastRequestId" = 'clave-nueva-0001' WHERE "id" = ${a.id}`, /clave de idempotencia/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastRequestSha256" = ${"0".repeat(64)} WHERE "id" = ${a.id}`, /clave de idempotencia/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = NULL WHERE "id" = ${a.id}`, /inconsistente/);
    // Intento ABIERTO: la caché tampoco puede anticipar otro paso o resultado, ni cambiar la clave sin huella.
    const H = await registered(2); await receive(H); const sh = await open(H);
    const o = await st.scanQr({ sessionId: sh, qrText: qr(H, 1), requestId: rq(), actorUserId: SA.userId }, db);
    const fake = JSON.stringify({ ...o, step: "REMOVED" });
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${fake}::jsonb WHERE "id" = ${o.attemptId}`, /inconsistente/);
    const fakeApproved = JSON.stringify({ ...o, result: "APPROVED" });
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${fakeApproved}::jsonb WHERE "id" = ${o.attemptId}`, /inconsistente/);
    await sqlFails(db.$executeRaw`UPDATE "ProductQcAttempt" SET "lastRequestId" = 'otra-clave-0001', "lastRequestSha256" = NULL WHERE "id" = ${o.attemptId}`, /sin huella/);
    const after = await db.productQcAttempt.findUniqueOrThrow({ where: { id: a.id } });
    assert.equal(after.result, "APPROVED"); assert.deepEqual(after.lastResponse, a.lastResponse);
    await st.cancelAttempt(ctx(sh, o), db);
  });

  await t.test("simulación prohibida en producción por el servidor: abrir, usar o reanudar una sesión simulada", async () => {
    const J = await registered(2); await receive(J);
    const simBefore = await open(J, "SIMULATED");
    process.env.VERCEL_ENV = "production";
    try {
      as(SA);
      const r = await actions.openSessionAction(J.batchId, "SIMULATED", "x", null);
      assert.deepEqual(r, { ok: false, error: "La simulación no está disponible en producción." });
      await assert.rejects(st.scanQr({ sessionId: simBefore, qrText: qr(J, 1), requestId: rq(), actorUserId: SA.userId }, db), /no está disponible en producción/);
      const state = await st.sessionState(simBefore, SA.userId, db);
      assert.equal(state.valid, false);
      const real = await actions.openSessionAction(J.batchId, "WEB_NFC", "x", null);
      assert.equal(real.ok, true, "la sesión real sigue disponible");
      if (real.ok) await st.closeSession(real.sessionId, SA.userId, db);
    } finally { delete process.env.VERCEL_ENV; as(null); }
    assert.equal(await db.productQcAttempt.count({ where: { sessionId: simBefore } }), 0);
  });

  await t.test("chips físicamente distintos: clon con la URL correcta y UID de otra unidad, o chip cambiado tras escribir → RECHAZADO", async () => {
    const K = await registered(3); await receive(K); const sk = await open(K);
    const approvedUid = (await unit(A, 1)).chipUid!;
    // Se escribe el chip X, pero en la relectura se presenta otro chip (con UID de una unidad ya aprobada) con la misma URL.
    const r1 = await happy(K, sk, 1, newUid(), () => reading(approvedUid, nfc(K, 1)));
    assert.equal(r1.result, "REJECTED"); assert.deepEqual(r1.reasons, ["UID_MISMATCH"]);
    assert.equal(await status(K, 1), "QC_REJECTED");
    assert.equal((await unit(A, 1)).productionStatus, "QC_APPROVED", "la unidad dueña del UID no se ve afectada");
    // Chip cambiado por uno virgen tras escribir.
    const r2 = await happy(K, sk, 2, newUid(), () => reading(newUid()));
    assert.equal(r2.result, "REJECTED");
    // Relectura con el chip correcto pero con un registro adicional (contenido agregado) → RECHAZADO.
    const u3 = newUid();
    const r3 = await happy(K, sk, 3, u3, () => ({ ok: true as const, uid: u3, records: [{ recordType: "url", data: nfc(K, 3) }, { recordType: "text", data: "x" }] }));
    assert.equal(r3.result, "REJECTED"); assert.deepEqual(r3.reasons, ["RECORD_COUNT:2"]);
  });

  await t.test("reenvío del resultado de escritura con el requestId ORIGINAL (respuesta perdida o aviso no recibido)", async () => {
    const L = await registered(2); await receive(L); const sl = await open(L), sl2 = await open(L);
    const prep = async (n: number, sid = sl) => {
      let s = await st.scanQr({ sessionId: sid, qrText: qr(L, n), requestId: rq(), actorUserId: SA.userId }, db);
      s = await st.submitPreRead({ ...ctx(sid, s), reading: reading(newUid()) }, db);
      return st.authorizeWrite(ctx(sid, s), db);
    };
    // Caso 1: el servidor PROCESÓ el aviso, pero la respuesta se perdió. El reenvío con el MISMO id devuelve lo registrado.
    const a = await prep(1);
    const original = { sessionId: sl, attemptId: a.attemptId, requestId: rq(), seq: a.seq, actorUserId: SA.userId, ok: true, errorName: "" };
    const processed = await st.reportWrite(original, db); // respuesta "perdida"
    const resent = await st.reportWrite(original, db);
    assert.deepEqual(resent, processed);
    assert.equal(resent.step, "WRITTEN");
    assert.equal(await db.productQcEvent.count({ where: { attemptId: a.attemptId, type: "WRITE_RESULT" } }), 1, "un solo evento de escritura");
    // Con un id nuevo (comportamiento anterior del botón) el reenvío se habría rechazado como acción antigua.
    await assert.rejects(st.reportWrite({ ...original, requestId: rq() }, db), /antigua o repetida/);
    // Caso 2: el aviso NUNCA llegó. El reenvío con el mismo id lo procesa por primera vez.
    const b = await prep(2, sl2);
    const never = { sessionId: sl2, attemptId: b.attemptId, requestId: rq(), seq: b.seq, actorUserId: SA.userId, ok: true, errorName: "" };
    const first = await st.reportWrite(never, db);
    assert.equal(first.step, "WRITTEN"); assert.equal(await status(L, 2), "PROGRAMMED");
    assert.deepEqual(await st.reportWrite(never, db), first);
  });

  await t.test("unidad ya aprobada: aviso ALREADY_APPROVED auditado, sin tocar la unidad ni contar como incidencia de riesgo", async () => {
    const L = await registered(2); await receive(L); const sl = await open(L);
    const uid = newUid();
    assert.equal((await happy(L, sl, 1, uid)).result, "APPROVED");
    const before = await db.productUnit.findFirstOrThrow({ where: { batchId: L.batchId, serial: 1 }, select: { productionStatus: true, chipUid: true, qcAttemptId: true } });
    const dup = await st.scanQr({ sessionId: sl, qrText: qr(L, 1), requestId: rq(), actorUserId: SA.userId }, db);
    assert.equal(dup.result, "BLOCKED_PRE_WRITE"); assert.deepEqual(dup.reasons, ["ALREADY_APPROVED"]);
    const after = await db.productUnit.findFirstOrThrow({ where: { batchId: L.batchId, serial: 1 }, select: { productionStatus: true, chipUid: true, qcAttemptId: true } });
    assert.deepEqual(after, before, "la unidad aprobada no cambia (ni estado, ni UID, ni intento vigente)");
    const rec = await db.productQcAttempt.findUniqueOrThrow({ where: { id: dup.attemptId }, include: { events: true } });
    assert.ok(rec.closedAt); assert.equal(rec.operatorUserId, SA.userId); assert.deepEqual(rec.reasons, ["ALREADY_APPROVED"]);
    assert.deepEqual(rec.events.sort((x, y) => x.seq - y.seq).map(e => [e.type, e.ok, e.classification, e.detail]),
      [["QR", false, "UNIT", "ALREADY_APPROVED"], ["CLOSE", false, "BLOCKED_PRE_WRITE", "ALREADY_APPROVED"]]);
    // Unidad en revisión (no aprobada): sigue exigiendo autorización, con el motivo anterior.
    const s = await st.scanQr({ sessionId: sl, qrText: qr(L, 2), requestId: rq(), actorUserId: SA.userId }, db);
    await st.submitPreRead({ ...ctx(sl, s), reading: reading(uid) }, db); // chip de la unidad 1 → revisión
    assert.equal(await status(L, 2), "QC_REVIEW");
    assert.deepEqual((await st.scanQr({ sessionId: sl, qrText: qr(L, 2), requestId: rq(), actorUserId: SA.userId }, db)).reasons, ["NEEDS_REPROCESS_GRANT"]);
    const ov = await st.getStationOverview(L.batchId, db);
    assert.equal(ov!.metrics.duplicateScans, 1);
    assert.equal(ov!.metrics.preventiveBlocks, 2, "identidad cruzada + revisión sin autorización; el escaneo repetido no cuenta");
    const csv = (await st.exportQcHistoryCsv(L.batchId, db)).csv;
    assert.match(csv.split("\r\n")[0], /,inicio_chile,cierre_chile$/);
    assert.ok(csv.includes("ALREADY_APPROVED"));
  });

  await t.test("permisos: solo SUPERADMIN usa las acciones; entradas acotadas", async () => {
    as(OWNER);
    for (const r of [await actions.stationOverviewAction(A.batchId), await actions.scanQrAction(S, qr(A, 10), rq()), await actions.recordReceptionAction(A.batchId, 1, null),
      await actions.grantReprocessAction(A.batchId, 1, "REPROCESS_VERIFY", "motivo suficiente"), await actions.exportQcHistoryAction(A.batchId)])
      assert.deepEqual(r, { ok: false, error: "Permisos insuficientes." });
    as(null);
    assert.deepEqual(await actions.openSessionAction(A.batchId, "WEB_NFC", "x", null), { ok: false, error: "Permisos insuficientes." });
    as(SA);
    const big = await actions.preReadAction(S, "x", rq(), 0, { ok: true, uid: "04:00:00:00", records: Array(20).fill({ recordType: "url", data: "x" }) });
    assert.deepEqual(big, { ok: false, error: "Lectura inválida." });
    assert.equal((await actions.openSessionAction(A.batchId, "OTRO" as "WEB_NFC", "x", null)).ok, false);
    const ok = await actions.scanQrAction(S, qr(A, 10), rq());
    assert.ok(ok.ok && ok.step.unit?.serial === 10);
    as(null);
  });

  await t.test("historial exportable con bloqueos preventivos; indicadores reales; PetTag intacto", async () => {
    const { csv } = await st.exportQcHistoryCsv(A.batchId, db);
    assert.match(csv, /QR_UNKNOWN/); assert.match(csv, /CHIP_OF_OTHER_UNIT/); assert.match(csv, /BLOCKED_PRE_WRITE/); assert.match(csv, /HARDWARE REAL/);
    assert.ok(!csv.includes("Juan") && !csv.includes("example.com"));
    const ov = await st.getStationOverview(A.batchId, db);
    assert.ok(ov!.metrics.preventiveBlocks >= 8);
    assert.equal(ov!.counts.QC_APPROVED, 1);
    assert.equal(await petTagHash(A), tagHash0, "la estación no modifica PetTag (lote A)");
    assert.equal(await petTagHash(B2), tagHashB2, "la estación no modifica PetTag (lote B2)");
  });
});
