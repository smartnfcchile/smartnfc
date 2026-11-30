import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";

// Etapa 8.5: fotografías (procesamiento, metadatos, autorización, almacenamiento aislado), enlaces de contacto,
// eliminación de cuenta y diagnósticos de seguridad. Solo PostgreSQL desechable "pet_disposable".
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 8.5: fotos, contactos, eliminación de cuenta y seguridad", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  Object.assign(process.env, {
    PET_ACTIVATION_PEPPER: "pepper-solo-para-pruebas-locales-0123456789", PET_ENABLED: "1", PET_LAB_SIGNUP: "1",
    IP_HASH_SECRET: "secreto-ip-solo-para-pruebas-locales-0123456789", PET_TRUST_PROXY_HEADERS: "1", EMAIL_DELIVERY: "lab-outbox",
  });
  const photoDir = mkdtempSync(join(tmpdir(), "pet-photos-")); // almacenamiento local aislado de la prueba
  process.env.PET_PHOTO_DIR = photoDir;
  let session: { user: { id: string; companyId: string } } | null = null;
  let ip = "";
  const fresh = () => (ip = `198.19.${Math.floor(Math.random() * 250)}.${randomUUID().slice(0, 8)}`);
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": ip }) };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const { processPetPhoto } = require("../../lib/pet/photo-image") as typeof import("../../lib/pet/photo-image");
  const store = require("../../lib/pet/photo-store") as typeof import("../../lib/pet/photo-store");
  const photos = require("../../lib/pet/photos") as typeof import("../../lib/pet/photos");
  const links = require("../../lib/pet/contact-links") as typeof import("../../lib/pet/contact-links");
  const pub = require("../../lib/pet/public") as typeof import("../../lib/pet/public");
  const del = require("../../lib/pet/account-deletion") as typeof import("../../lib/pet/account-deletion");
  const panel = require("../../app/dashboard/mascotas/actions") as typeof import("../../app/dashboard/mascotas/actions");
  const photoGet = require("../../app/api/pet/photo/[key]/route") as typeof import("../../app/api/pet/photo/[key]/route");
  const photoPost = require("../../app/api/pet/photo/route") as typeof import("../../app/api/pet/photo/route");
  const { getCurrentUserContext } = require("../../lib/permissions") as typeof import("../../lib/permissions");
  const { petMaintenance } = require("../../lib/pet/maintenance") as typeof import("../../lib/pet/maintenance");

  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  const sfx = randomUUID().slice(0, 8);
  const pw = "Clave-Laboratorio-2026";
  const pwHash = await bcrypt.hash(pw, 4);
  const tutor = async (k: string, accountKind: "PERSONAL" | "ORGANIZATION" = "PERSONAL") => {
    const c = await db.company.create({ data: { name: `F ${k} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `f-${k}-${sfx}@lab.test`, name: `Tutor ${k}`, role: "COMPANY_OWNER", password: pwHash } });
    return { userId: u.id, companyId: c.id, email: u.email };
  };
  const as = (a: { userId: string; companyId: string } | null) => { session = a && { user: { id: a.userId, companyId: a.companyId } }; };
  const A = await tutor("a"), B = await tutor("b");
  // Mascotas creadas directamente (sin chapita todavía): permite probar fotos de fichas no públicas.
  const petA = await db.pet.create({ data: { companyId: A.companyId, ownerUserId: A.userId, name: "Pimienta", species: "Perro" } });
  const petB = await db.pet.create({ data: { companyId: B.companyId, ownerUserId: B.userId, name: "Toby", species: "Gato" } });
  const files = () => readdirSync(photoDir).filter(n => n.endsWith(".webp"));
  const img = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 120, b: 40 } } });
  // JPEG con orientación EXIF 6 (rotada 90°) y coordenadas GPS en sus metadatos.
  const gpsJpeg = await img(1600, 1000).jpeg({ quality: 90 })
    .withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Copyright: "Prueba" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "39/1 48/1 30/1", GPSLongitudeRef: "W", GPSLongitude: "73/1 14/1 45/1" } })
    .toBuffer();

  // ───────────── Fotografías ─────────────
  await t.test("imagen: orientación EXIF corregida, WebP sin metadatos (sin GPS) y tamaño acotado", async () => {
    const inMeta = await sharp(gpsJpeg).metadata();
    assert.ok(inMeta.exif && inMeta.exif.length > 0, "la entrada tiene EXIF (incluye GPS)");
    assert.equal(inMeta.orientation, 6);
    const out = await processPetPhoto(gpsJpeg);
    const m = await sharp(out).metadata();
    assert.equal(m.format, "webp");
    assert.ok(!m.exif && !m.xmp && !m.iptc && !m.icc, "sin metadatos de origen");
    assert.ok(!out.includes(Buffer.from("GPS")) && !out.includes(Buffer.from("Prueba")), "sin restos de EXIF/GPS en los bytes");
    assert.deepEqual([m.width, m.height], [750, 1200], "orientación aplicada (vertical) y redimensionada a 1200 px");
    assert.ok(out.length < 260_000);
    for (const fmt of ["png", "webp", "avif"] as const) assert.equal((await sharp(await processPetPhoto(await img(800, 600)[fmt]().toBuffer())).metadata()).format, "webp", fmt);
  });

  await t.test("imagen: valida contenido real, formato, tamaño y dimensiones", async () => {
    const rejects = async (b: Buffer, re: RegExp) => assert.rejects(processPetPhoto(b), (e: Error) => e instanceof repo.PetError && re.test(e.message));
    await rejects(Buffer.from("<?php echo 'no soy una imagen'; ?>"), /no es una imagen válida/);
    await rejects(gpsJpeg.subarray(0, 300), /no es una imagen válida|No se pudo procesar/);
    await rejects(Buffer.alloc(2 * 1024 * 1024 + 1, 1), /supera 2 MB/);
    await rejects(await img(150, 150).png().toBuffer(), /muy pequeña/);
    await rejects(await img(2000, 300).png().toBuffer(), /alargada/);
    await rejects(await img(300, 300).gif().toBuffer(), /Formato no admitido/);
    await rejects(await img(8000, 6000).png({ compressionLevel: 9 }).toBuffer(), /no es una imagen válida/); // 48 MP > límite de píxeles
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(64)]);
    await rejects(heic, /HEIC no se admiten/);
    await rejects(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='400' height='400'><script>alert(1)</script></svg>"), /Formato no admitido/);
  });

  await t.test("almacenamiento: adaptador local aislado, claves aleatorias, sin rutas arbitrarias ni Vercel", async () => {
    assert.equal(store.petPhotoStore({ PET_PHOTO_DIR: photoDir, VERCEL: "1" }), null, "nunca en Vercel");
    assert.equal(store.petPhotoStore({ PET_PHOTO_DIR: photoDir, VERCEL_ENV: "preview" }), null);
    assert.equal(store.petPhotoStore({ PET_PHOTO_DIR: "relativa/fotos" }), null, "exige ruta absoluta");
    assert.equal(store.petPhotoStore({}), null);
    const s = store.petPhotoStore()!;
    await assert.rejects(s.put("../../escape.webp", Buffer.from("x")), /inválida/);
    assert.equal(await s.get("../package.json"), null);
    assert.equal(store.keyFromPhotoUrl("/api/pet/photo/../../etc.webp"), null);
    assert.match(store.newPhotoKey(), /^[a-f0-9]{32}\.webp$/);
  });

  let firstUrl = "";
  await t.test("subir, cambiar y eliminar foto; la anterior se borra; solo el tutor dueño", async () => {
    const r1 = await photos.uploadPetPhoto(A, petA.id, gpsJpeg);
    firstUrl = r1.photoUrl;
    assert.deepEqual(files(), [store.keyFromPhotoUrl(firstUrl)]);
    assert.equal((await db.pet.findUniqueOrThrow({ where: { id: petA.id } })).photoUrl, firstUrl);
    // B no puede subir ni borrar fotos de la mascota de A; no queda archivo huérfano.
    await assert.rejects(photos.uploadPetPhoto(B, petA.id, gpsJpeg), /Mascota no encontrada/);
    await assert.rejects(photos.removePetPhoto(B, petA.id), /Mascota no encontrada/);
    assert.equal(files().length, 1);
    as(B); assert.deepEqual(await panel.removePhoto(petA.id), { ok: false, error: "Mascota no encontrada." });
    const r2 = await photos.uploadPetPhoto(A, petA.id, await img(900, 900).png().toBuffer());
    assert.deepEqual(files(), [store.keyFromPhotoUrl(r2.photoUrl)], "cambiar borra el archivo anterior");
    await photos.setLabPetPhoto(A, petA.id, "/images/pet/luna.webp");
    assert.equal(files().length, 0, "elegir una foto de prueba borra la subida");
    await assert.rejects(photos.setLabPetPhoto(A, petA.id, firstUrl), /Foto no permitida/, "no se puede apuntar a archivos ajenos por ruta");
    const r3 = await photos.uploadPetPhoto(A, petA.id, gpsJpeg);
    as(A); assert.equal((await panel.removePhoto(petA.id)).ok, true);
    assert.equal((await db.pet.findUniqueOrThrow({ where: { id: petA.id } })).photoUrl, null);
    assert.equal(files().length, 0);
    firstUrl = (await photos.uploadPetPhoto(A, petA.id, gpsJpeg)).photoUrl;
    assert.notEqual(firstUrl, r3.photoUrl, "claves nuevas en cada carga");
    as(null);
  });

  await t.test("carga por la ruta HTTP: sesión obligatoria, propietario, 2 MB y respuesta del panel", async () => {
    const post = (fd: FormData) => photoPost.POST(new Request("http://localhost/api/pet/photo", { method: "POST", body: fd }));
    const fd = (petId: string, b: Buffer, type = "image/jpeg") => { const f = new FormData(); f.set("petId", petId); f.set("file", new File([new Uint8Array(b)], "foto.jpg", { type })); return f; };
    as(null); assert.equal((await post(fd(petB.id, gpsJpeg))).status, 401);
    as(A); const foreign = await post(fd(petB.id, gpsJpeg));
    assert.equal(foreign.status, 422); assert.equal((await foreign.json()).error, "Mascota no encontrada.");
    assert.equal((await post(fd(petA.id, Buffer.alloc(2 * 1024 * 1024 + 10, 1)))).status, 413);
    assert.equal((await post(fd(petA.id, Buffer.from("texto"), "image/png"))).status, 422, "el tipo declarado no basta");
    as(B); const ok = await post(fd(petB.id, gpsJpeg));
    const body = await ok.json();
    assert.equal(ok.status, 200); assert.ok(body.ok && body.pets[0].photo.startsWith("/api/pet/photo/"));
    as(null);
  });

  await t.test("lectura: pública solo con ficha activa; foto de otro tutor sin ficha → 404", async () => {
    const key = store.keyFromPhotoUrl(firstUrl)!;
    const get = async () => (await photoGet.GET(new Request("http://localhost"), { params: Promise.resolve({ key }) }));
    as(null); assert.equal((await get()).status, 404, "sin ficha activa no es pública");
    as(B); assert.equal((await get()).status, 404, "otro tutor no la ve");
    as(A); const own = await get();
    assert.equal(own.status, 200); assert.equal(own.headers.get("content-type"), "image/webp");
    assert.equal(own.headers.get("x-content-type-options"), "nosniff");
    const [tagA] = await repo.createTagBatch({ label: `Fotos ${sfx}`, quantity: 1 });
    await repo.claimTag(A, { ...tagA, petId: petA.id });
    as(null); assert.equal((await get()).status, 200, "con ficha activa es pública");
    const r = await pub.resolvePublicPet(tagA.publicCode, fresh());
    assert.ok(r.state === "active" && r.pet.photo === firstUrl);
    const tag = await db.petTag.findUniqueOrThrow({ where: { publicCode: tagA.publicCode } });
    await repo.suspendTag(A, tag.id);
    assert.equal((await get()).status, 404, "ficha suspendida: deja de ser pública");
    await repo.reactivateTag(A, tag.id);
    assert.equal((await photoGet.GET(new Request("http://localhost"), { params: Promise.resolve({ key: "../../x" }) })).status, 404);
  });

  // ───────────── Contactos ─────────────
  await t.test("contactos: E.164, enlaces solo por canal autorizado, mensaje de extravío y simulación obligatoria", async () => {
    assert.equal(links.normalizeE164("+56 9 1234 5678"), "+56912345678");
    for (const bad of ["56912345678", "+0912345678", "+56 9", "+1234567890123456", "+56-9-ABC", "tel:+56912345678"]) assert.equal(links.normalizeE164(bad), null, bad);
    await assert.rejects(repo.addContact(A, petA.id, { name: "X", phone: "912345678", consentDeclared: true }), /formato internacional/);
    const tagA = await db.petTag.findFirstOrThrow({ where: { petId: petA.id, status: "ACTIVE" } });
    const add = (name: string, f: { showPublic: boolean; allowWhatsapp: boolean; allowCall: boolean }) => repo.addContact(A, petA.id, { name, phone: "+56 9 0000 0001", consentDeclared: true, ...f });
    await add("Solo WhatsApp", { showPublic: true, allowWhatsapp: true, allowCall: false });
    await add("Solo llamada", { showPublic: true, allowWhatsapp: false, allowCall: true });
    await add("Oculto", { showPublic: false, allowWhatsapp: true, allowCall: true });
    const revoked = await add("Revocado", { showPublic: true, allowWhatsapp: true, allowCall: true });
    await repo.revokeContactConsent(A, revoked.id);
    let r = await pub.resolvePublicPet(tagA.publicCode, fresh());
    assert.ok(r.state === "active");
    const byName = Object.fromEntries(r.pet.contacts.map(c => [c.name, c]));
    assert.deepEqual(Object.keys(byName).sort(), ["Solo WhatsApp", "Solo llamada"], "solo contactos públicos con consentimiento vigente");
    assert.equal(byName["Solo llamada"].whatsappHref, null);
    assert.equal(byName["Solo llamada"].callHref, "tel:+56900000001");
    assert.equal(byName["Solo WhatsApp"].callHref, null);
    const wa = new URL(byName["Solo WhatsApp"].whatsappHref!);
    assert.equal(wa.origin + wa.pathname, "https://wa.me/56900000001");
    assert.match(wa.searchParams.get("text")!, /vi la ficha SmartNFC Pet de Pimienta/);
    await repo.setLostMode(A, petA.id, true, "Parque");
    r = await pub.resolvePublicPet(tagA.publicCode, fresh());
    assert.ok(r.state === "active");
    assert.match(new URL(r.pet.contacts.find(c => c.whatsappHref)!.whatsappHref!).searchParams.get("text")!, /encontré a Pimienta, que figura como extraviada/);
    await repo.setLostMode(A, petA.id, false);
    assert.match(links.whatsappMessage("Kira\n\u0007Hola", true), /^Hola, encontré a Kira Hola,/, "sin caracteres de control en el mensaje");
    assert.equal(links.contactLinksLive({}), false, "laboratorio: simulación obligatoria");
    assert.equal(links.contactLinksLive({ VERCEL_ENV: "preview", PET_CONTACT_LINKS: "1" }), false);
    assert.equal(links.contactLinksLive({ VERCEL_ENV: "production" }), false, "producción exige habilitación explícita");
    assert.equal(links.contactLinksLive({ VERCEL_ENV: "production", PET_CONTACT_LINKS: "1" }), true);
  });

  // ───────────── Eliminación de cuenta ─────────────
  await t.test("eliminación: reautenticación, confirmación y solo cuentas personales sin otros productos", async () => {
    await assert.rejects(del.deletePetAccount(A, { password: pw, confirmation: "eliminar ya" }), /Escribe ELIMINAR/);
    await assert.rejects(del.deletePetAccount(A, { password: "incorrecta", confirmation: "ELIMINAR" }), /contraseña no es correcta/);
    const org = await tutor("org", "ORGANIZATION");
    await assert.rejects(del.deletePetAccount(org, { password: pw, confirmation: "ELIMINAR" }), /Solo las cuentas personales/);
    const shared = await tutor("compartida");
    await db.user.create({ data: { companyId: shared.companyId, email: `f-extra-${sfx}@lab.test`, role: "COLLABORATOR" } });
    await assert.rejects(del.deletePetAccount(shared, { password: pw, confirmation: "ELIMINAR" }), /otros productos o usuarios/);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: A.userId } })).isActive, true, "los rechazos no cambian nada");
    // Límite de intentos por cuenta en la acción (reautenticación).
    const C = await tutor("limite"); as(C);
    for (let i = 0; i < 5; i++) assert.match((await panel.deleteMyPetAccount("mala", "ELIMINAR") as { error: string }).error, /contraseña/);
    assert.match((await panel.deleteMyPetAccount(pw, "ELIMINAR") as { error: string }).error, /Demasiados intentos/);
    as(null);
  });

  await t.test("eliminación completa, atómica, verificable e idempotente; chapitas retiradas sin reasignación", async () => {
    const tagA = await db.petTag.findFirstOrThrow({ where: { petId: petA.id, status: "ACTIVE" } });
    const [spare] = await repo.createTagBatch({ label: `Spare ${sfx}`, quantity: 1 });
    await repo.recordScan(tagA.publicCode);
    await db.petSignupRequest.create({ data: { email: A.email, name: "x", passwordHash: "x", publicCode: "X", activationCodeHash: "x", petDraft: {},
      termsVersion: "v", privacyVersion: "v", acceptedAt: new Date(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000), userId: A.userId } });
    await db.passwordResetToken.create({ data: { userId: A.userId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) } });
    const bBefore = JSON.stringify(await db.pet.findMany({ where: { companyId: B.companyId } }));
    assert.equal(files().length, 2, "fotos de A y B en el almacenamiento");
    as(A);
    assert.deepEqual(await panel.deleteMyPetAccount(pw, "ELIMINAR"), { ok: true });
    await assert.rejects(getCurrentUserContext(), /No autorizado/, "la sesión abierta deja de servir");
    as(null);
    const v = await del.verifyPetAccountDeletion(A.companyId, A.userId);
    assert.ok(v.complete, JSON.stringify(v.remaining));
    assert.equal(files().length, 1, "solo queda la foto de B");
    const t1 = await db.petTag.findUniqueOrThrow({ where: { id: tagA.id } });
    assert.deepEqual([t1.status, t1.companyId, t1.petId, t1.activationCodeHash], ["RETIRED", null, null, null]);
    assert.deepEqual(await pub.resolvePublicPet(tagA.publicCode, fresh()), { state: "inactive" }, "ficha pública invalidada");
    assert.equal(await repo.checkClaimableCodes({ publicCode: tagA.publicCode, activationCode: spare.activationCode }), false, "una chapita retirada no se reasigna");
    const u = await db.user.findUniqueOrThrow({ where: { id: A.userId } });
    assert.ok(!u.name && !u.password && !u.isActive && u.email.endsWith("@eliminado.invalid"));
    assert.equal(await db.user.count({ where: { email: A.email } }), 0, "el correo queda libre");
    const audit = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PET_ACCOUNT_DELETED", entityId: A.companyId } });
    assert.ok(!audit.metadata!.includes(A.email) && !audit.metadata!.includes("Pimienta"), "auditoría sin datos personales");
    // Idempotencia: un segundo intento no tiene efectos ni errores internos.
    await assert.rejects(del.deletePetAccount(A, { password: pw, confirmation: "ELIMINAR" }), /No autorizado/);
    assert.ok((await del.verifyPetAccountDeletion(A.companyId, A.userId)).complete);
    assert.equal(JSON.stringify(await db.pet.findMany({ where: { companyId: B.companyId } })), bBefore, "otras cuentas intactas");
    // La chapita libre del lote no se vio afectada y sigue disponible.
    assert.equal(await repo.checkClaimableCodes(spare), true);
  });

  await t.test("mantenimiento: archivos de fotos huérfanos", async () => {
    const s = store.petPhotoStore()!;
    const orphan = store.newPhotoKey();
    await s.put(orphan, Buffer.from("x"));
    const later = new Date(Date.now() + 2 * 3_600_000);
    assert.deepEqual(await photos.orphanPhotoKeys(later), [orphan], "solo el archivo sin mascota");
    assert.deepEqual(await photos.orphanPhotoKeys(new Date()), [], "no toca cargas recientes");
    const diag = await petMaintenance({ now: later });
    assert.ok(diag.mode === "diagnostico" && diag.orphanPhotosToPurge === 1);
    assert.ok(files().includes(orphan), "el diagnóstico no borra");
  });

  // ───────────── Diagnósticos de seguridad (punto 4): se informan, no se corrigen aquí ─────────────
  await t.test("diagnóstico: consumo concurrente del token de recuperación (flujo general)", async () => {
    const reset = require("../../app/superadmin/actions") as typeof import("../../app/superadmin/actions");
    const D = await tutor("reset-concurrente");
    const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    const tokenHash = require("node:crypto").createHash("sha256").update(token).digest("hex");
    await db.passwordResetToken.create({ data: { userId: D.userId, tokenHash, expiresAt: new Date(Date.now() + 600_000) } });
    const r = await Promise.allSettled(["Clave-Uno-2026!a", "Clave-Dos-2026!b", "Clave-Tres-2026!c", "Clave-Cuatro-2026!d"].map(p => reset.completePasswordResetAction(token, p)));
    const ok = r.filter(x => x.status === "fulfilled").length;
    const audits = await db.adminAuditLog.count({ where: { action: "PASSWORD_RESET_COMPLETED", entityId: D.userId } });
    t.diagnostic(`recuperación concurrente: ${ok} de 4 consumos aceptados con el mismo token; ${audits} auditorías PASSWORD_RESET_COMPLETED`);
    console.info(`[diagnostico-8.5] reset-concurrente aceptados=${ok} auditorias=${audits}`);
    assert.ok(ok >= 1);
  });

  await t.test("diagnóstico: registro iniciado por un tercero y confirmado por el dueño del correo", async () => {
    const act = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
    const { labOutbox } = require("../../lib/email/lab-outbox") as typeof import("../../lib/email/lab-outbox");
    const [tag] = await repo.createTagBatch({ label: `Prehijack ${sfx}`, quantity: 1 });
    const victim = `victima-${sfx}@lab.test`, attackerPw = "Clave-Atacante-2026!";
    fresh(); await act.requestSignup(tag, { name: "Atacante", email: victim, password: attackerPw }, { name: "Señuelo", species: "Perro", breed: "", age: "" }, true);
    const token = [...labOutbox].reverse().find(m => m.to === victim)!.html.match(/#t=([A-Za-z0-9_-]{43})/)![1];
    fresh(); await act.confirmSignup(token); // el dueño del correo pulsa el enlace sin haberlo pedido
    const u = await db.user.findUniqueOrThrow({ where: { email: victim } });
    const attackerCanLogin = await bcrypt.compare(attackerPw, u.password!);
    t.diagnostic(`preapropiación: el tercero ${attackerCanLogin ? "SÍ" : "no"} conoce la contraseña de la cuenta creada con el correo de la víctima`);
    console.info(`[diagnostico-8.5] preapropiacion=${attackerCanLogin}`);
    assert.equal(typeof attackerCanLogin, "boolean");
  });

  await t.test("ningún teléfono, contraseña ni código privado en logs", () => {
    const all = logged.join("\n");
    assert.ok(!all.includes(pw) && !all.includes("+56900000001") && !/Clave-(Uno|Dos|Atacante)/.test(all));
  });

  rmSync(photoDir, { recursive: true, force: true });
});
