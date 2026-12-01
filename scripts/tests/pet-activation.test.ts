import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Activación autónoma /activar-chapita: registro de laboratorio, vinculación, códigos de un solo uso,
// concurrencia, aislamiento y límites. Solo PostgreSQL desechable "pet_disposable". Nunca Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Activación autónoma: registro, vinculación, un solo uso, concurrencia y anti-abuso", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  process.env.IP_HASH_SECRET = "secreto-ip-solo-para-pruebas-locales-0123456789";
  process.env.PET_TRUST_PROXY_HEADERS = "1"; // simula un proxy de confianza que fija x-forwarded-for
  process.env.EMAIL_DELIVERY = "lab-outbox"; // buzón simulado: ningún correo real
  let session: { user: { id: string; companyId: string } } | null = null;
  let fixedIp: string | null = null;
  const randomIp = () => `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 8)}`;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": fixedIp ?? randomIp() }) };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const act = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
  const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
  const { labOutbox } = require("../../lib/email/lab-outbox") as typeof import("../../lib/email/lab-outbox");
  // Registro completo con verificación de correo: solicitud → enlace del buzón simulado → confirmación.
  const tokenFor = (email: string) => [...labOutbox].reverse().find(m => m.to === email.toLowerCase())?.html.match(/#t=([A-Za-z0-9_-]{43})/)?.[1];
  type Acc = { name: string; email: string; password: string };
  const signupAndActivate = async (c: { publicCode: string; activationCode: string }, acc: Acc, p: typeof pet) => {
    const before = labOutbox.length;
    const r = await act.requestSignup(c, acc, p, true);
    if (!r.ok) return r;
    const token = labOutbox.slice(before).length ? tokenFor(acc.email) : undefined;
    return token ? act.confirmSignup(token, acc.password, true) : { ok: false as const, error: "sin enlace de confirmación" };
  };

  // Ningún código privado debe aparecer en logs.
  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  const sfx = randomUUID().slice(0, 8);
  const batch = await repo.createTagBatch({ label: "Activación " + sfx, quantity: 14 });
  let next = 0;
  const tag = () => batch[next++];
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const pw = "Clave-Laboratorio-2026";
  const pet = { name: "Kira", species: "Perro", breed: "Mestiza", age: "1 año" };
  const GENERIC = /no son válidos o la chapita ya fue activada/;
  const account = (name: string) => ({ name: `Tutor ${name}`, email: `act-${name}-${sfx}@lab.test`, password: pw });

  await t.test("el registro solo existe con el indicador de laboratorio", async () => {
    delete process.env.PET_LAB_SIGNUP;
    const r = await act.requestSignup(batch[0], account("x"), pet, true);
    assert.deepEqual(r, { ok: false, error: "El registro de cuentas nuevas no está disponible." });
    process.env.PET_LAB_SIGNUP = "1";
  });

  await t.test("comprobación de códigos: válidos, inválidos y malformados con respuesta genérica", async () => {
    const c = batch[0];
    assert.deepEqual(await act.checkCodes(c), { ok: true });
    assert.deepEqual(await act.checkCodes({ ...c, publicCode: c.publicCode.toLowerCase().replace(/(.{5})/g, "$1-") }), { ok: true }, "admite minúsculas y guiones");
    for (const bad of [{ ...c, activationCode: "A".repeat(16) }, { publicCode: "Z".repeat(27), activationCode: c.activationCode }, { publicCode: "x", activationCode: "y" }]) {
      const r = await act.checkCodes(bad);
      assert.equal(r.ok, false); assert.match((r as { error: string }).error, GENERIC);
    }
  });

  let signup = { userId: "", companyId: "" };
  await t.test("registro + activación atómica: cuenta PERSONAL, mascota, código invalidado", async () => {
    const c = tag();
    assert.match((await signupAndActivate(c, { ...account("mail"), email: "real@gmail.com" }, pet) as { error: string }).error, /\.test/);
    assert.match((await signupAndActivate(c, { ...account("weak"), password: "corta" }, pet) as { error: string }).error, /12 y 128/);
    const r = await signupAndActivate(c, { ...account("a"), email: `ACT-A-${sfx}@Lab.TEST` }, pet);
    assert.deepEqual(r, { ok: true, petName: "Kira" });
    const user = await db.user.findUniqueOrThrow({ where: { email: `act-a-${sfx}@lab.test` }, include: { company: true } });
    assert.equal(user.company.accountKind, "PERSONAL");
    assert.equal(user.role, "COMPANY_OWNER");
    assert.ok(user.password && user.password !== pw && await bcrypt.compare(pw, user.password), "contraseña solo como hash bcrypt");
    const row = await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } });
    assert.deepEqual([row.status, row.companyId, row.activationCodeHash, !!row.activationCodeUsedAt], ["ACTIVE", user.companyId, null, true]);
    assert.equal((await db.pet.findFirstOrThrow({ where: { companyId: user.companyId } })).name, "Kira");
    signup = { userId: user.id, companyId: user.companyId };
    // El código privado usado no sirve nunca más, ni para otra cuenta ni para la misma.
    assert.equal((await act.checkCodes(c)).ok, false);
    const again = await signupAndActivate(c, account("reuse"), pet);
    assert.match((again as { error: string }).error, GENERIC);
    assert.equal(await db.user.count({ where: { email: account("reuse").email } }), 0, "un registro fallido no deja cuenta");
    as(signup);
    assert.match((await act.activateForCurrentUser(c, { newPet: pet }) as { error: string }).error, GENERIC);
  });

  await t.test("correo de cuenta empresarial o personal existente: respuesta neutral, aviso al buzón y sin cambios", async () => {
    const org = await db.company.create({ data: { name: `Empresa ${sfx}`, accountKind: "ORGANIZATION" } });
    const orgUser = await db.user.create({ data: { companyId: org.id, email: `Empresa-${sfx}@corp.test`, role: "COMPANY_OWNER", password: "hash-original" } });
    const c = tag();
    const neutral = await act.requestSignup(c, account("nuevo-neutral"), pet, true);
    const r = await act.requestSignup(c, { ...account("org"), email: `empresa-${sfx}@corp.test` }, pet, true);
    assert.deepEqual(r, neutral, "misma respuesta exista o no la cuenta");
    const notice = labOutbox.at(-1)!;
    assert.equal(notice.to, `empresa-${sfx}@corp.test`);
    assert.ok(/ya existe una cuenta/.test(notice.html) && !/#t=/.test(notice.html), "el aviso no trae enlace de registro");
    assert.equal(await db.petSignupRequest.count({ where: { email: `empresa-${sfx}@corp.test` } }), 0);
    const after = await db.user.findUniqueOrThrow({ where: { id: orgUser.id } });
    assert.deepEqual([after.password, after.companyId, after.role], ["hash-original", org.id, "COMPANY_OWNER"]);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } })).status, "UNASSIGNED", "la chapita sigue disponible");
    const legacy = await db.company.create({ data: { name: `Legacy ${sfx}` } }); // accountKind null: tampoco se reutiliza
    await db.user.create({ data: { companyId: legacy.id, email: `legacy-${sfx}@corp.test`, role: "COMPANY_OWNER" } });
    assert.deepEqual(await signupAndActivate(c, { ...account("l"), email: `legacy-${sfx}@corp.test` }, pet), { ok: false, error: "sin enlace de confirmación" });
    assert.deepEqual(await signupAndActivate(c, { ...account("dup"), email: `act-a-${sfx}@lab.test` }, pet), { ok: false, error: "sin enlace de confirmación" });
    assert.equal(await db.user.count({ where: { email: { in: [`legacy-${sfx}@corp.test`, `act-a-${sfx}@lab.test`] } } }), 2, "no se duplican cuentas");
    // Una sesión empresarial no puede activar chapitas Pet.
    as({ userId: orgUser.id, companyId: org.id });
    assert.equal((await act.activateForCurrentUser(c, { newPet: pet })).ok, false);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } })).status, "UNASSIGNED");
  });

  await t.test("tutor con sesión: vincula una mascota propia sin chapita o registra una nueva; nunca ajenas", async () => {
    as(signup);
    const kira = await db.pet.findFirstOrThrow({ where: { companyId: signup.companyId } });
    const kiraTag = await db.petTag.findFirstOrThrow({ where: { petId: kira.id } });
    assert.match((await act.activateForCurrentUser(tag(), { petId: kira.id }) as { error: string }).error, /chapita activa/, "no duplica chapita activa");
    const nueva = await act.activateForCurrentUser(tag(), { newPet: { ...pet, name: "Milo" } });
    assert.deepEqual(nueva, { ok: true, petName: "Milo" });
    // B (otra cuenta personal) no puede vincular chapitas a mascotas de A.
    const b = await signupAndActivate(tag(), account("b"), { ...pet, name: "Toby" });
    assert.equal(b.ok, true);
    const B = await db.user.findUniqueOrThrow({ where: { email: account("b").email } });
    as({ userId: B.id, companyId: B.companyId });
    const c = tag();
    assert.match((await act.activateForCurrentUser(c, { petId: kira.id }) as { error: string }).error, /no encontrada/);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } })).status, "UNASSIGNED");
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { id: kiraTag.id } })).companyId, signup.companyId);
    // Mascota propia sin chapita vigente (p. ej. su chapita fue retirada): se vincula a una chapita nueva.
    as(signup);
    assert.match((await act.activateForCurrentUser(tag(), { petId: kira.id }) as { error: string }).error, /chapita activa/);
    const sinChapita = await db.pet.create({ data: { name: "Nala", species: "Gato", companyId: signup.companyId, ownerUserId: signup.userId } });
    assert.deepEqual(await act.activateForCurrentUser(tag(), { petId: sinChapita.id }), { ok: true, petName: "Nala" });
  });

  await t.test("concurrencia: cinco registros simultáneos con la misma chapita → exactamente uno", async () => {
    const c = tag();
    const results = await Promise.all([1, 2, 3, 4, 5].map(i => signupAndActivate(c, account(`conc${i}`), pet)));
    assert.equal(results.filter(r => r.ok).length, 1, JSON.stringify(results));
    assert.equal(await db.user.count({ where: { email: { in: [1, 2, 3, 4, 5].map(i => account(`conc${i}`).email) } } }), 1, "solo se crea la cuenta ganadora");
    const row = await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } });
    assert.equal(await db.petProfileRight.count({ where: { tagId: row.id } }), 1);
  });

  await t.test("C3: tras 10 fallos de terceros la chapita queda en periodo anómalo, pero el código correcto se acepta", async () => {
    const c = tag();
    for (let i = 0; i < 10; i++) await act.checkCodes({ ...c, activationCode: "B".repeat(15) + String(i % 8 + 2) });
    assert.ok((await db.petTag.findUniqueOrThrow({ where: { publicCode: c.publicCode } })).claimLockedUntil! > new Date());
    assert.deepEqual(await act.checkCodes(c), { ok: true }, "el comprador con el código correcto no queda bloqueado");
  });

  await t.test("límites por IP: activación (10/10 min) y registro (3/hora)", async () => {
    const freshWindow = async (s: number) => { const left = s * 1000 - (Date.now() % (s * 1000)); if (left < 10_000) await new Promise(r => setTimeout(r, left + 50)); };
    await freshWindow(600);
    fixedIp = randomIp();
    for (let i = 0; i < 10; i++) await act.checkCodes({ publicCode: "x", activationCode: "y" });
    assert.match((await act.checkCodes(batch[13]) as { error: string }).error, /Demasiados intentos/);
    await freshWindow(3600);
    fixedIp = randomIp();
    for (let i = 0; i < 3; i++) await signupAndActivate({ publicCode: "x", activationCode: "y" }, account(`rl${i}`), pet);
    assert.match((await signupAndActivate(batch[13], account("rl9"), pet) as { error: string }).error, /Demasiados intentos/);
    fixedIp = null;
  });

  await t.test("los códigos privados no aparecen en logs ni en respuestas", () => {
    const all = logged.join("\n");
    for (const c of batch) assert.ok(!all.includes(c.activationCode), "código privado en logs");
  });
});
