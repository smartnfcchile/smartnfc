import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Etapa 8.4: C3 sin bloqueos por terceros (límites por solicitante), registro con verificación de correo simulada
// y recuperación de contraseña con cuentas PERSONAL Pet ficticias. Solo PostgreSQL desechable "pet_disposable".
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 8.4: seguridad de activación, registro verificado y recuperación", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  Object.assign(process.env, {
    PET_ACTIVATION_PEPPER: "pepper-solo-para-pruebas-locales-0123456789", PET_ENABLED: "1", PET_LAB_SIGNUP: "1",
    IP_HASH_SECRET: "secreto-ip-solo-para-pruebas-locales-0123456789",
    PET_TRUST_PROXY_HEADERS: "1", // simula un proxy de confianza que fija x-forwarded-for
    EMAIL_DELIVERY: "lab-outbox", // buzón simulado: ningún correo real
  });
  let session: { user: { id: string; companyId: string } } | null = null;
  let ip = "";
  const fresh = () => (ip = `198.18.${Math.floor(Math.random() * 250)}.${randomUUID().slice(0, 8)}`);
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": ip }) };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const act = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
  const panel = require("../../app/dashboard/mascotas/actions") as typeof import("../../app/dashboard/mascotas/actions");
  const signup = require("../../lib/pet/signup") as typeof import("../../lib/pet/signup");
  const { clientIp } = require("../../lib/pet/public") as typeof import("../../lib/pet/public");
  const { labOutbox, labOutboxEnabled } = require("../../lib/email/lab-outbox") as typeof import("../../lib/email/lab-outbox");
  const reset = require("../../app/superadmin/actions") as typeof import("../../app/superadmin/actions");
  const { petMaintenance } = require("../../lib/pet/maintenance") as typeof import("../../lib/pet/maintenance");

  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  const sfx = randomUUID().slice(0, 8);
  const tags = await repo.createTagBatch({ label: `Seguridad 8.4 ${sfx}`, quantity: 20 });
  let n = 0;
  const tag = () => tags[n++];
  const GENERIC = "Los códigos no son válidos o la chapita ya fue activada.";
  const LIMITED = "Demasiados intentos. Espera unos minutos y vuelve a intentarlo.";
  const pw = "Clave-Laboratorio-2026";
  const pet = { name: "Luna", species: "Gato", breed: "", age: "" };
  const acc = (k: string) => ({ name: `Tutor ${k}`, email: `sig-${k}-${sfx}@lab.test`, password: pw });
  const wrong = (c: { publicCode: string }, i = 0) => ({ publicCode: c.publicCode, activationCode: "W".repeat(15) + "ABCDEFGHJK"[i % 10] });
  const row = (publicCode: string) => db.petTag.findUniqueOrThrow({ where: { publicCode } });
  const confirm = (token: string) => act.confirmSignup(token, pw, true); // el destinatario define la contraseña
  const tokenOf = (email: string) => [...labOutbox].reverse().find(m => m.to === email)?.html.match(/#t=([A-Za-z0-9_-]{43})/)?.[1];
  const register = async (c: { publicCode: string; activationCode: string }, k: string) => {
    fresh();
    const r = await act.requestSignup(c, acc(k), pet, true);
    assert.equal(r.ok, true, JSON.stringify(r));
    fresh();
    const done = await confirm(tokenOf(acc(k).email)!);
    assert.equal(done.ok, true, JSON.stringify(done));
    const u = await db.user.findUniqueOrThrow({ where: { email: acc(k).email } });
    return { userId: u.id, companyId: u.companyId };
  };

  // ───────────── C3 ─────────────
  await t.test("C3: IP del solicitante sin confiar en cabeceras manipulables", () => {
    const h = new Headers({ "x-forwarded-for": "1.1.1.1", "x-real-ip": "2.2.2.2", "x-vercel-forwarded-for": "3.3.3.3, 9.9.9.9" });
    assert.equal(clientIp(h, {}), "local", "sin proxy de confianza todas las solicitudes comparten clave (más estricto)");
    assert.equal(clientIp(h, { PET_TRUST_PROXY_HEADERS: "1", VERCEL_ENV: "production" }), "local", "nunca en producción fuera de Vercel");
    assert.equal(clientIp(h, { VERCEL: "1" }), "3.3.3.3", "en Vercel: cabecera fijada por la plataforma, no x-forwarded-for");
    assert.equal(clientIp(new Headers({ "x-forwarded-for": "1.1.1.1" }), { VERCEL: "1" }), "unknown");
  });

  await t.test("C3: ataque distribuido (60 IPs) no bloquea al comprador con el código correcto", async () => {
    const c = tag();
    const outcome = { generic: 0, limited: 0 };
    for (let k = 0; k < 60; k++) {
      fresh();
      for (let i = 0; i < 6; i++) {
        const r = await act.checkCodes(wrong(c, i));
        assert.equal(r.ok, false);
        if (!r.ok) outcome[r.error === LIMITED ? "limited" : "generic"]++;
        if (!r.ok) assert.ok([GENERIC, LIMITED].includes(r.error), "solo respuestas genéricas");
      }
    }
    const t1 = await row(c.publicCode);
    assert.ok(t1.claimLockedUntil! > new Date() && t1.status === "UNASSIGNED", "la chapita entró en periodo anómalo");
    // 10 fallos iniciales + 1 por IP durante el periodo anómalo (límite estricto); el resto se corta por solicitante.
    assert.ok(outcome.generic <= 10 + 60, `verificaciones efectivas acotadas: ${JSON.stringify(outcome)}`);
    assert.ok(outcome.limited >= 60 * 6 - 70);
    fresh();
    const tutor = await register({ ...c }, "distribuido");
    const after = await row(c.publicCode);
    assert.deepEqual([after.status, after.companyId], ["ACTIVE", tutor.companyId], "el comprador activa con normalidad");
  });

  await t.test("C3: límite por IP y chapita (5 fallos / 30 min) solo afecta al solicitante", async () => {
    const c = tag();
    fresh();
    for (let i = 0; i < 5; i++) assert.deepEqual(await act.checkCodes(wrong(c, i)), { ok: false, error: GENERIC });
    assert.deepEqual(await act.checkCodes(c), { ok: false, error: LIMITED }, "ese solicitante queda limitado, incluso con el código correcto");
    assert.deepEqual(await act.checkCodes(tags[19]), { ok: true }, "otras chapitas desde la misma IP siguen disponibles");
    fresh();
    assert.deepEqual(await act.checkCodes(c), { ok: true }, "otro solicitante (el comprador) no se ve afectado");
  });

  await t.test("C3: límite por cuenta en el panel (10 / 10 min aunque cambie de IP) y aciertos sin consumir cupo por chapita", async () => {
    const tutor = await register(tag(), "cuenta");
    session = { user: { id: tutor.userId, companyId: tutor.companyId } };
    const target = tag();
    const res: string[] = [];
    for (let i = 0; i < 11; i++) { fresh(); const r = await panel.claimTag(wrong(target, i), { newPet: { name: "X", species: "Perro" } } as never); res.push(r.ok ? "ok" : r.error); }
    assert.deepEqual(res.slice(0, 10), Array(10).fill("Código de chapita inválido."));
    assert.equal(res[10], LIMITED, "el undécimo intento de la cuenta se limita aunque use otra IP");
    session = null;
  });

  await t.test("C3: anomalía auditada con deduplicación (varios episodios → un registro / 24 h)", async () => {
    const c = tag();
    const t0 = await row(c.publicCode);
    for (let ep = 0; ep < 3; ep++) {
      for (let i = 0; i < repo.MAX_FAILED_CLAIMS; i++) await repo.checkClaimableCodes(wrong(c, i));
      await db.petTag.update({ where: { id: t0.id }, data: { claimLockedUntil: new Date(Date.now() - 1000) } });
    }
    assert.equal((await row(c.publicCode)).claimLockCount, 3, "tres episodios");
    const logs = await db.adminAuditLog.findMany({ where: { action: "PET_TAG_ANOMALY", entityId: t0.id } });
    assert.equal(logs.length, 1, "un único registro de anomalía");
    assert.equal(logs[0].actorUserId, repo.PET_SYSTEM_ACTOR);
    assert.ok(!logs[0].metadata!.includes(c.activationCode));
    assert.equal(await repo.checkClaimableCodes(c), true);
  });

  await t.test("C3: concurrencia — activación legítima con 20 intentos erróneos simultáneos → una activación atómica", async () => {
    const tutor = await register(tag(), "concurrente");
    const c = tag();
    session = { user: { id: tutor.userId, companyId: tutor.companyId } };
    const results = await Promise.all([
      ...Array.from({ length: 20 }, (_, i) => repo.checkClaimableCodes(wrong(c, i))),
      repo.claimTag(tutor, { ...c, newPet: { name: "Atómica", species: "Perro" } }).then(() => "activada"),
    ]);
    assert.equal(results.at(-1), "activada");
    const r = await row(c.publicCode);
    assert.deepEqual([r.status, r.activationCodeHash, await db.petProfileRight.count({ where: { tagId: r.id } })], ["ACTIVE", null, 1]);
    assert.equal(await repo.checkClaimableCodes(c), false, "código de un solo uso");
    session = null;
  });

  // ───────────── Registro con verificación de correo ─────────────
  await t.test("registro: solo laboratorio; condiciones obligatorias; sin reservar la chapita", async () => {
    const c = tag();
    for (const env of [{ PET_LAB_SIGNUP: undefined }, { VERCEL_ENV: "production" }]) {
      const prev = { ...process.env };
      for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
      fresh();
      assert.deepEqual(await act.requestSignup(c, acc("off"), pet, true), { ok: false, error: "El registro de cuentas nuevas no está disponible." });
      assert.deepEqual(await confirm("x".repeat(43)), { ok: false, error: "El registro de cuentas nuevas no está disponible." });
      process.env = prev;
    }
    fresh();
    assert.match((await act.requestSignup(c, acc("terms"), pet, false) as { error: string }).error, /aceptar las condiciones/);
    fresh();
    assert.deepEqual(await act.requestSignup(c, acc("pend"), pet, true), { ok: true, message: signup.SIGNUP_NEUTRAL });
    const r = await row(c.publicCode);
    assert.deepEqual([r.status, r.companyId, !!r.activationCodeHash], ["UNASSIGNED", null, true], "la chapita no queda reservada");
    assert.equal(await db.user.count({ where: { email: acc("pend").email } }), 0, "sin cuenta antes de verificar");
    // Otro comprador con los códigos puede activarla; la solicitud pendiente falla sin crear cuenta.
    const other = await register(c, "gana");
    fresh();
    const late = await confirm(tokenOf(acc("pend").email)!);
    assert.deepEqual(late, { ok: false, error: "La chapita ya fue activada o sus códigos cambiaron. Vuelve a iniciar la activación." });
    assert.equal(await db.user.count({ where: { email: acc("pend").email } }), 0);
    assert.equal((await row(c.publicCode)).companyId, other.companyId, "sin apropiación");
  });

  await t.test("registro: token aleatorio solo como hash, un solo uso, expiración e invalidación", async () => {
    const c = tag();
    fresh(); await act.requestSignup(c, acc("tok"), pet, true);
    const first = tokenOf(acc("tok").email)!;
    fresh(); await act.requestSignup(c, acc("tok"), pet, true);
    const second = tokenOf(acc("tok").email)!;
    assert.notEqual(first, second);
    const reqs = await db.petSignupRequest.findMany({ where: { email: acc("tok").email } });
    assert.equal(reqs.length, 2);
    assert.ok(reqs.every(q => q.tokenHash.length === 64 && q.tokenHash !== first && q.tokenHash !== second && !JSON.stringify(q).includes(c.activationCode)), "solo hashes");
    assert.ok(reqs.every(q => q.passwordHash === null), "la solicitud no guarda contraseña (etapa 8.6)");
    fresh();
    assert.equal((await confirm(first)).ok, false, "una nueva solicitud invalida la anterior");
    await db.petSignupRequest.updateMany({ where: { tokenHash: signup.hashSignupToken(second) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    fresh();
    assert.match((await confirm(second) as { error: string }).error, /no es válido o ya venció/, "token vencido");
    fresh(); await act.requestSignup(c, acc("tok"), pet, true);
    const third = tokenOf(acc("tok").email)!;
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => { fresh(); return confirm(third); }));
    assert.equal(results.filter(r => r.ok).length, 1, "concurrencia: una sola confirmación");
    fresh();
    assert.equal((await confirm(third)).ok, false, "un solo uso");
    const user = await db.user.findUniqueOrThrow({ where: { email: acc("tok").email }, include: { company: true } });
    assert.equal(user.company.accountKind, "PERSONAL");
    const used = await db.petSignupRequest.findUniqueOrThrow({ where: { tokenHash: signup.hashSignupToken(third) } });
    assert.deepEqual([used.userId, used.passwordHash, used.termsVersion, used.privacyVersion], [user.id, null, signup.PET_TERMS_VERSION, signup.PET_PRIVACY_VERSION]);
    const audit = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PET_SIGNUP_COMPLETED", entityId: user.id } });
    assert.equal(JSON.parse(audit.metadata!).termsVersion, signup.PET_TERMS_VERSION, "aceptación versionada registrada");
    fresh();
    assert.match((await confirm("bad-token") as { error: string }).error, /no es válido/);
  });

  await t.test("registro: sin enumeración, sin duplicados y cuentas existentes intactas", async () => {
    const org = await db.company.create({ data: { name: `Empresa ${sfx}`, accountKind: "ORGANIZATION" } });
    const orgEmail = `empresa-${sfx}@corp.test`;
    const orgUser = await db.user.create({ data: { companyId: org.id, email: orgEmail, role: "COMPANY_OWNER", password: "hash-original" } });
    const c = tag();
    fresh(); const a = await act.requestSignup(c, acc("nuevo"), pet, true);
    fresh(); const b = await act.requestSignup(c, { ...acc("org"), email: orgEmail }, pet, true);
    fresh(); const d = await act.requestSignup(c, { ...acc("dup"), email: acc("tok").email }, pet, true);
    assert.deepEqual([a, b, d], [a, a, a], "respuesta idéntica exista o no la cuenta");
    assert.equal(await db.petSignupRequest.count({ where: { email: { in: [orgEmail, acc("tok").email] } , usedAt: null, expiresAt: { gt: new Date() } } }), 0);
    const after = await db.user.findUniqueOrThrow({ where: { id: orgUser.id } });
    assert.deepEqual([after.password, after.companyId, after.role], ["hash-original", org.id, "COMPANY_OWNER"]);
    assert.equal(await db.user.count({ where: { email: acc("tok").email } }), 1);
    // Límite por buzón: la cuarta solicitud en la hora responde igual pero no envía otro correo.
    const mailbox = acc("buzon").email;
    for (let i = 0; i < 3; i++) { fresh(); await act.requestSignup(c, acc("buzon"), pet, true); }
    const sent = labOutbox.filter(m => m.to === mailbox).length;
    fresh();
    assert.deepEqual(await act.requestSignup(c, acc("buzon"), pet, true), a);
    assert.equal(labOutbox.filter(m => m.to === mailbox).length, sent, "sin inundar el buzón");
    // Códigos inválidos: error genérico y cuenta para el límite por solicitante.
    fresh();
    assert.deepEqual(await act.requestSignup(wrong(c), acc("malo"), pet, true), { ok: false, error: GENERIC });
  });

  await t.test("correo simulado: nunca fuera del laboratorio local", () => {
    assert.equal(labOutboxEnabled({ EMAIL_DELIVERY: "lab-outbox" }), true);
    assert.equal(labOutboxEnabled({ EMAIL_DELIVERY: "lab-outbox", VERCEL: "1" }), false);
    assert.equal(labOutboxEnabled({ EMAIL_DELIVERY: "lab-outbox", VERCEL_ENV: "preview" }), false);
    assert.equal(labOutboxEnabled({}), false);
    assert.ok(labOutbox.every(m => m.to.endsWith(".test")), "solo destinatarios ficticios");
  });

  // ───────────── Recuperación de contraseña (flujo existente) ─────────────
  await t.test("recuperación: respuesta neutral, uso único, expiración, invalidación y sin efectos sobre Pet", async () => {
    const c = tag();
    const tutor = await register(c, "reset");
    const email = acc("reset").email;
    const snapshot = async () => JSON.stringify([
      await db.pet.findMany({ where: { companyId: tutor.companyId }, orderBy: { id: "asc" }, select: { id: true, name: true, ownerUserId: true } }),
      await db.petTag.findMany({ where: { companyId: tutor.companyId }, orderBy: { id: "asc" }, select: { id: true, status: true, petId: true, activePetId: true } }),
      await db.petProfileRight.findMany({ where: { companyId: tutor.companyId }, orderBy: { id: "asc" }, select: { id: true, revokedAt: true, origin: true } }),
      await db.company.findUniqueOrThrow({ where: { id: tutor.companyId }, select: { accountKind: true } }),
      await db.user.findUniqueOrThrow({ where: { id: tutor.userId }, select: { role: true, companyId: true, status: true } }),
    ]);
    const before = await snapshot();
    const resetToken = () => [...labOutbox].reverse().find(m => m.to === email)?.html.match(/token=([0-9a-f]{64})/)?.[1];
    fresh(); const neutral = await reset.requestPasswordResetAction(`nadie-${sfx}@lab.test`);
    fresh(); const r1 = await reset.requestPasswordResetAction(email.toUpperCase());
    assert.deepEqual(r1, neutral, "respuesta neutral exista o no la cuenta");
    const t1 = resetToken()!;
    assert.ok(t1);
    assert.equal(labOutbox.some(m => m.to === `nadie-${sfx}@lab.test`), false);
    fresh(); await reset.requestPasswordResetAction(email);
    const t2 = resetToken()!;
    await assert.rejects(reset.completePasswordResetAction(t1, "Nueva-Clave-2026!x"), /inválido o ha expirado/, "una nueva solicitud invalida la anterior");
    await reset.completePasswordResetAction(t2, "Nueva-Clave-2026!x");
    await assert.rejects(reset.completePasswordResetAction(t2, "Otra-Clave-2026!xy"), /inválido o ha expirado/, "uso único");
    fresh(); await reset.requestPasswordResetAction(email);
    const t3 = resetToken()!;
    await db.passwordResetToken.updateMany({ where: { usedAt: null, user: { email } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(reset.completePasswordResetAction(t3, "Otra-Clave-2026!xy"), /inválido o ha expirado/, "expiración");
    const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
    const u = await db.user.findUniqueOrThrow({ where: { id: tutor.userId } });
    assert.ok(await bcrypt.compare("Nueva-Clave-2026!x", u.password!));
    assert.equal(await snapshot(), before, "derechos, mascotas, chapitas y cuenta sin cambios");
    assert.ok(!(await db.passwordResetToken.findMany({ where: { userId: tutor.userId } })).some(x => [t1, t2, t3].includes(x.tokenHash)), "tokens solo como hash");
  });

  await t.test("mantenimiento: purga solicitudes de registro vencidas", async () => {
    const old = await db.petSignupRequest.create({ data: { email: `old-${sfx}@lab.test`, name: "x", passwordHash: "x", publicCode: "X", activationCodeHash: "x", petDraft: {},
      termsVersion: "v", privacyVersion: "v", acceptedAt: new Date(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() - 2 * 86_400_000) } });
    const diag = await petMaintenance();
    assert.ok(diag.mode === "diagnostico" && diag.signupRequestsToPurge >= 1);
    const marker = `smartnfc-pet-lab-${sfx}`;
    const dbName = (await db.$queryRaw<{ d: string }[]>`SELECT current_database() AS d`)[0].d;
    await db.$executeRawUnsafe(`ALTER DATABASE "${dbName}" SET smartnfc.pet_env = '${marker}'`);
    try {
      const { prisma: fresh2 } = { prisma: new (require("@prisma/client").PrismaClient)() as PrismaClient };
      const host = new URL(raw!).hostname;
      const r = await petMaintenance({ apply: true, db: fresh2, env: { DATABASE_URL: raw, PET_DB_EXPECTED_HOST: host, PET_DB_EXPECTED_NAME: dbName, PET_DB_MARKER: marker } });
      assert.ok(r.mode === "aplicado" && r.purgedSignupRequests >= 1);
      assert.equal(await db.petSignupRequest.count({ where: { id: old.id } }), 0);
      assert.ok(await db.petSignupRequest.count({ where: { email: acc("buzon").email } }) >= 1, "las vigentes se conservan");
      await fresh2.$disconnect();
    } finally { await db.$executeRawUnsafe(`ALTER DATABASE "${dbName}" RESET smartnfc.pet_env`); }
  });

  await t.test("ningún código privado, token ni contraseña en logs", () => {
    const all = logged.join("\n");
    for (const c of tags) assert.ok(!all.includes(c.activationCode));
    assert.ok(!all.includes(pw) && !/#t=|token=[0-9a-f]{64}/.test(all));
  });
});
