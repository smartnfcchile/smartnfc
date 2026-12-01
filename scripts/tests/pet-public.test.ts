import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Ficha pública /pet/[code]: datos autorizados, estados neutrales, lecturas y límites anti-abuso.
// Solo PostgreSQL desechable en loopback cuyo nombre incluya "pet_disposable". Nunca Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Ficha pública: exposición mínima, estados neutrales, lecturas y anti-abuso", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  process.env.IP_HASH_SECRET = "secreto-ip-solo-para-pruebas-locales-0123456789";
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const pub = require("../../lib/pet/public") as typeof import("../../lib/pet/public");
  const codes = require("../../lib/pet/codes") as typeof import("../../lib/pet/codes");

  const sfx = randomUUID().slice(0, 8);
  const ip = () => `198.51.100.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 8)}`; // claves únicas por prueba
  const company = await db.company.create({ data: { name: `Público ${sfx}`, accountKind: "PERSONAL" } });
  const user = await db.user.create({ data: { companyId: company.id, email: `pub-${sfx}@example.test`, role: "COMPANY_OWNER" } });
  const A = { userId: user.id, companyId: company.id };
  const batch = await repo.createTagBatch({ label: "Público " + sfx, quantity: 4 });
  const { petId, tagId } = await repo.claimTag(A, { ...batch[0], newPet: { name: "Simón", species: "Perro", breed: "Golden Retriever", ageLabel: "4 años", traits: ["Amistoso"], approachTips: ["Despacio."] } });
  await repo.setPetPhoto(A, petId, "/images/pet/simon.webp");
  const visible = await repo.addContact(A, petId, { name: "Visible Pública", phone: "+56911111111", consentDeclared: true, showPublic: true, allowWhatsapp: true, allowCall: true });
  await repo.addContact(A, petId, { name: "Oculta Privada", phone: "+56922222222", consentDeclared: true, showPublic: false, allowWhatsapp: true, allowCall: true });
  const revoked = await repo.addContact(A, petId, { name: "Revocada Privada", phone: "+56933333333", consentDeclared: true, showPublic: true, allowWhatsapp: true, allowCall: true });
  await repo.revokeContactConsent(A, revoked.id);
  const code = batch[0].publicCode;
  // Evita que una serie de solicitudes cruce el borde de una ventana fija del limitador.
  const freshWindow = async (seconds: number) => { const left = seconds * 1000 - (Date.now() % (seconds * 1000)); if (left < 10_000) await new Promise(r => setTimeout(r, left + 50)); };

  await t.test("tokens nuevos de ≥128 bits; códigos ficticios previos siguen siendo válidos", () => {
    assert.ok(code.length * Math.log2(29) >= 128, `entropía ${code.length * Math.log2(29)}`);
    assert.ok(codes.isPublicCodeShape(code) && codes.isPublicCodeShape("4TMBDPFSTKZJ"));
    assert.ok(!codes.isPublicCodeShape("ABC") && !codes.isPublicCodeShape("0".repeat(27)));
  });

  await t.test("ficha activa sin sesión: solo datos y contactos autorizados", async () => {
    const r = await pub.resolvePublicPet(code.toLowerCase(), ip());
    assert.equal(r.state, "active");
    assert.ok(r.state === "active");
    assert.deepEqual(r.pet.contacts.map(c => c.name), ["Visible Pública"]);
    const json = JSON.stringify(r);
    for (const leaked of ["Oculta Privada", "+56922222222", "Revocada Privada", "+56933333333", user.email, user.id, company.id, petId, tagId, "activationCode"])
      assert.ok(!json.includes(leaked), `expone ${leaked}`);
  });

  await t.test("cambios del tutor y modo extraviado se reflejan de inmediato", async () => {
    await repo.updatePet(A, petId, { showBreed: false, ageLabel: "5 años" });
    await repo.setContactVisibility(A, visible.id, { showPublic: true, allowWhatsapp: true, allowCall: false });
    await repo.setLostMode(A, petId, true, "Plaza ficticia");
    let r = await pub.resolvePublicPet(code, ip());
    assert.ok(r.state === "active");
    assert.equal(r.pet.breed, null);
    assert.equal(r.pet.age, "5 años");
    assert.deepEqual([r.pet.contacts[0].whatsapp, r.pet.contacts[0].call], [true, false]);
    assert.deepEqual([r.pet.lost, r.pet.lostPlace, typeof r.pet.lostSince], [true, "Plaza ficticia", "string"]);
    await repo.setLostMode(A, petId, false);
    await repo.setContactVisibility(A, visible.id, { showPublic: false, allowWhatsapp: true, allowCall: true });
    r = await pub.resolvePublicPet(code, ip());
    assert.ok(r.state === "active");
    assert.deepEqual([r.pet.lost, r.pet.lostPlace, r.pet.lostSince, r.pet.contacts.length], [false, null, null, 0]);
    await repo.setContactVisibility(A, visible.id, { showPublic: true, allowWhatsapp: true, allowCall: true });
  });

  await t.test("lecturas: una por visitante y chapita, origen solo si está marcado, reflejadas en estadísticas", async () => {
    const before = await repo.getPetStats(A, petId);
    const v1 = ip(), v2 = ip();
    assert.equal(await pub.registerPublicScan(code, v1, pub.scanSource("qr")), true);
    assert.equal(await pub.registerPublicScan(code, v1, pub.scanSource("qr")), false, "recargas del mismo visitante no inflan");
    assert.equal(await pub.registerPublicScan(code, v2, pub.scanSource("cualquier-cosa")), true);
    const after = await repo.getPetStats(A, petId);
    assert.equal(after.total - before.total, 2);
    assert.equal(after.last7Days - before.last7Days, 2);
    const sources = (await db.petScan.findMany({ where: { petId }, select: { source: true } })).map(s => s.source).sort();
    assert.deepEqual(sources, ["QR_MARKED", "UNKNOWN"]);
    assert.equal(pub.scanSource("nfc"), "NFC_MARKED");
    assert.equal(pub.scanSource(undefined), "UNKNOWN");
    const cols = Object.keys((await db.petScan.findFirstOrThrow({ where: { petId } })));
    assert.deepEqual(cols.sort(), ["companyId", "createdAt", "id", "petId", "source", "tagId"], "sin IP, ubicación ni identificadores del visitante");
  });

  await t.test("estados neutrales idénticos: inexistente, malformado, sin asignar, suspendida, reemplazada y retirada", async () => {
    const neutral = { state: "inactive" };
    assert.deepEqual(await pub.resolvePublicPet("Z".repeat(27), ip()), neutral);
    assert.deepEqual(await pub.resolvePublicPet("<script>", ip()), neutral);
    assert.deepEqual(await pub.resolvePublicPet(batch[3].publicCode, ip()), neutral, "sin asignar");
    await repo.suspendTag(A, tagId);
    assert.deepEqual(await pub.resolvePublicPet(code, ip()), neutral, "suspendida");
    assert.equal(await pub.registerPublicScan(code, ip(), "UNKNOWN"), false, "suspendida no registra lecturas");
    await repo.reactivateTag(A, tagId);
    await repo.replaceTag(A, tagId, batch[1]);
    assert.deepEqual(await pub.resolvePublicPet(code, ip()), neutral, "reemplazada");
    const r = await pub.resolvePublicPet(batch[1].publicCode, ip());
    assert.ok(r.state === "active" && r.pet.name === "Simón", "la chapita nueva muestra la ficha");
    await repo.deletePetAccountData(company.id);
    assert.deepEqual(await pub.resolvePublicPet(batch[1].publicCode, ip()), neutral, "retirada");
  });

  await t.test("anti-abuso: enumeración y exceso de solicitudes devuelven el estado neutral", async () => {
    const c2 = await db.company.create({ data: { name: `Público B ${sfx}`, accountKind: "PERSONAL" } });
    const u2 = await db.user.create({ data: { companyId: c2.id, email: `pub-b-${sfx}@example.test`, role: "COMPANY_OWNER" } });
    await repo.claimTag({ userId: u2.id, companyId: c2.id }, { ...batch[2], newPet: { name: "Rocco", species: "Perro" } });
    const good = batch[2].publicCode;
    const attacker = ip(), honest = ip();
    await freshWindow(600);
    for (let i = 0; i < 10; i++) await pub.resolvePublicPet(codes.randomCode(27), attacker);
    assert.deepEqual(await pub.resolvePublicPet(good, attacker), { state: "inactive" }, "tras 10 fallos la IP queda limitada");
    assert.equal(await pub.registerPublicScan(good, attacker, "UNKNOWN"), false);
    assert.equal((await pub.resolvePublicPet(good, honest)).state, "active", "otros visitantes no se ven afectados");
    const flooder = ip();
    await freshWindow(60);
    for (let i = 0; i < 30; i++) assert.equal((await pub.resolvePublicPet(good, flooder)).state, "active");
    assert.deepEqual(await pub.resolvePublicPet(good, flooder), { state: "inactive" }, "más de 30 por minuto");
    const keys = await db.publicRateLimit.findMany({ where: { action: { startsWith: "PET_" } }, select: { keyHash: true } });
    assert.ok(keys.length > 0 && keys.every(k => /^[0-9a-f]{64}$/.test(k.keyHash) && !k.keyHash.includes("198.51.100")), "IP solo como hash");
  });
});
