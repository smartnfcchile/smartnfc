import "./helpers/test-database";
// B2 · API pública de registro (route handler real) con almacenamiento y límite de frecuencia simulados
// (node:test mock.module). Verifica: apagada por defecto, origen, validación, folio solo tras guardar, idempotencia,
// límite de frecuencia y error sin folio. También renderiza el panel cliente con el registro habilitado.
import "./helpers/css-modules";
import { test, mock, before } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { FolioTakenError, type CommercialRequestStore, type StoredRequest } from "../../lib/commercial-requests/service";
import { COMMERCIAL_CONSENT_VERSION } from "../../content/legal/commercial-requests";

const rows: StoredRequest[] = [];
let failInsert = false;
let rateAllowed = true;
const store: CommercialRequestStore = {
  async findByIdempotencyKey(k) { const r = rows.find(x => x.idempotencyKey === k); return r ? { folio: r.folio } : null; },
  async findRecentByFingerprint(fp, since) { const r = rows.find(x => x.fingerprint === fp && x.createdAt >= since); return r ? { folio: r.folio } : null; },
  async insert(d, since) {
    if (failInsert) throw new Error("db down");
    if (rows.some(x => x.folio === d.folio)) throw new FolioTakenError();
    const prior = rows.find(x => x.idempotencyKey === d.idempotencyKey || (x.fingerprint === d.fingerprint && x.createdAt >= since));
    if (prior) return { folio: prior.folio, duplicate: true };
    rows.push({ ...d, id: `r${rows.length}`, createdAt: d.consentAt, updatedAt: d.consentAt }); return { folio: d.folio, duplicate: false };
  },
  async get() { return null; }, async changeStatus() {}, async assign() {}, async addNote() {}, async isAuthorizedAssignee() { return false; },
};
mock.module("../../lib/commercial-requests/prisma-store.ts", { namedExports: { prismaCommercialRequestStore: store } });
mock.module("../../lib/rateLimit.ts", { namedExports: { checkRateLimit: async () => ({ allowed: rateAllowed, remaining: rateAllowed ? 1 : 0 }) } });

let POST: (r: Request) => Promise<Response>;
before(async () => { ({ POST } = await import("../../app/api/public/commercial-requests/route")); });

const body = (over: Record<string, unknown> = {}) => ({
  line: "SOLUCIONES", type: "QUOTE", product: "SOL_ACTIVOS", contactName: "Ana Pérez", organization: "Minera Norte", email: "ana@example.cl", phone: null,
  location: null, quantity: 250, answers: { tipo: "Maquinaria", cantidad: "250" }, origin: "/soluciones-nfc",
  idempotencyKey: "11111111-2222-4333-8444-555555555555", consent: true, consentVersion: COMMERCIAL_CONSENT_VERSION, website: "", ...over,
});
const req = (b: unknown, headers: Record<string, string> = {}) => new Request("http://localhost:3001/api/public/commercial-requests", {
  method: "POST", body: typeof b === "string" ? b : JSON.stringify(b), headers: { "content-type": "application/json", host: "localhost:3001", origin: "http://localhost:3001", "x-forwarded-for": "203.0.113.9", ...headers },
});

test("apagada por defecto: 404 y nada guardado, aunque la interfaz esté visible", async () => {
  delete process.env.COMMERCIAL_REQUESTS_ENABLED;
  process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED = "1"; // la interfaz no autoriza a la API
  const r = await POST(req(body()));
  assert.equal(r.status, 404); assert.equal(rows.length, 0);
  delete process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED;
});

test("habilitada: registra, entrega folio solo tras guardar y es idempotente", async () => {
  process.env.COMMERCIAL_REQUESTS_ENABLED = "1";
  const r1 = await POST(req(body()));
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.deepEqual(Object.keys(j1), ["folio"], "la respuesta pública solo trae el folio");
  assert.match(j1.folio, /^SNFC-SOL-\d{6}-[2-9A-HJ-NP-Z]{5}$/);
  assert.equal(r1.headers.get("cache-control"), "no-store");
  const r2 = await POST(req(body()));
  assert.equal(r2.status, 200); assert.deepEqual(await r2.json(), j1, "el reintento devuelve el mismo folio");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "NEW"); assert.equal(rows[0].organization, "Minera Norte");
});

test("rechazos: origen ajeno, formato, tamaño, validación y frecuencia", async () => {
  process.env.COMMERCIAL_REQUESTS_ENABLED = "1";
  assert.equal((await POST(req(body(), { origin: "https://evil.example" }))).status, 403);
  assert.equal((await POST(req(body(), { "content-type": "text/plain" }))).status, 415);
  assert.equal((await POST(req("x".repeat(13_000)))).status, 413);
  assert.equal((await POST(req("{no json"))).status, 400);
  const bad = await POST(req(body({ email: null, idempotencyKey: "11111111-2222-4333-8444-000000000001" })));
  assert.equal(bad.status, 400); assert.ok((await bad.json()).errors.contact);
  rateAllowed = false;
  assert.equal((await POST(req(body({ idempotencyKey: "11111111-2222-4333-8444-000000000002" })))).status, 429);
  rateAllowed = true;
  assert.equal(rows.length, 1, "ningún rechazo guarda datos");
});

test("falla de base: 500 sin folio ni detalle interno", async () => {
  process.env.COMMERCIAL_REQUESTS_ENABLED = "1";
  failInsert = true;
  const errors: unknown[] = []; const orig = console.error; console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    const r = await POST(req(body({ idempotencyKey: "11111111-2222-4333-8444-000000000003", quantity: 9 })));
    assert.equal(r.status, 500);
    const j = await r.json();
    assert.equal(j.folio, undefined); assert.doesNotMatch(JSON.stringify(j), /db down/);
    assert.doesNotMatch(JSON.stringify(errors), /ana@example|Ana Pérez|Minera/, "sin datos personales en logs");
  } finally { console.error = orig; failInsert = false; delete process.env.COMMERCIAL_REQUESTS_ENABLED; }
});

test("panel cliente: oculto apagado; con registro habilitado muestra contacto, consentimiento y trampa oculta", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const Panel = (await import("../../components/commercial/CommercialRequestPanel")).default;
  const draft = { line: "EMPRESAS" as const, type: "QUOTE" as const, product: "EMPRESAS_TEAM_10", answers: {}, origin: "/empresas" as const };
  delete process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED;
  assert.equal(renderToStaticMarkup(createElement(Panel, { draft, whatsappMessage: "hola" })), "");
  process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED = "1";
  const html = renderToStaticMarkup(createElement(Panel, { draft, whatsappMessage: "hola", requireOrganization: true, demoOption: true }));
  for (const t of ["Registrar mi solicitud en SmartNFC", "Nombre", "Empresa u organización", "Correo", "Teléfono o WhatsApp", "Registrar solicitud", "Prefiero partir con una demostración", "guarde mi nombre"]) assert.ok(html.includes(t), t);
  assert.doesNotMatch(html, /wa\.me/, "WhatsApp aparece solo después del registro o ante un error");
  delete process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED;
});
