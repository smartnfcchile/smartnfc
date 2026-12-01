import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Acciones de servidor del panel /dashboard/mascotas: persistencia y aislamiento entre tutores.
// Solo PostgreSQL desechable en loopback cuyo nombre incluya "pet_disposable". Nunca Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Panel del tutor: acciones de servidor persistentes y aisladas por cuenta", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  process.env.PET_TRUST_PROXY_HEADERS = "1"; // simula un proxy de confianza que fija x-forwarded-for
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": `192.0.2.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 8)}` }) };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const act = require("../../app/dashboard/mascotas/actions") as typeof import("../../app/dashboard/mascotas/actions");
  const { loadPanel } = require("../../lib/pet/panel-view") as typeof import("../../lib/pet/panel-view");

  const sfx = randomUUID().slice(0, 8);
  const tutor = async (name: string, accountKind: "PERSONAL" | "ORGANIZATION" = "PERSONAL") => {
    const company = await db.company.create({ data: { name: `Panel ${name} ${sfx}`, accountKind } });
    const user = await db.user.create({ data: { companyId: company.id, email: `panel-${name}-${sfx}@example.test`, role: "COMPANY_OWNER", name } });
    return { userId: user.id, companyId: company.id };
  };
  const A = await tutor("a"), B = await tutor("b"), ORG = await tutor("org", "ORGANIZATION");
  const as = (who: { userId: string; companyId: string } | null) => { session = who && { user: { id: who.userId, companyId: who.companyId } }; };
  const batch = await repo.createTagBatch({ label: "Panel " + sfx, quantity: 6 });
  const ok = <T extends { ok: boolean }>(r: T) => { assert.equal(r.ok, true, JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
  const fails = (r: { ok: boolean; error?: string }, re: RegExp) => { assert.equal(r.ok, false); assert.match(r.error!, re); };
  const newPet = { name: "Simón", species: "Perro", breed: "Golden", age: "4 años" };

  as(A);
  const pA = ok(await act.claimTag(batch[0], { newPet })).pets[0];
  as(B);
  const pB = ok(await act.claimTag(batch[1], { newPet: { ...newPet, name: "Rocco" } })).pets[0];

  await t.test("edición, visibilidad, foto, contactos, extravío y estado de chapita persisten", async () => {
    as(A);
    ok(await act.savePet(pA.id, { name: "Simón", breed: "Golden Retriever", age: "5 años", traits: ["Amistoso"], approach: ["Despacio."] }));
    ok(await act.setVisibility(pA.id, { breed: true, age: false, traits: true, approach: true }));
    ok(await act.setPhoto(pA.id, "/images/pet/simon.webp"));
    const withContact = ok(await act.addContact(pA.id, { name: "Familia", relation: "Tutora", phone: "+56 9 0000 0001", consent: true }));
    const contact = withContact.pets[0].contacts[0];
    ok(await act.setContact(contact.id, { visible: true, whatsapp: true, call: false }));
    ok(await act.setLost(pA.id, true, "Plaza ficticia"));
    ok(await act.setTagStatus(pA.tag.id!, "suspend"));

    // "Recarga": se vuelve a leer desde la base con una sesión nueva.
    const [p] = await loadPanel(A);
    assert.equal(p.age, "5 años");
    assert.deepEqual(p.visibility, { breed: true, age: false, traits: true, approach: true });
    assert.equal(p.photo, "/images/pet/simon.webp");
    assert.deepEqual([p.contacts[0].visible, p.contacts[0].whatsapp, p.contacts[0].call, p.contacts[0].phone], [true, true, false, "+56900000001"]);
    assert.equal(p.lost, true);
    assert.equal(p.lostPlace, "Plaza ficticia");
    assert.equal(p.tag.status, "pausada");
    ok(await act.setTagStatus(pA.tag.id!, "reactivate"));
    ok(await act.revokeContact(contact.id));
    const [p2] = await loadPanel(A);
    assert.equal(p2.tag.status, "activa");
    assert.equal(p2.contacts[0].revoked, true);
    assert.equal(p2.contacts[0].visible, false);
  });

  await t.test("validaciones: consentimiento obligatorio, foto fuera de lista y entradas inválidas", async () => {
    as(A);
    fails(await act.addContact(pA.id, { name: "X", relation: "", phone: "+56900000009", consent: false }), /consentimiento/);
    fails(await act.setPhoto(pA.id, "https://externo.example/foto.jpg"), /Foto no permitida/);
    fails(await act.savePet("../otro", { name: "X", breed: "", age: "" }), /Solicitud inválida/);
    fails(await act.setTagStatus(pA.tag.id!, "retire" as "suspend"), /Solicitud inválida/);
  });

  await t.test("B no puede leer ni modificar mascotas, contactos, chapitas ni lecturas de A", async () => {
    as(A);
    const [before] = await loadPanel(A);
    as(B);
    const mine = ok(await act.setLost(pB.id, false)).pets;
    assert.deepEqual(mine.map(p => p.id), [pB.id], "B solo ve sus mascotas");
    fails(await act.savePet(pA.id, { name: "Hackeado", breed: "", age: "" }), /no encontrada/);
    fails(await act.setVisibility(pA.id, { breed: false, age: false, traits: false, approach: false }), /no encontrada/);
    fails(await act.setPhoto(pA.id, "/images/pet/rocco.webp"), /no encontrada/);
    fails(await act.setLost(pA.id, false), /no encontrada/);
    fails(await act.addContact(pA.id, { name: "Intruso", relation: "", phone: "+56900000008", consent: true }), /no encontrada/);
    fails(await act.setContact(before.contacts[0].id, { visible: true, whatsapp: true, call: true }), /no encontrado/);
    fails(await act.setTagStatus(before.tag.id!, "suspend"), /no encontrada/);
    fails(await act.replaceTag(before.tag.id!, batch[2]), /no encontrada/);
    fails(await act.claimTag(batch[3], { petId: pA.id }), /no encontrada/);
    await assert.rejects(() => repo.getPetStats(B, pA.id), /no encontrada/);
    // Nada cambió para A.
    as(A);
    const [after] = await loadPanel(A);
    assert.deepEqual(after, before);
    assert.equal(await db.petContact.count({ where: { petId: pA.id } }), 1);
  });

  await t.test("reposición y alta con chapita nueva desde el panel", async () => {
    as(A);
    const replaced = ok(await act.replaceTag(pA.tag.id!, batch[4])).pets[0];
    assert.equal(replaced.tag.code, batch[4].publicCode);
    assert.equal(replaced.tag.status, "activa");
    const added = ok(await act.claimTag(batch[5], { newPet: { name: "Luna", species: "Gato", breed: "", age: "" } })).pets;
    assert.deepEqual(added.map(p => p.name), ["Simón", "Luna"]);
    fails(await act.createPet({ name: "Sin cupo", species: "Perro", breed: "", age: "" }), /máximo de mascotas/);
  });

  await t.test("sin sesión, sesión inválida o cuenta no personal: sin acceso", async () => {
    as(null);
    fails(await act.setLost(pA.id, true), /sesión expiró/);
    as({ userId: A.userId, companyId: B.companyId });
    fails(await act.setLost(pA.id, true), /sesión expiró/);
    as(ORG);
    fails(await act.createPet({ ...newPet, species: "Perro" }), /No autorizado/);
    await db.user.update({ where: { id: A.userId }, data: { isActive: false } });
    as(A);
    fails(await act.setLost(pA.id, true), /sesión expiró/);
    await db.user.update({ where: { id: A.userId }, data: { isActive: true } });
  });

  await t.test("lecturas: serie de 7 días, 30 días y totales almacenados", async () => {
    as(A);
    const tagId = (await loadPanel(A))[0].tag.id!;
    await db.$executeRaw`INSERT INTO "PetScanDaily" ("petId", "companyId", "day", "count") VALUES
      (${pA.id}, ${A.companyId}, CURRENT_DATE, 2), (${pA.id}, ${A.companyId}, CURRENT_DATE - 3, 4), (${pA.id}, ${A.companyId}, CURRENT_DATE - 20, 5), (${pA.id}, ${A.companyId}, CURRENT_DATE - 200, 7)`;
    await db.petScan.create({ data: { tagId, petId: pA.id, companyId: A.companyId } });
    const [p] = await loadPanel(A);
    assert.deepEqual(p.reads7d, [0, 0, 0, 4, 0, 0, 2]);
    assert.equal(p.reads30d, 11);
    assert.equal(p.readsTotal, 18);
    assert.notEqual(p.tag.lastRead, "Sin lecturas");
    as(B);
    assert.equal((await loadPanel(B))[0].readsTotal, 0);
  });
});
