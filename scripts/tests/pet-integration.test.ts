import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Solo PostgreSQL desechable en loopback cuyo nombre incluya "pet_disposable". Nunca Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("SmartNFC Pet: aislamiento, activación, reposición, concurrencia y retención (PostgreSQL real)", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const { getCompanyEntitlements } = require("../../lib/entitlements") as typeof import("../../lib/entitlements");
  const sfx = randomUUID().slice(0, 8);
  const tutor = async (name: string, accountKind: "PERSONAL" | "ORGANIZATION" | null = "PERSONAL") => {
    const company = await db.company.create({ data: { name: `Pet ${name} ${sfx}`, accountKind } });
    const user = await db.user.create({ data: { companyId: company.id, email: `${name}-${sfx}@example.test`, role: "COMPANY_OWNER" } });
    return { userId: user.id, companyId: company.id };
  };
  const A = await tutor("a"), B = await tutor("b"), ORG = await tutor("org", "ORGANIZATION"), LEGACY = await tutor("legacy", null);
  const batch = await repo.createTagBatch({ label: "Lote prueba " + sfx, quantity: 12 });
  let next = 0;
  const tag = () => batch[next++];
  const simon = { name: "Simón", species: "Perro", breed: "Golden Retriever", ageLabel: "4 años", traits: ["Amistoso"], approachTips: ["Acércate despacio."] };
  const rejects = (fn: () => Promise<unknown>, re: RegExp) => assert.rejects(fn, (e: Error) => re.test(e.message));

  await t.test("los códigos privados no se guardan en claro y el lote es único", async () => {
    const rows = await db.petTag.findMany({ where: { publicCode: { in: batch.map(c => c.publicCode) } } });
    assert.equal(rows.length, 12);
    for (const r of rows) assert.ok(r.activationCodeHash && !batch.some(c => c.activationCode === r.activationCodeHash));
  });

  const tA = tag();
  let simonId = "";
  await t.test("sin chapita no hay PET_PROFILES ni alta de mascotas", async () => {
    await rejects(() => repo.createPet(A, simon), /Activa una chapita/);
  });

  await t.test("la activación exige el par público+privado correcto y es de un solo uso", async () => {
    const tB = batch[11];
    await rejects(() => repo.claimTag(A, { publicCode: tA.publicCode, activationCode: "AAAABBBBCCCCDDDD", newPet: simon }), /inválido/);
    await rejects(() => repo.claimTag(A, { publicCode: tA.publicCode, activationCode: tB.activationCode, newPet: simon }), /inválido/);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: tA.publicCode } })).failedClaims, 2);
    const r = await repo.claimTag(A, { publicCode: tA.publicCode.toLowerCase(), activationCode: tA.activationCode, newPet: simon });
    simonId = r.petId;
    const row = await db.petTag.findUniqueOrThrow({ where: { id: r.tagId } });
    assert.equal(row.status, "ACTIVE"); assert.equal(row.activationCodeHash, null); assert.equal(row.activePetId, simonId);
    const e = await getCompanyEntitlements(A.companyId);
    assert.ok(e.capabilities.includes("PET_PROFILES")); assert.equal(e.limits.MAX_PETS, 1);
    await rejects(() => repo.claimTag(B, { publicCode: tA.publicCode, activationCode: tA.activationCode, newPet: simon }), /inválido/);
  });

  await t.test("solo cuentas PERSONAL activas: ni organizaciones ni cuentas sin clasificar", async () => {
    const t1 = tag();
    await rejects(() => repo.claimTag(ORG, { ...t1, newPet: simon }), /No autorizado/);
    await rejects(() => repo.claimTag(LEGACY, { ...t1, newPet: simon }), /No autorizado/);
    await rejects(() => db.pet.create({ data: { companyId: ORG.companyId, ownerUserId: ORG.userId, name: "X", species: "Perro" } }), /cuenta personal/);
    // FK compuesta: el dueño debe pertenecer al tenant de la mascota.
    await rejects(() => db.pet.create({ data: { companyId: A.companyId, ownerUserId: B.userId, name: "X", species: "Perro" } }), /Foreign key|foreign key/i);
    await db.company.update({ where: { id: B.companyId }, data: { isActive: false } });
    await rejects(() => repo.listPets(B), /No autorizado/);
    await db.company.update({ where: { id: B.companyId }, data: { isActive: true } });
    next--; // t1 sigue sin usar
  });

  await t.test("aislamiento entre cuentas: B no lee ni modifica nada de A", async () => {
    assert.equal(await repo.getPet(B, simonId), null);
    assert.deepEqual(await repo.listPets(B), []);
    await rejects(() => repo.updatePet(B, simonId, { name: "Robado" }), /no encontrada/);
    await rejects(() => repo.setLostMode(B, simonId, true, "x"), /no encontrada/);
    await rejects(() => repo.addContact(B, simonId, { name: "X", phone: "+56900000000", consentDeclared: true }), /no encontrada/);
    await rejects(() => repo.getPetStats(B, simonId), /no encontrada/);
    const tagA = await db.petTag.findFirstOrThrow({ where: { petId: simonId, status: "ACTIVE" } });
    await rejects(() => repo.suspendTag(B, tagA.id), /no encontrada/);
    await rejects(() => repo.replaceTag(B, tagA.id, tag()), /no encontrada/); next--;
    // Un actor con companyId ajeno (datos manipulados) no supera la revalidación.
    await rejects(() => repo.listPets({ userId: B.userId, companyId: A.companyId }), /No autorizado/);
    assert.equal((await repo.getPet(A, simonId))?.name, "Simón");
  });

  await t.test("cupo MAX_PETS y altas concurrentes serializadas", async () => {
    await rejects(() => repo.createPet(A, { name: "Luna", species: "Gato" }), /máximo/);
    const t2 = tag(), t3 = tag();
    await repo.claimTag(A, { ...t2, petId: simonId }).catch(() => undefined); // Simón ya tiene chapita activa
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: t2.publicCode } })).status, "UNASSIGNED");
    await repo.claimTag(A, { ...t2, newPet: { name: "Luna", species: "Gato" } });
    await repo.claimTag(A, { ...t3, newPet: { name: "Rocco", species: "Perro" } });
    await db.pet.updateMany({ where: { companyId: A.companyId, name: "Rocco" }, data: { archivedAt: new Date() } });
    const results = await Promise.allSettled([1, 2, 3, 4].map(i => repo.createPet(A, { name: "Paralela " + i, species: "Perro" })));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await db.pet.count({ where: { companyId: A.companyId, archivedAt: null } }), 3);
  });

  await t.test("activación concurrente de la misma chapita: una sola cuenta la obtiene", async () => {
    const t4 = tag();
    const r = await Promise.allSettled([repo.claimTag(A, { ...t4, newPet: { name: "A1", species: "Perro" } }), repo.claimTag(B, { ...t4, newPet: { name: "B1", species: "Perro" } })]);
    assert.equal(r.filter(x => x.status === "fulfilled").length, 1);
    assert.equal(await db.petProfileRight.count({ where: { tag: { publicCode: t4.publicCode } } }), 1);
  });

  let simonTag = "";
  await t.test("reposición atómica: misma mascota, sin cupo extra, código anterior neutral", async () => {
    const old = await db.petTag.findFirstOrThrow({ where: { petId: simonId, status: "ACTIVE" } });
    const rightsBefore = await db.petProfileRight.count({ where: { companyId: A.companyId } });
    const t5 = tag();
    const r = await repo.replaceTag(A, old.id, t5);
    simonTag = t5.publicCode;
    const [o, n] = await Promise.all([db.petTag.findUniqueOrThrow({ where: { id: old.id } }), db.petTag.findUniqueOrThrow({ where: { id: r.newTagId } })]);
    assert.equal(o.status, "REPLACED"); assert.equal(o.replacedById, n.id); assert.equal(o.activePetId, null);
    assert.equal(n.status, "ACTIVE"); assert.equal(n.petId, simonId); assert.equal(n.companyId, A.companyId);
    assert.equal(await db.petProfileRight.count({ where: { companyId: A.companyId } }), rightsBefore);
    assert.deepEqual(await repo.getPublicProfile(old.publicCode), { state: "inactive" });
    assert.equal(await repo.recordScan(old.publicCode), false);
    await rejects(() => repo.replaceTag(A, old.id, tag()), /no encontrada/); next--;
  });

  await t.test("restricciones de base: reposición, lecturas y chapita activa ligadas a la misma mascota y tenant", async () => {
    const luna = await db.pet.findFirstOrThrow({ where: { companyId: A.companyId, name: "Luna" } });
    const lunaTag = await db.petTag.findFirstOrThrow({ where: { petId: luna.id, status: "ACTIVE" } });
    const simonActive = await db.petTag.findUniqueOrThrow({ where: { publicCode: simonTag } });
    const replaced = await db.petTag.findFirstOrThrow({ where: { petId: simonId, status: "REPLACED" } });
    const bPet = await db.pet.findFirstOrThrow({ where: { companyId: B.companyId } }).catch(() => null);
    // Reposición apuntando a la chapita de otra mascota: FK triple.
    await assert.rejects(() => db.$executeRawUnsafe(`UPDATE "PetTag" SET "replacedById" = NULL WHERE id = $1`, replaced.id)); // trigger: no reescribible
    await assert.rejects(() => db.$executeRawUnsafe(`UPDATE "PetTag" SET status='REPLACED', "activePetId"=NULL, "replacedById"=$1 WHERE id=$2`, lunaTag.id, simonActive.id));
    // Lectura con chapita de Simón atribuida a Luna: FK triple.
    await assert.rejects(() => db.petScan.create({ data: { tagId: simonActive.id, petId: luna.id, companyId: A.companyId } }));
    if (bPet) await assert.rejects(() => db.petScan.create({ data: { tagId: simonActive.id, petId: bPet.id, companyId: B.companyId } }));
    // Segunda chapita activa para la misma mascota.
    await assert.rejects(() => db.$executeRawUnsafe(`UPDATE "PetTag" SET "activePetId" = $1 WHERE id = $2`, simonId, lunaTag.id));
    // Cambio de mascota, código público inmutable, sin mover datos entre empresas.
    await assert.rejects(() => db.petTag.update({ where: { id: lunaTag.id }, data: { petId: simonId, activePetId: simonId } }));
    await assert.rejects(() => db.petTag.update({ where: { id: lunaTag.id }, data: { publicCode: "ZZZZZZZZZZZZ" } }), /inmutable/);
    await assert.rejects(() => db.pet.update({ where: { id: luna.id }, data: { companyId: B.companyId } }));
    // Código privado reutilizable en una chapita ya activa: CHECK.
    await assert.rejects(() => db.petTag.update({ where: { id: lunaTag.id }, data: { activationCodeHash: "x".repeat(64) } }));
  });

  await t.test("suspensión: la ficha pública es neutral aunque la mascota esté extraviada", async () => {
    await repo.addContact(A, simonId, { name: "Camila (ficticio)", relation: "Tutora", phone: "+56 9 0000 0000", showPublic: true, allowWhatsapp: true, allowCall: true, consentDeclared: true });
    await repo.setLostMode(A, simonId, true, "Plaza ficticia");
    const active = await repo.getPublicProfile(simonTag);
    assert.equal(active.state, "active");
    if (active.state === "active") { assert.equal(active.pet.isLost, true); assert.equal(active.pet.contacts[0].phone, "+56900000000"); }
    const tagRow = await db.petTag.findUniqueOrThrow({ where: { publicCode: simonTag } });
    await repo.suspendTag(A, tagRow.id);
    assert.deepEqual(await repo.getPublicProfile(simonTag), { state: "inactive" });
    assert.equal(await repo.recordScan(simonTag), false);
    await repo.reactivateTag(A, tagRow.id);
    assert.equal((await repo.getPublicProfile(simonTag)).state, "active");
  });

  await t.test("contactos: consentimiento obligatorio, revocable, y visibilidad respetada", async () => {
    await rejects(() => repo.addContact(A, simonId, { name: "Sin consentimiento", phone: "+56900000001", consentDeclared: false }), /consentimiento/);
    const c = await repo.addContact(A, simonId, { name: "Diego (ficticio)", phone: "+56900000001", showPublic: false, allowCall: true, consentDeclared: true });
    let p = await repo.getPublicProfile(simonTag);
    assert.ok(p.state === "active" && p.pet.contacts.every(x => x.name !== "Diego (ficticio)"));
    await repo.setContactVisibility(A, c.id, { showPublic: true, allowWhatsapp: false, allowCall: true });
    p = await repo.getPublicProfile(simonTag);
    assert.ok(p.state === "active" && p.pet.contacts.some(x => x.name === "Diego (ficticio)"));
    await repo.revokeContactConsent(A, c.id);
    p = await repo.getPublicProfile(simonTag);
    assert.ok(p.state === "active" && p.pet.contacts.every(x => x.name !== "Diego (ficticio)"));
    await rejects(() => repo.setContactVisibility(A, c.id, { showPublic: true, allowWhatsapp: true, allowCall: true }), /no encontrado/);
    await assert.rejects(() => db.petContact.update({ where: { id: c.id }, data: { showPublic: true } }));
    await repo.updatePet(A, simonId, { showBreed: false, showTraits: false });
    p = await repo.getPublicProfile(simonTag);
    assert.ok(p.state === "active" && p.pet.breed === null && p.pet.traits.length === 0);
  });

  await t.test("lecturas: sin datos personales, agregado diario y retención de 90 días", async () => {
    assert.equal(await repo.recordScan(simonTag), true);
    assert.equal(await repo.recordScan(simonTag, "DIRECT"), true);
    const stats = await repo.getPetStats(A, simonId);
    assert.equal(stats.last7Days, 2); assert.equal(stats.total, 2);
    const scan = await db.petScan.findFirstOrThrow({ where: { petId: simonId } });
    assert.deepEqual(Object.keys(scan).sort(), ["companyId", "createdAt", "id", "petId", "source", "tagId"]);
    await db.petScan.updateMany({ where: { petId: simonId }, data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    assert.ok(await repo.purgeExpiredScans() >= 2);
    assert.equal(await db.petScan.count({ where: { petId: simonId } }), 0);
    assert.equal((await repo.getPetStats(A, simonId)).total, 2);
  });

  await t.test("eliminación de cuenta: borra datos Pet y retira chapitas de forma terminal", async () => {
    const codes = (await db.petTag.findMany({ where: { companyId: A.companyId }, select: { id: true, publicCode: true } }));
    const deleted = await repo.deletePetAccountData(A.companyId);
    assert.ok(deleted >= 3);
    for (const model of ["pet", "petContact", "petScan", "petScanDaily", "petProfileRight"] as const)
      assert.equal(await (db[model] as unknown as { count: (a: object) => Promise<number> }).count({ where: { companyId: A.companyId } }), 0);
    const tags = await db.petTag.findMany({ where: { id: { in: codes.map(c => c.id) } } });
    assert.ok(tags.every(x => x.status === "RETIRED" && !x.petId && !x.companyId && !x.activationCodeHash));
    assert.deepEqual(await repo.getPublicProfile(codes[0].publicCode), { state: "inactive" });
    await assert.rejects(() => db.petTag.update({ where: { id: tags[0].id }, data: { status: "UNASSIGNED" } }), /retirada/);
  });
});
