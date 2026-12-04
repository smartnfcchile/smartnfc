import "./helpers/test-database";
// B2.2 · Reglas puras de conservación del registro comercial y verificaciones estáticas de seguridad.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { addCalendarMonthsUtc, classifyRetention, retentionExpiry, candidateCutoff, type RetentionFacts } from "../../lib/commercial-requests/retention";

const D = (s: string) => new Date(s);
const facts = (over: Partial<RetentionFacts> = {}): RetentionFacts => ({ status: "NEW", createdAt: D("2026-01-15T10:00:00.000Z"), lastCommercialActivityAt: null, retentionHoldReason: null, anonymizedAt: null, ...over });

test("seis meses calendario: fin de mes, bisiesto y cambio de año", () => {
  assert.equal(addCalendarMonthsUtc(D("2026-08-31T12:00:00.000Z"), 6).toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(addCalendarMonthsUtc(D("2027-08-31T00:00:00.000Z"), 6).toISOString(), "2028-02-29T00:00:00.000Z");
  assert.equal(addCalendarMonthsUtc(D("2026-12-31T23:59:59.999Z"), 6).toISOString(), "2027-06-30T23:59:59.999Z");
  assert.equal(addCalendarMonthsUtc(D("2026-01-31T08:00:00.000Z"), 6).toISOString(), "2026-07-31T08:00:00.000Z");
  assert.equal(addCalendarMonthsUtc(D("2026-03-15T08:00:00.000Z"), 6).toISOString(), "2026-09-15T08:00:00.000Z");
});

test("vencimiento exacto en la fecha límite (inclusive) y no un milisegundo antes", () => {
  const r = facts({ createdAt: D("2026-08-31T12:00:00.000Z") });
  assert.equal(classifyRetention(r, D("2027-02-28T11:59:59.999Z")), "RETAINED");
  assert.equal(classifyRetention(r, D("2027-02-28T12:00:00.000Z")), "EXPIRED");
});

test("la gestión comercial amplía el plazo; una fecha anterior a la creación no lo acorta", () => {
  const r = facts({ lastCommercialActivityAt: D("2026-05-10T00:00:00.000Z") });
  assert.equal(retentionExpiry(r).toISOString(), "2026-11-10T00:00:00.000Z");
  assert.equal(classifyRetention(r, D("2026-08-01T00:00:00.000Z")), "RETAINED");
  assert.equal(retentionExpiry(facts({ lastCommercialActivityAt: D("2025-01-01T00:00:00.000Z") })).toISOString(), "2026-07-15T10:00:00.000Z");
});

test("ganadas, excepciones, archivadas y anonimizadas", () => {
  const now = D("2027-06-01T00:00:00.000Z");
  assert.equal(classifyRetention(facts({ status: "WON" }), now), "WON");
  assert.equal(classifyRetention(facts({ retentionHoldReason: "Controversia ficticia" }), now), "HOLD");
  assert.equal(classifyRetention(facts({ status: "ARCHIVED" }), now), "EXPIRED");
  assert.equal(classifyRetention(facts({ status: "LOST" }), now), "EXPIRED");
  assert.equal(classifyRetention(facts({ anonymizedAt: now }), now), "ANONYMIZED");
});

test("el límite de candidatos nunca deja fuera una solicitud vencida", () => {
  for (let day = 0; day < 800; day++) {
    const last = new Date(Date.UTC(2026, 0, 1) + day * 86400000 + 43200000);
    const exp = addCalendarMonthsUtc(last, 6);
    assert.ok(last <= candidateCutoff(exp), last.toISOString());
  }
});

const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
function walk(dir: string, out: string[] = []) {
  for (const f of readdirSync(join(root, dir))) {
    const p = `${dir}/${f}`;
    if (statSync(join(root, p)).isDirectory()) { if (f !== "node_modules" && !f.startsWith(".")) walk(p, out); }
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}

test("ejecución deshabilitada por defecto y sin tareas programadas", () => {
  assert.ok(read("lib/commercial-requests/retention-store.ts").includes('process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED === "1"'));
  assert.equal(execFileSync("git", ["diff", "HEAD", "--", "vercel.json"], { cwd: root, encoding: "utf8" }), "", "vercel.json sin cambios");
  for (const f of [".env.example"]) { try { assert.doesNotMatch(read(f), /COMMERCIAL_RETENTION_EXECUTE_ENABLED=1/); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; } }
});

test("solo servidor y SUPERADMIN importan la rutina; cada acción exige SUPERADMIN", () => {
  const importers = [...walk("app"), ...walk("components"), ...walk("lib")].filter(f => read(f).includes("commercial-requests/retention-store"));
  assert.deepEqual(importers.sort(), ["app/superadmin/comercial/actions.ts", "app/superadmin/comercial/conservacion/page.tsx"]);
  for (const f of importers) assert.doesNotMatch(read(f), /^["']use client["']/m);
  const actions = read("app/superadmin/comercial/actions.ts");
  assert.match(actions, /export async function executeRetentionAction[\s\S]*?await requireSuperAdmin\(\)/);
  assert.match(actions, /async function run\([\s\S]*?await requireSuperAdmin\(\)/);
  assert.match(actions, /recordCommercialActivityAction[\s\S]*?await run\(/);
  assert.match(actions, /setRetentionHoldAction[\s\S]*?await run\(/);
  assert.match(read("app/superadmin/comercial/conservacion/page.tsx"), /await requireSuperadminPage\(\)/);
});

test("B2.3: el cambio de estado no amplía el plazo; solo la gestión comercial registrada", () => {
  const store = read("lib/commercial-requests/prisma-store.ts");
  assert.doesNotMatch(store, /lastCommercialActivityAt/, "changeStatus no toca la última gestión");
  assert.match(read("lib/commercial-requests/retention-store.ts"), /recordCommercialActivity[\s\S]*?lastCommercialActivityAt: now/);
});

test("B2.3: presentación comercial (nombres, ficticios y contacto manual)", async () => {
  const { productLabel, isFictitious, whatsappHref, mailHref } = await import("../../lib/commercial-requests/presentation");
  const { CATALOG } = await import("../../lib/commercial/catalog");
  for (const e of CATALOG) assert.equal(productLabel(e.id), e.name);
  assert.equal(productLabel("PARTNER_PROGRAMS"), "Programas para distribuidores y grandes clientes");
  assert.equal(productLabel("DESCONOCIDO"), "DESCONOCIDO");
  assert.ok(isFictitious({ contactName: "Ana", email: "ana@ficticio.invalid" }));
  assert.ok(isFictitious({ contactName: "Ficticia QA Personas" }));
  assert.ok(!isFictitious({ contactName: "Ana Pérez", email: "ana@example.com" }));
  assert.match(whatsappHref("+56 9 1234 5678", "F-1")!, /^https:\/\/wa\.me\/56912345678\?text=/);
  assert.match(whatsappHref("912345678", "F-1")!, /^https:\/\/wa\.me\/56912345678\?/);
  assert.equal(whatsappHref("abc", "F-1"), null);
  assert.equal(whatsappHref(null, "F-1"), null);
  assert.match(mailHref("ana@example.com", "F-1")!, /^mailto:ana@example\.com\?subject=/);
  assert.equal(mailHref("no-es-correo", "F-1"), null);
  const detail = read("app/superadmin/comercial/solicitudes/[id]/page.tsx");
  assert.match(detail, /href && !fictitious/, "sin enlaces de contacto para datos ficticios");
  assert.doesNotMatch(detail + read("lib/commercial-requests/presentation.ts"), /fetch\(|sendMessage|resend/i, "nunca se envía automáticamente");
  assert.doesNotMatch(read("app/superadmin/comercial/conservacion/page.tsx"), /DRY RUN/);
});
