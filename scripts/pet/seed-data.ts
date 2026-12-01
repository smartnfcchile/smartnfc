import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Datos ficticios del laboratorio SmartNFC Pet, compartidos por la semilla local (seed-lab.ts) y la del Preview
// (seed-preview.ts). Cada entrada aplica sus propias guardas de base antes de llamar a esta función. Devuelve las
// líneas del archivo de credenciales; nunca escribe en la consola.
export async function seedFictitiousPetLab({ db, repo, bcrypt, header }: {
  db: PrismaClient; repo: typeof import("../../lib/pet/repo"); bcrypt: { hash(s: string, rounds: number): Promise<string> }; header: string;
}) {
  const accounts = [
    { company: "Laboratorio Pet · Tutora A (ficticio)", email: "tutora.a@smartnfc-pet.test", name: "Camila Prueba", pets: [
      { name: "Simón", species: "Perro", breed: "Golden Retriever", ageLabel: "4 años", photo: "/images/pet/simon.webp",
        traits: ["Amistoso", "Juguetón", "Se asusta con ruidos fuertes"], approachTips: ["Acércate despacio y háblale con calma.", "Ofrécele la mano para que te huela."],
        contact: { name: "Familia de Simón (ficticio)", relation: "Tutora", phone: "+56900000001" }, reads: [3, 1, 4, 0, 2, 5, 2] },
      { name: "Luna", species: "Gato", breed: "Mestiza", ageLabel: "2 años", photo: "/images/pet/luna.webp",
        traits: ["Tímida", "Curiosa"], approachTips: ["No intentes tomarla en brazos."],
        contact: { name: "Camila (ficticio)", relation: "Tutora", phone: "+56900000002" }, reads: [0, 0, 1, 0, 0, 2, 0] },
    ] },
    { company: "Laboratorio Pet · Tutor B (ficticio)", email: "tutor.b@smartnfc-pet.test", name: "Bruno Prueba", pets: [
      { name: "Rocco", species: "Perro", breed: "Beagle", ageLabel: "6 años", photo: "/images/pet/rocco.webp",
        traits: ["Sociable", "Glotón"], approachTips: ["Llámalo por su nombre.", "Tiene buen carácter con niños."],
        contact: { name: "Bruno (ficticio)", relation: "Tutor", phone: "+56900000003" }, reads: [1, 0, 0, 2, 1, 0, 1] },
    ] },
  ];
  const lines = [header, ""];
  const batch = await repo.createTagBatch({ label: `Laboratorio ${new Date().toISOString()}`, quantity: accounts.reduce((n, a) => n + a.pets.length, 0) + 6 });
  let next = 0;

  for (const acc of accounts) {
    const password = randomBytes(12).toString("base64url");
    const hash = await bcrypt.hash(password, 10);
    let user = await db.user.findUnique({ where: { email: acc.email }, select: { id: true, companyId: true } });
    if (!user) {
      const company = await db.company.create({ data: { name: acc.company, accountKind: "PERSONAL" } });
      user = await db.user.create({ data: { companyId: company.id, email: acc.email, name: acc.name, role: "COMPANY_OWNER", password: hash }, select: { id: true, companyId: true } });
    } else {
      await db.user.update({ where: { id: user.id }, data: { password: hash, isActive: true, status: "ACTIVE" } });
    }
    const actor = { userId: user.id, companyId: user.companyId };
    lines.push(`Correo: ${acc.email}`, `Contraseña: ${password}`);

    if (await db.pet.count({ where: { companyId: actor.companyId } }) === 0) {
      for (const p of acc.pets) {
        const codes = batch[next++];
        const { petId, tagId } = await repo.claimTag(actor, { ...codes, newPet: { name: p.name, species: p.species, breed: p.breed, ageLabel: p.ageLabel, traits: p.traits, approachTips: p.approachTips } });
        await repo.setPetPhoto(actor, petId, p.photo);
        await repo.addContact(actor, petId, { ...p.contact, consentDeclared: true, showPublic: true, allowWhatsapp: true, allowCall: true });
        // Lecturas ficticias de los últimos 7 días (detalle + agregado diario).
        for (const [i, count] of p.reads.entries()) {
          if (!count) continue;
          const at = new Date(Date.now() - (6 - i) * 86_400_000);
          await db.petScan.createMany({ data: Array.from({ length: count }, () => ({ tagId, petId, companyId: actor.companyId, source: "UNKNOWN" as const, createdAt: at })) });
          await db.$executeRaw`INSERT INTO "PetScanDaily" ("petId", "companyId", "day", "count") VALUES (${petId}, ${actor.companyId}, CURRENT_DATE - ${6 - i}::int, ${count})
            ON CONFLICT ("petId", "day") DO UPDATE SET "count" = EXCLUDED."count"`;
        }
      }
    }
    lines.push("");
  }

  // Superadmin ficticio del laboratorio (módulo /superadmin/mascotas).
  {
    const email = "superadmin@smartnfc-pet.test";
    const password = randomBytes(12).toString("base64url") + "-A1";
    const hash = await bcrypt.hash(password, 10);
    const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) await db.user.update({ where: { id: existing.id }, data: { password: hash, role: "SUPERADMIN", isActive: true, status: "ACTIVE" } });
    else {
      const company = await db.company.create({ data: { name: "Laboratorio Pet · Administración (ficticio)", accountKind: "ORGANIZATION" } });
      await db.user.create({ data: { companyId: company.id, email, name: "Superadmin Laboratorio", role: "SUPERADMIN", password: hash } });
    }
    lines.push("Superadmin (solo laboratorio):", `Correo: ${email}`, `Contraseña: ${password}`, "");
  }

  lines.push("Chapitas de prueba sin activar (código público / código privado):");
  for (const c of batch.slice(next)) lines.push(`${c.publicCode} / ${c.activationCode}`);
  return { lines, accounts: accounts.length };
}
