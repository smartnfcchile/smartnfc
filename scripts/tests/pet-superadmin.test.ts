import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// Superadmin SmartNFC Pet: permisos, lotes, exportaciones, QR, bloqueos, retiro y estadísticas.
// Solo PostgreSQL desechable en loopback cuyo nombre incluya "pet_disposable". Nunca Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Superadmin Pet: permisos, inventario, exportaciones y auditoría", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const act = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");
  const sharp = (await import("sharp")).default;
  const QRCode = require("qrcode") as typeof import("qrcode");

  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }
  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `SA ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `sa-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION"), TUTOR = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const ok = <T extends { ok: boolean }>(r: T) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); return r as Extract<T, { ok: true }>; };
  const parseCsv = (csv: string) => csv.replace(/^﻿/, "").trim().split("\r\n").filter(l => !l.startsWith("#")).slice(1).map(l => l.split(","));
  const privateCodes: string[] = [];

  as(SA);
  const created = ok(await act.createBatch({ label: `Piloto acero 25 mm ${sfx}`, quantity: 12 }));
  const rows = parseCsv(created.privateCsv);
  rows.forEach(r => privateCodes.push(r[3]));

  await t.test("solo SUPERADMIN vigente: sin sesión, empresa, tutor o rol degradado no acceden", async () => {
    const calls = [() => act.createBatch({ label: "x lote", quantity: 1 }), () => act.exportBatch(created.batchId), () => act.findTags({}),
      () => act.downloadTagQr("abc"), () => act.retireTag("abc", "motivo válido"), () => act.unlockLockedTag("abc", "motivo válido"), () => act.refreshOverview()];
    for (const who of [null, OWNER, TUTOR]) {
      as(who);
      for (const call of calls) assert.deepEqual(await call(), { ok: false, error: "Permisos insuficientes." });
    }
    const demoted = await mk("demoted", "SUPERADMIN", null);
    await db.user.update({ where: { id: demoted.userId }, data: { role: "COMPANY_ADMIN" } }); // el JWT podría seguir diciendo SUPERADMIN
    as(demoted);
    assert.deepEqual(await act.findTags({}), { ok: false, error: "Permisos insuficientes." });
    assert.equal(await db.petTagBatch.count({ where: { label: "x lote" } }), 0);
  });

  await t.test("generación: códigos únicos, privados solo una vez y solo como HMAC en la base", async () => {
    as(SA);
    assert.ok(created.privateCsv.includes(inv.LAB_EXPORT_NOTICE));
    assert.match(created.filename, /PRIVADOS-NO-VALIDO-LAB\.csv$/);
    assert.equal(rows.length, 12);
    assert.ok(rows.every(r => r[2].length === 27 && r[3].length === 16));
    const tags = await db.petTag.findMany({ where: { batchId: created.batchId } });
    const dbJson = JSON.stringify(tags);
    assert.ok(privateCodes.every(c => !dbJson.includes(c)), "ningún código privado en claro en la base");
    assert.ok(tags.every(tg => /^[0-9a-f]{64}$/.test(tg.activationCodeHash!)));
    const auditJson = JSON.stringify(await db.adminAuditLog.findMany({ where: { entityId: created.batchId } }));
    assert.ok(auditJson.includes("PET_BATCH_CREATE") && privateCodes.every(c => !auditJson.includes(c)));
    for (const bad of [{ label: "", quantity: 5 }, { label: "Lote", quantity: 0 }, { label: "Lote", quantity: 1001 }])
      assert.equal((await act.createBatch(bad)).ok, false);
  });

  await t.test("lotes concurrentes: sin códigos duplicados", async () => {
    as(SA);
    const results = await Promise.all([1, 2, 3, 4].map(i => act.createBatch({ label: `Concurrente ${i} ${sfx}`, quantity: 250 })));
    const codes = results.flatMap(r => parseCsv(ok(r).privateCsv).map(x => x[2]));
    assert.equal(codes.length, 1000);
    assert.equal(new Set(codes).size, 1000);
    assert.equal(await db.petTag.count({ where: { publicCode: { in: codes } } }), 1000);
    const priv = results.flatMap(r => parseCsv(ok(r).privateCsv).map(x => x[3]));
    assert.equal(new Set(priv).size, 1000);
  });

  await t.test("exportación pública: solo códigos públicos, destino comercial y marca de laboratorio", async () => {
    as(SA);
    const e = ok(await act.exportBatch(created.batchId));
    assert.ok(e.csv.includes(inv.LAB_EXPORT_NOTICE) && e.filename.includes("NO-VALIDO-LAB"));
    assert.ok(privateCodes.every(c => !e.csv.includes(c)), "sin códigos privados");
    assert.ok(!/localhost|127\.0\.0\.1/.test(e.csv), "sin localhost");
    const r = parseCsv(e.csv);
    assert.equal(r.length, 12);
    assert.ok(r.every(x => x[3] === `https://www.smartnfc.cl/pet/${x[2]}?s=nfc` && x[4] === `https://www.smartnfc.cl/pet/${x[2]}?s=qr`));
    assert.equal((await act.exportBatch("noexiste")).ok, false);
  });

  await t.test("QR PNG: contiene exactamente la URL pública (sin código privado) y franja de laboratorio", async () => {
    as(SA);
    const tag = await db.petTag.findFirstOrThrow({ where: { batchId: created.batchId }, orderBy: { publicCode: "asc" } });
    const q = ok(await act.downloadTagQr(tag.id));
    assert.match(q.filename, new RegExp(`${tag.publicCode}-QR-NO-VALIDO-LAB\\.png$`));
    const png = Buffer.from(q.dataUrl.split(",")[1], "base64");
    const meta = await sharp(png).metadata();
    assert.deepEqual([meta.width, meta.height, meta.format], [600, 710, "png"]);
    // La zona QR es idéntica a la de la URL pública esperada (codificación determinista).
    const expected = await QRCode.toBuffer(inv.tagUrl(tag.publicCode, "qr"), { width: 600, margin: 2, errorCorrectionLevel: "M", color: { dark: "#1c1917", light: "#ffffff" } });
    const a = await sharp(png).extract({ left: 0, top: 0, width: 600, height: 600 }).removeAlpha().raw().toBuffer();
    const b = await sharp(expected).removeAlpha().raw().toBuffer();
    assert.ok(a.equals(b), "el QR codifica la URL pública esperada");
    // stats() de sharp mide la imagen de entrada completa: se leen los píxeles crudos de la franja.
    const band = await sharp(png).extract({ left: 0, top: 602, width: 600, height: 8 }).removeAlpha().raw().toBuffer(); // franja sin texto
    const px = [0, 1, 2].map(ch => band.filter((_, i) => i % 3 === ch).reduce((n, v) => n + v, 0) / (band.length / 3));
    assert.ok(px[0] > 150 && px[1] < 60 && px[2] < 60, "franja roja de laboratorio presente");
  });

  await t.test("activación de una chapita generada actualiza estado y estadísticas", async () => {
    as(SA);
    const before = ok(await act.refreshOverview());
    const [, , pub, priv] = rows[0];
    await repo.claimTag(TUTOR, { publicCode: pub, activationCode: priv, newPet: { name: "Lote", species: "Gato" } });
    const after = ok(await act.refreshOverview());
    assert.equal(after.stats.tags.ACTIVE - before.stats.tags.ACTIVE, 1);
    assert.equal(after.stats.tags.UNASSIGNED - before.stats.tags.UNASSIGNED, -1);
    assert.equal(after.stats.pets - before.stats.pets, 1);
    assert.equal(after.batches.find(b => b.id === created.batchId)!.active, 1);
    const found = ok(await act.findTags({ q: pub.slice(0, 10) }));
    assert.equal(found.rows[0].status, "ACTIVE");
    assert.equal(found.rows[0].petName, "Lote");
    assert.ok(found.rows[0].activatedAt);
  });

  await t.test("retiro de chapitas sin asignar con auditoría; nunca de chapitas activas", async () => {
    as(SA);
    const active = await db.petTag.findUniqueOrThrow({ where: { publicCode: rows[0][2] } });
    assert.match((await act.retireTag(active.id, "intento indebido") as { error: string }).error, /sin asignar/);
    const target = await db.petTag.findUniqueOrThrow({ where: { publicCode: rows[1][2] } });
    assert.match((await act.retireTag(target.id, "no") as { error: string }).error, /motivo/);
    ok(await act.retireTag(target.id, "Defecto de grabado en fábrica"));
    const after = await db.petTag.findUniqueOrThrow({ where: { id: target.id } });
    assert.deepEqual([after.status, after.activationCodeHash], ["RETIRED", null]);
    assert.equal(await repo.checkClaimableCodes({ publicCode: rows[1][2], activationCode: rows[1][3] }), false, "una retirada no se activa");
    const log = await db.adminAuditLog.findFirstOrThrow({ where: { entityId: target.id, action: "PET_TAG_RETIRE" } });
    assert.equal(log.actorUserId, SA.userId);
    assert.match(log.metadata!, /Defecto de grabado/);
  });

  await t.test("enfriamiento por intentos fallidos: visible, desbloqueo anticipado auditado y activación posterior", async () => {
    as(SA);
    const [, , pub, priv] = rows[2];
    for (let i = 0; i < repo.MAX_FAILED_CLAIMS; i++) await repo.checkClaimableCodes({ publicCode: pub, activationCode: "C".repeat(16) });
    assert.equal(await repo.checkClaimableCodes({ publicCode: pub, activationCode: priv }), true, "C3 (8.4): el periodo anómalo no rechaza el código correcto");
    const locked = ok(await act.findTags({ locked: true, batchId: created.batchId }));
    assert.deepEqual(locked.rows.map(r => r.publicCode), [pub]);
    const tagId = locked.rows[0].id;
    assert.equal((await act.unlockLockedTag(rows[3][2], "motivo válido")).ok, false);
    ok(await act.unlockLockedTag(tagId, "Tutor verificado por soporte con boleta"));
    assert.equal((await act.unlockLockedTag(tagId, "segundo desbloqueo")).ok, false, "ya no está bloqueada");
    const log = await db.adminAuditLog.findFirstOrThrow({ where: { entityId: tagId, action: "PET_TAG_UNLOCK" } });
    assert.equal(JSON.parse(log.metadata!).previousLockCount, 1);
    assert.equal(await repo.checkClaimableCodes({ publicCode: pub, activationCode: priv }), true);
  });

  await t.test("búsqueda y filtros", async () => {
    as(SA);
    const byBatch = ok(await act.findTags({ batchId: created.batchId }));
    assert.equal(byBatch.total, 12);
    assert.equal(ok(await act.findTags({ batchId: created.batchId, status: "RETIRED" })).total, 1);
    assert.equal(ok(await act.findTags({ q: rows[5][2].toLowerCase() })).rows[0].publicCode, rows[5][2]);
    assert.equal(ok(await act.findTags({ batchId: created.batchId, page: 2 })).rows.length, 0);
    assert.equal((await act.findTags({ batchId: "x'; DROP" })).ok, false);
  });

  await t.test("ningún código privado en logs", () => {
    const all = logged.join("\n");
    assert.ok(privateCodes.every(c => !all.includes(c)));
  });
});
