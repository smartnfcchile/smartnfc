import { selectDisposableDatabase } from "./helpers/test-database";
// B2.1 · Persistencia real de solicitudes comerciales en PostgreSQL DESECHABLE (loopback, nombre con "b2_disposable").
// Sin B2_TEST_DATABASE_URL la suite se omite. Nunca Neon ni bases existentes. Todos los datos son ficticios.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { COMMERCIAL_CONSENT_VERSION } from "../../content/legal/commercial-requests";

const URL_DB = process.env.B2_TEST_DATABASE_URL;
const SKIP = !URL_DB;
if (URL_DB) selectDisposableDatabase(URL_DB, { requireNameIncludes: "b2_disposable" });

type Store = typeof import("../../lib/commercial-requests/prisma-store");
type Svc = typeof import("../../lib/commercial-requests/service");
type Rules = typeof import("../../lib/commercial-requests/rules");
let S: Store, svc: Svc, rules: Rules, prisma: import("@prisma/client").PrismaClient;
let admin = "", admin2 = "", collaborator = "", companyId = "";
const TAG = `QA-FICTICIO-${Date.now()}`;

before(async () => {
  if (SKIP) return;
  S = await import("../../lib/commercial-requests/prisma-store");
  svc = await import("../../lib/commercial-requests/service");
  rules = await import("../../lib/commercial-requests/rules");
  ({ prisma } = await import("../../lib/prisma"));
  const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("select current_database() db");
  assert.match(db, /b2_disposable/, "conectado a la base desechable");
  const company = await prisma.company.create({ data: { name: `Empresa ficticia ${TAG}` } });
  companyId = company.id;
  const mk = (email: string, role: "SUPERADMIN" | "COLLABORATOR") => prisma.user.create({ data: { email, name: `Usuario ficticio ${role}`, role, companyId } }).then(u => u.id);
  admin = await mk(`admin.${TAG}@ficticio.invalid`.toLowerCase(), "SUPERADMIN");
  admin2 = await mk(`admin2.${TAG}@ficticio.invalid`.toLowerCase(), "SUPERADMIN");
  collaborator = await mk(`colab.${TAG}@ficticio.invalid`.toLowerCase(), "COLLABORATOR");
});
after(async () => { if (!SKIP) await prisma.$disconnect(); });

const input = (over: Record<string, unknown> = {}) => {
  const v = rules.validateCommercialRequest({
    line: "EMPRESAS", type: "QUOTE", product: "EMPRESAS_TEAM_10", contactName: `Contacto ficticio ${TAG}`, organization: "Organización ficticia SpA",
    email: "contacto@ficticio.invalid", phone: "+56900000000", location: "Ciudad ficticia", quantity: 8, answers: { nota: "Dato ficticio de QA" },
    origin: "/empresas", idempotencyKey: randomUUID(), consent: true, consentVersion: COMMERCIAL_CONSENT_VERSION, ...over,
  });
  assert.ok(v.ok, JSON.stringify(!v.ok && v.errors)); return v.value;
};

test("persistencia: cinco líneas con folio único, evento de creación y sin datos de clientes", { skip: SKIP }, async () => {
  const leadsBefore = await prisma.lead.count();
  const lines = [
    { line: "PERSONAS", type: "PURCHASE", product: "CARD", organization: null, origin: "/personas" },
    { line: "MASCOTAS", type: "PURCHASE", product: "PET_TAG", organization: null, origin: "/mascotas" },
    { line: "LOCALES", type: "DEMO", product: "LOCAL_PRO", origin: "/local" },
    { line: "EMPRESAS", type: "QUOTE", product: "EMPRESAS_TEAM_25" },
    { line: "SOLUCIONES", type: "QUOTE", product: "SOL_UV", origin: "/soluciones-nfc" },
  ];
  const folios: string[] = [];
  for (const l of lines) {
    const r = await svc.createCommercialRequest(S.prismaCommercialRequestStore, input(l));
    assert.equal(r.duplicate, false); folios.push(r.folio);
  }
  assert.equal(new Set(folios).size, 5);
  const rows = await prisma.commercialRequest.findMany({ where: { folio: { in: folios } }, include: { events: true } });
  assert.equal(rows.length, 5);
  for (const r of rows) { assert.equal(r.status, "NEW"); assert.deepEqual(r.events.map(e => [e.kind, e.toStatus]), [["CREATED", "NEW"]]); }
  assert.deepEqual(new Set(rows.map(r => r.line)), new Set(["PERSONAS", "MASCOTAS", "LOCALES", "EMPRESAS", "SOLUCIONES"]));
  assert.equal(await prisma.lead.count(), leadsBefore, "el CRM Lead de clientes no se toca");
});

test("concurrencia real: dobles clics y pestañas simultáneas no duplican", { skip: SKIP }, async () => {
  const same = input({ line: "SOLUCIONES", type: "QUOTE", product: "SOL_EXTINTORES", origin: "/soluciones-nfc" });
  const a = await Promise.all(Array.from({ length: 12 }, () => svc.createCommercialRequest(S.prismaCommercialRequestStore, same)));
  assert.equal(new Set(a.map(x => x.folio)).size, 1, "misma clave: un folio");
  assert.equal(a.filter(x => !x.duplicate).length, 1);
  const content = input({ line: "SOLUCIONES", type: "QUOTE", product: "SOL_TURISMO", origin: "/soluciones-nfc" });
  const b = await Promise.all(Array.from({ length: 12 }, () => svc.createCommercialRequest(S.prismaCommercialRequestStore, { ...content, idempotencyKey: randomUUID() })));
  assert.equal(new Set(b.map(x => x.folio)).size, 1, "mismo contenido con claves distintas: un folio (bloqueo por huella)");
  assert.equal(await prisma.commercialRequest.count({ where: { product: { in: ["SOL_EXTINTORES", "SOL_TURISMO"] }, contactName: { contains: TAG } } }), 2);
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => svc.createCommercialRequest(S.prismaCommercialRequestStore, input({ quantity: 100 + i }))));
  assert.equal(new Set(many.map(x => x.folio)).size, 20, "20 solicitudes distintas simultáneas: 20 folios únicos");
});

test("estados, responsable, observaciones, historial y auditoría (sin datos personales)", { skip: SKIP }, async () => {
  const { folio } = await svc.createCommercialRequest(S.prismaCommercialRequestStore, input({ quantity: 7 }));
  const { id } = await prisma.commercialRequest.findUniqueOrThrow({ where: { folio } });
  const st = S.prismaCommercialRequestStore;
  await svc.changeRequestStatus(st, admin, id, "IN_REVIEW", "Revisión inicial (ficticio)");
  await svc.changeRequestStatus(st, admin, id, "QUOTE_SENT");
  await assert.rejects(svc.assignRequest(st, admin, id, collaborator), /no autorizado/, "solo SUPERADMIN activo");
  await svc.assignRequest(st, admin, id, admin2);
  await svc.addInternalNote(st, admin2, id, "Llamar al contacto ficticio");
  await svc.changeRequestStatus(st, admin2, id, "WON");
  const d = await S.getCommercialRequestDetail(id);
  assert.equal(d!.status, "WON"); assert.equal(d!.assignedToUserId, admin2);
  assert.deepEqual(d!.events.map(e => [e.kind, e.fromStatus, e.toStatus, e.actorUserId]), [
    ["CREATED", null, "NEW", null], ["STATUS_CHANGE", "NEW", "IN_REVIEW", admin], ["STATUS_CHANGE", "IN_REVIEW", "QUOTE_SENT", admin],
    ["ASSIGNMENT", null, null, admin], ["NOTE", null, null, admin2], ["STATUS_CHANGE", "QUOTE_SENT", "WON", admin2],
  ]);
  const audit = await prisma.adminAuditLog.findMany({ where: { entityType: "CommercialRequest", entityId: id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(audit.map(a => a.action), ["COMMERCIAL_REQUEST_STATUS", "COMMERCIAL_REQUEST_STATUS", "COMMERCIAL_REQUEST_ASSIGN", "COMMERCIAL_REQUEST_NOTE", "COMMERCIAL_REQUEST_STATUS"]);
  assert.doesNotMatch(JSON.stringify(audit), /ficticio\.invalid|\+569|Contacto ficticio|Llamar/, "la auditoría no guarda datos personales ni notas");
  assert.ok(audit.every(a => a.companyId === null), "sin vínculo con empresas clientes");
});

test("integridad: un cambio concurrente o fallido no deja historial ni auditoría a medias", { skip: SKIP }, async () => {
  const { folio } = await svc.createCommercialRequest(S.prismaCommercialRequestStore, input({ quantity: 6 }));
  const { id } = await prisma.commercialRequest.findUniqueOrThrow({ where: { folio } });
  const st = S.prismaCommercialRequestStore;
  const results = await Promise.allSettled([st.changeStatus(id, "NEW", "CONTACTED", admin, null), st.changeStatus(id, "NEW", "LOST", admin2, null)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1, "solo uno de dos cambios simultáneos gana");
  assert.ok(results.some(r => r.status === "rejected" && r.reason instanceof svc.StaleStatusError));
  assert.equal(await prisma.commercialRequestEvent.count({ where: { requestId: id, kind: "STATUS_CHANGE" } }), 1);
  assert.equal(await prisma.adminAuditLog.count({ where: { entityId: id } }), 1, "el perdedor no deja auditoría");
  await assert.rejects(st.assign("no-existe", admin2, admin));
  assert.equal(await prisma.commercialRequestEvent.count({ where: { requestId: "no-existe" } }), 0);
});

test("filtros e indicadores de la bandeja", { skip: SKIP }, async () => {
  const sol = await S.listCommercialRequests({ line: "SOLUCIONES", q: TAG });
  assert.ok(sol.length >= 3 && sol.every(r => r.line === "SOLUCIONES"));
  const won = await S.listCommercialRequests({ status: "WON", q: TAG });
  assert.equal(won.length, 1);
  const byFolio = await S.listCommercialRequests({ q: won[0].folio.toLowerCase() });
  assert.equal(byFolio[0]?.folio, won[0].folio, "búsqueda por folio sin distinguir mayúsculas");
  assert.equal((await S.listCommercialRequests({ q: TAG, from: new Date(Date.now() + 86400000) })).length, 0, "filtro por fecha");
  const k = await S.commercialRequestKpis();
  assert.ok(k.nuevas >= 1 && k.abiertas >= k.nuevas && k.ganadas >= 1);
  const users = await S.listAssignableUsers();
  assert.ok(users.some(u => u.id === admin) && !users.some(u => u.id === collaborator));
});

test("límite de frecuencia real en PostgreSQL: el sexto intento en 10 minutos se rechaza", { skip: SKIP }, async () => {
  const { checkRateLimit } = await import("../../lib/rateLimit");
  const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
  const r = [];
  for (let i = 0; i < 6; i++) r.push((await checkRateLimit(ip, "COMMERCIAL_REQUEST")).allowed);
  assert.deepEqual(r, [true, true, true, true, true, false]);
  const rows = await prisma.publicRateLimit.findMany({ where: { action: "COMMERCIAL_REQUEST" } });
  assert.ok(rows.every(x => !x.keyHash.includes(ip)), "la IP se guarda solo como hash");
});

test("persistencia tras reinicio: otro proceso lee lo guardado", { skip: SKIP }, async () => {
  const count = await prisma.commercialRequest.count({ where: { contactName: { contains: TAG } } });
  await prisma.$disconnect();
  const code = `import("@prisma/client").then(async ({ PrismaClient }) => { const p = new PrismaClient(); console.log(await p.commercialRequest.count({ where: { contactName: { contains: ${JSON.stringify(TAG)} } } })); await p.$disconnect(); })`;
  const out = spawnSync(process.execPath, ["-e", code], { cwd: join(__dirname, "..", ".."), env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: URL_DB } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(Number(out.stdout.trim()), count);
  assert.equal(count, 29, "5 líneas + 2 deduplicadas + 20 simultáneas + 2 de estado");
});
