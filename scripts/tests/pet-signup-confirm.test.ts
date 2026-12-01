import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Registro seguro SmartNFC Pet (etapa 8.6, R2): la contraseña la define solo el destinatario del correo al confirmar;
// vista previa sin consumir el token; «No fui yo»; sin cuenta ni chapita consumida antes de completar; hashes de
// solicitudes anteriores inutilizables; aceptación legal duradera. Solo PostgreSQL desechable y buzón simulado.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Registro Pet: contraseña definida al confirmar", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  Object.assign(process.env, {
    PET_ACTIVATION_PEPPER: "pepper-solo-para-pruebas-locales-0123456789", PET_ENABLED: "1", PET_LAB_SIGNUP: "1",
    IP_HASH_SECRET: "secreto-ip-solo-para-pruebas-locales-0123456789", PET_TRUST_PROXY_HEADERS: "1", EMAIL_DELIVERY: "lab-outbox",
  });
  let ip = "";
  const fresh = () => (ip = `198.51.100.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 6)}`);
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => null };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": ip }) };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const act = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
  const signup = require("../../lib/pet/signup") as typeof import("../../lib/pet/signup");
  const del = require("../../lib/pet/account-deletion") as typeof import("../../lib/pet/account-deletion");
  const { petMaintenance } = require("../../lib/pet/maintenance") as typeof import("../../lib/pet/maintenance");
  const { labOutbox } = require("../../lib/email/lab-outbox") as typeof import("../../lib/email/lab-outbox");
  const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  const sfx = randomUUID().slice(0, 8);
  const tags = await repo.createTagBatch({ label: `Registro 8.6 ${sfx}`, quantity: 10 });
  let n = 0;
  const tag = () => tags[n++];
  const pet = { name: "Nube", species: "Gato", breed: "Siamés", age: "" };
  const victimPw = "Clave-Duena-2026!v", attackerPw = "Clave-Tercero-2026!t";
  const email = (k: string) => `conf-${k}-${sfx}@lab.test`;
  const INVALID = "El enlace no es válido o ya venció. Vuelve a iniciar la activación.";
  const tokenOf = (to: string) => [...labOutbox].reverse().find(m => m.to === to)?.html.match(/#t=([A-Za-z0-9_-]{43})/)?.[1];
  // Un tercero que conoce los códigos de la chapita inicia el registro con el correo de otra persona.
  const thirdParty = async (c: { publicCode: string; activationCode: string }, to: string) => {
    fresh();
    const r = await act.requestSignup(c, { name: "Tercero", email: to, password: attackerPw } as never, pet, true);
    assert.deepEqual(r, { ok: true, message: signup.SIGNUP_NEUTRAL });
    return tokenOf(to)!;
  };
  const tagRow = (publicCode: string) => db.petTag.findUniqueOrThrow({ where: { publicCode } });

  await t.test("la solicitud no guarda contraseña; antes de completar no hay cuenta ni chapita consumida", async () => {
    const c = tag();
    const token = await thirdParty(c, email("a"));
    const req = await db.petSignupRequest.findFirstOrThrow({ where: { email: email("a") } });
    assert.equal(req.passwordHash, null);
    assert.ok(!JSON.stringify(req).includes(attackerPw) && !JSON.stringify(req).includes(c.activationCode));
    assert.equal(await db.user.count({ where: { email: email("a") } }), 0);
    assert.deepEqual([(await tagRow(c.publicCode)).status, (await tagRow(c.publicCode)).companyId], ["UNASSIGNED", null]);
    // Vista previa: chapita y mascota, sin códigos privados y sin consumir el token (se puede abrir varias veces).
    fresh(); const p1 = await act.inspectSignup(token);
    fresh(); const p2 = await act.inspectSignup(token);
    assert.deepEqual(p1, { ok: true, preview: { email: email("a"), tutorName: "Tercero", publicCode: c.publicCode, petName: "Nube", species: "Gato", breed: "Siamés" } });
    assert.deepEqual(p2, p1);
    assert.ok(!JSON.stringify(p1).includes(c.activationCode));
    assert.equal((await db.petSignupRequest.findUniqueOrThrow({ where: { id: req.id } })).usedAt, null);
    // Contraseña débil, sin aceptación o sin coincidencia de formato: no consumen el token.
    fresh(); assert.match((await act.confirmSignup(token, "corta", true) as { error: string }).error, /entre 12 y 128/);
    fresh(); assert.match((await act.confirmSignup(token, victimPw, false) as { error: string }).error, /aceptar las condiciones/);
    fresh(); assert.equal((await act.confirmSignup("x".repeat(42), victimPw, true) as { error: string }).error, INVALID);
    assert.equal((await db.petSignupRequest.findUniqueOrThrow({ where: { id: req.id } })).usedAt, null);
    assert.equal(await db.user.count({ where: { email: email("a") } }), 0);
    // El destinatario confirma con su propia contraseña: el tercero no puede ingresar.
    fresh(); assert.deepEqual(await act.confirmSignup(token, victimPw, true), { ok: true, petName: "Nube" });
    const u = await db.user.findUniqueOrThrow({ where: { email: email("a") }, include: { company: true } });
    assert.ok(await bcrypt.compare(victimPw, u.password!));
    assert.equal(await bcrypt.compare(attackerPw, u.password!), false, "la contraseña del tercero nunca se usa");
    assert.equal(u.company.accountKind, "PERSONAL");
    assert.equal((await tagRow(c.publicCode)).companyId, u.companyId);
    fresh(); assert.deepEqual(await act.inspectSignup(token), { ok: false, error: INVALID }, "un solo uso");
  });

  await t.test("«No fui yo»: anula la solicitud y las pendientes del correo, sin cuenta ni chapita", async () => {
    const c = tag();
    const t1 = await thirdParty(c, email("rechazo"));
    const c2 = tag();
    fresh(); await act.requestSignup(c2, { name: "Tercero", email: email("rechazo") }, pet, true);
    const t2 = tokenOf(email("rechazo"))!;
    // La segunda solicitud invalidó la primera (una vigente por correo); se rechaza la vigente.
    fresh(); assert.deepEqual(await act.rejectSignup(t2), { ok: true });
    fresh(); assert.deepEqual(await act.confirmSignup(t2, victimPw, true), { ok: false, error: INVALID });
    fresh(); assert.deepEqual(await act.confirmSignup(t1, victimPw, true), { ok: false, error: INVALID });
    fresh(); assert.deepEqual(await act.rejectSignup(t2), { ok: false, error: INVALID }, "rechazo de un solo uso");
    assert.equal(await db.user.count({ where: { email: email("rechazo") } }), 0);
    for (const x of [c, c2]) assert.deepEqual([(await tagRow(x.publicCode)).status, (await tagRow(x.publicCode)).companyId], ["UNASSIGNED", null]);
    assert.equal(await db.petSignupRequest.count({ where: { email: email("rechazo"), rejectedAt: null } }), 0, "todas las solicitudes del correo quedan rechazadas");
    const audit = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PET_SIGNUP_REJECTED" }, orderBy: { createdAt: "desc" } });
    assert.ok(!audit.metadata!.includes(email("rechazo")), "auditoría sin correo");
    assert.equal(await repo.checkClaimableCodes(c2), true, "la chapita sigue disponible para su comprador");
  });

  await t.test("confirmación concurrente: una sola cuenta y una sola activación", async () => {
    const c = tag();
    const token = await thirdParty(c, email("conc"));
    const pws = ["Clave-Uno-2026!a", "Clave-Dos-2026!b", "Clave-Tres-2026!c", "Clave-Cuatro-2026!d", "Clave-Cinco-2026!e"];
    const results = await Promise.all(pws.map(p => { fresh(); return act.confirmSignup(token, p, true); }));
    assert.equal(results.filter(r => r.ok).length, 1, JSON.stringify(results));
    assert.ok(results.filter(r => !r.ok).every(r => !r.ok && r.error === INVALID), "los demás reciben el error neutral");
    assert.equal(await db.user.count({ where: { email: email("conc") } }), 1);
    assert.equal(await db.petLegalAcceptance.count({ where: { userId: (await db.user.findUniqueOrThrow({ where: { email: email("conc") } })).id } }), 1);
    assert.equal(await db.petProfileRight.count({ where: { tagId: (await tagRow(c.publicCode)).id } }), 1);
  });

  await t.test("confirmar y rechazar a la vez: solo una de las dos acciones gana", async () => {
    const c = tag();
    const token = await thirdParty(c, email("carrera"));
    fresh(); const [a, b] = await Promise.all([act.confirmSignup(token, victimPw, true), act.rejectSignup(token)]);
    const users = await db.user.count({ where: { email: email("carrera") } });
    assert.equal([a.ok, b.ok].filter(Boolean).length, 1);
    assert.equal(users, a.ok ? 1 : 0);
    const req = await db.petSignupRequest.findFirstOrThrow({ where: { email: email("carrera") } });
    assert.equal(!!req.rejectedAt, b.ok);
  });

  await t.test("hashes de contraseña de solicitudes anteriores: purgados por la migración e inutilizables", async () => {
    assert.equal(await db.petSignupRequest.count({ where: { passwordHash: { not: null }, createdAt: { lt: new Date(Date.now() - 60_000) } } }), 0, "la migración dejó nulas las anteriores");
    // Una solicitud pendiente con formato anterior (hash del tercero) se completa solo con la contraseña del destinatario.
    const c = tag();
    const token = require("node:crypto").randomBytes(32).toString("base64url") as string;
    await db.petSignupRequest.create({ data: { email: email("legado"), name: "Tercero", passwordHash: await bcrypt.hash(attackerPw, 4), publicCode: c.publicCode,
      activationCodeHash: (require("../../lib/pet/codes") as typeof import("../../lib/pet/codes")).hashActivationCode(c.activationCode), petDraft: { name: "Nube", species: "Gato", breed: "", ageLabel: "" },
      termsVersion: "lab-anterior", privacyVersion: "lab-anterior", acceptedAt: new Date(), tokenHash: signup.hashSignupToken(token), expiresAt: new Date(Date.now() + 600_000) } });
    fresh(); assert.equal((await act.confirmSignup(token, victimPw, true)).ok, true);
    const u = await db.user.findUniqueOrThrow({ where: { email: email("legado") } });
    assert.equal(await bcrypt.compare(attackerPw, u.password!), false);
    assert.ok(await bcrypt.compare(victimPw, u.password!));
    const acc = await db.petLegalAcceptance.findFirstOrThrow({ where: { userId: u.id } });
    assert.deepEqual([acc.termsVersion, acc.privacyVersion], [signup.PET_TERMS_VERSION, signup.PET_PRIVACY_VERSION], "vale la aceptación del destinatario, versión vigente");
  });

  await t.test("cuentas existentes: nunca se vinculan ni se modifican", async () => {
    const org = await db.company.create({ data: { name: `Empresa ${sfx}`, accountKind: "ORGANIZATION" } });
    const existing = await db.user.create({ data: { companyId: org.id, email: email("existe"), role: "COMPANY_OWNER", password: "hash-original" } });
    const before = labOutbox.length;
    const c = tag();
    await thirdParty(c, email("existe")).catch(() => undefined);
    assert.equal(labOutbox.slice(before).filter(m => m.to === email("existe") && /#t=/.test(m.html)).length, 0, "sin enlace para un correo con cuenta");
    // Una cuenta creada por otra vía entre la solicitud y la confirmación tampoco se vincula.
    const c2 = tag();
    const token = await thirdParty(c2, email("tarde"));
    const late = await db.user.create({ data: { companyId: org.id, email: email("tarde"), role: "COLLABORATOR", password: "hash-tarde" } });
    fresh(); assert.match((await act.confirmSignup(token, victimPw, true) as { error: string }).error, /Si ya tienes cuenta, inicia sesión/);
    for (const [u, h] of [[existing, "hash-original"], [late, "hash-tarde"]] as const) {
      const after = await db.user.findUniqueOrThrow({ where: { id: u.id } });
      assert.deepEqual([after.password, after.companyId, after.role], [h, org.id, u.role]);
    }
    assert.deepEqual([(await tagRow(c2.publicCode)).status, (await tagRow(c2.publicCode)).companyId], ["UNASSIGNED", null]);
    fresh(); assert.deepEqual(await act.inspectSignup(token), { ok: false, error: INVALID }, "la solicitud fallida queda anulada");
  });

  await t.test("aceptación legal: sobrevive a la purga de solicitudes y a la eliminación de la cuenta", async () => {
    const u = await db.user.findUniqueOrThrow({ where: { email: email("a") } });
    await db.petSignupRequest.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 3 * 86_400_000) } });
    const marker = `smartnfc-pet-lab-${sfx}`;
    const dbName = (await db.$queryRaw<{ d: string }[]>`SELECT current_database() AS d`)[0].d;
    await db.$executeRawUnsafe(`ALTER DATABASE "${dbName}" SET smartnfc.pet_env = '${marker}'`);
    try {
      const fresh2 = new (require("@prisma/client").PrismaClient)() as PrismaClient;
      const r = await petMaintenance({ apply: true, db: fresh2, store: null, env: { DATABASE_URL: raw, PET_DB_EXPECTED_HOST: new URL(raw!).hostname, PET_DB_EXPECTED_NAME: dbName, PET_DB_MARKER: marker } });
      assert.ok(r.mode === "aplicado" && r.purgedSignupRequests >= 1);
      await fresh2.$disconnect();
    } finally { await db.$executeRawUnsafe(`ALTER DATABASE "${dbName}" RESET smartnfc.pet_env`); }
    assert.equal(await db.petSignupRequest.count({ where: { userId: u.id } }), 0, "solicitud temporal purgada");
    const kept = await db.petLegalAcceptance.findFirstOrThrow({ where: { userId: u.id } });
    assert.deepEqual([kept.termsVersion, kept.privacyVersion, kept.source], [signup.PET_TERMS_VERSION, signup.PET_PRIVACY_VERSION, "PET_SIGNUP_CONFIRM"]);
    await del.deletePetAccount({ userId: u.id, companyId: u.companyId }, { password: victimPw, confirmation: "ELIMINAR" }, db, null);
    assert.equal(await db.petLegalAcceptance.count({ where: { userId: u.id } }), 1, "constancia sin datos personales conservada");
  });

  await t.test("sin tokens, códigos ni contraseñas en registros", () => {
    const all = logged.join("\n");
    assert.ok(![victimPw, attackerPw, "Clave-Uno-2026!a"].some(p => all.includes(p)));
    assert.ok(!/#t=[A-Za-z0-9_-]{43}/.test(all) && !tags.some(x => all.includes(x.activationCode)));
  });
});
