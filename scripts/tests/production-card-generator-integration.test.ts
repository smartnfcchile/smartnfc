import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · E1.3 — compatibilidad del generador gráfico de tarjetas con SmartNFC sobre PostgreSQL DESECHABLE:
// lote real del asistente E1.2 (100 unidades) → archivo privado + manifiesto de fabricación → tarjetas generadas por la
// herramienta → importación P3c → conciliación chapita + chip + tarjeta; reposición por daño y por extravío con las
// reglas existentes; ninguna tarjeta vigente duplicada. Clave de LABORATORIO solo en memoria. Datos 100 % ficticios.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.3: tarjetas del generador gráfico importadas y conciliadas en SmartNFC", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const st = require("../../lib/production/station") as typeof import("../../lib/production/station");
  const rc = require("../../lib/production/reconcile") as typeof import("../../lib/production/reconcile");
  const ac = require("../../lib/production/activation-card") as typeof import("../../lib/production/activation-card");
  const gen = require("../../lib/production/card-generation") as typeof import("../../lib/production/card-generation");
  const { createCardKey } = require("../../lib/production/card-kit") as typeof import("../../lib/production/card-kit");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const c = await db.company.create({ data: { name: `E1.3 ${sfx}`, accountKind: null } });
  const SA = (await db.user.create({ data: { companyId: c.id, email: `e13-${sfx}@example.test`, role: "SUPERADMIN" } })).id;
  const sku = (code: string) => db.productSku.create({ data: { sku: `E13-${code}-${sfx}`.toUpperCase(), name: `Modelo ${code}`, line: "PET", specStatus: "CONFIRMED", active: true, attributes: {} } });
  const PM = await sku("PM"), PH = await sku("PH");
  const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
  let created: Awaited<ReturnType<typeof nb.createCommercialBatch>>;
  try { created = await nb.createCommercialBatch({ line: "PET", label: `Lote E1.3 ${sfx}`, notes: null, lines: [{ skuId: PM.id, quantity: 60 }, { skuId: PH.id, quantity: 40 }], requestKey: randomUUID(), actorUserId: SA }, db); }
  finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
  assert.equal(created.status, "created");
  if (created.status !== "created") return;
  const privateCsvText = created.privateFile.csv;
  const man = await core.regenerateManifest(created.batchId, db);
  assert.equal(man.matches, true);
  const KEY = createCardKey("LAB", "integración E1.3"); // clave de LABORATORIO, solo en memoria
  process.env.CORE_ALLOW_LAB_CARD_KEYS = "1";
  const importM = (g: Awaited<ReturnType<typeof gen.generateCards>>, reason: string | null = null, destroyed = false) =>
    rc.importCardManifest({ batchId: created.batchId, manifestText: g.cardManifest.text, approvedSha256: g.cardManifest.sha256, actorUserId: SA, reason,
      destructionConfirmed: destroyed, destructionWitness: destroyed ? "Testigo ficticio" : null }, db);
  const generate = (mode: import("../../lib/production/card-generation").GenerationMode) =>
    gen.generateCards({ keyText: KEY.fileText, privateCsvText, manifestText: man.text, mode, confirmedPrivateFileSha256: created.privateFile.sha256 });

  await t.test("huella del archivo privado en la ficha: oculta hasta confirmar la recepción; luego es la que acepta el generador", async () => {
    assert.equal((await nb.getBatchCreation(created.batchId, db))!.privateFileSha256, null);
    await nb.confirmPrivateFile({ batchId: created.batchId, fileSha256: created.privateFile.sha256, actorUserId: SA }, db);
    const v = (await nb.getBatchCreation(created.batchId, db))!;
    assert.equal(v.delivered, true); assert.equal(v.privateFileSha256, created.privateFile.sha256);
    // Un código alterado en el CSV: estructura válida, pero la huella de SmartNFC lo rechaza.
    const L = privateCsvText.split("\r\n"), i = L.findIndex(l => l.startsWith(created.ref)), x = L[i].split(",");
    x[3] = x[3].slice(0, -1) + (x[3].endsWith("A") ? "B" : "A"); L[i] = x.join(",");
    const r = await gen.inspectInputs({ keyText: KEY.fileText, privateCsvText: L.join("\r\n"), manifestText: man.text, mode: { kind: "INITIAL", firstGenerationConfirmed: true }, confirmedPrivateFileSha256: v.privateFileSha256! });
    assert.equal(r.ok, false); if (!r.ok) assert.match(r.errors.join(" "), /no es el original registrado en SmartNFC/);
  });

  const initial = await generate({ kind: "INITIAL", firstGenerationConfirmed: true });

  await t.test("importación del manifiesto público generado: 100 tarjetas vigentes con las mismas huellas", async () => {
    const r = await importM(initial);
    assert.equal(r.created, 100); assert.equal(r.kind, "INITIAL");
    const cards = await db.productActivationCard.findMany({ where: { unit: { batchId: created.batchId } }, select: { cardSeq: true, status: true, reconcileSha256: true, unit: { select: { serial: true } } } });
    assert.equal(cards.length, 100); assert.ok(cards.every(x => x.cardSeq === 1 && x.status === "ACTIVE"));
    const bySerial = new Map(initial.cardManifest.value.cards.map(x => [x.serial, x.reconcileSha256]));
    for (const x of cards) assert.equal(x.reconcileSha256, bySerial.get(x.unit.serial));
    const imp = await db.productActivationCardImport.findFirstOrThrow({ where: { batchId: created.batchId } });
    assert.deepEqual([imp.derivationVersion, imp.keyId, imp.keyPurpose], [2, KEY.key.keyId, "LAB"]);
    // Generar de nuevo y reimportar no crea tarjetas vigentes duplicadas.
    const again = await generate({ kind: "INITIAL", firstGenerationConfirmed: true });
    await assert.rejects(importM(again), /ya tiene tarjeta/);
    assert.equal(await db.productActivationCard.count({ where: { unit: { batchId: created.batchId }, status: "ACTIVE" } }), 100);
  });

  // Recepción y control de calidad (P3b) de las unidades 1–5 para poder conciliar.
  const units = await db.productUnit.findMany({ where: { batchId: created.batchId }, orderBy: { serial: "asc" }, select: { id: true, serial: true, petTag: { select: { publicCode: true } } } });
  const origin = (await db.productionBatch.findUniqueOrThrow({ where: { id: created.batchId } })).manifestOrigin;
  await st.recordReception({ batchId: created.batchId, receivedQuantity: 100, notes: null, actorUserId: SA }, db);
  const uid = (s: number) => `04:e1:3${s}:${sfx.slice(0, 2)}:${sfx.slice(2, 4)}:${sfx.slice(4, 6)}:aa`;
  const reading = (u: string, url?: string) => ({ ok: true as const, uid: u, records: url ? [{ recordType: "url", data: url }] : [] });
  const qc = (await st.openSession({ batchId: created.batchId, method: "WEB_NFC", deviceLabel: "QC", userAgent: null, actorUserId: SA }, db)).sessionId;
  for (const s of [1, 2, 3, 4, 5]) {
    const code = units[s - 1].petTag!.publicCode;
    const cx = (x: { attemptId: string; seq: number }) => ({ sessionId: qc, attemptId: x.attemptId, requestId: randomUUID(), seq: x.seq, actorUserId: SA });
    let x = await st.scanQr({ sessionId: qc, qrText: `${origin}/pet/${code}?s=qr`, requestId: randomUUID(), actorUserId: SA }, db);
    x = await st.submitPreRead({ ...cx(x), reading: reading(uid(s)) }, db);
    x = await st.authorizeWrite(cx(x), db);
    x = await st.reportWrite({ ...cx(x), ok: true, errorName: "" }, db);
    x = await st.confirmRemoval(cx(x), db);
    x = await st.submitPostRead({ ...cx(x), reading: reading(uid(s), `${origin}/pet/${code}?s=nfc`) }, db);
    assert.equal(x.result, "APPROVED");
  }
  await st.closeSession(qc, SA, db);
  const sid = (await st.openSession({ batchId: created.batchId, method: "WEB_NFC", deviceLabel: "Conciliación", userAgent: null, actorUserId: SA }, db)).sessionId;
  type R = import("../../lib/production/reconcile").ReconcileResponse;
  const flow = async (s: number, cardText: string) => {
    const code = units[s - 1].petTag!.publicCode;
    const cx = (r: R) => ({ sessionId: sid, attemptId: r.attemptId, requestId: randomUUID(), seq: r.seq, actorUserId: SA });
    let r = await rc.reconcileScanQr({ sessionId: sid, qrText: `${origin}/pet/${code}?s=qr`, requestId: randomUUID(), actorUserId: SA }, db);
    if (r.result) return r;
    r = await rc.reconcileReadNfc({ ...cx(r), reading: reading(uid(s), `${origin}/pet/${code}?s=nfc`) }, db);
    if (r.result) return r;
    return rc.reconcileScanCard({ ...cx(r), cardText }, db);
  };
  const qrOf = (g: Awaited<ReturnType<typeof gen.generateCards>>, s: number) => ac.cardQrText(g.printCards.find(p => p.serial === s)!.cardCode);

  await t.test("conciliación P3c con el QR impreso por la herramienta: correcta; tarjeta cruzada bloquea", async () => {
    const ok = await flow(1, qrOf(initial, 1));
    assert.equal(ok.result, "RECONCILED", JSON.stringify(ok));
    const crossed = await flow(2, qrOf(initial, 3));
    assert.notEqual(crossed.result, "RECONCILED");
    assert.equal((await db.productUnit.findUniqueOrThrow({ where: { id: units[1].id } })).productionStatus === "RECONCILED", false);
  });

  await t.test("reposición por DAÑO generada por la herramienta: anula la anterior, la nueva concilia, la anterior no", async () => {
    await assert.rejects(importM(await generate({ kind: "REPLACEMENT", serial: 3, cardSeq: 3, reason: "DAMAGED", damagedDestroyed: true }), "Tarjeta mojada e ilegible", true), /debe ser la tarjeta 2/);
    const g = await generate({ kind: "REPLACEMENT", serial: 3, cardSeq: 2, reason: "DAMAGED", damagedDestroyed: true });
    const r = await importM(g, "Tarjeta mojada e ilegible", true);
    assert.equal(r.kind, "REPLACEMENT");
    const cards = await db.productActivationCard.findMany({ where: { unitId: units[2].id }, orderBy: { cardSeq: "asc" } });
    assert.deepEqual(cards.map(x => [x.cardSeq, x.status, x.revokeKind]), [[1, "REVOKED", "DAMAGED"], [2, "ACTIVE", null]]);
    assert.notEqual((await flow(3, qrOf(initial, 3))).result, "RECONCILED", "la tarjeta anulada no concilia");
    await rc.grantReconcileRetry({ batchId: created.batchId, serial: 3, reason: "Reintento tras discrepancia de prueba", actorUserId: SA }, db);
    const ok = await flow(3, qrOf(g, 3));
    assert.equal(ok.result, "RECONCILED", JSON.stringify(ok));
  });

  await t.test("reposición por EXTRAVÍO: bloqueada en cuarentena; tras liberarla, la tarjeta generada se importa y concilia", async () => {
    await rc.reportLostCard({ batchId: created.batchId, serial: 4, reason: "Tarjeta extraviada en bodega ficticia", actorUserId: SA }, db);
    const g = await generate({ kind: "REPLACEMENT", serial: 4, cardSeq: 2, reason: "LOST", quarantineReleased: true });
    await assert.rejects(importM(g, "Reposición por extravío ficticio", true), /cuarentena/);
    await rc.releaseCardQuarantine({ batchId: created.batchId, serial: 4, reason: "Tarjeta recuperada y destruida (ficticio)", recoveredAndDestroyed: true, actorUserId: SA }, db);
    await importM(g, "Reposición por extravío ficticio", true);
    assert.equal(await db.productActivationCard.count({ where: { unitId: units[3].id, status: "ACTIVE" } }), 1);
    const ok = await flow(4, qrOf(g, 4));
    assert.equal(ok.result, "RECONCILED", JSON.stringify(ok));
    // Ninguna unidad del lote tiene más de una tarjeta vigente.
    const dup = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM (SELECT "unitId" FROM "ProductActivationCard" WHERE "status" = 'ACTIVE' GROUP BY "unitId" HAVING count(*) > 1) d`;
    assert.equal(Number(dup[0].n), 0);
  });

  await t.test("ningún código privado ni de conciliación queda en la base ni en la auditoría", async () => {
    const secrets = [...initial.printCards.flatMap(p => [p.activationCode, p.cardCode])];
    const audit = (await db.adminAuditLog.findMany({ where: { entityId: created.batchId } })).map(a => JSON.stringify(a)).join("\n");
    const cards = (await db.productActivationCard.findMany({ where: { unit: { batchId: created.batchId } } })).map(x => JSON.stringify(x)).join("\n");
    for (const s of secrets) { assert.ok(!audit.includes(s)); assert.ok(!cards.includes(s)); }
  });
});
