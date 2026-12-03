import "./helpers/test-database";
// B2 · Solicitudes comerciales: validación, folio, deduplicación, estados, autorización y aislamiento.
// Sin base de datos: el servicio se prueba con un almacenamiento en memoria que imita las restricciones únicas de Prisma.
// La persistencia real (migración y consultas Prisma) queda pendiente de una base PostgreSQL desechable autorizada.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  COMMERCIAL_CONSENT_VERSION, DEDUP_WINDOW_MS, OPEN_STATUSES, REQUEST_STATUSES, TYPES_BY_LINE, canTransition, generateFolio,
  validateCommercialRequest, type RequestStatus,
} from "../../lib/commercial-requests/rules";
import {
  FolioTakenError, StaleStatusError, addInternalNote, assignRequest, changeRequestStatus, createCommercialRequest,
  type CommercialRequestStore, type RequestEvent, type StoredRequest,
} from "../../lib/commercial-requests/service";
import { commercialRequestsApiEnabled, commercialRequestsEnabled } from "../../content/legal/commercial-requests";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const base = (over: Record<string, unknown> = {}) => ({
  line: "EMPRESAS", type: "QUOTE", product: "EMPRESAS_TEAM_10", contactName: "Ana Pérez", organization: "Pesquera Sur", email: "ana@example.cl",
  phone: "+56 9 1234 5678", location: "Puerto Montt", quantity: 8, answers: { personas: 8, administra: "comercial", canales: ["web", "correo"] },
  origin: "/empresas", idempotencyKey: uuid(), consent: true, consentVersion: COMMERCIAL_CONSENT_VERSION, website: "", ...over,
});
const valid = (over: Record<string, unknown> = {}) => { const v = validateCommercialRequest(base(over)); assert.ok(v.ok, JSON.stringify(!v.ok && v.errors)); return v.value; };

/** Almacenamiento en memoria con folio e idempotencyKey únicos (como los índices de la migración). */
function memoryStore(opts: { folioCollisions?: number; assignees?: string[] } = {}) {
  const rows: StoredRequest[] = []; const events: RequestEvent[] = []; let collisions = opts.folioCollisions ?? 0;
  const ev = (requestId: string, kind: RequestEvent["kind"], e: Partial<RequestEvent> = {}) => events.push({ id: `e${events.length}`, requestId, kind, fromStatus: null, toStatus: null, actorUserId: null, note: null, createdAt: new Date(), ...e });
  const store: CommercialRequestStore = {
    async findByIdempotencyKey(k) { const r = rows.find(x => x.idempotencyKey === k); return r ? { folio: r.folio } : null; },
    async findRecentByFingerprint(fp, since) { const r = rows.find(x => x.fingerprint === fp && x.createdAt >= since); return r ? { folio: r.folio } : null; },
    async insert(d, since) {
      await new Promise(r => setImmediate(r)); // permite intercalar envíos concurrentes
      if (collisions > 0) { collisions--; throw new FolioTakenError(); }
      if (rows.some(x => x.folio === d.folio)) throw new FolioTakenError();
      const prior = rows.find(x => x.idempotencyKey === d.idempotencyKey || (x.fingerprint === d.fingerprint && x.createdAt >= since));
      if (prior) return { folio: prior.folio, duplicate: true }; // re-comprobación atómica, como el bloqueo de PostgreSQL
      const row: StoredRequest = { ...d, id: `r${rows.length + 1}`, createdAt: d.consentAt, updatedAt: d.consentAt };
      rows.push(row); ev(row.id, "CREATED", { toStatus: "NEW" }); return { folio: row.folio, duplicate: false };
    },
    async get(id) { return rows.find(r => r.id === id) ?? null; },
    async changeStatus(id, from, to, actorUserId, note) {
      const r = rows.find(x => x.id === id)!; if (r.status !== from) throw new StaleStatusError();
      r.status = to; ev(id, "STATUS_CHANGE", { fromStatus: from, toStatus: to, actorUserId, note });
    },
    async assign(id, assigneeId, actorUserId) { rows.find(x => x.id === id)!.assignedToUserId = assigneeId; ev(id, "ASSIGNMENT", { actorUserId, note: assigneeId }); },
    async addNote(id, actorUserId, note) { ev(id, "NOTE", { actorUserId, note }); },
    async isAuthorizedAssignee(userId) { return (opts.assignees ?? ["admin2"]).includes(userId); },
  };
  return { store, rows, events };
}

test("validación: solicitudes válidas en las cinco líneas, normalizadas", () => {
  const cases: Record<string, unknown>[] = [
    { line: "PERSONAS", type: "PURCHASE", product: "CARD", organization: null, quantity: 120, origin: "/personas" },
    { line: "MASCOTAS", type: "PURCHASE", product: "PET_TAG_CUSTOM", organization: null, quantity: 2, origin: "/mascotas" },
    { line: "MASCOTAS", type: "WHOLESALE", product: "PET_PARTNER", origin: "/mascotas" },
    { line: "LOCALES", type: "DEMO", product: "LOCAL_PRO", origin: "/local" },
    { line: "EMPRESAS", type: "QUOTE", product: "EMPRESAS_TEAM_26_PLUS" },
    { line: "SOLUCIONES", type: "CUSTOM_PROJECT", product: "SOL_CORPORATIVAS", origin: "/soluciones-nfc" },
    { line: "SOLUCIONES", type: "WHOLESALE", product: "PARTNER_PROGRAMS", origin: "/soluciones-nfc" },
  ];
  for (const c of cases) valid(c);
  const v = valid({ contactName: "  Ana \u0007 Pérez  ", email: "ANA@Example.CL", phone: "+56 (9) 1234-5678" });
  assert.deepEqual([v.contactName, v.email, v.phone], ["Ana Pérez", "ana@example.cl", "+56912345678"]);
  assert.deepEqual(Object.keys(TYPES_BY_LINE), ["PERSONAS", "MASCOTAS", "LOCALES", "EMPRESAS", "SOLUCIONES"]);
});

test("validación: rechaza datos inválidos, abusivos o fuera de la línea", () => {
  const bad = (over: Record<string, unknown>, field: string) => { const v = validateCommercialRequest(base(over)); assert.ok(!v.ok && field in v.errors, `${field}: ${JSON.stringify(over)}`); };
  bad({ line: "CRM" }, "line");
  bad({ line: "PERSONAS", type: "DEMO", product: "CARD", origin: "/personas" }, "type");
  bad({ product: "SOL_UV" }, "product"); // producto de otra línea
  bad({ line: "SOLUCIONES", type: "PURCHASE", product: "SOL_UV" }, "type");
  bad({ line: "MASCOTAS", type: "PURCHASE", product: "PET_PARTNER", origin: "/mascotas" }, "product"); // reservado: no se compra
  bad({ line: "MASCOTAS", type: "PURCHASE", product: "PET_TAG_PREMIUM", origin: "/mascotas" }, "product"); // Premium no existe
  bad({ contactName: "A" }, "contactName");
  bad({ contactName: "x".repeat(81) }, "contactName");
  bad({ organization: null }, "organization");
  bad({ email: null, phone: null }, "contact");
  bad({ email: "no-es-correo" }, "email");
  bad({ phone: "123" }, "phone");
  bad({ quantity: 0 }, "quantity");
  bad({ quantity: 2.5 }, "quantity");
  bad({ answers: { "clave inválida": "x" } }, "answers");
  bad({ answers: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, "x"])) }, "answers");
  bad({ answers: { a: { anidado: true } } }, "answers");
  bad({ answers: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "x".repeat(400)])) }, "answers");
  bad({ origin: "https://otro.sitio" }, "origin");
  bad({ idempotencyKey: "123" }, "idempotencyKey");
  bad({ consent: false }, "consent");
  bad({ consentVersion: "otra" }, "consent");
  bad({ website: "http://spam" }, "form"); // trampa para bots
  assert.equal(validateCommercialRequest(null).ok, false);
});

test("folio: formato estable, sin caracteres ambiguos, y reintento ante colisión", async () => {
  const f = generateFolio("SOLUCIONES", new Date("2026-12-03T12:00:00Z"));
  assert.match(f, /^SNFC-SOL-261203-[2-9A-HJ-NP-Z]{5}$/);
  const { store, rows } = memoryStore({ folioCollisions: 2 });
  const r = await createCommercialRequest(store, valid());
  assert.equal(r.duplicate, false); assert.equal(rows.length, 1); assert.equal(rows[0].folio, r.folio);
  const { store: always } = memoryStore({ folioCollisions: 99 });
  await assert.rejects(createCommercialRequest(always, valid()), /folio único/, "no entrega folio si no pudo guardar");
});

test("duplicados: el mismo envío y los dobles clics devuelven el mismo folio; reenvíos idénticos se agrupan 15 minutos", async () => {
  const { store, rows } = memoryStore();
  const input = valid();
  const [a, b, c] = await Promise.all([createCommercialRequest(store, input), createCommercialRequest(store, input), createCommercialRequest(store, input)]);
  assert.equal(rows.length, 1, "un solo registro por clics repetidos");
  assert.deepEqual([b.folio, c.folio], [a.folio, a.folio]);
  const now = new Date();
  const again = await createCommercialRequest(store, { ...input, idempotencyKey: uuid() }, now);
  assert.deepEqual([again.folio, again.duplicate, rows.length], [a.folio, true, 1], "mismo contenido desde otra pestaña");
  const later = await createCommercialRequest(store, { ...input, idempotencyKey: uuid() }, new Date(rows[0].createdAt.getTime() + DEDUP_WINDOW_MS + 1000));
  assert.equal(later.duplicate, false); assert.equal(rows.length, 2);
  const different = await createCommercialRequest(store, { ...input, idempotencyKey: uuid(), quantity: 9 });
  assert.equal(different.duplicate, false, "otro contenido es otra solicitud");
});

test("estados: ocho estados, transiciones válidas, historial con fecha y responsable", async () => {
  assert.deepEqual([...REQUEST_STATUSES], ["NEW", "IN_REVIEW", "CONTACTED", "QUOTE_SENT", "NEGOTIATION", "WON", "LOST", "ARCHIVED"]);
  assert.deepEqual([...OPEN_STATUSES], ["NEW", "IN_REVIEW", "CONTACTED", "QUOTE_SENT", "NEGOTIATION"]);
  assert.equal(canTransition("NEW", "NEW"), false);
  assert.equal(canTransition("ARCHIVED", "NEW"), false, "no se vuelve a «Nueva»");
  assert.equal(canTransition("ARCHIVED", "IN_REVIEW"), true, "se puede reabrir");
  assert.equal(canTransition("NEW", "BORRADO" as RequestStatus), false);
  const { store, rows, events } = memoryStore();
  await createCommercialRequest(store, valid());
  const id = rows[0].id;
  await changeRequestStatus(store, "admin1", id, "IN_REVIEW", "  Revisando  ");
  await changeRequestStatus(store, "admin1", id, "QUOTE_SENT");
  await assert.rejects(changeRequestStatus(store, "admin1", id, "QUOTE_SENT"), /no permitido/);
  await assert.rejects(changeRequestStatus(store, "admin1", "nope", "WON"), /inexistente/);
  await assert.rejects(changeRequestStatus(store, "admin1", id, "WON", "x".repeat(2001)), RangeError);
  const changes = events.filter(e => e.kind === "STATUS_CHANGE");
  assert.deepEqual(changes.map(e => [e.fromStatus, e.toStatus, e.actorUserId, e.note]), [["NEW", "IN_REVIEW", "admin1", "Revisando"], ["IN_REVIEW", "QUOTE_SENT", "admin1", null]]);
  assert.ok(changes.every(e => e.createdAt instanceof Date));
});

test("responsable y observaciones: solo SUPERADMIN autorizado; notas no vacías", async () => {
  const { store, rows, events } = memoryStore({ assignees: ["admin2"] });
  await createCommercialRequest(store, valid());
  const id = rows[0].id;
  await assert.rejects(assignRequest(store, "admin1", id, "usuario-cliente"), /no autorizado/);
  await assignRequest(store, "admin1", id, "admin2");
  assert.equal(rows[0].assignedToUserId, "admin2");
  await assignRequest(store, "admin1", id, null);
  assert.equal(rows[0].assignedToUserId, null);
  await assert.rejects(addInternalNote(store, "admin1", id, "   "), /Escribe/);
  await addInternalNote(store, "admin1", id, "Llamar el lunes");
  assert.deepEqual(events.filter(e => e.kind === "NOTE").map(e => [e.actorUserId, e.note]), [["admin1", "Llamar el lunes"]]);
});

test("API pública: apagada por defecto, valida en servidor, limita frecuencia y solo devuelve el folio", () => {
  assert.equal(commercialRequestsEnabled(), false, "interfaz apagada por defecto");
  assert.equal(commercialRequestsApiEnabled(), false, "API apagada por defecto");
  const api = read("app/api/public/commercial-requests/route.ts");
  assert.match(api, /if \(!commercialRequestsApiEnabled\(\)\) return NextResponse\.json\(\{ error: "No disponible\." \}, \{ status: 404/);
  assert.match(api, /validateCommercialRequest\(body\)/);
  assert.match(api, /checkRateLimit\(ip, "COMMERCIAL_REQUEST"\)/);
  assert.match(api, /checkRateLimit\(ip, "COMMERCIAL_REQUEST_DAILY"\)/);
  assert.match(api, /MAX_BODY/);
  assert.match(api, /hostOf\(origin\) !== request\.headers\.get\("host"\)/, "rechaza envíos desde otros sitios");
  const responses = [...api.matchAll(/NextResponse\.json\((\{[^}]*\})/g)].map(m => m[1]);
  for (const r of responses) assert.doesNotMatch(r, /status:|events|note|assigned|answers|email|phone/, `respuesta pública: ${r}`);
  assert.ok(responses.includes("{ folio }"));
  assert.deepEqual([...api.matchAll(/console\.\w+\(([^)]*)\)/g)].map(m => m[1]), ['"commercial-request: registro fallido"'], "logs sin datos personales");
  const rl = read("lib/rateLimit.ts");
  assert.match(rl, /COMMERCIAL_REQUEST: \{ limit: 5, windowSeconds: 600 \}/);
  assert.match(rl, /COMMERCIAL_REQUEST_DAILY: \{ limit: 20, windowSeconds: 86400 \}/);
});

test("SUPERADMIN: autorización en servidor en páginas y acciones; sin acceso desde el panel de clientes", () => {
  const actions = read("app/superadmin/comercial/actions.ts");
  assert.match(actions, /^"use server";/);
  assert.match(actions, /const actor = await requireSuperAdmin\(\);/);
  for (const fn of ["updateRequestStatusAction", "assignRequestAction", "addRequestNoteAction"]) assert.match(actions, new RegExp(`export async function ${fn}\\(form: FormData\\) \\{\\n[^\\n]*\\n  await run\\(`), fn);
  for (const p of ["app/superadmin/comercial/page.tsx", "app/superadmin/comercial/solicitudes/page.tsx", "app/superadmin/comercial/solicitudes/[id]/page.tsx"])
    assert.match(read(p), /await requireSuperadminPage\(\);/, p);
  assert.match(read("app/superadmin/layout.tsx"), /await requireSuperadminPage\(\);/);
  // Ningún archivo fuera de SUPERADMIN y de la API de registro usa el almacenamiento comercial.
  const walk = (d: string, out: string[] = []): string[] => { for (const n of readdirSync(join(ROOT, d))) { const p = `${d}/${n}`; if (statSync(join(ROOT, p)).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(n)) out.push(p); } return out; };
  const users = [...walk("app"), ...walk("components"), ...walk("lib")].filter(f => /commercial-requests\/(prisma-store|service)/.test(read(f)));
  assert.deepEqual(users.filter(f => !f.startsWith("app/superadmin/comercial/") && f !== "app/api/public/commercial-requests/route.ts" && !f.startsWith("lib/commercial-requests/")), []);
});

test("aislamiento: no usa el CRM Lead de clientes ni datos de empresas; el cliente no carga lógica de servidor", () => {
  for (const f of readdirSync(join(ROOT, "lib/commercial-requests"))) {
    const src = read(`lib/commercial-requests/${f}`);
    assert.doesNotMatch(src, /prisma\.lead\b|\.lead\.|companyId|LeadInteraction/, f);
  }
  for (const f of ["components/commercial/CommercialRequestPanel.tsx", "components/mascotas/MascotasRequest.tsx"]) {
    const src = read(f);
    assert.match(src, /^"use client";/);
    assert.doesNotMatch(src, /commercial-requests\/(rules|service|prisma-store)|@prisma|node:crypto|localStorage|sessionStorage|document\.cookie/, f);
    assert.doesNotMatch(src, /window\.open|location\.href\s*=/, `${f}: WhatsApp nunca se abre automáticamente`);
  }
  const panel = read("components/commercial/CommercialRequestPanel.tsx");
  assert.match(panel, /if \(state\.kind === "sending" \|\| state\.kind === "done" \|\| inFlight\.current\) return;/, "bloquea dobles envíos");
  assert.match(panel, /inFlight\.current = true;\s+setState\(\{ kind: "sending" \}\);/, "bloqueo inmediato antes del primer await");
  assert.match(panel, /disabled=\{state\.kind === "sending"\}/);
  assert.match(panel, /\(res\.status === 200 \|\| res\.status === 201\) && typeof data\.folio === "string"/, "folio solo con confirmación del servidor");
  assert.match(panel, /No podemos confirmar el registro sin un folio/, "el error no afirma un registro");
  assert.doesNotMatch(panel, /no quedó registrada/, "B2.2: sin folio no se afirma que no se guardó (pudo cortarse la conexión después)");
  assert.match(panel, /idempotencyKey: key\.current/, "el reintento reutiliza la misma clave y devuelve el mismo folio");
});

test("migración: aditiva, sin tocar tablas existentes; esquema con los campos requeridos", () => {
  const sql = read("prisma/migrations/20261203090000_commercial_requests/migration.sql");
  assert.doesNotMatch(sql, /\bDROP\b|ALTER TABLE "(?!CommercialRequestEvent")/i);
  assert.equal([...sql.matchAll(/CREATE TABLE "(\w+)"/g)].map(m => m[1]).join(), "CommercialRequest,CommercialRequestEvent");
  const schema = read("prisma/schema.prisma");
  const model = schema.slice(schema.indexOf("model CommercialRequest {"), schema.indexOf("model CommercialRequestEvent"));
  for (const f of ["folio", "idempotencyKey", "line", "type", "product", "contactName", "organization", "email", "phone", "location", "quantity", "answers", "origin", "status", "assignedToUserId", "createdAt", "updatedAt", "events"])
    assert.match(model, new RegExp(`\\n\\s+${f}\\s`), f);
  assert.match(model, /folio\s+String\s+@unique/);
  assert.match(model, /idempotencyKey\s+String\s+@unique/);
});

test("checkout sigue apagado y las solicitudes no activan servicios", () => {
  const sources = ["lib/commercial-requests/service.ts", "lib/commercial-requests/prisma-store.ts", "app/superadmin/comercial/actions.ts", "app/api/public/commercial-requests/route.ts"].map(read).join("\n");
  assert.doesNotMatch(sources, /companyProductLicense|cardProfileRight|petProfileRight|payment|checkout/i);
  assert.match(read("lib/commercial/catalog.ts"), /export const ONLINE_CHECKOUT_ENABLED = false as boolean;/);
});
