import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · E1.4 — registro de claves de tarjetas autorizadas sobre PostgreSQL DESECHABLE.
// Ceremonia FICTICIA en memoria (clave de «producción» de prueba, nunca escrita en disco) → registro público →
// autorización en SmartNFC → solo se aceptan manifiestos de esa clave; LAB rechazado cuando hay una clave autorizada;
// revocación irreversible; protecciones de la base (sin eliminar, sin editar, solo PRODUCTION). Datos 100 % ficticios.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.4: solo claves autorizadas; LAB rechazado con clave de producción; revocación", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const rc = require("../../lib/production/reconcile") as typeof import("../../lib/production/reconcile");
  const reg = require("../../lib/production/card-key-registry") as typeof import("../../lib/production/card-key-registry");
  const gen = require("../../lib/production/card-generation") as typeof import("../../lib/production/card-generation");
  const cus = require("../../lib/production/card-key-custody") as typeof import("../../lib/production/card-key-custody");
  const kr = require("../../lib/production/card-key-registration") as typeof import("../../lib/production/card-key-registration");
  const { createCardKey } = require("../../lib/production/card-kit") as typeof import("../../lib/production/card-kit");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);
  // Esta prueba deja la base sin claves autorizadas al terminar (otras pruebas usan claves LAB).
  assert.equal(await db.activationCardKeyAuthorization.count({ where: { status: "AUTHORIZED" } }), 0, "la base de pruebas no debe tener claves autorizadas previas");

  const sfx = randomUUID().slice(0, 8);
  const c = await db.company.create({ data: { name: `E1.4 ${sfx}`, accountKind: null } });
  const SA = (await db.user.create({ data: { companyId: c.id, email: `e14-${sfx}@example.test`, role: "SUPERADMIN" } })).id;
  const PM = await db.productSku.create({ data: { sku: `E14-PM-${sfx}`.toUpperCase(), name: "Modelo PM", line: "PET", specStatus: "CONFIRMED", active: true, attributes: {} } });
  const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
  let created: Awaited<ReturnType<typeof nb.createCommercialBatch>>;
  try { created = await nb.createCommercialBatch({ line: "PET", label: `Lote E1.4 ${sfx}`, notes: null, lines: [{ skuId: PM.id, quantity: 10 }], requestKey: randomUUID(), actorUserId: SA }, db); }
  finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
  if (created.status !== "created") throw new Error("lote no creado");
  const batchId = created.batchId;
  await nb.confirmPrivateFile({ batchId, fileSha256: created.privateFile.sha256, actorUserId: SA }, db);
  const man = await core.regenerateManifest(batchId, db);
  const base = { privateCsvText: created.privateFile.csv, manifestText: man.text, confirmedPrivateFileSha256: created.privateFile.sha256 };
  const importM = (g: { cardManifest: { text: string; sha256: string } }, reason: string | null = null) =>
    rc.importCardManifest({ batchId, manifestText: g.cardManifest.text, approvedSha256: g.cardManifest.sha256, actorUserId: SA, reason, destructionConfirmed: !!reason, destructionWitness: null }, db);

  // Ceremonia FICTICIA (solo memoria) y su registro público, como lo produce la herramienta tras verificar los respaldos.
  const cer = await cus.createKeyCeremony({ purpose: "PRODUCTION", label: "FICTICIA prueba E1.4" });
  const verified = await Promise.all(cer.backups.map(b => cus.verifyBackup(b.text, b.passphrase)));
  const registration = (k: typeof cer, purpose: "LAB" | "PRODUCTION" = "PRODUCTION") => kr.serializeKeyRegistration({ format: kr.KEY_REGISTRATION_FORMAT, version: 1,
    keyId: k.keyId, purpose, label: k.label, keyCreatedAt: k.createdAt, backups: k.backups.map(b => ({ number: b.number, fileSha256: b.fileSha256, verifiedAt: new Date().toISOString() })),
    ceremony: { responsible: "Responsable ficticio", witness: "Testigo ficticio", tool: "Ceremonia", toolVersion: "E1.4-1", buildSha256: "b".repeat(64) } });
  assert.deepEqual(verified.map(v => v.keyId), [cer.keyId, cer.keyId]);
  const regText = registration(cer);
  const prodCards = await gen.generateCards({ ...base, keyText: cer.backups[0].text, keyPassphrase: cer.backups[0].passphrase, mode: { kind: "INITIAL", firstGenerationConfirmed: true } });
  const labKey = createCardKey("LAB", "laboratorio E1.4");
  const labCards = await gen.generateCards({ ...base, keyText: labKey.fileText, mode: { kind: "INITIAL", firstGenerationConfirmed: true } });
  const keysCreated: string[] = [];

  try {
    await t.test("sin autorización: un manifiesto de PRODUCCIÓN se rechaza; LAB solo con el entorno habilitado", async () => {
      delete process.env.CORE_ALLOW_LAB_CARD_KEYS;
      await assert.rejects(importM(prodCards), /no está autorizada/);
      await assert.rejects(importM(labCards), /LABORATORIO: no se acepta en este entorno/);
      assert.equal(await db.productActivationCardImport.count({ where: { batchId } }), 0);
    });

    await t.test("registro: vista previa; LAB, respaldo o confirmación incorrecta se rechazan; autorización auditada e idempotente", async () => {
      const p = await reg.previewKeyRegistration(regText, db);
      assert.equal(p.registration.keyId, cer.keyId); assert.equal(p.existing, null);
      await assert.rejects(reg.previewKeyRegistration(registration(cer, "LAB"), db), /LABORATORIO/);
      await assert.rejects(reg.previewKeyRegistration(cer.backups[0].text, db), /material secreto/);
      await assert.rejects(reg.authorizeCardKey({ registrationText: regText, confirmKeyId: "0123456789abcdef", actorUserId: SA }, db), /exacta/);
      // Cinco autorizaciones simultáneas del mismo registro: una sola fila.
      const rs = await Promise.all(Array.from({ length: 5 }, () => reg.authorizeCardKey({ registrationText: regText, confirmKeyId: cer.keyId.toUpperCase(), actorUserId: SA }, db)));
      keysCreated.push(cer.keyId);
      assert.equal(rs.filter(r => !r.alreadyAuthorized).length, 1);
      assert.equal(await db.activationCardKeyAuthorization.count({ where: { keyId: cer.keyId } }), 1);
      const row = await db.activationCardKeyAuthorization.findUniqueOrThrow({ where: { keyId: cer.keyId } });
      assert.deepEqual([row.status, row.purpose, row.backup1Sha256, row.backup2Sha256], ["AUTHORIZED", "PRODUCTION", cer.backups[0].fileSha256, cer.backups[1].fileSha256]);
      assert.equal(await db.adminAuditLog.count({ where: { action: "PRODUCTION_CARD_KEY_AUTHORIZE", entityId: row.id } }), 1);
      // Otro registro (otro archivo) para la misma clave: rechazado.
      await assert.rejects(reg.authorizeCardKey({ registrationText: regText.replace("Testigo ficticio", "Otro testigo"), confirmKeyId: cer.keyId, actorUserId: SA }, db), /otro registro/);
      // Nada secreto en la base ni en la auditoría.
      const dump = JSON.stringify(await db.activationCardKeyAuthorization.findMany()) + JSON.stringify(await db.adminAuditLog.findMany({ where: { entityId: row.id } }));
      for (const b of cer.backups) { assert.ok(!dump.includes(b.passphrase)); assert.ok(!dump.includes(cus.readBackupHeader(b.text).ciphertext)); }
    });

    await t.test("con la clave autorizada: PRODUCCIÓN se importa; LAB se rechaza aunque el entorno lo habilite", async () => {
      process.env.CORE_ALLOW_LAB_CARD_KEYS = "1";
      await assert.rejects(importM(labCards), /tiene una clave de producción autorizada/);
      const r = await importM(prodCards);
      assert.equal(r.created, 10);
      const imp = await db.productActivationCardImport.findUniqueOrThrow({ where: { manifestSha256: prodCards.cardManifest.sha256 } });
      assert.deepEqual([imp.keyId, imp.keyPurpose], [cer.keyId, "PRODUCTION"]);
      // Otra clave de «producción» no registrada: rechazada.
      const other = await cus.createKeyCeremony({ purpose: "PRODUCTION", label: "FICTICIA no registrada" });
      const g = await gen.generateCards({ ...base, keyText: other.backups[1].text, keyPassphrase: other.backups[1].passphrase,
        mode: { kind: "REPLACEMENT", serial: 2, cardSeq: 2, reason: "DAMAGED", damagedDestroyed: true } });
      await assert.rejects(importM(g, "Tarjeta dañada ficticia E1.4"), /no está autorizada/);
    });

    await t.test("protecciones de la base: no se elimina, no se edita, solo PRODUCTION, revocación única", async () => {
      const row = await db.activationCardKeyAuthorization.findUniqueOrThrow({ where: { keyId: cer.keyId } });
      await assert.rejects(db.$executeRaw`DELETE FROM "ActivationCardKeyAuthorization" WHERE "id" = ${row.id}`, /no se eliminan/);
      await assert.rejects(db.$executeRaw`UPDATE "ActivationCardKeyAuthorization" SET "label" = 'otro' WHERE "id" = ${row.id}`, /inmutables/);
      await assert.rejects(db.$executeRaw`UPDATE "ActivationCardKeyAuthorization" SET "status" = 'REVOKED' WHERE "id" = ${row.id}`, /revocation|check constraint/i);
      await assert.rejects(db.$executeRaw`INSERT INTO "ActivationCardKeyAuthorization" ("id","keyId","purpose","label","keyCreatedAt","registrationSha256","backup1Sha256","backup2Sha256","ceremonyResponsible","toolBuildSha256","authorizedByUserId")
        VALUES (${randomUUID()}, ${"abcdef0123456789"}, 'LAB', 'x', now(), ${"1".repeat(64)}, ${"2".repeat(64)}, ${"3".repeat(64)}, 'Resp', ${"4".repeat(64)}, ${SA})`, /production_only|check constraint/i);
      await assert.rejects(db.$executeRaw`INSERT INTO "ActivationCardKeyAuthorization" ("id","keyId","purpose","label","keyCreatedAt","registrationSha256","backup1Sha256","backup2Sha256","ceremonyResponsible","toolBuildSha256","authorizedByUserId")
        VALUES (${randomUUID()}, ${"abcdef0123456789"}, 'PRODUCTION', 'x', now(), ${"1".repeat(64)}, ${"2".repeat(64)}, ${"2".repeat(64)}, 'Resp', ${"4".repeat(64)}, ${SA})`, /two_backups|check constraint/i);
    });

    await t.test("revocación: confirmación y motivo; irreversible; sus manifiestos se rechazan; no se reautoriza", async () => {
      await assert.rejects(reg.revokeCardKey({ keyId: cer.keyId, confirmKeyId: "x", reason: "Rotación ficticia de la clave", actorUserId: SA }, db), /exacta/);
      await assert.rejects(reg.revokeCardKey({ keyId: cer.keyId, confirmKeyId: cer.keyId, reason: "corto", actorUserId: SA }, db), /motivo/);
      await reg.revokeCardKey({ keyId: cer.keyId, confirmKeyId: cer.keyId, reason: "Rotación ficticia de la clave E1.4", actorUserId: SA }, db);
      keysCreated.length = 0;
      const row = await db.activationCardKeyAuthorization.findUniqueOrThrow({ where: { keyId: cer.keyId } });
      assert.equal(row.status, "REVOKED"); assert.ok(row.revokedAt && row.revokedByUserId === SA);
      assert.equal(await db.adminAuditLog.count({ where: { action: "PRODUCTION_CARD_KEY_REVOKE", entityId: row.id } }), 1);
      await assert.rejects(reg.revokeCardKey({ keyId: cer.keyId, confirmKeyId: cer.keyId, reason: "Segunda revocación ficticia", actorUserId: SA }, db), /ya estaba revocada/);
      await assert.rejects(db.$executeRaw`UPDATE "ActivationCardKeyAuthorization" SET "status" = 'AUTHORIZED', "revokedAt" = NULL, "revokedByUserId" = NULL, "revokeReason" = NULL WHERE "id" = ${row.id}`, /revocada/);
      await assert.rejects(reg.authorizeCardKey({ registrationText: regText, confirmKeyId: cer.keyId, actorUserId: SA }, db), /revocada/);
      const g = await gen.generateCards({ ...base, keyText: cer.backups[0].text, keyPassphrase: cer.backups[0].passphrase,
        mode: { kind: "REPLACEMENT", serial: 3, cardSeq: 2, reason: "DAMAGED", damagedDestroyed: true } });
      await assert.rejects(importM(g, "Tarjeta dañada ficticia E1.4"), /REVOCADA/);
      // Las tarjetas ya importadas se conservan.
      assert.equal(await db.productActivationCard.count({ where: { unit: { batchId }, status: "ACTIVE" } }), 10);
      // Sin claves autorizadas, el laboratorio vuelve a aceptar claves LAB (solo con el entorno habilitado).
      assert.equal((await reg.listCardKeys(db)).find(k => k.keyId === cer.keyId)?.imports, 1);
    });
  } finally {
    for (const k of keysCreated) await reg.revokeCardKey({ keyId: k, confirmKeyId: k, reason: "Limpieza de la prueba E1.4 (ficticia)", actorUserId: SA }, db).catch(() => undefined);
    delete process.env.CORE_ALLOW_LAB_CARD_KEYS;
  }
});
