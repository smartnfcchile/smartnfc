import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · P3c — conciliación de chapita, chip aprobado y tarjeta de activación sobre PostgreSQL DESECHABLE.
// Tarjetas cruzadas, chips cruzados, tarjeta anulada, desconocida o de otro lote, retención y autorización,
// reposición por daño (con destrucción) y extravío (cuarentena), derivación v2 con clave de tarjetas de LABORATORIO,
// idempotencia, concurrencia, invariantes de la base, simulación, permisos y ausencia de secretos. Las "lecturas NFC" son entradas construidas por la prueba (no hardware). Datos 100 % ficticios.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("Core P3c: conciliación chapita + chip + tarjeta", { skip: !allowed, timeout: 900_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  delete process.env.VERCEL_ENV;
  delete process.env.CORE_ALLOW_LAB_CARD_KEYS;
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const st = require("../../lib/production/station") as typeof import("../../lib/production/station");
  const rc = require("../../lib/production/reconcile") as typeof import("../../lib/production/reconcile");
  const ac = require("../../lib/production/activation-card") as typeof import("../../lib/production/activation-card");
  const kit = require("../../lib/production/card-kit") as typeof import("../../lib/production/card-kit");
  const actions = require("../../app/superadmin/produccion/reconcile-actions") as typeof import("../../app/superadmin/produccion/reconcile-actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Core P3c ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `core-p3c-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const rq = () => randomUUID();
  let uidN = 0;
  const newUid = () => `04:${(++uidN).toString(16).padStart(2, "0")}:${sfx.slice(0, 2)}:${sfx.slice(2, 4)}:${sfx.slice(4, 6)}:${sfx.slice(6, 8)}:cc`;
  const reading = (uid: string, url?: string) => ({ ok: true as const, uid, records: url ? [{ recordType: "url", data: url }] : [] });
  const sqlFails = async (p: Promise<unknown>, re: RegExp) => { await assert.rejects(p, (e: Error) => re.test(e.message) || assert.fail(e.message)); };

  /** Lote ficticio: identidad (P1), recepción y aprobación de control de calidad (P3b) de las unidades indicadas. */
  const lot = async (quantity: number, approve: number[]) => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    let created: Awaited<ReturnType<typeof repo.createTagBatchWithId>>;
    try { created = await repo.createTagBatchWithId({ label: `Core P3c ${sfx} ${randomUUID().slice(0, 4)}`, quantity, kind: "COMMERCIAL" }, db); }
    finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
    const parsed = pm.parsePetPublicCsv((await inv.exportBatchPublic(created.batchId, db)).csv);
    assert.ok(parsed.ok);
    const m = await pm.createManifest(parsed.value);
    const r = await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    const sku = (await db.productSku.findUniqueOrThrow({ where: { sku: "PET-STD-GM" } })).id;
    const serials = Array.from({ length: quantity }, (_, i) => i + 1);
    const p = await core.previewSkuAssignment(r.batchId, { mode: "serials", serials }, sku, db);
    await core.applySkuAssignment({ batchId: r.batchId, selection: { mode: "serials", serials }, targetSkuId: sku, token: p.token, actorUserId: SA.userId }, db);
    await st.recordReception({ batchId: r.batchId, receivedQuantity: quantity, notes: null, actorUserId: SA.userId }, db);
    const b = await db.productionBatch.findUniqueOrThrow({ where: { id: r.batchId } });
    const units = (await db.productUnit.findMany({ where: { batchId: r.batchId }, orderBy: { serial: "asc" }, select: { id: true, serial: true, petTag: { select: { publicCode: true } } } }))
      .map(u => ({ id: u.id, serial: u.serial, code: u.petTag!.publicCode, uid: "" }));
    const qcSession = (await st.openSession({ batchId: r.batchId, method: "WEB_NFC", deviceLabel: "QC", userAgent: null, actorUserId: SA.userId }, db)).sessionId;
    for (const s of approve) {
      const u = units[s - 1]; u.uid = newUid();
      const url = `${b.manifestOrigin}/pet/${u.code}?s=nfc`;
      const c = (x: { attemptId: string; seq: number }) => ({ sessionId: qcSession, attemptId: x.attemptId, requestId: rq(), seq: x.seq, actorUserId: SA.userId });
      let x = await st.scanQr({ sessionId: qcSession, qrText: `${b.manifestOrigin}/pet/${u.code}?s=qr`, requestId: rq(), actorUserId: SA.userId }, db);
      x = await st.submitPreRead({ ...c(x), reading: reading(u.uid) }, db);
      x = await st.authorizeWrite(c(x), db);
      x = await st.reportWrite({ ...c(x), ok: true, errorName: "" }, db);
      x = await st.confirmRemoval(c(x), db);
      x = await st.submitPostRead({ ...c(x), reading: reading(u.uid, url) }, db);
      assert.equal(x.result, "APPROVED");
    }
    await st.closeSession(qcSession, SA.userId, db);
    const codes = new Map(created.codes.map(c => [c.publicCode, c.activationCode]));
    return { batchId: r.batchId, ref: b.ref, origin: b.manifestOrigin, manifestSha256: m.sha256, units, codes };
  };
  type L = Awaited<ReturnType<typeof lot>>;
  const KEY = kit.createCardKey("LAB", "pruebas de integración").key; // clave exclusiva de LABORATORIO, solo en memoria
  const secrets: string[] = []; // todo código privado y de conciliación generado: no debe aparecer en la base, registros ni CSV
  const cardCode = (l: L, serial: number, seq = 1) => {
    const u = l.units[serial - 1]; const act = l.codes.get(u.code)!;
    const c = kit.deriveCardCode(KEY, act, u.code, seq); secrets.push(act, c); return c;
  };
  const manifest = async (l: L, serials: number[], kind: "INITIAL" | "REPLACEMENT" = "INITIAL", seq = 1) =>
    ac.buildCardManifest({ kind, derivation: { version: 2, keyId: KEY.keyId, keyPurpose: KEY.purpose }, batch: { ref: l.ref }, productionManifestSha256: l.manifestSha256, generatedAt: new Date().toISOString(),
      cards: await Promise.all(serials.map(async s => ({ serial: s, publicCode: l.units[s - 1].code, cardSeq: seq, reconcileSha256: await ac.reconcileSha256(cardCode(l, s, seq)) }))) });
  const importM = (l: L, m: Awaited<ReturnType<typeof manifest>>, reason: string | null = null, destroyed = false) =>
    rc.importCardManifest({ batchId: l.batchId, manifestText: ac.serializeCardManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId, reason,
      destructionConfirmed: destroyed, destructionWitness: destroyed ? "Testigo ficticio" : null }, db);
  const qr = (l: L, s: number) => `${l.origin}/pet/${l.units[s - 1].code}?s=qr`;
  const nfcUrl = (l: L, s: number) => `${l.origin}/pet/${l.units[s - 1].code}?s=nfc`;
  const openS = async (l: L, method: "WEB_NFC" | "SIMULATED" = "WEB_NFC") => (await st.openSession({ batchId: l.batchId, method, deviceLabel: "Conciliación", userAgent: null, actorUserId: SA.userId }, db)).sessionId;
  type R = import("../../lib/production/reconcile").ReconcileResponse;
  const ctx = (sid: string, s: R) => ({ sessionId: sid, attemptId: s.attemptId, requestId: rq(), seq: s.seq, actorUserId: SA.userId });
  const scan = (sid: string, text: string) => rc.reconcileScanQr({ sessionId: sid, qrText: text, requestId: rq(), actorUserId: SA.userId }, db);
  /** Flujo completo; uidOf / cardOf permiten cruzar deliberadamente chip o tarjeta. */
  const flow = async (l: L, sid: string, serial: number, o: { uid?: string; url?: string; card?: string } = {}) => {
    let s = await scan(sid, qr(l, serial));
    if (s.result) return s;
    s = await rc.reconcileReadNfc({ ...ctx(sid, s), reading: reading(o.uid ?? l.units[serial - 1].uid, o.url ?? nfcUrl(l, serial)) }, db);
    if (s.result) return s;
    return rc.reconcileScanCard({ ...ctx(sid, s), cardText: o.card ?? ac.cardQrText(cardCode(l, serial)) }, db);
  };
  const status = async (l: L, s: number) => (await db.productUnit.findUniqueOrThrow({ where: { id: l.units[s - 1].id } })).productionStatus;

  // Lote A: 10 unidades, 1–8 aprobadas en QC, 9–10 sin aprobar.
  const A = await lot(10, [1, 2, 3, 4, 5, 6, 7, 8]);
  const B = await lot(2, [1]);
  const tagHash = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) AS h FROM "PetTag" t JOIN "ProductUnit" u ON u."petTagId" = t.id WHERE u."batchId" IN (${A.batchId}, ${B.batchId})`)[0].h;
  const tags0 = await tagHash();

  await t.test("importación: huella, lote, manifiesto de producción, archivos privados; idempotente; INITIAL no se repite", async () => {
    const m = await manifest(A, A.units.map(u => u.serial));
    await assert.rejects(importM(A, m), /clave de LABORATORIO/, "sin habilitación expresa, una clave LAB se rechaza");
    process.env.CORE_ALLOW_LAB_CARD_KEYS = "1";
    await assert.rejects(rc.importCardManifest({ batchId: A.batchId, manifestText: ac.serializeCardManifest(m), approvedSha256: "f".repeat(64), actorUserId: SA.userId }, db), /huella aprobada/);
    await assert.rejects(rc.importCardManifest({ batchId: B.batchId, manifestText: ac.serializeCardManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db), /lote/);
    const forged = await ac.buildCardManifest({ ...m, productionManifestSha256: "e".repeat(64) });
    await assert.rejects(importM(A, forged), /manifiesto de producción aprobado/);
    await assert.rejects(rc.importCardManifest({ batchId: A.batchId, manifestText: `lote,identificacion,codigo_publico,codigo_privado,tipo\n`, approvedSha256: m.sha256, actorUserId: SA.userId }, db), /privados/);
    const r = await importM(A, m);
    assert.equal(r.created, 10); assert.equal(r.alreadyImported, false);
    const impRow = await db.productActivationCardImport.findFirstOrThrow({ where: { batchId: A.batchId } });
    assert.deepEqual([impRow.derivationVersion, impRow.keyId, impRow.keyPurpose], [2, KEY.keyId, "LAB"]);
    await sqlFails(db.$executeRaw`INSERT INTO "ProductActivationCardImport" ("id","batchId","kind","manifestSha256","cardCount","importedByUserId","derivationVersion","keyId","keyPurpose") VALUES (${randomUUID()}, ${A.batchId}, 'INITIAL', ${"9".repeat(64)}, 1, ${SA.userId}, 1, ${KEY.keyId}, 'LAB')`, /derivation|check constraint/i);
    assert.equal((await importM(A, m)).alreadyImported, true, "reimportar el mismo manifiesto no duplica");
    await assert.rejects(importM(A, await manifest(A, [1])), /ya tiene tarjeta/);
    assert.equal(await db.productActivationCard.count({ where: { unit: { batchId: A.batchId } } }), 10);
    await importM(B, await manifest(B, [1, 2]));
  });

  const S = await openS(A);

  await t.test("conciliación correcta: QR + chip aprobado + tarjeta vigente de la misma unidad → CONCILIADA", async () => {
    const s = await flow(A, S, 1);
    assert.equal(s.result, "RECONCILED", JSON.stringify(s)); assert.equal(s.unit?.status, "RECONCILED");
    const u = await db.productUnit.findUniqueOrThrow({ where: { id: A.units[0].id } });
    assert.equal(u.productionStatus, "RECONCILED"); assert.equal(u.reconcileAttemptId, s.attemptId); assert.equal(u.chipUid, A.units[0].uid);
    const ev = await db.productReconcileEvent.findMany({ where: { attemptId: s.attemptId }, orderBy: { seq: "asc" } });
    assert.deepEqual(ev.map(e => [e.type, e.ok]), [["QR", true], ["NFC_READ", true], ["CARD", true], ["CLOSE", true]]);
    const a = await db.productReconcileAttempt.findUniqueOrThrow({ where: { id: s.attemptId } });
    assert.equal(a.operatorUserId, SA.userId); assert.ok(a.startedAt && a.closedAt); assert.equal(a.nfcUid, A.units[0].uid);
    const again = await scan(S, qr(A, 1));
    assert.equal(again.result, "BLOCKED"); assert.deepEqual(again.reasons, ["ALREADY_RECONCILED"]);
    // La estación de programación (P3b) la trata como terminada.
    const qs = await st.openSession({ batchId: A.batchId, method: "WEB_NFC", deviceLabel: "QC", userAgent: null, actorUserId: SA.userId }, db);
    const q = await st.scanQr({ sessionId: qs.sessionId, qrText: qr(A, 1), requestId: rq(), actorUserId: SA.userId }, db);
    assert.deepEqual(q.reasons, ["ALREADY_APPROVED"]); assert.equal(await status(A, 1), "RECONCILED");
    await st.closeSession(qs.sessionId, SA.userId, db);
  });

  await t.test("tarjetas cruzadas: la tarjeta de otra unidad bloquea y retiene; reintento solo con autorización de un solo uso", async () => {
    const s = await flow(A, S, 2, { card: ac.cardQrText(cardCode(A, 3)) });
    assert.equal(s.result, "MISMATCH"); assert.deepEqual(s.reasons, ["CARD_OF_OTHER_UNIT:0003"]);
    assert.equal(await status(A, 2), "QC_APPROVED"); assert.equal(await status(A, 3), "QC_APPROVED");
    const held = await scan(S, qr(A, 2));
    assert.deepEqual(held.reasons, ["NEEDS_RECONCILE_GRANT"]);
    await assert.rejects(rc.grantReconcileRetry({ batchId: A.batchId, serial: 2, reason: "corto", actorUserId: SA.userId }, db), /motivo/);
    await assert.rejects(rc.grantReconcileRetry({ batchId: A.batchId, serial: 4, reason: "Unidad sin discrepancia previa", actorUserId: SA.userId }, db), /retenidas/);
    await rc.grantReconcileRetry({ batchId: A.batchId, serial: 2, reason: "Tarjetas separadas y revisadas físicamente", actorUserId: SA.userId }, db);
    const ok = await flow(A, S, 2);
    assert.equal(ok.result, "RECONCILED");
    const a = await db.productReconcileAttempt.findUniqueOrThrow({ where: { id: ok.attemptId } });
    assert.ok(a.grantId, "el intento consumió la autorización");
    await assert.rejects(rc.grantReconcileRetry({ batchId: A.batchId, serial: 2, reason: "Ya conciliada, no corresponde", actorUserId: SA.userId }, db), /retenidas/);
    // La tarjeta 3 sigue sirviendo para su propia unidad.
    assert.equal((await flow(A, S, 3)).result, "RECONCILED");
  });

  await t.test("tarjeta desconocida, de otro lote o de la chapita: discrepancia o aviso según el caso", async () => {
    // Tarjeta con el código privado CORRECTO pero derivada con otra clave: sin la clave no se fabrican tarjetas válidas.
    const otherKey = kit.createCardKey("LAB", "clave ajena").key;
    const unknown = await flow(A, S, 4, { card: ac.cardQrText(kit.deriveCardCode(otherKey, A.codes.get(A.units[3].code)!, A.units[3].code, 1)) });
    assert.deepEqual(unknown.reasons, ["CARD_UNKNOWN"]);
    await rc.grantReconcileRetry({ batchId: A.batchId, serial: 4, reason: "Tarjeta desconocida retirada del puesto", actorUserId: SA.userId }, db);
    const other = await flow(A, S, 4, { card: ac.cardQrText(cardCode(B, 1)) });
    assert.deepEqual(other.reasons, ["CARD_OF_OTHER_UNIT:otro lote"]);
    await rc.grantReconcileRetry({ batchId: A.batchId, serial: 4, reason: "Tarjeta de otro lote devuelta a su caja", actorUserId: SA.userId }, db);
    // Errores de manipulación: avisos sin cerrar el intento; al tercer fallo se cierra BLOCKED sin retener.
    let s = await scan(S, qr(A, 4));
    s = await rc.reconcileReadNfc({ ...ctx(S, s), reading: reading(A.units[3].uid, nfcUrl(A, 4)) }, db);
    s = await rc.reconcileScanCard({ ...ctx(S, s), cardText: qr(A, 4) }, db);
    assert.equal(s.result, null); assert.match(s.notices.join(), /QR de una chapita/);
    const priv = A.codes.get(A.units[3].code)!;
    s = await rc.reconcileScanCard({ ...ctx(S, s), cardText: priv }, db);
    assert.equal(s.result, null); assert.match(s.notices.join(), /PRIVADO/);
    s = await rc.reconcileScanCard({ ...ctx(S, s), cardText: ac.cardQrText(cardCode(A, 4)) }, db);
    assert.equal(s.result, "RECONCILED");
    // QR de la tarjeta en el paso 1.
    const first = await scan(S, ac.cardQrText(cardCode(A, 5)));
    assert.deepEqual(first.reasons, ["QR_IS_CARD"]);
  });

  await t.test("chip cruzado, desconocido, sin UID o con otro contenido: discrepancia registrada y unidad retenida", async () => {
    const cross = await flow(A, S, 5, { uid: A.units[5].uid });
    assert.deepEqual(cross.reasons, ["CHIP_OF_OTHER_UNIT:0006"]); assert.match(cross.messages[0], /0006/);
    const g = () => rc.grantReconcileRetry({ batchId: A.batchId, serial: 5, reason: "Revisión física del chip realizada", actorUserId: SA.userId }, db);
    await g(); assert.deepEqual((await flow(A, S, 5, { uid: "04:ff:ff:ff:ff:ff:01" })).reasons, ["CHIP_MISMATCH"]);
    await g(); assert.deepEqual((await flow(A, S, 5, { uid: "" })).reasons, ["UID_MISSING"]);
    await g(); assert.deepEqual((await flow(A, S, 5, { url: "https://example.com/otro" })).reasons, ["NFC_CONTENT_MISMATCH"]);
    await g(); assert.deepEqual((await flow(A, S, 5, { url: nfcUrl(A, 6) })).reasons, ["NFC_CONTENT_OTHER_IDENTITY"], "P3c.1: la URL de otra chapita se identifica como tal (sigue siendo discrepancia inmediata)");
    assert.equal(await status(A, 5), "QC_APPROVED");
    const evs = await db.productReconcileEvent.findMany({ where: { attempt: { unitId: A.units[4].id }, type: "NFC_READ" } });
    assert.ok(evs.every(e => !e.ok)); assert.equal(evs.length, 5);
    await g(); assert.equal((await flow(A, S, 5)).result, "RECONCILED");
  });

  await t.test("unidades no aprobadas, QR desconocido, de otro lote o del chip: bloqueo registrado sin cambios", async () => {
    assert.deepEqual((await scan(S, qr(A, 9))).reasons, ["NOT_QC_APPROVED"]);
    assert.deepEqual((await scan(S, qr(B, 1))).reasons, ["QR_OTHER_BATCH"]);
    assert.deepEqual((await scan(S, nfcUrl(A, 6))).reasons, ["QR_IS_NFC_URL"]);
    assert.deepEqual((await scan(S, "https://www.smartnfc.cl/pet/AAAAAAAAAAAAAAAAAAAAAAAAAAA?s=qr")).reasons.length, 1);
    assert.equal(await status(A, 9), "REGISTERED");
  });

  await t.test("reposición por DAÑO: exige motivo, destrucción comprobada y número correlativo; nunca dos tarjetas vigentes", async () => {
    // Unidad 6 (sin conciliar): reposición antes de conciliar → la tarjeta anterior queda anulada.
    await assert.rejects(importM(A, await manifest(A, [6], "REPLACEMENT", 2)), /motivo/);
    await assert.rejects(importM(A, await manifest(A, [6], "REPLACEMENT", 3), "Tarjeta dañada por humedad", true), /debe ser la tarjeta 2/);
    await assert.rejects(importM(A, await manifest(A, [6], "REPLACEMENT", 2), "Tarjeta dañada por humedad"), /destruida/, "sin constancia de destrucción no se repone");
    const r = await importM(A, await manifest(A, [6], "REPLACEMENT", 2), "Tarjeta dañada por humedad", true);
    assert.equal(r.unreconciled, false);
    const cards6 = await db.productActivationCard.findMany({ where: { unitId: A.units[5].id }, orderBy: { cardSeq: "asc" } });
    assert.deepEqual(cards6.map(c => [c.cardSeq, c.status, c.revokeKind]), [[1, "REVOKED", "DAMAGED"], [2, "ACTIVE", null]]);
    assert.ok(cards6[0].destructionConfirmedAt && cards6[0].destructionConfirmedByUserId === SA.userId && cards6[0].destructionWitness === "Testigo ficticio");
    await sqlFails(db.$executeRaw`UPDATE "ProductActivationCard" SET "status" = 'REVOKED', "revokedAt" = now(), "revokeKind" = 'DAMAGED' WHERE "id" = ${cards6[1].id}`, /revoke_kind|check constraint/i);
    const old = await flow(A, S, 6, { card: ac.cardQrText(cardCode(A, 6, 1)) });
    assert.deepEqual(old.reasons, ["CARD_REVOKED"]);
    await rc.grantReconcileRetry({ batchId: A.batchId, serial: 6, reason: "Tarjeta anulada retirada y destruida", actorUserId: SA.userId }, db);
    assert.equal((await flow(A, S, 6, { card: ac.cardQrText(cardCode(A, 6, 2)) })).result, "RECONCILED");
    // Unidad 1 (ya conciliada): la reposición la devuelve a aprobada y exige conciliar con la tarjeta nueva.
    const r1 = await importM(A, await manifest(A, [1], "REPLACEMENT", 2), "Tarjeta original rota durante el embalaje", true);
    assert.equal(r1.unreconciled, true); assert.equal(await status(A, 1), "QC_APPROVED");
    assert.equal((await db.productUnit.findUniqueOrThrow({ where: { id: A.units[0].id } })).reconcileAttemptId, null);
    assert.equal((await flow(A, S, 1, { card: ac.cardQrText(cardCode(A, 1, 2)) })).result, "RECONCILED");
    // La base impide dos tarjetas vigentes, saltos de numeración, reactivar o borrar.
    const imp = (await db.productActivationCardImport.findFirstOrThrow({ where: { batchId: A.batchId, kind: "INITIAL" } })).id;
    await sqlFails(db.productActivationCard.create({ data: { unitId: A.units[6].id, importId: imp, cardSeq: 2, reconcileSha256: "1".repeat(64) } }), /original lleva el número 1|correlativa|ACTIVE|única|unique/i);
    await sqlFails(db.$executeRaw`UPDATE "ProductActivationCard" SET "status" = 'ACTIVE', "revokedAt" = NULL, "revokedByUserId" = NULL, "revokeReason" = NULL, "revokeKind" = NULL, "destructionConfirmedAt" = NULL, "destructionConfirmedByUserId" = NULL, "destructionWitness" = NULL WHERE "id" = ${cards6[0].id}`, /anularse una vez/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductActivationCard" WHERE "id" = ${cards6[0].id}`, /no se eliminan/);
    await sqlFails(db.$executeRaw`UPDATE "ProductActivationCardImport" SET "reason" = 'x' WHERE "id" = ${imp}`, /no se modifican/);
    const replImp = (await db.productActivationCardImport.findFirstOrThrow({ where: { batchId: A.batchId, kind: "REPLACEMENT" } })).id;
    await sqlFails(db.productActivationCard.create({ data: { unitId: A.units[6].id, importId: replImp, cardSeq: 2, reconcileSha256: "2".repeat(64) } }),
      /ProductActivationCard_one_active_per_unit|Unique constraint/);
    const active = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM (SELECT "unitId" FROM "ProductActivationCard" WHERE "status" = 'ACTIVE' GROUP BY "unitId" HAVING count(*) > 1) x`;
    assert.equal(Number(active[0].n), 0);
  });

  await t.test("idempotencia y secuencia: misma clave → misma respuesta; otros parámetros → rechazo; acción antigua → rechazo", async () => {
    const s1 = await scan(S, qr(A, 7));
    const k = rq();
    const read = { ...ctx(S, s1), requestId: k, reading: reading(A.units[6].uid, nfcUrl(A, 7)) };
    const r1 = await rc.reconcileReadNfc(read, db);
    assert.deepEqual(await rc.reconcileReadNfc(read, db), r1, "reenvío con la misma clave");
    await assert.rejects(rc.reconcileReadNfc({ ...read, reading: reading("04:00:00:00:00:00:01", nfcUrl(A, 7)) }, db), /reutilizada/);
    await assert.rejects(rc.reconcileReadNfc({ ...read, requestId: rq() }, db), /antigua|cerrado|Paso/);
    const k2 = rq(); const card = { ...ctx(S, r1), requestId: k2, cardText: ac.cardQrText(cardCode(A, 7)) };
    const done = await rc.reconcileScanCard(card, db);
    assert.equal(done.result, "RECONCILED");
    assert.deepEqual(await rc.reconcileScanCard(card, db), done, "respuesta perdida: el reenvío devuelve la registrada");
    await assert.rejects(rc.reconcileScanCard({ ...card, cardText: ac.cardQrText(cardCode(A, 8)) }, db), /reutilizada/);
  });

  await t.test("concurrencia: dos dispositivos con la misma unidad → uno solo avanza", async () => {
    const S2 = await openS(A);
    const out = await Promise.allSettled([scan(S, qr(A, 8)), scan(S2, qr(A, 8))]);
    const opened = out.filter(o => o.status === "fulfilled" && !o.value.result);
    assert.equal(opened.length, 1, JSON.stringify(out.map(o => o.status === "fulfilled" ? o.value.reasons : String(o.reason))));
    const other = out.find(o => o !== opened[0])!;
    assert.ok(other.status === "rejected" && /otro dispositivo/.test(String(other.reason)));
    const s = (opened[0] as PromiseFulfilledResult<R>).value;
    const sid = (await db.productReconcileAttempt.findUniqueOrThrow({ where: { id: s.attemptId } })).sessionId;
    await rc.reconcileCancel(ctx(sid, s), db);
    await st.closeSession(S2, SA.userId, db);
  });

  await t.test("invariantes de la base: no se concilia por SQL sin evidencia; intentos cerrados y eventos inmutables", async () => {
    const u8 = A.units[7].id;
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'RECONCILED' WHERE "id" = ${u8}`, /RECONCILED exige/);
    const fake = await db.productReconcileAttempt.findFirstOrThrow({ where: { unitId: u8, result: "CANCELLED" } });
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'RECONCILED', "reconcileAttemptId" = ${fake.id} WHERE "id" = ${u8}`, /RECONCILED exige/);
    await sqlFails(db.$executeRaw`UPDATE "ProductReconcileAttempt" SET "result" = 'RECONCILED' WHERE "id" = ${fake.id}`, /cerrado es inmutable/);
    const done = await db.productReconcileAttempt.findFirstOrThrow({ where: { result: "RECONCILED", unitId: A.units[6].id } });
    await sqlFails(db.$executeRaw`UPDATE "ProductReconcileEvent" SET "ok" = false WHERE "attemptId" = ${done.id}`, /no se modifican/);
    await sqlFails(db.$executeRaw`DELETE FROM "ProductReconcileAttempt" WHERE "id" = ${done.id}`, /no se eliminan/);
    // Un intento abierto no puede saltarse la tarjeta: cerrar como RECONCILED sin evento CARD falla.
    let s = await scan(S, qr(A, 8));
    s = await rc.reconcileReadNfc({ ...ctx(S, s), reading: reading(A.units[7].uid, nfcUrl(A, 8)) }, db);
    const cid = (await db.productActivationCard.findFirstOrThrow({ where: { unitId: u8, status: "ACTIVE" } })).id;
    await sqlFails(db.$executeRaw`UPDATE "ProductReconcileAttempt" SET "result" = 'RECONCILED', "step" = 'CLOSED', "closedAt" = now(), "cardId" = ${cid}, "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`, /falta evidencia/);
    // Con la tarjeta de OTRA unidad tampoco.
    const c3 = (await db.productActivationCard.findFirstOrThrow({ where: { unitId: A.units[2].id, status: "ACTIVE" } })).id;
    await sqlFails(db.$executeRaw`UPDATE "ProductReconcileAttempt" SET "result" = 'RECONCILED', "step" = 'CLOSED', "closedAt" = now(), "cardId" = ${c3}, "seq" = "seq" + 1 WHERE "id" = ${s.attemptId}`, /falta evidencia/);
    assert.equal((await rc.reconcileScanCard({ ...ctx(S, s), cardText: ac.cardQrText(cardCode(A, 8)) }, db)).result, "RECONCILED");
    // RECONCILED → QC_APPROVED solo si la tarjeta ya no está vigente.
    await sqlFails(db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'QC_APPROVED', "reconcileAttemptId" = NULL WHERE "id" = ${u8}`, /reposición/);
    // Una autorización no se crea para una unidad conciliada (ni por SQL).
    await sqlFails(db.productReconcileGrant.create({ data: { unitId: u8, reason: "Intento de autorización indebido", grantedByUserId: SA.userId, expiresAt: new Date(Date.now() + 3_600_000) } }), /aprobadas y no conciliadas/);
  });

  await t.test("simulación: recorre el flujo sin cambiar unidades ni consumir autorizaciones; prohibida en producción", async () => {
    const before = await db.productUnit.findMany({ where: { batchId: B.batchId }, orderBy: { serial: "asc" } });
    const SS = await openS(B, "SIMULATED");
    const s = await flow(B, SS, 1);
    assert.equal(s.simulated, true); assert.equal(s.result, "RECONCILED");
    assert.equal(s.simExpectedUid, B.units[0].uid);
    const after = await db.productUnit.findMany({ where: { batchId: B.batchId }, orderBy: { serial: "asc" } });
    assert.deepEqual(after.map(u => [u.productionStatus, u.reconcileAttemptId]), before.map(u => [u.productionStatus, u.reconcileAttemptId]));
    const m = await flow(B, SS, 1, { card: ac.cardQrText(cardCode(A, 8)) });
    assert.equal(m.result, "MISMATCH");
    const RS = await openS(B); const real = await scan(RS, qr(B, 1));
    assert.equal(real.result, null, "una discrepancia simulada no retiene la unidad");
    await rc.reconcileCancel(ctx(RS, real), db); await st.closeSession(RS, SA.userId, db);
    process.env.VERCEL_ENV = "production";
    try { await assert.rejects(scan(SS, qr(B, 1)), /simulación no está disponible/); } finally { delete process.env.VERCEL_ENV; }
  });

  await t.test("vencimiento: un intento abierto vencido se cierra INTERRUMPIDO sin retener la unidad", async () => {
    const S3 = await openS(B);
    const s = await scan(S3, qr(B, 1));
    await db.$executeRaw`ALTER TABLE "ProductReconcileAttempt" DISABLE TRIGGER "ProductReconcileAttempt_guard"`;
    try { await db.$executeRaw`UPDATE "ProductReconcileAttempt" SET "expiresAt" = now() - interval '1 minute' WHERE "id" = ${s.attemptId}`; }
    finally { await db.$executeRaw`ALTER TABLE "ProductReconcileAttempt" ENABLE TRIGGER "ProductReconcileAttempt_guard"`; }
    await assert.rejects(rc.reconcileReadNfc({ ...ctx(S3, s), reading: reading(B.units[0].uid, nfcUrl(B, 1)) }, db), /venció/);
    const a = await db.productReconcileAttempt.findUniqueOrThrow({ where: { id: s.attemptId } });
    assert.equal(a.result, "INTERRUPTED");
    assert.equal((await flow(B, S3, 1)).result, "RECONCILED");
  });

  await t.test("permisos: solo Superadmin; entradas inválidas rechazadas", async () => {
    as(OWNER);
    assert.deepEqual(await actions.reconcileOverviewAction(A.batchId), { ok: false, error: "Permisos insuficientes." });
    assert.deepEqual(await actions.reconcileScanQrAction(S, qr(A, 10), rq()), { ok: false, error: "Permisos insuficientes." });
    as(null);
    assert.deepEqual(await actions.exportReconcileAction(A.batchId), { ok: false, error: "Permisos insuficientes." });
    as(SA);
    assert.equal((await actions.reconcileScanQrAction("x'; DROP", qr(A, 10), rq())).ok, false);
    assert.equal((await actions.importCardManifestAction(A.batchId, "{}", "zz", null)).ok, false);
    const ov = await actions.reconcileOverviewAction(A.batchId);
    assert.ok(ov.ok && ov.overview);
    as(null);
  });

  await t.test("tarjeta EXTRAVIADA: anulación, cuarentena (sin conciliar, sin reponer), liberación solo con recuperación y destrucción", async () => {
    assert.equal(await status(A, 5), "RECONCILED");
    await assert.rejects(rc.reportLostCard({ batchId: A.batchId, serial: 5, reason: "corto", actorUserId: SA.userId }, db), /motivo/);
    await assert.rejects(rc.reportLostCard({ batchId: A.batchId, serial: 99, reason: "Unidad que no existe en el lote", actorUserId: SA.userId }, db), /inexistente/);
    const lost = await rc.reportLostCard({ batchId: A.batchId, serial: 5, reason: "Tarjeta extraviada en el traslado a bodega", actorUserId: SA.userId }, db);
    assert.equal(lost.unreconciled, true); assert.equal(await status(A, 5), "QC_APPROVED");
    const c5 = await db.productActivationCard.findFirstOrThrow({ where: { unitId: A.units[4].id, cardSeq: 1 } });
    assert.deepEqual([c5.status, c5.revokeKind, c5.destructionConfirmedAt], ["REVOKED", "LOST", null]);
    await assert.rejects(rc.reportLostCard({ batchId: A.batchId, serial: 5, reason: "Segundo reporte del mismo extravío", actorUserId: SA.userId }, db), /tarjeta vigente/);
    // En cuarentena: no se concilia (ni con la tarjeta extraviada) y no se repone.
    const q1 = await scan(S, qr(A, 5));
    assert.equal(q1.result, "BLOCKED"); assert.deepEqual(q1.reasons, ["CARD_LOST_QUARANTINE"]);
    await assert.rejects(importM(A, await manifest(A, [5], "REPLACEMENT", 2), "Reposición por extravío en bodega", true), /cuarentena/);
    await sqlFails(db.productActivationCard.create({ data: { unitId: A.units[4].id, importId: (await db.productActivationCardImport.findFirstOrThrow({ where: { batchId: A.batchId, kind: "REPLACEMENT" } })).id, cardSeq: 2, reconcileSha256: "3".repeat(64) } }), /cuarentena/);
    // Liberación: solo con recuperación y destrucción; una sola vez; la cuarentena no se borra.
    await assert.rejects(rc.releaseCardQuarantine({ batchId: A.batchId, serial: 5, reason: "La tarjeta no apareció", recoveredAndDestroyed: false, actorUserId: SA.userId }, db), /recuperada y destruida/);
    const q = await db.productCardQuarantine.findFirstOrThrow({ where: { unitId: A.units[4].id } });
    await sqlFails(db.$executeRaw`DELETE FROM "ProductCardQuarantine" WHERE "id" = ${q.id}`, /no se eliminan/);
    await rc.releaseCardQuarantine({ batchId: A.batchId, serial: 5, reason: "Tarjeta encontrada en bodega y triturada", recoveredAndDestroyed: true, actorUserId: SA.userId }, db);
    await assert.rejects(rc.releaseCardQuarantine({ batchId: A.batchId, serial: 5, reason: "Tarjeta encontrada en bodega y triturada", recoveredAndDestroyed: true, actorUserId: SA.userId }, db), /no está en cuarentena/);
    await sqlFails(db.$executeRaw`UPDATE "ProductCardQuarantine" SET "releasedAt" = NULL, "releasedByUserId" = NULL, "releaseReason" = NULL WHERE "id" = ${q.id}`, /una vez/);
    // Tras liberar: reposición sin tarjeta vigente (no exige destrucción: ya consta en la liberación) y conciliación con la nueva.
    await importM(A, await manifest(A, [5], "REPLACEMENT", 2), "Reposición tras extravío resuelto");
    assert.deepEqual((await flow(A, S, 5, { card: ac.cardQrText(cardCode(A, 5, 1)) })).reasons, ["CARD_REVOKED"]);
    await rc.grantReconcileRetry({ batchId: A.batchId, serial: 5, reason: "Tarjeta anulada retirada del puesto", actorUserId: SA.userId }, db);
    assert.equal((await flow(A, S, 5, { card: ac.cardQrText(cardCode(A, 5, 2)) })).result, "RECONCILED");
    const ov = (await rc.getReconcileOverview(A.batchId, db))!;
    assert.deepEqual(ov.quarantined, []); assert.equal(ov.quarantines.length, 1); assert.equal(ov.cards.lost, 1);
    const actionsR = await actions.reportLostCardAction(A.batchId, 0, "Número inválido de prueba");
    assert.equal(actionsR.ok, false);
  });

  await t.test("P3c.1 lecturas NFC: error y lectura vacía se reintentan en el mismo intento; discrepancias reales bloquean al instante", async () => {
    const D = await lot(4, [1, 2, 3, 4]);
    await importM(D, await manifest(D, D.units.map(u => u.serial)));
    const SD = await openS(D);
    const uidOf = (s: number) => D.units[s - 1].uid;
    const read = (sid: string, x: R, uid: string, url?: string) => rc.reconcileReadNfc({ ...ctx(sid, x), reading: reading(uid, url) }, db);
    const card = (sid: string, x: R, s: number, from: L = D) => rc.reconcileScanCard({ ...ctx(sid, x), cardText: ac.cardQrText(cardCode(from, s)) }, db);
    const evs = async (id: string) => db.productReconcileEvent.findMany({ where: { attemptId: id, type: "NFC_READ" }, orderBy: { seq: "asc" } });
    const grant = (s: number) => rc.grantReconcileRetry({ batchId: D.batchId, serial: s, reason: "Reintento autorizado en prueba P3c.1", actorUserId: SA.userId }, db);

    // 1) Reproducción del hallazgo físico (unidad 0005 de un lote de laboratorio): tarjeta cruzada → autorización → lectura VACÍA
    //    del chip correcto → antes: discrepancia y retención; ahora: reintento dentro del mismo intento y autorización.
    let x = await scan(SD, `${D.origin}/pet/${D.units[0].code}?s=qr`);
    x = await read(SD, x, uidOf(1), `${D.origin}/pet/${D.units[0].code}?s=nfc`);
    assert.equal((await card(SD, x, 2)).result, "MISMATCH");
    const g = await grant(1);
    x = await scan(SD, `${D.origin}/pet/${D.units[0].code}?s=qr`);
    const withGrant = x.attemptId;
    x = await read(SD, x, uidOf(1));                                  // vacía
    assert.equal(x.result, null, JSON.stringify(x)); assert.equal(x.step, "IDENTIFIED");
    assert.deepEqual(x.notices, [rc.reconcileText("NFC_READ_EMPTY")]);
    x = await read(SD, x, uidOf(1), `${D.origin}/pet/${D.units[0].code}?s=nfc`);
    assert.equal(x.step, "NFC_VERIFIED"); assert.equal(x.attemptId, withGrant, "mismo intento");
    const done = await card(SD, x, 1);
    assert.equal(done.result, "RECONCILED", JSON.stringify(done));
    const att = await db.productReconcileAttempt.findUniqueOrThrow({ where: { id: withGrant } });
    assert.equal(att.grantId, g.grantId, "la misma autorización, consumida una sola vez");
    assert.equal(await db.productReconcileAttempt.count({ where: { grantId: att.grantId } }), 1);
    const e1 = await evs(withGrant);
    assert.deepEqual(e1.map(e => [e.ok, e.classification, e.recordCount, e.recordType]), [[false, "EMPTY_READ", 0, null], [true, "APPROVED_CHIP", 1, "url"]]);
    assert.equal(e1[0].uid, uidOf(1)); assert.equal(e1[0].contentSha256, null);
    assert.equal(e1[1].contentSha256, att.expectedUrl && require("node:crypto").createHash("sha256").update(att.expectedUrl).digest("hex"));

    // 2) Errores técnicos + vacías: tres lecturas fallidas en total; si la última es vacía → discrepancia real (retenida).
    x = await scan(SD, `${D.origin}/pet/${D.units[1].code}?s=qr`);
    x = await rc.reconcileReadNfc({ ...ctx(SD, x), reading: { ok: false, errorName: "NetworkError" } }, db);
    assert.equal(x.result, null); assert.deepEqual(x.notices, [rc.reconcileText("NFC_READ_FAILED")]);
    x = await read(SD, x, uidOf(2)); assert.equal(x.result, null);
    x = await read(SD, x, uidOf(2));
    assert.equal(x.result, "MISMATCH"); assert.deepEqual(x.reasons, ["NFC_EMPTY_REPEATED", "TOO_MANY_RETRIES"]);
    assert.deepEqual((await rc.getReconcileOverview(D.batchId, db))!.held, [2], "queda retenida");
    // Tres errores técnicos (sin lectura vacía final): bloqueo técnico; no agrega retención (la discrepancia anterior sigue reteniéndola).
    await grant(2);
    x = await scan(SD, `${D.origin}/pet/${D.units[1].code}?s=qr`);
    for (let i = 0; i < 3; i++) x = await rc.reconcileReadNfc({ ...ctx(SD, x), reading: { ok: false, errorName: "NetworkError" } }, db);
    assert.equal(x.result, "BLOCKED"); assert.deepEqual(x.reasons, ["NFC_READ_FAILED", "TOO_MANY_RETRIES"]);

    // 2b) Combinaciones mixtas: el límite cuenta errores y lecturas vacías juntos; el cierre lo decide la ÚLTIMA lectura
    //     y su mensaje no afirma más de lo observado (nunca «tres lecturas vacías» si hubo errores técnicos).
    const failedRead = (sid: string, y: R) => rc.reconcileReadNfc({ ...ctx(sid, y), reading: { ok: false, errorName: "NetworkError" } }, db);
    await grant(2);
    x = await scan(SD, `${D.origin}/pet/${D.units[1].code}?s=qr`);
    x = await failedRead(SD, x); x = await failedRead(SD, x);
    assert.equal(x.result, null);
    x = await read(SD, x, uidOf(2));                                   // error, error, vacía → discrepancia (retenida)
    assert.equal(x.result, "MISMATCH"); assert.deepEqual(x.reasons, ["NFC_EMPTY_REPEATED", "TOO_MANY_RETRIES"]);
    assert.doesNotMatch(x.messages.join(" "), /tres lecturas seguidas/i);
    assert.match(x.messages[0], /3 lecturas permitidas/);
    // Unidad 4 (sin retención previa): vacía, vacía, error → bloqueo técnico SIN retención.
    x = await scan(SD, `${D.origin}/pet/${D.units[3].code}?s=qr`);
    x = await read(SD, x, uidOf(4)); x = await read(SD, x, uidOf(4));
    assert.deepEqual(x.notices, [rc.reconcileText("NFC_READ_EMPTY")]);
    x = await failedRead(SD, x);
    assert.equal(x.result, "BLOCKED"); assert.deepEqual(x.reasons, ["NFC_READ_FAILED", "TOO_MANY_RETRIES"]);
    assert.ok(!(await rc.getReconcileOverview(D.batchId, db))!.held.includes(4), "un bloqueo técnico no retiene");
    assert.deepEqual((await evs(x.attemptId)).map(e => e.classification), ["EMPTY_READ", "EMPTY_READ", "READ_ERROR"]);
    // Se reintenta sin autorización y se concilia.
    x = await scan(SD, `${D.origin}/pet/${D.units[3].code}?s=qr`);
    x = await read(SD, x, uidOf(4), `${D.origin}/pet/${D.units[3].code}?s=nfc`);
    assert.equal((await card(SD, x, 4)).result, "RECONCILED");
    // Unidad 2 (retenida): un bloqueo técnico con autorización NO levanta la retención; hace falta otra autorización.
    await grant(2);
    x = await scan(SD, `${D.origin}/pet/${D.units[1].code}?s=qr`);
    for (let i = 0; i < 3; i++) x = await failedRead(SD, x);
    assert.equal(x.result, "BLOCKED");
    assert.ok((await rc.getReconcileOverview(D.batchId, db))!.held.includes(2), "la retención se mantiene");
    assert.deepEqual((await scan(SD, `${D.origin}/pet/${D.units[1].code}?s=qr`)).reasons, ["NEEDS_RECONCILE_GRANT"]);

    // 3) Discrepancias reales: bloqueo inmediato (sin reintento), aunque queden reintentos disponibles.
    const cases: [string, string, string | undefined, string][] = [
      ["otra identidad SmartNFC", uidOf(3), `${D.origin}/pet/${D.units[3].code}?s=nfc`, "NFC_CONTENT_OTHER_IDENTITY"],
      ["contenido ajeno", uidOf(3), "https://example.com/otro", "NFC_CONTENT_MISMATCH"],
      ["URL de esta chapita con ?s=qr", uidOf(3), `${D.origin}/pet/${D.units[2].code}?s=qr`, "NFC_CONTENT_MISMATCH"],
      ["UID de otra unidad, chip vacío", uidOf(4), undefined, "CHIP_OF_OTHER_UNIT:0004"],
      ["UID desconocido, chip vacío", "04:00:00:00:00:00:77", undefined, "CHIP_MISMATCH"],
      ["sin UID, chip vacío", "", undefined, "UID_MISSING"],
    ];
    for (const [name, uid, url, reason] of cases) {
      if ((await rc.getReconcileOverview(D.batchId, db))!.held.includes(3)) await grant(3);
      x = await scan(SD, `${D.origin}/pet/${D.units[2].code}?s=qr`);
      x = await read(SD, x, uid, url);
      assert.equal(x.result, "MISMATCH", name); assert.deepEqual(x.reasons, [reason], name);
      const [ev] = await evs(x.attemptId);
      assert.equal(ev.classification, "MISMATCH", name);
      assert.equal(ev.recordCount, url ? 1 : 0, name);
      if (url) assert.equal(ev.contentSha256, require("node:crypto").createHash("sha256").update(url).digest("hex"), name);
    }
    // Dos registros (URL correcta + otro): contenido no exacto → discrepancia inmediata.
    await grant(3);
    x = await scan(SD, `${D.origin}/pet/${D.units[2].code}?s=qr`);
    x = await rc.reconcileReadNfc({ ...ctx(SD, x), reading: { ok: true, uid: uidOf(3), records: [{ recordType: "url", data: `${D.origin}/pet/${D.units[2].code}?s=nfc` }, { recordType: "text", data: "x" }] } }, db);
    assert.deepEqual(x.reasons, ["NFC_CONTENT_MISMATCH"]);
    // Recuperación correcta de la unidad 3 tras todas las discrepancias.
    await grant(3);
    x = await scan(SD, `${D.origin}/pet/${D.units[2].code}?s=qr`);
    x = await read(SD, x, uidOf(3), `${D.origin}/pet/${D.units[2].code}?s=nfc`);
    assert.equal((await card(SD, x, 3)).result, "RECONCILED");
    await st.closeSession(SD, SA.userId, db);
  });

  await t.test("activación Pet: la cuarentena por extravío la bloquea (mensaje neutral), también en simultáneo; las legítimas siguen", async () => {
    // Lote C aparte (sus chapitas se activan; el lote A conserva la comprobación de chapitas intactas).
    const C = await lot(8, [1, 2, 3, 4, 5, 6, 7, 8]);
    await importM(C, await manifest(C, C.units.map(u => u.serial)));
    const pet = { name: "Kira", species: "Perro", breed: "Mestiza", age: "1 año" };
    let n = 0;
    const tutor = async () => mk(`tutor${++n}`, "COMPANY_OWNER", "PERSONAL");
    const codes = (s: number) => ({ publicCode: C.units[s - 1].code, activationCode: C.codes.get(C.units[s - 1].code)! });
    const claim = async (s: number) => repo.claimTag(await tutor(), { ...codes(s), newPet: pet }, db).then(() => "OK", (e: Error) => e.message);
    const tagStatus = async (s: number) => (await db.petTag.findUniqueOrThrow({ where: { publicCode: C.units[s - 1].code } })).status;
    const lost = (s: number) => rc.reportLostCard({ batchId: C.batchId, serial: s, reason: "Tarjeta extraviada (prueba de activación)", actorUserId: SA.userId }, db);

    // Legítima: sin cuarentena, la activación funciona igual que antes.
    assert.equal(await repo.checkClaimableCodes(codes(1), db), true);
    assert.equal(await claim(1), "OK"); assert.equal(await tagStatus(1), "ACTIVE");

    // En cuarentena: comprobación previa y activación rechazadas con el mismo mensaje que un código inválido.
    await lost(2);
    assert.equal(await repo.checkClaimableCodes(codes(2), db), false);
    assert.equal(await claim(2), "Código de chapita inválido.");
    assert.equal(await repo.claimTag(await tutor(), { publicCode: codes(2).publicCode, activationCode: "ABCDEFGHJKMNPQRS", newPet: pet }, db).then(() => "OK", (e: Error) => e.message),
      "Código de chapita inválido.", "indistinguible de un código privado erróneo");
    assert.equal(await tagStatus(2), "UNASSIGNED");
    // La reposición de chapita (otra vía de activación) también se bloquea.
    const owner1 = await db.petTag.findUniqueOrThrow({ where: { publicCode: codes(1).publicCode }, select: { id: true, companyId: true, pet: { select: { ownerUserId: true } } } });
    const actor1 = { userId: owner1.pet!.ownerUserId, companyId: owner1.companyId! };
    await assert.rejects(repo.replaceTag(actor1, owner1.id, codes(2), db), /Código de chapita inválido/);
    // Liberada la cuarentena (tarjeta recuperada y destruida, sin sospecha de exposición), el código vuelve a activar.
    await rc.releaseCardQuarantine({ batchId: C.batchId, serial: 2, reason: "Tarjeta recuperada intacta y triturada", recoveredAndDestroyed: true, actorUserId: SA.userId }, db);
    assert.equal(await claim(2), "OK");

    // Simultaneidad determinista: un reporte de extravío en curso (bloqueo exclusivo de la unidad, aún sin confirmar)
    // hace ESPERAR a la activación, que al reanudarse ve la cuarentena y se rechaza.
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    let locked!: () => void; const hasLock = new Promise<void>(r => { locked = r; });
    const u3 = C.units[2].id;
    const reporter = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${u3} FOR UPDATE`;
      const card = await tx.productActivationCard.findFirstOrThrow({ where: { unitId: u3, status: "ACTIVE" } });
      await tx.productActivationCard.update({ where: { id: card.id }, data: { status: "REVOKED", revokedAt: new Date(), revokedByUserId: SA.userId, revokeReason: "Extravío simultáneo de prueba", revokeKind: "LOST" } });
      await tx.productCardQuarantine.create({ data: { unitId: u3, cardId: card.id, reason: "Extravío simultáneo de prueba", createdByUserId: SA.userId } });
      locked(); await gate;
    }, { timeout: 60_000 });
    await hasLock;
    let settled = false;
    const pending = claim(3).then(r => { settled = true; return r; });
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(settled, false, "la activación espera al reporte de extravío");
    release(); await reporter;
    assert.equal(await pending, "Código de chapita inválido.");
    assert.equal(await tagStatus(3), "UNASSIGNED");

    // Carreras reales (5 unidades, ambas operaciones a la vez): nunca una activación con código de una tarjeta que ya
    // estaba en cuarentena. O gana la activación (y el reporte lo registra como chapita ya activada) o gana la cuarentena.
    const results = await Promise.all([4, 5, 6, 7, 8].map(async s => {
      const [c, l] = await Promise.all([claim(s), lost(s)]);
      return { s, c, already: l.tagAlreadyActivated, tag: await tagStatus(s) };
    }));
    for (const r of results) {
      assert.ok(r.c === "OK" || r.c === "Código de chapita inválido.", JSON.stringify(r));
      assert.equal(r.c === "OK", r.already, `unidad ${r.s}: activación y cuarentena coherentes ${JSON.stringify(r)}`);
      assert.equal(r.tag, r.c === "OK" ? "ACTIVE" : "UNASSIGNED");
    }
  });

  await t.test("historial, indicadores y ausencia de secretos (base, auditoría, CSV); chapitas Pet intactas", async () => {
    const ov = (await rc.getReconcileOverview(A.batchId, db))!;
    assert.equal(ov.counts.reconciled, 8); assert.equal(ov.counts.notApproved, 2); assert.equal(ov.cards.revoked, 3); assert.equal(ov.cards.active, 10);
    assert.deepEqual([ov.cards.damaged, ov.cards.lost], [2, 1]);
    assert.ok(ov.metrics.mismatches >= 9); assert.deepEqual(ov.held, []);
    const csv = (await rc.exportReconcileCsv(A.batchId, db)).csv;
    assert.match(csv, /HARDWARE REAL/); assert.match(csv, /CARD_OF_OTHER_UNIT:0003/); assert.match(csv, /inicio_chile/);
    const dump = (await db.$queryRaw<{ t: string }[]>`
      SELECT coalesce(string_agg(x::text, '|'), '') AS t FROM (
        SELECT row_to_json(a)::text AS x FROM "ProductReconcileAttempt" a UNION ALL SELECT row_to_json(e)::text FROM "ProductReconcileEvent" e
        UNION ALL SELECT row_to_json(c)::text FROM "ProductActivationCard" c UNION ALL SELECT row_to_json(i)::text FROM "ProductActivationCardImport" i
        UNION ALL SELECT row_to_json(g)::text FROM "ProductReconcileGrant" g UNION ALL SELECT row_to_json(q)::text FROM "ProductCardQuarantine" q
        UNION ALL SELECT row_to_json(l)::text FROM "AdminAuditLog" l) s`)[0].t;
    assert.ok(secrets.length > 20);
    assert.ok(!dump.includes(KEY.key.toString("hex")) && !csv.includes(KEY.key.toString("hex")), "la clave de tarjetas no llega a la base ni al CSV");
    for (const sec of new Set(secrets)) {
      assert.ok(!dump.includes(sec), "ningún código privado ni de conciliación en la base");
      assert.ok(!csv.includes(sec), "ninguno en el CSV");
    }
    assert.equal(await tagHash(), tags0, "las chapitas Pet (y sus códigos) no cambian");
  });

  await db.$disconnect();
});
