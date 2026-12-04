import { selectDisposableDatabase } from "./helpers/test-database";
// B2.2 · Conservación y anonimización en PostgreSQL DESECHABLE (loopback, nombre con "b2_disposable").
// Sin B2_TEST_DATABASE_URL la suite se omite. Solo datos ficticios propios (etiqueta QA-RET-…); nunca toca las demás filas.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { COMMERCIAL_CONSENT_VERSION } from "../../content/legal/commercial-requests";

const URL_DB = process.env.B2_TEST_DATABASE_URL;
const SKIP = !URL_DB;
if (URL_DB) selectDisposableDatabase(URL_DB, { requireNameIncludes: "b2_disposable" });

type R = typeof import("../../lib/commercial-requests/retention-store");
let R: R, svc: typeof import("../../lib/commercial-requests/service"), S: typeof import("../../lib/commercial-requests/prisma-store");
let rules: typeof import("../../lib/commercial-requests/rules"), prisma: import("@prisma/client").PrismaClient;
let admin = "", collaborator = "";
const TAG = `QA-RET-${Date.now()}`;
// Fecha de evaluación fija: las filas reales de revisión (creadas en 2026-12) siguen dentro del plazo.
const NOW = new Date("2027-02-28T12:00:00.000Z");
const ids: Record<string, string> = {};
const folios: Record<string, string> = {};

before(async () => {
  if (SKIP) return;
  R = await import("../../lib/commercial-requests/retention-store");
  svc = await import("../../lib/commercial-requests/service");
  S = await import("../../lib/commercial-requests/prisma-store");
  rules = await import("../../lib/commercial-requests/rules");
  ({ prisma } = await import("../../lib/prisma"));
  const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("select current_database() db");
  assert.equal(db, "smartnfc_b2_disposable_20261203", "destino verificado");
  const company = await prisma.company.create({ data: { name: `Empresa ficticia ${TAG}` } });
  const mk = (email: string, role: "SUPERADMIN" | "COLLABORATOR") => prisma.user.create({ data: { email, name: `Usuario ficticio ${role}`, role, companyId: company.id } }).then(u => u.id);
  admin = await mk(`ret.admin.${Date.now()}@ficticio.invalid`, "SUPERADMIN");
  collaborator = await mk(`ret.colab.${Date.now()}@ficticio.invalid`, "COLLABORATOR");
  delete process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED;
});
after(async () => { if (!SKIP) await prisma.$disconnect(); });

async function make(key: string, createdAt: string, extra: (id: string) => Promise<void> = async () => {}) {
  const v = rules.validateCommercialRequest({
    line: "EMPRESAS", type: "QUOTE", product: "EMPRESAS_TEAM_10", contactName: `Contacto ficticio ${TAG} ${key}`, organization: `Organización ficticia ${TAG}`,
    email: `${key.toLowerCase()}.${Date.now()}@ficticio.invalid`, phone: "+56900000000", location: "Ciudad ficticia", quantity: 8,
    answers: { nota: `Respuesta ficticia ${TAG}` }, origin: "/empresas", idempotencyKey: randomUUID(), consent: true, consentVersion: COMMERCIAL_CONSENT_VERSION,
  });
  assert.ok(v.ok);
  const { folio } = await svc.createCommercialRequest(S.prismaCommercialRequestStore, v.value);
  const row = await prisma.commercialRequest.update({ where: { folio }, data: { createdAt: new Date(createdAt) }, select: { id: true } });
  ids[key] = row.id; folios[key] = folio;
  await extra(row.id);
  await prisma.commercialRequestEvent.create({ data: { requestId: row.id, kind: "NOTE", actorUserId: admin, note: `Observación ficticia ${TAG}` } });
}

const snapshot = () => prisma.commercialRequest.findMany({ where: { id: { in: Object.values(ids) } }, orderBy: { id: "asc" }, include: { events: { orderBy: { id: "asc" } } } });

test("escenarios ficticios de conservación", { skip: SKIP }, async () => {
  await make("LIMITE", "2026-08-31T12:00:00.000Z");                 // vence exactamente el 2027-02-28 12:00
  await make("LIMITE_MAS_1MS", "2026-08-31T12:00:00.001Z");          // aún dentro del plazo
  await make("DENTRO", "2026-10-01T00:00:00.000Z");
  await make("FUERA", "2026-06-15T00:00:00.000Z");
  await make("ARCHIVADA", "2026-07-01T00:00:00.000Z", id => svc.changeRequestStatus(S.prismaCommercialRequestStore, admin, id, "ARCHIVED"));
  await make("GANADA", "2026-05-01T00:00:00.000Z", id => svc.changeRequestStatus(S.prismaCommercialRequestStore, admin, id, "WON"));
  await make("EXCEPCION", "2026-05-01T00:00:00.000Z", id => R.setRetentionHold(admin, id, "Controversia ficticia de QA en curso"));
  await make("GESTION", "2026-06-01T00:00:00.000Z", id => R.recordCommercialActivity(admin, id, "Llamada ficticia de seguimiento con cotización", new Date("2026-09-10T00:00:00.000Z")));
  await make("CONTACTADA", "2026-06-01T00:00:00.000Z", id => svc.changeRequestStatus(S.prismaCommercialRequestStore, admin, id, "CONTACTED"));
  // Asignar, observar y pasar a «En revisión» NO amplían el plazo.
  await make("SIN_GESTION", "2026-07-20T00:00:00.000Z", async id => {
    await svc.assignRequest(S.prismaCommercialRequestStore, admin, id, admin);
    await svc.addInternalNote(S.prismaCommercialRequestStore, admin, id, "Observación ficticia sin gestión");
    await svc.changeRequestStatus(S.prismaCommercialRequestStore, admin, id, "IN_REVIEW");
  });
  const r = await prisma.commercialRequest.findUnique({ where: { id: ids.SIN_GESTION }, select: { lastCommercialActivityAt: true, updatedAt: true } });
  assert.equal(r?.lastCommercialActivityAt, null, "updatedAt cambió pero no cuenta como gestión");
  const c = await prisma.commercialRequest.findUnique({ where: { id: ids.CONTACTADA }, select: { lastCommercialActivityAt: true } });
  assert.equal(c?.lastCommercialActivityAt, null, "B2.3: un cambio de estado por sí solo no amplía el plazo");
});

test("DRY RUN identifica solo las vencidas y no modifica nada", { skip: SKIP }, async () => {
  const before = JSON.stringify(await snapshot());
  const audits = await prisma.adminAuditLog.count();
  const plan = await R.planCommercialRetention(NOW);
  const mine = new Set(Object.values(ids));
  assert.ok(plan.expired.every(e => mine.has(e.id)), "solo filas ficticias de esta prueba están vencidas");
  assert.deepEqual(plan.expired.map(e => e.id).sort(), [ids.LIMITE, ids.FUERA, ids.ARCHIVADA, ids.SIN_GESTION, ids.CONTACTADA].sort());
  assert.ok(plan.counts.won >= 1 && plan.counts.hold >= 1);
  assert.equal(JSON.stringify(await snapshot()), before);
  assert.equal(await prisma.adminAuditLog.count(), audits);
});

test("la ejecución exige interruptor, confirmación y SUPERADMIN", { skip: SKIP }, async () => {
  await assert.rejects(R.executeCommercialRetention({ actorUserId: admin, confirm: "ANONIMIZAR", now: NOW }), /deshabilitada/);
  process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED = "1";
  try {
    await assert.rejects(R.executeCommercialRetention({ actorUserId: admin, confirm: "si", now: NOW }), /ANONIMIZAR/);
    await assert.rejects(R.executeCommercialRetention({ actorUserId: collaborator, confirm: "ANONIMIZAR", now: NOW }), /SuperAdmin/);
    await assert.rejects(R.recordCommercialActivity(collaborator, ids.DENTRO, "Intento ficticio no autorizado"), /SuperAdmin/);
    await assert.rejects(R.setRetentionHold(collaborator, ids.DENTRO, "Intento ficticio no autorizado"), /SuperAdmin/);
  } finally { delete process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED; }
});

test("EJECUCIÓN anonimiza efectivamente, audita sin datos personales y es repetible", { skip: SKIP }, async () => {
  const keepBefore = JSON.stringify(await prisma.commercialRequest.findMany({ where: { id: { in: [ids.DENTRO, ids.LIMITE_MAS_1MS, ids.GANADA, ids.EXCEPCION, ids.GESTION] } }, orderBy: { id: "asc" } }));
  process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED = "1";
  try {
    const run = await R.executeCommercialRetention({ actorUserId: admin, confirm: "ANONIMIZAR", now: NOW });
    assert.equal(run.anonymized, 5);
    const expiredKeys = ["LIMITE", "FUERA", "ARCHIVADA", "SIN_GESTION", "CONTACTADA"];
    for (const k of expiredKeys) {
      const row = await prisma.commercialRequest.findUniqueOrThrow({ where: { id: ids[k] }, include: { events: true } });
      assert.ok(row.anonymizedAt);
      assert.equal(row.email, null); assert.equal(row.phone, null); assert.equal(row.organization, null); assert.equal(row.location, null);
      assert.deepEqual(row.answers, {}); assert.equal(row.assignedToUserId, null);
      assert.match(row.folio, /^ANON-/); assert.match(row.fingerprint, /^anon:/); assert.match(row.idempotencyKey, /^anon:/);
      const audits = await prisma.adminAuditLog.findMany({ where: { entityId: ids[k] } });
      const blob = JSON.stringify({ row, audits });
      assert.ok(!blob.includes(TAG), `${k}: sin datos personales residuales`);
      assert.ok(!blob.includes(folios[k]), `${k}: el folio original no queda en historial ni auditoría`);
      assert.ok(row.events.every(e => e.note === null));
      assert.ok(row.events.some(e => e.kind === "ANONYMIZED"));
      if (k === "ARCHIVADA") assert.equal(row.status, "ARCHIVED", "se conservan estado y fechas para estadística");
    }
    const runLog = await prisma.adminAuditLog.findFirstOrThrow({ where: { action: "COMMERCIAL_RETENTION_RUN", entityId: run.runId } });
    assert.equal(JSON.parse(runLog.metadata!).anonymized, 5);
    assert.ok(!runLog.metadata!.includes(TAG) && !runLog.metadata!.includes("@"));
    const keepAfter = JSON.stringify(await prisma.commercialRequest.findMany({ where: { id: { in: [ids.DENTRO, ids.LIMITE_MAS_1MS, ids.GANADA, ids.EXCEPCION, ids.GESTION] } }, orderBy: { id: "asc" } }));
    assert.equal(keepAfter, keepBefore, "dentro del plazo, ganadas, excepciones y gestionadas intactas");

    const afterFirst = JSON.stringify(await snapshot());
    const again = await R.executeCommercialRetention({ actorUserId: admin, confirm: "ANONIMIZAR", now: NOW });
    assert.equal(again.anonymized, 0);
    assert.equal(JSON.stringify(await snapshot()), afterFirst, "repetir no cambia nada");
    await assert.rejects(R.recordCommercialActivity(admin, ids.FUERA, "Gestión ficticia posterior"), /anonimizada/);

    // Levantar la excepción la deja sujeta a la regla general.
    await R.setRetentionHold(admin, ids.EXCEPCION, null);
    const third = await R.executeCommercialRetention({ actorUserId: admin, confirm: "ANONIMIZAR", now: NOW });
    assert.equal(third.anonymized, 1);
  } finally { delete process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED; }
});
