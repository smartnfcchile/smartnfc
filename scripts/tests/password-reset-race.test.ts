import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Recuperación de contraseña general (R1, etapa 8.6): consumo atómico del token, revalidación, invalidación de los
// demás tokens, respuestas neutrales y compatibilidad con cuentas Personas/Empresas/Locales/UV (sin tipo o
// ORGANIZATION) y Pet (PERSONAL). Solo PostgreSQL desechable.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Recuperación de contraseña: un token, un solo consumo", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  Object.assign(process.env, { IP_HASH_SECRET: "secreto-ip-solo-para-pruebas-locales-0123456789", EMAIL_DELIVERY: "lab-outbox" });
  let ip = "";
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": ip }) };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const reset = require("../../app/superadmin/actions") as typeof import("../../app/superadmin/actions");
  const { labOutbox } = require("../../lib/email/lab-outbox") as typeof import("../../lib/email/lab-outbox");
  const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  const sfx = randomUUID().slice(0, 8);
  const fresh = () => (ip = `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 6)}`);
  const user = async (k: string, accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `R ${k} ${sfx}`, accountKind } });
    return db.user.create({ data: { companyId: c.id, email: `reset-${k}-${sfx}@lab.test`, name: `Usuario ${k}`, role: "COMPANY_OWNER", password: await bcrypt.hash("Original-Clave-2026!", 4) } });
  };
  const request = async (email: string) => { fresh(); const before = labOutbox.length; const r = await reset.requestPasswordResetAction(email);
    return { r, token: labOutbox.slice(before).find(m => m.to === email.toLowerCase())?.html.match(/token=([0-9a-f]{64})/)?.[1] }; };
  const passwords = ["Clave-Uno-2026!a", "Clave-Dos-2026!b", "Clave-Tres-2026!c", "Clave-Cuatro-2026!d", "Clave-Cinco-2026!e", "Clave-Seis-2026!f"];

  await t.test("consumo concurrente: de 6 solicitudes con el mismo token solo una cambia la contraseña", async () => {
    const u = await user("concurrente", "PERSONAL");
    const { token } = await request(u.email);
    const results = await Promise.allSettled(passwords.map(p => reset.completePasswordResetAction(token!, p)));
    const ok = results.flatMap((r, i) => r.status === "fulfilled" ? [passwords[i]] : []);
    assert.equal(ok.length, 1, JSON.stringify(results.map(r => r.status)));
    for (const r of results) if (r.status === "rejected") assert.equal((r.reason as Error).message, "El enlace es inválido o ha expirado.", "error neutral");
    const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
    assert.ok(await bcrypt.compare(ok[0], after.password!), "queda la contraseña de la única solicitud exitosa");
    assert.equal(await db.adminAuditLog.count({ where: { action: "PASSWORD_RESET_COMPLETED", entityId: u.id } }), 1);
    await assert.rejects(reset.completePasswordResetAction(token!, "Otra-Clave-2026!z"), /inválido o ha expirado/, "uso único");
  });

  await t.test("revalida vigencia e invalida los demás enlaces pendientes del usuario", async () => {
    const u = await user("varios", null);
    const a = (await request(u.email)).token!;
    // Un segundo enlace emitido por otra vía (p. ej. administrador) sigue pendiente hasta que se use el primero.
    const b = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    await db.passwordResetToken.create({ data: { userId: u.id, tokenHash: createHash("sha256").update(b).digest("hex"), expiresAt: new Date(Date.now() + 3_600_000) } });
    await reset.completePasswordResetAction(a, passwords[0]);
    await assert.rejects(reset.completePasswordResetAction(b, passwords[1]), /inválido o ha expirado/, "los demás enlaces quedan invalidados");
    const c = (await request(u.email)).token!;
    await db.passwordResetToken.updateMany({ where: { userId: u.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(reset.completePasswordResetAction(c, passwords[2]), /inválido o ha expirado/, "vencido");
    assert.ok(await bcrypt.compare(passwords[0], (await db.user.findUniqueOrThrow({ where: { id: u.id } })).password!));
  });

  await t.test("respuestas neutrales y compatibilidad con Personas, Empresas, Locales, UV y Pet", async () => {
    const neutral = (await request(`nadie-${sfx}@lab.test`)).r;
    const kinds = [["legado", null], ["empresa", "ORGANIZATION"], ["pet", "PERSONAL"]] as const;
    for (const [k, kind] of kinds) {
      const u = await user(`compat-${k}`, kind);
      const company = await db.company.findUniqueOrThrow({ where: { id: u.companyId } });
      const { r, token } = await request(u.email);
      assert.deepEqual(r, neutral, `${k}: respuesta neutral`);
      assert.ok(token, `${k}: enlace emitido`);
      assert.deepEqual(await reset.completePasswordResetAction(token!, passwords[3]), { success: true });
      const after = await db.user.findUniqueOrThrow({ where: { id: u.id }, include: { company: true } });
      assert.deepEqual([after.role, after.isActive, after.status, after.companyId], [u.role, true, "ACTIVE", u.companyId]);
      assert.deepEqual({ ...after.company, updatedAt: null }, { ...company, updatedAt: null }, `${k}: la cuenta no cambia`);
    }
    const susp = await user("suspendido", "ORGANIZATION");
    await db.user.update({ where: { id: susp.id }, data: { status: "SUSPENDED" } });
    const s = await request(susp.email);
    assert.deepEqual(s.r, neutral); assert.equal(s.token, undefined, "sin enlace para cuentas suspendidas");
  });

  await t.test("sin tokens ni contraseñas en registros", () => {
    const all = logged.join("\n");
    assert.ok(!passwords.some(p => all.includes(p)) && !/token=[0-9a-f]{64}/.test(all));
  });
});
