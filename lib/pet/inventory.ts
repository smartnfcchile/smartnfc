import { Prisma, type PetTagBatchKind, type PetTagStatus, type PrismaClient } from "@prisma/client";
import QRCode from "qrcode";
import sharp from "sharp";
import { prisma } from "../prisma";
import { PetError, isClaimCoolingDown } from "./repo";
import { ACTIVATION_CODE_LENGTH, hashActivationCode, isPublicCodeShape, normalizeCode, randomCode } from "./codes";
import { PRIVATE_CODE_TEXT, findPrivateCode } from "./private-text";
import { NTAG213_USER_BYTES, PET_COMMERCIAL_ORIGIN as COMMERCIAL_ORIGIN, checkLabOrigin, ndefUriTlvBytes } from "./preview-config.mjs";

// Inventario comercial SmartNFC Pet (uso exclusivo de Superadmin: la autorización se valida en cada
// acción de servidor antes de llamar a estas funciones). Nunca expone ni reconstruye códigos privados.
type Db = PrismaClient;

// Destino comercial impreso en chapitas y QR: siempre el dominio público, nunca localhost. No cambia nunca.
export const PET_COMMERCIAL_ORIGIN: string = COMMERCIAL_ORIGIN;
export const LAB_EXPORT_NOTICE = "LABORATORIO - NO VÁLIDO PARA COMERCIALIZACIÓN";
export const tagUrl = (publicCode: string, source: "qr" | "nfc", origin = PET_COMMERCIAL_ORIGIN) => `${origin}/pet/${publicCode}?s=${source}`;

// Origen de las URL grabadas (etapa 9.2). Lotes comerciales: siempre el dominio comercial. Lotes LAB (y chapitas sin
// lote): PET_LAB_TAG_ORIGIN validado (https, *.vercel.app, nunca comercial, igual a NEXT_PUBLIC_APP_URL); nunca en
// producción. En Vercel sin PET_LAB_TAG_ORIGIN la exportación LAB se rechaza; en el laboratorio local se conserva el
// dominio comercial con la leyenda LAB.
type Env = Record<string, string | undefined>;
export function tagOrigin(kind: PetTagBatchKind | null | undefined, env: Env = process.env): string {
  if (kind === "COMMERCIAL") return PET_COMMERCIAL_ORIGIN;
  if (env.VERCEL_ENV === "production") throw new PetError("Las chapitas de laboratorio no se exportan en producción.");
  if (!env.PET_LAB_TAG_ORIGIN) {
    if (env.VERCEL_ENV || env.VERCEL === "1") throw new PetError("Configura PET_LAB_TAG_ORIGIN para exportar chapitas de laboratorio.");
    return PET_COMMERCIAL_ORIGIN;
  }
  const r = checkLabOrigin(env.PET_LAB_TAG_ORIGIN, env.NEXT_PUBLIC_APP_URL ?? "");
  if (!r.ok) throw new PetError(`Origen de laboratorio no autorizado: ${r.reason}.`);
  return r.origin;
}
// Comprueba que la URL quepa en la memoria de usuario de un NTAG213 como registro NDEF URI.
export function assertFitsNtag213(urls: string[]) {
  const max = Math.max(0, ...urls.map(ndefUriTlvBytes));
  if (max > NTAG213_USER_BYTES) throw new PetError(`La URL ocupa ${max} bytes NDEF y no cabe en NTAG213 (${NTAG213_USER_BYTES}).`);
  return max;
}

export async function getPetAdminStats(db: Db = prisma) {
  const since30 = new Date(Date.now() - 30 * 86_400_000);
  const [pets, lostPets, tutors, byStatus, locked, batches, reads30] = await Promise.all([
    db.pet.count({ where: { archivedAt: null } }),
    db.pet.count({ where: { archivedAt: null, isLost: true } }),
    db.user.count({ where: { company: { accountKind: "PERSONAL" }, pets: { some: { archivedAt: null } } } }),
    db.petTag.groupBy({ by: ["status"], _count: { _all: true } }),
    db.petTag.count({ where: { status: "UNASSIGNED", claimLockedUntil: { gt: new Date() } } }),
    db.petTagBatch.count(),
    db.petScanDaily.aggregate({ where: { day: { gte: since30 } }, _sum: { count: true } }),
  ]);
  const tags = Object.fromEntries(["UNASSIGNED", "ACTIVE", "SUSPENDED", "REPLACED", "RETIRED"].map(s => [s, 0])) as Record<PetTagStatus, number>;
  for (const row of byStatus) tags[row.status] = row._count._all;
  return { pets, lostPets, tutors, tags, lockedTags: locked, batches, reads30: reads30._sum.count ?? 0 };
}

export async function listBatches(db: Db = prisma) {
  const [batches, counts] = await Promise.all([
    db.petTagBatch.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    db.petTag.groupBy({ by: ["batchId", "status"], _count: { _all: true } }),
  ]);
  return batches.map(b => ({
    id: b.id, ref: batchRef(b.id, b.createdAt, b.kind), kind: b.kind, label: b.label, quantity: b.quantity, createdAt: b.createdAt.toISOString(),
    active: counts.filter(c => c.batchId === b.id && (c.status === "ACTIVE" || c.status === "SUSPENDED" || c.status === "REPLACED")).reduce((n, c) => n + c._count._all, 0),
    unassigned: counts.find(c => c.batchId === b.id && c.status === "UNASSIGNED")?._count._all ?? 0,
    retired: counts.find(c => c.batchId === b.id && c.status === "RETIRED")?._count._all ?? 0,
  }));
}
// Referencia estable y legible del lote: tipo + fecha de fabricación (UTC) + sufijo del identificador.
// PET-LAB-… identifica inequívocamente lotes de laboratorio; PET-COM-… los comerciales.
export const batchRef = (id: string, createdAt: Date, kind: PetTagBatchKind) =>
  `PET-${kind === "COMMERCIAL" ? "COM" : "LAB"}-${createdAt.toISOString().slice(0, 10).replace(/-/g, "")}-${id.slice(-6).toUpperCase()}`;
export const isLabBatch = (b: { kind: PetTagBatchKind } | null | undefined) => b?.kind !== "COMMERCIAL";

export type TagFilters = { q?: string; status?: PetTagStatus | ""; batchId?: string; locked?: boolean; page?: number };
export const TAG_PAGE_SIZE = 25;
export async function searchTags(f: TagFilters, db: Db = prisma) {
  const q = normalizeCode(String(f.q ?? "")).slice(0, 27);
  const where: Prisma.PetTagWhereInput = {
    ...(q && { publicCode: { startsWith: q } }),
    ...(f.status && { status: f.status }),
    ...(f.batchId && { batchId: f.batchId }),
    ...(f.locked && { status: "UNASSIGNED", claimLockedUntil: { gt: new Date() } }),
  };
  const page = Math.max(1, Math.min(1000, Math.floor(Number(f.page) || 1)));
  const [total, rows] = await Promise.all([
    db.petTag.count({ where }),
    db.petTag.findMany({ where, orderBy: [{ createdAt: "desc" }, { publicCode: "asc" }], skip: (page - 1) * TAG_PAGE_SIZE, take: TAG_PAGE_SIZE, select: {
      id: true, publicCode: true, status: true, failedClaims: true, claimLockedUntil: true, activatedAt: true, createdAt: true, batch: { select: { id: true, label: true, createdAt: true, kind: true } },
      pet: { select: { name: true } },
    } }),
  ]);
  return { total, page, pageSize: TAG_PAGE_SIZE, rows: rows.map(r => ({
    id: r.id, publicCode: r.publicCode, status: r.status, failedClaims: r.failedClaims, locked: r.status === "UNASSIGNED" && isClaimCoolingDown(r), lockedUntil: r.status === "UNASSIGNED" && isClaimCoolingDown(r) ? r.claimLockedUntil!.toISOString() : null,
    activatedAt: r.activatedAt?.toISOString() ?? null, batch: r.batch ? { id: r.batch.id, label: r.batch.label, kind: r.batch.kind, ref: batchRef(r.batch.id, r.batch.createdAt, r.batch.kind) } : null,
    petName: r.pet?.name ?? null,
  })) };
}

const reasonText = async (reason: unknown, db: Db) => {
  const r = typeof reason === "string" ? reason.trim() : "";
  if (r.length < 5 || r.length > 200) throw new PetError("Indica un motivo (5 a 200 caracteres).");
  if (await findPrivateCode(db, { reason: r })) throw new PetError(`El motivo ${PRIVATE_CODE_TEXT}`); // queda en la auditoría
  return r;
};

// Retiro definitivo de una chapita sin asignar (p. ej. defecto de fabricación o pérdida en bodega). Auditado.
export async function retireUnassignedTag(tagId: string, actorUserId: string, reason: string, db: Db = prisma) {
  const why = await reasonText(reason, db);
  return db.$transaction(async tx => {
    const tag = await tx.petTag.findFirst({ where: { id: tagId, status: "UNASSIGNED" }, select: { id: true, publicCode: true, batchId: true } });
    if (!tag) throw new PetError("Solo se pueden retirar chapitas sin asignar.");
    await tx.petTag.update({ where: { id: tag.id }, data: { status: "RETIRED", activationCodeHash: null } });
    await tx.adminAuditLog.create({ data: { actorUserId, action: "PET_TAG_RETIRE", entityType: "PetTag", entityId: tag.id, metadata: JSON.stringify({ publicCode: tag.publicCode, batchId: tag.batchId, reason: why }) } });
  });
}

// Desbloqueo anticipado de una chapita en enfriamiento (el enfriamiento también vence solo). Reinicia la
// escalada. Auditado con el estado previo.
export async function unlockTag(tagId: string, actorUserId: string, reason: string, db: Db = prisma) {
  const why = await reasonText(reason, db);
  return db.$transaction(async tx => {
    const tag = await tx.petTag.findFirst({ where: { id: tagId, status: "UNASSIGNED", claimLockedUntil: { gt: new Date() } }, select: { id: true, publicCode: true, claimLockedUntil: true, claimLockCount: true } });
    if (!tag) throw new PetError("La chapita no está bloqueada.");
    const { count } = await tx.petTag.updateMany({ where: { id: tag.id, status: "UNASSIGNED", claimLockedUntil: tag.claimLockedUntil }, data: { failedClaims: 0, claimLockCount: 0, claimLockedUntil: null } });
    if (count !== 1) throw new PetError("La chapita cambió mientras se desbloqueaba. Vuelve a intentarlo.");
    await tx.adminAuditLog.create({ data: { actorUserId, action: "PET_TAG_UNLOCK", entityType: "PetTag", entityId: tag.id, metadata: JSON.stringify({ publicCode: tag.publicCode, previousLockCount: tag.claimLockCount, lockedUntil: tag.claimLockedUntil, reason: why }) } });
  });
}

export async function listPetAudit(db: Db = prisma) {
  const rows = await db.adminAuditLog.findMany({ where: { action: { startsWith: "PET_", not: "PET_BATCH_RETIRE_TAG" } }, orderBy: { createdAt: "desc" }, take: 20 });
  const actors = await db.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.actorUserId))] } }, select: { id: true, email: true } });
  return rows.map(r => ({ id: r.id, action: r.action, actor: actors.find(a => a.id === r.actorUserId)?.email ?? "—", createdAt: r.createdAt.toISOString(),
    detail: (() => { try { const m = JSON.parse(r.metadata ?? "{}"); return [m.publicCode ?? m.label, m.quantity && `${m.quantity} chapitas`, m.retired && `${m.retired} retiradas`, m.reason].filter(Boolean).join(" · "); } catch { return ""; } })() }));
}

// Celdas CSV: evita la inyección de fórmulas (=, +, -, @, tabulación o retorno al inicio se anteponen con ')
// y escapa comillas, separadores y saltos de línea.
export const csvCell = (v: unknown) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: unknown[][], notice: string[]) =>
  "﻿" + [...notice.map(n => `# ${n}`), header.join(","), ...rows.map(r => r.map(csvCell).join(","))].join("\r\n") + "\r\n";

// Reemisión de códigos privados de un lote LAB (p. ej. descarga fallida del archivo privado). Solo afecta
// chapitas UNASSIGNED: el código público y el QR no cambian, y las activadas, pausadas o retiradas quedan intactas.
// Atómica: bloquea el lote (NOWAIT: rechaza reemisiones simultáneas) y las chapitas (FOR UPDATE, serializa con
// la activación). Los códigos anteriores dejan de valer al confirmar. Solo los HMAC nuevos quedan en la base.
export async function reissueLabBatchCodes(batchId: string, actorUserId: string, reason: string, db: Db = prisma) {
  const why = await reasonText(reason, db);
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        let batch;
        try {
          [batch] = await tx.$queryRaw<{ id: string; label: string; kind: PetTagBatchKind; createdAt: Date }[]>`
            SELECT id, label, kind::text AS kind, "createdAt" FROM "PetTagBatch" WHERE id = ${batchId} FOR UPDATE NOWAIT`;
        } catch (e) {
          // SQLSTATE 55P03 (lock_not_available): otra reemisión tiene el lote bloqueado.
          if (/55P03/.test(JSON.stringify((e as { meta?: unknown })?.meta ?? {}) + String(e))) throw new PetError("Ya hay una reemisión en curso para este lote. Espera y vuelve a intentarlo.");
          throw e;
        }
        if (!batch) throw new PetError("Lote no encontrado.");
        if (batch.kind !== "LAB") throw new PetError("Solo se pueden reemitir códigos de lotes de laboratorio.");
        const tags = await tx.$queryRaw<{ id: string; publicCode: string }[]>`
          SELECT id, "publicCode" FROM "PetTag" WHERE "batchId" = ${batch.id} AND status = 'UNASSIGNED' ORDER BY id FOR UPDATE`;
        if (!tags.length) throw new PetError("El lote no tiene chapitas sin activar.");
        const codes = tags.map(t => ({ id: t.id, publicCode: t.publicCode, activationCode: randomCode(ACTIVATION_CODE_LENGTH) }));
        for (const c of codes) {
          const { count } = await tx.petTag.updateMany({ where: { id: c.id, status: "UNASSIGNED" }, data: { activationCodeHash: hashActivationCode(c.activationCode) } });
          if (count !== 1) throw new PetError("El lote cambió durante la reemisión. Vuelve a intentarlo.");
        }
        const ref = batchRef(batch.id, batch.createdAt, batch.kind);
        await tx.adminAuditLog.create({ data: { actorUserId, action: "PET_BATCH_REISSUE", entityType: "PetTagBatch", entityId: batch.id,
          metadata: JSON.stringify({ ref, label: batch.label, reissued: codes.length, reason: why }) } });
        return { ref, label: batch.label, kind: batch.kind, codes: codes.map(({ publicCode, activationCode }) => ({ publicCode, activationCode })) };
      });
    } catch (e) {
      // Colisión del HMAC único (improbable, ~78 bits): se revierte todo y se regenera.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") || attempt >= 3) throw e;
    }
  }
}

// Exportación para fabricación: solo códigos públicos y sus URL (sin códigos privados).
export async function exportBatchPublic(batchId: string, db: Db = prisma) {
  const batch = await db.petTagBatch.findUnique({ where: { id: batchId }, include: { tags: { orderBy: { publicCode: "asc" }, select: { publicCode: true, status: true } } } });
  if (!batch) throw new PetError("Lote no encontrado.");
  const ref = batchRef(batch.id, batch.createdAt, batch.kind), lab = isLabBatch(batch);
  const origin = tagOrigin(batch.kind);
  const ndef = assertFitsNtag213(batch.tags.map(t => tagUrl(t.publicCode, "nfc", origin)));
  return { ref, filename: `${ref}-codigos-publicos${lab ? "-NO-VALIDO-LAB" : ""}.csv`, csv: toCsv(["lote", "identificacion", "codigo_publico", "url_nfc", "url_qr", "estado", "tipo"],
    batch.tags.map(t => [ref, batch.label, t.publicCode, tagUrl(t.publicCode, "nfc", origin), tagUrl(t.publicCode, "qr", origin), t.status, batch.kind]),
    [...(lab ? [LAB_EXPORT_NOTICE, `NFC: registro NDEF de hasta ${ndef} de ${NTAG213_USER_BYTES} bytes (NTAG213). Piloto: no bloquear los chips contra escritura.`] : []), "Contiene solo códigos públicos. Los códigos privados se entregan una única vez al generar el lote."]) };
}

/**
 * E1.8 — «CSV público» del Superadmin. Para un lote COMERCIAL no es un archivo de fabricación: eso solo sale de una orden emitida.
 *  - Ya registrado en Core: consulta interna SIN direcciones de QR ni NFC.
 *  - Todavía sin registrar (lotes históricos): el formato original, necesario para registrarlo; rotulado y auditado.
 * Los lotes LAB no cambian.
 */
export const INTERNAL_EXPORT_NOTICE = "USO INTERNO - NO FABRICAR. Los archivos para el proveedor se descargan desde una orden de fabricación emitida.";
export async function exportBatchForAdmin(batchId: string, actorUserId: string, db: Db = prisma) {
  const batch = await db.petTagBatch.findUnique({ where: { id: batchId }, select: { kind: true, productionBatch: { select: { id: true } } } });
  if (batch?.kind !== "COMMERCIAL") return exportBatchPublic(batchId, db);
  const r = await exportBatchPublic(batchId, db), registered = !!batch.productionBatch;
  const rows = registered ? (await db.petTag.findMany({ where: { batchId }, orderBy: { publicCode: "asc" }, select: { publicCode: true, status: true, batch: { select: { label: true } } } })) : [];
  await db.adminAuditLog.create({ data: { actorUserId, action: "PET_BATCH_EXPORT", entityType: "PetTagBatch", entityId: batchId, metadata: JSON.stringify({ ref: r.ref, label: r.ref, urls: !registered }) } });
  return registered
    ? { ref: r.ref, filename: `${r.ref}-consulta-interna.csv`, csv: toCsv(["lote", "identificacion", "codigo_publico", "estado"], rows.map(t => [r.ref, t.batch!.label, t.publicCode, t.status]), [INTERNAL_EXPORT_NOTICE]) }
    : { ...r, csv: r.csv.replace(/^\uFEFF?/, `\uFEFF# ${INTERNAL_EXPORT_NOTICE} Este archivo sirve para registrar el lote en Producción.\r\n`) };
}

// PNG para pruebas de impresión: QR (solo URL pública) con franja de laboratorio estampada.
export async function tagQrPng(tagId: string, db: Db = prisma) {
  const tag = await db.petTag.findUnique({ where: { id: tagId }, select: { publicCode: true, batch: { select: { id: true, createdAt: true, kind: true } } } });
  if (!tag || !isPublicCodeShape(tag.publicCode)) throw new PetError("Chapita no encontrada.");
  const qr = await QRCode.toBuffer(tagUrl(tag.publicCode, "qr", tagOrigin(tag.batch?.kind)), { width: 600, margin: 2, errorCorrectionLevel: "M", color: { dark: "#1c1917", light: "#ffffff" } });
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // Lotes LAB (y chapitas sin lote): franja roja de laboratorio. Lotes comerciales: código público y aviso de muestra interna (E1.8).
  const lab = isLabBatch(tag.batch);
  const band = Buffer.from(lab ? `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="110"><rect width="600" height="110" fill="#b91c1c"/>
    <text x="300" y="44" font-family="Arial, sans-serif" font-size="26" font-weight="700" fill="#fff" text-anchor="middle">${esc(LAB_EXPORT_NOTICE.replace("LABORATORIO - ", ""))}</text>
    <text x="300" y="84" font-family="Arial, sans-serif" font-size="22" fill="#fff" text-anchor="middle">LABORATORIO · ${esc(tag.publicCode)}</text></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="110"><rect width="600" height="110" fill="#fff"/>
    <text x="300" y="50" font-family="Arial, sans-serif" font-size="26" font-weight="700" fill="#b91c1c" text-anchor="middle">MUESTRA INTERNA — NO FABRICAR</text>
    <text x="300" y="86" font-family="Arial, sans-serif" font-size="22" fill="#1c1917" text-anchor="middle">${esc(tag.publicCode)}</text></svg>`);
  const png = await sharp({ create: { width: 600, height: 710, channels: 3, background: "#ffffff" } })
    .composite([{ input: qr, top: 0, left: 0 }, { input: band, top: 600, left: 0 }]).png().toBuffer();
  const ref = tag.batch ? batchRef(tag.batch.id, tag.batch.createdAt, tag.batch.kind) : "PET-LAB";
  return { filename: `${ref}-${tag.publicCode}-QR${lab ? "-NO-VALIDO-LAB" : "-MUESTRA-INTERNA"}.png`, dataUrl: `data:image/png;base64,${png.toString("base64")}` };
}

// ─── E1.1 · Retiro seguro de un lote completo ────────────────────────────────────────────────────────────────────────
// Para anular un lote que no llegará al mercado (p. ej. uno creado antes de SmartNFC Core).
// Reglas: vista previa sin cambios; confirmación con la referencia EXACTA del lote y la cantidad EXACTA de chapitas;
// todo o nada en una transacción; si alguna chapita dejó de estar sin asignar (activada, pausada, reemplazada), hay un
// registro en curso con uno de sus códigos o el lote ya está registrado en Core → no se retira NINGUNA. El retiro pasa
// las chapitas a RETIRED (terminal) y anula su código privado (activationCodeHash = NULL): un código privado filtrado
// deja de activar. Se conservan las filas, los códigos públicos (únicos, nunca reutilizables) y todo el historial; la
// página pública muestra el estado inactivo neutro. Idempotente: repetirlo sobre un lote ya retirado no cambia nada.
export type BatchRetireCheck = {
  batchId: string; ref: string; kind: PetTagBatchKind; label: string; quantity: number; total: number;
  byStatus: Record<PetTagStatus, number>; pendingSignups: number; inCore: boolean;
  toRetire: number; alreadyRetired: boolean; partial: boolean; blockers: string[];
};
type RetireTx = Prisma.TransactionClient | Db;

/** `fromCore`: el retiro lo conduce Producción (lib/production/retire-batch.ts), que agrega las reglas de fabricación (E1.9). */
export async function checkBatchRetirement(tx: RetireTx, batch: { id: string; label: string; kind: PetTagBatchKind; quantity: number; createdAt: Date },
  tags: { publicCode: string; status: PetTagStatus }[], opts: { fromCore?: boolean } = {}): Promise<BatchRetireCheck> {
  const byStatus = Object.fromEntries(["UNASSIGNED", "ACTIVE", "SUSPENDED", "REPLACED", "RETIRED"].map(s => [s, 0])) as Record<PetTagStatus, number>;
  for (const t of tags) byStatus[t.status]++;
  const codes = tags.filter(t => t.status === "UNASSIGNED").map(t => t.publicCode);
  const pendingSignups = codes.length ? await tx.petSignupRequest.count({ where: { publicCode: { in: codes }, usedAt: null, expiresAt: { gt: new Date() } } }) : 0;
  const inCore = !!(await tx.productionBatch.findUnique({ where: { petTagBatchId: batch.id }, select: { id: true } }));
  const blockers: string[] = [];
  const inUse = byStatus.ACTIVE + byStatus.SUSPENDED + byStatus.REPLACED;
  if (inUse) blockers.push(`${inUse} chapita(s) ya fueron activadas o están en uso (activas ${byStatus.ACTIVE}, pausadas ${byStatus.SUSPENDED}, reemplazadas ${byStatus.REPLACED}). Un lote con chapitas en uso no se retira.`);
  if (pendingSignups) blockers.push(`${pendingSignups} registro(s) de cliente en curso usan códigos de este lote.`);
  if (inCore && !opts.fromCore) blockers.push("El lote está registrado en SmartNFC Core: su retiro se gestiona desde Producción.");
  if (!tags.length) blockers.push("El lote no tiene chapitas.");
  else if (batch.quantity !== tags.length) blockers.push(`La cantidad declarada del lote (${batch.quantity}) no coincide con sus chapitas registradas (${tags.length}). Un lote inconsistente se revisa antes de retirarlo.`);
  return { batchId: batch.id, ref: batchRef(batch.id, batch.createdAt, batch.kind), kind: batch.kind, label: batch.label, quantity: batch.quantity,
    total: tags.length, byStatus, pendingSignups, inCore, toRetire: byStatus.UNASSIGNED,
    alreadyRetired: tags.length > 0 && byStatus.RETIRED === tags.length, partial: byStatus.RETIRED > 0 && byStatus.UNASSIGNED > 0, blockers };
}

/** Escribe el retiro dentro de una transacción que ya bloqueó las chapitas y verificó `check`. Devuelve cuántas retiró. */
export async function applyBatchRetirement(tx: Prisma.TransactionClient, batch: { id: string; label: string; kind: PetTagBatchKind },
  tags: { id: string; publicCode: string; status: PetTagStatus }[], check: BatchRetireCheck, why: string, actorUserId: string) {
  const ids = tags.filter(t => t.status === "UNASSIGNED").map(t => t.id);
  const { count } = await tx.petTag.updateMany({ where: { id: { in: ids }, batchId: batch.id, status: "UNASSIGNED" }, data: { status: "RETIRED", activationCodeHash: null } });
  if (count !== ids.length) throw new PetError("El lote cambió durante el retiro. No se retiró ninguna chapita; vuelve a intentarlo.");
  await tx.adminAuditLog.create({ data: { actorUserId, action: "PET_BATCH_RETIRE", entityType: "PetTagBatch", entityId: batch.id,
    metadata: JSON.stringify({ ref: check.ref, kind: batch.kind, label: batch.label, total: check.total, retired: count, previouslyRetired: check.byStatus.RETIRED, reason: why }) } });
  // Una entrada por chapita (trazabilidad individual); la lista de actividad de Superadmin muestra solo el resumen del lote.
  await tx.adminAuditLog.createMany({ data: tags.filter(t => t.status === "UNASSIGNED").map(t => ({ actorUserId, action: "PET_BATCH_RETIRE_TAG", entityType: "PetTag", entityId: t.id,
    metadata: JSON.stringify({ publicCode: t.publicCode, batchId: batch.id, reason: why, via: "PET_BATCH_RETIRE" }) })) });
  return count;
}

/** Vista previa del retiro: no bloquea ni modifica nada. */
export async function previewBatchRetirement(batchId: string, db: Db = prisma) {
  const batch = await db.petTagBatch.findUnique({ where: { id: batchId }, select: { id: true, label: true, kind: true, quantity: true, createdAt: true } });
  if (!batch) throw new PetError("Lote no encontrado.");
  const tags = await db.petTag.findMany({ where: { batchId }, select: { publicCode: true, status: true } });
  return checkBatchRetirement(db, batch, tags);
}

export async function retireBatch(input: { batchId: string; confirmRef: string; confirmCount: number; reason: string; actorUserId: string; confirmPartial?: boolean }, db: Db = prisma) {
  const why = await reasonText(input.reason, db);
  const confirmRef = String(input.confirmRef ?? "").trim().toUpperCase();
  const confirmCount = Number(input.confirmCount);
  return db.$transaction(async tx => {
    let batch;
    try {
      [batch] = await tx.$queryRaw<{ id: string; label: string; kind: PetTagBatchKind; quantity: number; createdAt: Date }[]>`
        SELECT id, label, kind::text AS kind, quantity, "createdAt" FROM "PetTagBatch" WHERE id = ${input.batchId} FOR UPDATE NOWAIT`;
    } catch (e) {
      if (/55P03/.test(JSON.stringify((e as { meta?: unknown })?.meta ?? {}) + String(e))) throw new PetError("Hay otra operación en curso sobre este lote. Espera y vuelve a intentarlo.");
      throw e;
    }
    if (!batch) throw new PetError("Lote no encontrado.");
    // Bloquea TODAS las chapitas del lote: una activación simultánea espera y, si gana, el retiro completo se aborta.
    const tags = await tx.$queryRaw<{ id: string; publicCode: string; status: PetTagStatus }[]>`
      SELECT id, "publicCode", status::text AS status FROM "PetTag" WHERE "batchId" = ${batch.id} ORDER BY id FOR UPDATE`;
    const check = await checkBatchRetirement(tx, batch, tags);
    if (confirmRef !== check.ref) throw new PetError("La referencia escrita no coincide con la del lote. No se retiró ninguna chapita.");
    if (!Number.isSafeInteger(confirmCount) || confirmCount !== check.total) throw new PetError(`La cantidad confirmada no coincide: el lote tiene ${check.total} chapitas. No se retiró ninguna.`);
    if (check.blockers.length) throw new PetError(`No se retiró ninguna chapita. ${check.blockers.join(" ")}`);
    // Un lote con chapitas ya retiradas una a una solo se completa con una autorización expresa adicional.
    if (check.partial && input.confirmPartial !== true)
      throw new PetError(`El lote ya tiene ${check.byStatus.RETIRED} chapita(s) retirada(s): confirma expresamente el retiro de las ${check.toRetire} restantes. No se retiró ninguna.`);
    if (check.alreadyRetired) return { ref: check.ref, total: check.total, retired: 0, alreadyRetired: true };
    const count = await applyBatchRetirement(tx, batch, tags, check, why, input.actorUserId);
    return { ref: check.ref, total: check.total, retired: count, alreadyRetired: false };
  }, { timeout: 30_000 });
}
