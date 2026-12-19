import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · E1.1 — retiro seguro de un lote Pet completo: vista previa sin cambios, confirmación exacta (referencia
// y cantidad), todo o nada, idempotencia, anulación de códigos privados, conservación de identidades públicas e
// historial, auditoría y carreras con activaciones. Datos 100 % ficticios.
// Suite Core (lotes comerciales ficticios; la suite Pet exige que su base no tenga ninguno). Solo PostgreSQL desechable en loopback cuyo nombre incluya "disposable"; se verifica también la conexión EFECTIVA.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.1: retiro seguro de un lote completo", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const sa = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Retiro ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `retiro-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const tutor = async (n: string) => mk(`tutor-${n}`, "COMPANY_OWNER", "PERSONAL");
  // Lote COMERCIAL ficticio (solo se generan en "producción": se simula el entorno únicamente durante la creación).
  const commercial = async (quantity: number) => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    try { return await repo.createTagBatchWithId({ label: `Retiro ${sfx} ${randomUUID().slice(0, 4)}`, quantity, kind: "COMMERCIAL", createdByUserId: SA.userId }, db); }
    finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
  };
  const refOf = async (batchId: string) => { const b = await db.petTagBatch.findUniqueOrThrow({ where: { id: batchId } }); return inv.batchRef(b.id, b.createdAt, b.kind); };
  const snapshot = async (batchId: string) => (await db.$queryRaw<{ h: string }[]>`
    SELECT md5(coalesce(string_agg(concat_ws(',', t.id, t."publicCode", t.status, t."activationCodeHash", t."petId", t."updatedAt"), '|' ORDER BY t.id), '')) AS h
    FROM "PetTag" t WHERE t."batchId" = ${batchId}`)[0].h;
  const allTagsSnapshot = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t`)[0].h;
  const audits = (where: { action: string; entityId?: string }) => db.adminAuditLog.count({ where });
  const err = (r: { ok: boolean }) => { assert.equal(r.ok, false, JSON.stringify(r).slice(0, 300)); return (r as unknown as { error: string }).error; };

  // Lote comercial independiente con una chapita ACTIVA (como en producción): debe quedar intacto en todo momento.
  const other = await commercial(2);
  await repo.claimTag(await tutor("otro"), { ...other.codes[0], newPet: { name: "Intacta", species: "Perro" } }, db);
  const otherBefore = await snapshot(other.batchId);

  await t.test("permisos: solo SUPERADMIN ve la vista previa y retira", async () => {
    const b = await commercial(3);
    for (const who of [null, OWNER]) {
      as(who);
      assert.equal(err(await sa.previewBatchRetireAction(b.batchId)), "Permisos insuficientes.");
      assert.equal(err(await sa.retireBatchAction({ batchId: b.batchId, confirmRef: await refOf(b.batchId), confirmCount: 3, reason: "motivo suficiente" })), "Permisos insuficientes.");
    }
    as(SA);
    assert.equal(err(await sa.previewBatchRetireAction("x'; DROP")), "Solicitud inválida.");
    assert.equal(err(await sa.previewBatchRetireAction("noexiste")), "Lote no encontrado.");
  });

  // Lote principal de 100 unidades.
  const A = await commercial(100);
  const refA = await refOf(A.batchId);

  await t.test("vista previa: identifica el lote, cuenta por estado y no modifica nada", async () => {
    as(SA);
    const before = await allTagsSnapshot();
    const p = await sa.previewBatchRetireAction(A.batchId);
    assert.ok(p.ok);
    const c = (p as Extract<typeof p, { ok: true }>).check;
    assert.equal(c.ref, refA); assert.match(c.ref, /^PET-COM-\d{8}-[A-Z0-9]{6}$/);
    assert.equal(c.total, 100); assert.equal(c.toRetire, 100); assert.equal(c.byStatus.UNASSIGNED, 100);
    assert.deepEqual(c.blockers, []); assert.equal(c.alreadyRetired, false); assert.equal(c.inCore, false); assert.equal(c.pendingSignups, 0);
    assert.equal(await allTagsSnapshot(), before, "la vista previa no cambia ninguna chapita");
  });

  await t.test("confirmación: referencia, cantidad y motivo exactos; si no, no cambia nada", async () => {
    as(SA);
    const before = await snapshot(A.batchId);
    const cases: [string, Parameters<typeof sa.retireBatchAction>[0], RegExp][] = [
      ["otra referencia", { batchId: A.batchId, confirmRef: await refOf(other.batchId), confirmCount: 100, reason: "Lote anulado" }, /referencia escrita no coincide/],
      ["referencia vacía", { batchId: A.batchId, confirmRef: "", confirmCount: 100, reason: "Lote anulado" }, /referencia escrita no coincide/],
      ["cantidad menor", { batchId: A.batchId, confirmRef: refA, confirmCount: 99, reason: "Lote anulado" }, /tiene 100 chapitas/],
      ["cantidad mayor", { batchId: A.batchId, confirmRef: refA, confirmCount: 101, reason: "Lote anulado" }, /tiene 100 chapitas/],
      ["cantidad no numérica", { batchId: A.batchId, confirmRef: refA, confirmCount: Number("x"), reason: "Lote anulado" }, /tiene 100 chapitas/],
      ["sin motivo", { batchId: A.batchId, confirmRef: refA, confirmCount: 100, reason: "  " }, /motivo/],
    ];
    for (const [name, input, re] of cases) assert.match(err(await sa.retireBatchAction(input)), re, name);
    assert.equal(await snapshot(A.batchId), before);
    assert.equal(await audits({ action: "PET_BATCH_RETIRE", entityId: A.batchId }), 0);
  });

  await t.test("bloqueos: una chapita activada o un registro en curso abortan el retiro COMPLETO", async () => {
    as(SA);
    const B = await commercial(5);
    const refB = await refOf(B.batchId);
    await repo.claimTag(await tutor("b"), { ...B.codes[2], newPet: { name: "Activada", species: "Gato" } }, db);
    const before = await snapshot(B.batchId);
    const p = await inv.previewBatchRetirement(B.batchId, db);
    assert.equal(p.byStatus.ACTIVE, 1); assert.equal(p.blockers.length, 1); assert.match(p.blockers[0], /activadas o están en uso/);
    assert.match(err(await sa.retireBatchAction({ batchId: B.batchId, confirmRef: refB, confirmCount: 5, reason: "Intento con una activa" })), /No se retiró ninguna chapita/);
    assert.equal(await snapshot(B.batchId), before, "ninguna de las 4 sin asignar se retiró");

    const C = await commercial(3);
    const refC = await refOf(C.batchId);
    await db.petSignupRequest.create({ data: { email: `reg-${sfx}@example.test`, name: "Registro en curso", publicCode: C.codes[0].publicCode,
      activationCodeHash: "h".repeat(64), petDraft: {}, termsVersion: "t", privacyVersion: "p", acceptedAt: new Date(),
      tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } });
    const beforeC = await snapshot(C.batchId);
    assert.match(err(await sa.retireBatchAction({ batchId: C.batchId, confirmRef: refC, confirmCount: 3, reason: "Intento con registro" })), /registro\(s\) de cliente en curso/);
    assert.equal(await snapshot(C.batchId), beforeC);
  });

  await t.test("retiro: 100 RETIRED, códigos privados anulados, identidades públicas e historial conservados, auditoría", async () => {
    as(SA);
    const ids = (await db.petTag.findMany({ where: { batchId: A.batchId }, select: { id: true, publicCode: true }, orderBy: { id: "asc" } }));
    const t0 = performance.now();
    const r = await sa.retireBatchAction({ batchId: A.batchId, confirmRef: refA.toLowerCase(), confirmCount: 100, reason: "Lote creado antes de SmartNFC Core; nunca distribuido" });
    console.log(`[medición] retiro de 100 chapitas: ${(performance.now() - t0).toFixed(0)} ms`);
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual((r as Extract<typeof r, { ok: true }>).result, { ref: refA, total: 100, retired: 100, alreadyRetired: false });
    const after = await db.petTag.findMany({ where: { batchId: A.batchId }, orderBy: { id: "asc" } });
    assert.equal(after.length, 100, "no se elimina ninguna fila");
    assert.deepEqual(after.map(x => [x.id, x.publicCode]), ids.map(x => [x.id, x.publicCode]), "identidades públicas intactas");
    for (const x of after) { assert.equal(x.status, "RETIRED"); assert.equal(x.activationCodeHash, null); assert.equal(x.petId, null); assert.equal(x.companyId, null); }
    assert.ok(await db.petTagBatch.findUnique({ where: { id: A.batchId } }), "el lote se conserva");
    assert.equal(await audits({ action: "PET_BATCH_RETIRE", entityId: A.batchId }), 1);
    assert.equal(await db.adminAuditLog.count({ where: { action: "PET_BATCH_RETIRE_TAG", entityId: { in: ids.map(x => x.id) } } }), 100);
    const log = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PET_BATCH_RETIRE", entityId: A.batchId } });
    assert.equal(log.actorUserId, SA.userId);
    assert.deepEqual(JSON.parse(log.metadata!), { ref: refA, kind: "COMMERCIAL", label: (await db.petTagBatch.findUniqueOrThrow({ where: { id: A.batchId } })).label,
      total: 100, retired: 100, previouslyRetired: 0, reason: "Lote creado antes de SmartNFC Core; nunca distribuido" });
    // La auditoría nunca contiene códigos privados.
    const allMeta = (await db.adminAuditLog.findMany({ where: { OR: [{ entityId: A.batchId }, { entityId: { in: ids.map(x => x.id) } }] } })).map(l => l.metadata ?? "").join("|");
    for (const c of A.codes) assert.ok(!allMeta.includes(c.activationCode), "sin códigos privados en la auditoría");
    // La actividad de Superadmin muestra el resumen del lote, no 100 entradas.
    const activity = await inv.listPetAudit(db);
    assert.ok(activity.some(a => a.action === "PET_BATCH_RETIRE" && /100 retiradas/.test(a.detail)));
    assert.ok(!activity.some(a => a.action === "PET_BATCH_RETIRE_TAG"));
  });

  await t.test("después del retiro: los códigos privados no activan, la página pública es neutra y no hay reasignación", async () => {
    const buyer = await tutor("a");
    for (const c of A.codes.slice(0, 5)) {
      await assert.rejects(repo.claimTag(buyer, { ...c, newPet: { name: "No", species: "Perro" } }, db), /Código de chapita inválido/);
      assert.equal(await repo.checkClaimableCodes(c, db), false);
      assert.deepEqual(await repo.getPublicProfile(c.publicCode, db), { state: "inactive" });
    }
    assert.equal(await db.pet.count({ where: { companyId: buyer.companyId } }), 0);
    assert.equal(await db.petTag.count({ where: { batchId: A.batchId, status: { not: "RETIRED" } } }), 0);
  });

  await t.test("idempotente: repetir el retiro no cambia nada ni duplica la auditoría", async () => {
    as(SA);
    const before = await snapshot(A.batchId);
    const r = await sa.retireBatchAction({ batchId: A.batchId, confirmRef: refA, confirmCount: 100, reason: "Repetición" });
    assert.ok(r.ok);
    assert.deepEqual((r as Extract<typeof r, { ok: true }>).result, { ref: refA, total: 100, retired: 0, alreadyRetired: true });
    assert.equal(await snapshot(A.batchId), before);
    assert.equal(await audits({ action: "PET_BATCH_RETIRE", entityId: A.batchId }), 1);
    assert.equal((await inv.previewBatchRetirement(A.batchId, db)).alreadyRetired, true);
  });

  await t.test("lote parcialmente retirado: sin autorización expresa adicional no se modifica; con ella retira las restantes", async () => {
    as(SA);
    const D = await commercial(4);
    const refD = await refOf(D.batchId);
    const tags = await db.petTag.findMany({ where: { batchId: D.batchId }, orderBy: { id: "asc" } });
    await inv.retireUnassignedTag(tags[0].id, SA.userId, "Defecto de fabricación", db);
    const p = await inv.previewBatchRetirement(D.batchId, db);
    assert.equal(p.partial, true); assert.equal(p.toRetire, 3); assert.equal(p.byStatus.RETIRED, 1); assert.deepEqual(p.blockers, []);
    const before = await snapshot(D.batchId);
    assert.match(err(await sa.retireBatchAction({ batchId: D.batchId, confirmRef: refD, confirmCount: 4, reason: "Retiro del resto" })), /ya tiene 1 chapita\(s\) retirada\(s\): confirma expresamente/);
    assert.match(err(await sa.retireBatchAction({ batchId: D.batchId, confirmRef: refD, confirmCount: 4, reason: "Retiro del resto", confirmPartial: "true" as unknown as boolean })), /confirma expresamente/, "solo true booleano autoriza");
    assert.equal(await snapshot(D.batchId), before, "sin la autorización expresa no cambia nada");
    assert.equal(await audits({ action: "PET_BATCH_RETIRE", entityId: D.batchId }), 0);
    const r = await sa.retireBatchAction({ batchId: D.batchId, confirmRef: refD, confirmCount: 4, reason: "Retiro del resto", confirmPartial: true });
    assert.deepEqual((r as Extract<typeof r, { ok: true }>).result.retired, 3);
    assert.equal(JSON.parse((await db.adminAuditLog.findFirstOrThrow({ where: { action: "PET_BATCH_RETIRE", entityId: D.batchId } })).metadata!).previouslyRetired, 1);
  });

  await t.test("cantidades inconsistentes: la cantidad declarada distinta de las chapitas registradas bloquea el retiro", async () => {
    as(SA);
    const G = await commercial(5);
    const refG = await refOf(G.batchId);
    await db.$executeRaw`UPDATE "PetTagBatch" SET quantity = 6 WHERE id = ${G.batchId}`;   // inconsistencia provocada (solo en la base desechable)
    const before = await snapshot(G.batchId);
    const p = await inv.previewBatchRetirement(G.batchId, db);
    assert.match(p.blockers.join(" "), /cantidad declarada del lote \(6\) no coincide con sus chapitas registradas \(5\)/);
    for (const n of [5, 6]) assert.match(err(await sa.retireBatchAction({ batchId: G.batchId, confirmRef: refG, confirmCount: n, reason: "Lote inconsistente" })), /No se retiró ninguna/);
    assert.equal(await snapshot(G.batchId), before);
  });

  await t.test("activación concurrente DETERMINISTA: la que llega primero gana; nunca un retiro indebido", async () => {
    as(SA);
    const waiting = async () => (await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].n;
    const until = async (n: number) => { for (let i = 0; i < 200; i++) { if (await waiting() >= n) return; await new Promise(r => setTimeout(r, 25)); } throw new Error(`no llegó a ${n} en espera`); };
    for (const first of ["claim", "retire"] as const) {
      const H = await commercial(4);
      const refH = await refOf(H.batchId);
      const target = H.codes[1];
      const tag = await db.petTag.findUniqueOrThrow({ where: { publicCode: target.publicCode } });
      let release!: () => void; const gate = new Promise<void>(r => { release = r; });
      // Transacción H: retiene el bloqueo de la chapita que se intentará activar.
      const holder = db.$transaction(async tx => { await tx.$queryRaw`SELECT id FROM "PetTag" WHERE id = ${tag.id} FOR UPDATE`; await gate; }, { timeout: 30_000 });
      await new Promise(r => setTimeout(r, 100));
      const buyer = await tutor(`det-${first}`);
      const doClaim = () => repo.claimTag(buyer, { ...target, newPet: { name: `Det ${first}`, species: "Gato" } }, db).then(() => "ok", (e: Error) => e.message);
      const doRetire = () => inv.retireBatch({ batchId: H.batchId, confirmRef: refH, confirmCount: 4, reason: "Retiro concurrente", actorUserId: SA.userId }, db).then(() => "ok", (e: Error) => e.message);
      const a = first === "claim" ? doClaim() : doRetire(); await until(1);
      const b = first === "claim" ? doRetire() : doClaim(); await until(2);
      release(); await holder;
      const [ra, rb] = await Promise.all([a, b]);
      const [claimR, retireR] = first === "claim" ? [ra, rb] : [rb, ra];
      const by = Object.fromEntries((await db.petTag.groupBy({ by: ["status"], where: { batchId: H.batchId }, _count: { _all: true } })).map(s => [s.status, s._count._all]));
      if (first === "claim") {
        assert.equal(claimR, "ok"); assert.match(retireR, /No se retiró ninguna/);
        assert.deepEqual(by, { ACTIVE: 1, UNASSIGNED: 3 }, "la activación se conserva y nada se retira");
        assert.equal(await audits({ action: "PET_BATCH_RETIRE", entityId: H.batchId }), 0);
      } else {
        assert.equal(retireR, "ok"); assert.match(claimR, /Código de chapita inválido/);
        assert.deepEqual(by, { RETIRED: 4 });
      }
    }
  });

  await t.test("lote registrado en Core: no se retira desde Mascotas", async () => {
    as(SA);
    const E = await commercial(3);
    const { csv } = await inv.exportBatchPublic(E.batchId, db);
    const parsed = pm.parsePetPublicCsv(csv); assert.ok(parsed.ok);
    const m = await pm.createManifest(parsed.value);
    await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    const before = await snapshot(E.batchId);
    const p = await inv.previewBatchRetirement(E.batchId, db);
    assert.equal(p.inCore, true); assert.match(p.blockers.join(" "), /registrado en SmartNFC Core/);
    assert.match(err(await sa.retireBatchAction({ batchId: E.batchId, confirmRef: await refOf(E.batchId), confirmCount: 3, reason: "Intento en Core" })), /No se retiró ninguna/);
    assert.equal(await snapshot(E.batchId), before);
  });

  await t.test("carreras: activación simultánea con el retiro → todo o nada, nunca un estado mezclado", async () => {
    as(SA);
    let claimsWon = 0, retiresWon = 0;
    for (let i = 0; i < 6; i++) {
      const F = await commercial(6);
      const refF = await refOf(F.batchId);
      const buyer = await tutor(`race${i}`);
      const claim = repo.claimTag(buyer, { ...F.codes[i % 6], newPet: { name: `Carrera ${i}`, species: "Perro" } }, db).then(() => "claim", () => "claim-failed");
      const retire = inv.retireBatch({ batchId: F.batchId, confirmRef: refF, confirmCount: 6, reason: "Carrera de prueba", actorUserId: SA.userId }, db).then(() => "retire", (e: Error) => `retire-failed:${e.message}`);
      const [c, r] = i % 2 ? await Promise.all([claim, retire]) : (await Promise.all([retire, claim])).reverse();
      const st = await db.petTag.groupBy({ by: ["status"], where: { batchId: F.batchId }, _count: { _all: true } });
      const by = Object.fromEntries(st.map(s => [s.status, s._count._all]));
      if (c === "claim") {
        claimsWon++;
        assert.match(String(r), /retire-failed:.*No se retiró ninguna/, `iteración ${i}`);
        assert.deepEqual(by, { ACTIVE: 1, UNASSIGNED: 5 }, `iteración ${i}`);
      } else {
        retiresWon++;
        assert.equal(r, "retire", `iteración ${i}`);
        assert.deepEqual(by, { RETIRED: 6 }, `iteración ${i}`);
      }
    }
    console.log(`[carreras] activación primero: ${claimsWon}, retiro primero: ${retiresWon}`);
  });

  await t.test("el otro lote comercial con una chapita activa queda intacto", async () => {
    assert.equal(await snapshot(other.batchId), otherBefore);
    assert.equal(await db.petTag.count({ where: { batchId: other.batchId, status: "ACTIVE" } }), 1);
  });
});
