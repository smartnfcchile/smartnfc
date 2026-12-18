// SmartNFC Core · P1 — identidad universal de productos físicos: registro de lotes desde el manifiesto aprobado,
// regeneración verificable del manifiesto y asignación auditada de SKU.
//
// Reglas (docs/CORE_P1_PRODUCT_IDENTITY.md):
//  - La numeración SIEMPRE proviene del manifiesto aprobado; nunca se recalcula.
//  - La huella aprobada externamente es obligatoria; la huella interna del archivo no basta.
//  - La importación solo LEE PetTag/PetTagBatch: códigos, activación, estados y derechos no se tocan.
//  - Atómica e idempotente; su auditoría forma parte de la misma transacción.
//  - Una ProductUnit solo acredita el REGISTRO de una identidad digital (no fabricación, aprobación ni stock).
// Solo uso interno de Superadmin (las server actions verifican el rol antes de llamar aquí).
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient, type ProductLine } from "@prisma/client";
import { prisma } from "../prisma";
import { batchRef } from "../pet/inventory";
import { PET_COMMERCIAL_ORIGIN } from "../pet/preview-config.mjs";
import { MANIFEST_VERSION, manifestFromSerials, parseManifest, serializeManifest, type Issue, type Manifest } from "./pet-manifest";
import { compressSerials, type OrderSnapshot } from "./manufacturing-order";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export class ProductionError extends Error {
  constructor(message: string, readonly issues: Issue[] = []) { super(message); }
}

export const MAX_SELECTION = 5000;
const SHA_RE = /^[0-9a-f]{64}$/;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// Utilidad pura compartida con la orden de fabricación (P2b).
export { compressSerials };

// ─── Importación ──────────────────────────────────────────────────────────────────────────────────────────

export type ImportResult =
  | { status: "imported"; batchId: string; ref: string; unitCount: number; sha256: string; sourceStatus: Record<string, number> }
  | { status: "already_imported"; batchId: string; ref: string; unitCount: number; sha256: string };

/** Solo para pruebas: permite simular un fallo dentro de la transacción, después de crear las unidades. */
export type ImportHooks = { beforeCommit?: (tx: Tx) => Promise<void> };

/** Resuelve el lote Pet COMERCIAL cuya referencia calculada coincide exactamente con la del manifiesto. */
async function findPetBatchByRef(db: Db | Tx, ref: string) {
  const suffix = ref.slice(-6);
  const candidates = await db.petTagBatch.findMany({ where: { kind: "COMMERCIAL", id: { endsWith: suffix.toLowerCase() } } });
  const exact = candidates.filter(b => batchRef(b.id, b.createdAt, b.kind) === ref);
  if (exact.length !== 1) throw new ProductionError(exact.length ? "La referencia del lote es ambigua." : `No existe un lote Pet comercial con la referencia ${ref}.`);
  return exact[0];
}

export async function importPetManifest(input: { manifestText: string; approvedSha256: string; actorUserId: string }, db: Db = prisma, hooks: ImportHooks = {}): Promise<ImportResult> {
  const approved = String(input.approvedSha256 ?? "").trim().toLowerCase();
  if (!SHA_RE.test(approved)) throw new ProductionError("Indica la huella SHA-256 aprobada (64 caracteres hexadecimales), registrada fuera del archivo.");
  if (typeof input.manifestText !== "string" || !input.manifestText.trim()) throw new ProductionError("Carga el manifiesto aprobado.");
  const parsed = await parseManifest(input.manifestText, { approvedSha256: approved });
  if (!parsed.ok) throw new ProductionError("El manifiesto no supera la validación.", parsed.errors);
  const m = parsed.value;
  const source = await findPetBatchByRef(db, m.batch.ref);

  const run = () => db.$transaction(async tx => {
    // 1) Serializa importaciones del mismo lote y bloquea altas/traslados de chapitas hacia él
    //    (pet_tag_guard_production_membership espera este bloqueo antes de comprobar).
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "PetTagBatch" WHERE "id" = ${source.id} FOR UPDATE`;
    if (locked.length !== 1) throw new ProductionError("El lote de origen ya no existe.");
    // 2) Idempotencia: ya registrado con la misma huella → sin cambios; con otra huella → rechazo.
    const existing = await tx.productionBatch.findFirst({ where: { OR: [{ petTagBatchId: source.id }, { ref: m.batch.ref }] } });
    if (existing) {
      if (existing.manifestSha256 !== m.sha256) throw new ProductionError("Este lote ya está registrado con otra huella aprobada. La numeración registrada no se modifica.");
      return { status: "already_imported" as const, batchId: existing.id, ref: existing.ref, unitCount: existing.unitCount, sha256: existing.manifestSha256 };
    }
    const created = await registerPetManifestTx(tx, m, source.id, input.actorUserId);
    if (hooks.beforeCommit) await hooks.beforeCommit(tx);
    return { status: "imported" as const, batchId: created.id, ref: created.ref, unitCount: created.unitCount, sha256: created.manifestSha256, sourceStatus: created.sourceStatus };
  }, { timeout: 120_000, maxWait: 30_000 });

  try {
    return await run();
  } catch (e) {
    // Carrera residual entre dos importaciones: la restricción única decide y la segunda queda idempotente.
    if (!isUnique(e)) throw e;
    const existing = await db.productionBatch.findFirst({ where: { petTagBatchId: source.id } });
    if (existing?.manifestSha256 === m.sha256) return { status: "already_imported", batchId: existing.id, ref: existing.ref, unitCount: existing.unitCount, sha256: existing.manifestSha256 };
    throw new ProductionError("Este lote ya está registrado con otra huella aprobada.");
  }
}

/**
 * Pasos 3 y 4 de la importación, dentro de una transacción que YA bloqueó el PetTagBatch de origen: verifica la
 * correspondencia exacta manifiesto ↔ identidades (solo lectura de PetTag) y registra el lote congelado y sus unidades
 * con la numeración del manifiesto, con auditoría. Lo comparten la importación (P1) y el asistente de lotes (E1.2),
 * que además fija el SKU de cada unidad (`skuBySerial`) al registrarla.
 */
export async function registerPetManifestTx(tx: Tx, m: Manifest, sourceId: string, actorUserId: string,
  opts: { skuBySerial?: Map<number, string>; auditAction?: string; auditExtra?: Record<string, unknown> } = {}) {
  // 3) Correspondencia exacta con las identidades existentes (solo lectura).
  const batch = await tx.petTagBatch.findUniqueOrThrow({ where: { id: sourceId } });
  const tags = await tx.petTag.findMany({ where: { batchId: sourceId }, select: { id: true, publicCode: true, status: true } });
  const issues: Issue[] = [];
  if (batch.kind !== "COMMERCIAL") issues.push({ message: "El lote de origen no es comercial." });
  if (batchRef(batch.id, batch.createdAt, batch.kind) !== m.batch.ref) issues.push({ message: "La referencia del lote no coincide." });
  if (batch.label !== m.batch.label) issues.push({ message: "La identificación del lote no coincide con la del manifiesto." });
  if (batch.quantity !== m.unitCount) issues.push({ message: `El lote de origen declara ${batch.quantity} unidades y el manifiesto ${m.unitCount}.` });
  if (m.origin !== PET_COMMERCIAL_ORIGIN) issues.push({ message: "Dominio del manifiesto no autorizado." });
  const byCode = new Map(tags.map(t => [t.publicCode, t]));
  const inManifest = new Set(m.units.map(u => u.publicCode));
  const missing = m.units.filter(u => !byCode.has(u.publicCode));
  if (missing.length) {
    const elsewhere = await tx.petTag.findMany({ where: { publicCode: { in: missing.map(u => u.publicCode) } }, select: { publicCode: true } });
    const other = new Set(elsewhere.map(t => t.publicCode));
    for (const u of missing.slice(0, 200)) issues.push({ message: `Unidad ${u.serial}: ${other.has(u.publicCode) ? "la identidad pertenece a otro lote" : "la identidad no existe"}.` });
  }
  const extra = tags.filter(t => !inManifest.has(t.publicCode));
  if (extra.length) issues.push({ message: `El lote de origen tiene ${extra.length} chapita(s) que no figuran en el manifiesto aprobado.` });
  if (issues.length) throw new ProductionError("El manifiesto no corresponde a las identidades registradas del lote.", issues);

  // 4) Registro: lote congelado + una unidad por identidad, con el número del manifiesto.
  const created = await tx.productionBatch.create({ data: {
    ref: m.batch.ref, line: "PET", petTagBatchId: batch.id, label: m.batch.label, generatedAt: batch.createdAt,
    plannedQuantity: batch.quantity, unitCount: m.unitCount, manifestSha256: m.sha256, manifestVersion: m.version,
    manifestNumbering: m.numbering, manifestOrigin: m.origin, createdByUserId: actorUserId,
  } });
  await tx.productUnit.createMany({ data: m.units.map(u => ({ batchId: created.id, line: "PET" as ProductLine, serial: u.serial, petTagId: byCode.get(u.publicCode)!.id,
    ...(opts.skuBySerial ? { skuId: opts.skuBySerial.get(u.serial) ?? null } : {}) })) });
  const sourceStatus: Record<string, number> = {};
  for (const t of tags) sourceStatus[t.status] = (sourceStatus[t.status] ?? 0) + 1;
  await tx.adminAuditLog.create({ data: { actorUserId, action: opts.auditAction ?? "PRODUCTION_BATCH_IMPORT", entityType: "ProductionBatch", entityId: created.id,
    metadata: JSON.stringify({ ref: created.ref, sha256: created.manifestSha256, unitCount: created.unitCount, manifestVersion: created.manifestVersion, sourceStatus, ...opts.auditExtra }) } });
  return { ...created, sourceStatus };
}

// ─── Regeneración del manifiesto desde la base ────────────────────────────────────────────────────────────

/** Reconstruye el manifiesto con la numeración persistida y los datos congelados; nunca renumera. */
export async function regenerateManifest(batchId: string, db: Db | Tx = prisma) {
  const b = await db.productionBatch.findUnique({ where: { id: batchId } });
  if (!b) throw new ProductionError("Lote de fabricación no encontrado.");
  if (b.manifestVersion !== MANIFEST_VERSION) throw new ProductionError(`Versión de manifiesto ${b.manifestVersion} no soportada.`);
  const units = await db.productUnit.findMany({ where: { batchId }, orderBy: { serial: "asc" }, select: { serial: true, petTag: { select: { publicCode: true } } } });
  const manifest = await manifestFromSerials({ ref: b.ref, label: b.label, origin: b.manifestOrigin, numbering: b.manifestNumbering, version: b.manifestVersion,
    units: units.map(u => ({ serial: u.serial, publicCode: u.petTag!.publicCode })) });
  return { ref: b.ref, approvedSha256: b.manifestSha256, sha256: manifest.sha256, matches: manifest.sha256 === b.manifestSha256,
    filename: `${b.ref}-manifiesto.json`, text: serializeManifest(manifest) };
}

// ─── Consultas ────────────────────────────────────────────────────────────────────────────────────────────

export async function listProductionBatches(db: Db = prisma) {
  const batches = await db.productionBatch.findMany({ orderBy: { importedAt: "desc" }, include: { _count: { select: { units: true } } } });
  const noSku = await db.productUnit.groupBy({ by: ["batchId"], where: { skuId: null }, _count: { _all: true } });
  const noSkuBy = new Map(noSku.map(r => [r.batchId, r._count._all]));
  return batches.map(b => ({ id: b.id, ref: b.ref, line: b.line, label: b.label, status: b.status, unitCount: b.unitCount, registered: b._count.units,
    withoutSku: noSkuBy.get(b.id) ?? 0, sha256: b.manifestSha256, generatedAt: b.generatedAt.toISOString(), importedAt: b.importedAt.toISOString() }));
}

export async function getProductionBatch(batchId: string, db: Db = prisma) {
  const b = await db.productionBatch.findUnique({ where: { id: batchId } });
  if (!b) return null;
  const units = await db.productUnit.findMany({ where: { batchId }, orderBy: { serial: "asc" },
    select: { id: true, serial: true, productionStatus: true, skuId: true, petTag: { select: { publicCode: true, status: true } } } });
  const skus = await db.productSku.findMany({ where: { line: b.line }, orderBy: { sku: "asc" }, select: { id: true, sku: true, name: true, active: true } });
  return {
    batch: { id: b.id, ref: b.ref, line: b.line, label: b.label, status: b.status, unitCount: b.unitCount, plannedQuantity: b.plannedQuantity,
      sha256: b.manifestSha256, manifestVersion: b.manifestVersion, generatedAt: b.generatedAt.toISOString(), importedAt: b.importedAt.toISOString() },
    // El estado de activación se LEE de la solución de origen (PetTag); no se duplica.
    units: units.map(u => ({ id: u.id, serial: u.serial, productionStatus: u.productionStatus, skuId: u.skuId, publicCode: u.petTag?.publicCode ?? "", sourceStatus: u.petTag?.status ?? "" })),
    skus,
  };
}

export async function getSkuHistory(batchId: string, db: Db = prisma) {
  const rows = await db.adminAuditLog.findMany({ where: { entityType: "ProductionBatch", entityId: batchId }, orderBy: { createdAt: "desc" }, take: 50 });
  const actors = await db.user.findMany({ where: { id: { in: [...new Set(rows.map(r => r.actorUserId))] } }, select: { id: true, email: true } });
  const email = new Map(actors.map(a => [a.id, a.email]));
  return rows.map(r => ({ id: r.id, action: r.action, actor: email.get(r.actorUserId) ?? r.actorUserId, createdAt: r.createdAt.toISOString(), metadata: r.metadata ?? "" }));
}

// ─── Asignación de SKU ────────────────────────────────────────────────────────────────────────────────────

export type Selection = { mode: "serials"; serials: number[] } | { mode: "range"; from: number; to: number };
export type SkuPlan = {
  batchId: string; ref: string; target: { id: string; sku: string } | null; selected: number; affected: number; unchanged: number;
  changes: { from: string | null; to: string | null; count: number; serials: string }[];
  before: Record<string, number>; after: Record<string, number>; withoutSkuBefore: number; withoutSkuAfter: number; token: string;
};

function selectedSerials(sel: Selection, unitCount: number): number[] {
  let serials: number[];
  if (sel?.mode === "range") {
    const from = Math.floor(Number(sel.from)), to = Math.floor(Number(sel.to));
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) throw new ProductionError("Rango de numeración inválido.");
    if (to > unitCount) throw new ProductionError(`El lote tiene ${unitCount} unidades: el rango debe estar entre 1 y ${unitCount}.`);
    serials = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  } else if (sel?.mode === "serials" && Array.isArray(sel.serials)) {
    serials = [...new Set(sel.serials.map(Number))];
    if (serials.some(s => !Number.isSafeInteger(s) || s < 1 || s > unitCount)) throw new ProductionError(`Números de fabricación fuera del rango 1–${unitCount}.`);
  } else throw new ProductionError("Selección inválida.");
  if (!serials.length) throw new ProductionError("Selecciona al menos una unidad.");
  if (serials.length > MAX_SELECTION) throw new ProductionError(`Máximo ${MAX_SELECTION} unidades por operación.`);
  return serials.sort((a, b) => a - b);
}

async function buildPlan(db: Db | Tx, batchId: string, sel: Selection, targetSkuId: string | null, lock: boolean): Promise<{ plan: SkuPlan; changedIds: string[] }> {
  const b = await db.productionBatch.findUnique({ where: { id: batchId } });
  if (!b) throw new ProductionError("Lote de fabricación no encontrado.");
  const serials = selectedSerials(sel, b.unitCount);
  let target: { id: string; sku: string } | null = null;
  if (targetSkuId !== null) {
    const s = await db.productSku.findUnique({ where: { id: String(targetSkuId) } });
    if (!s) throw new ProductionError("SKU no encontrado.");
    if (s.line !== b.line) throw new ProductionError("El SKU pertenece a otra familia de producto.");
    if (!s.active) throw new ProductionError("El SKU está deshabilitado y no puede asignarse.");
    target = { id: s.id, sku: s.sku };
  }
  if (lock) await (db as Tx).$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "batchId" = ${batchId} AND "serial" = ANY(${serials}::int[]) ORDER BY "serial" FOR UPDATE`;
  const all = await db.productUnit.findMany({ where: { batchId }, select: { id: true, serial: true, skuId: true, productionStatus: true }, orderBy: { serial: "asc" } });
  const skuCode = new Map((await db.productSku.findMany({ select: { id: true, sku: true } })).map(s => [s.id, s.sku]));
  const want = new Set(serials), chosen = all.filter(u => want.has(u.serial));
  if (chosen.length !== serials.length) throw new ProductionError("Algunas unidades seleccionadas no existen en el lote.");
  const blocked = chosen.filter(u => u.productionStatus !== "REGISTERED" && u.skuId !== (target?.id ?? null));
  if (blocked.length) throw new ProductionError(`El SKU de ${blocked.length} unidad(es) ya no puede corregirse (control de calidad).`);
  const changed = chosen.filter(u => u.skuId !== (target?.id ?? null));
  // E1.7: el SKU de una unidad comprometida en una orden vigente no cambia (la base también lo impide).
  const ordered = await db.productionOrderUnit.findMany({ where: { committedUnitId: { in: changed.map(u => u.id) } }, select: { serial: true, order: { select: { orderRef: true } } } });
  if (ordered.length) throw new ProductionError(`El SKU no puede cambiar: unidades ${compressSerials(ordered.map(u => u.serial))} comprometidas en ${[...new Set(ordered.map(u => u.order.orderRef))].join(", ")}. Mientras sigan comprometidas o retenidas no se corrige.`);
  const groups = new Map<string, number[]>();
  for (const u of changed) { const k = u.skuId ?? ""; groups.set(k, [...(groups.get(k) ?? []), u.serial]); }
  const dist = (pick: (u: typeof all[number]) => string | null) => {
    const d: Record<string, number> = {};
    for (const u of all) { const k = pick(u); const name = k ? skuCode.get(k) ?? k : "SIN SKU"; d[name] = (d[name] ?? 0) + 1; }
    return d;
  };
  const changedSet = new Set(changed.map(u => u.id));
  const after = (u: typeof all[number]) => changedSet.has(u.id) ? target?.id ?? null : u.skuId;
  const token = createHash("sha256").update(JSON.stringify([batchId, target?.id ?? null, chosen.map(u => [u.id, u.skuId])])).digest("hex");
  return {
    changedIds: changed.map(u => u.id),
    plan: {
      batchId, ref: b.ref, target, selected: chosen.length, affected: changed.length, unchanged: chosen.length - changed.length,
      changes: [...groups].map(([from, list]) => ({ from: from ? skuCode.get(from) ?? from : null, to: target?.sku ?? null, count: list.length, serials: compressSerials(list) })),
      before: dist(u => u.skuId), after: dist(after),
      withoutSkuBefore: all.filter(u => !u.skuId).length, withoutSkuAfter: all.filter(u => !after(u)).length, token,
    },
  };
}

/** Vista previa obligatoria antes de confirmar: no modifica nada. */
export async function previewSkuAssignment(batchId: string, selection: Selection, targetSkuId: string | null, db: Db = prisma) {
  return (await buildPlan(db, batchId, selection, targetSkuId, false)).plan;
}

/**
 * Aplica exactamente la vista previa confirmada: si las unidades seleccionadas cambiaron desde entonces
 * (token distinto), no aplica nada. Auditoría con operador, fecha, valor anterior y valor nuevo, en la misma transacción.
 */
export async function applySkuAssignment(input: { batchId: string; selection: Selection; targetSkuId: string | null; token: string; actorUserId: string }, db: Db = prisma) {
  return db.$transaction(async tx => {
    const { plan, changedIds } = await buildPlan(tx, input.batchId, input.selection, input.targetSkuId, true);
    if (plan.token !== input.token) throw new ProductionError("Las unidades cambiaron desde la vista previa. Vuelve a generarla antes de confirmar.");
    if (!changedIds.length) return { ...plan, applied: 0 };
    const { count } = await tx.productUnit.updateMany({ where: { id: { in: changedIds } }, data: { skuId: plan.target?.id ?? null } });
    if (count !== changedIds.length) throw new ProductionError("No se pudo aplicar la asignación completa.");
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_UNIT_SKU_ASSIGN", entityType: "ProductionBatch", entityId: plan.batchId,
      metadata: JSON.stringify({ ref: plan.ref, to: plan.target?.sku ?? null, affected: count, changes: plan.changes.map(c => ({ from: c.from, to: c.to, count: c.count, serials: c.serials })) }) } });
    return { ...plan, applied: count };
  }, { timeout: 60_000, maxWait: 30_000 });
}

// ─── Orden de fabricación (P2b) ───────────────────────────────────────────────────────────────────────────

/** Fuera de producción toda orden es ficticia («DEMO — NO FABRICAR»). */
export const isDemoEnvironment = () => process.env.VERCEL_ENV !== "production";

/**
 * Instantánea de SOLO LECTURA para emitir o contrastar una orden de fabricación: numeración permanente, código
 * público, SKU asignado, estado de producción, estado de activación leído de la solución de origen y fichas de SKU.
 * Incluye la verificación de que el manifiesto regenerado coincide con la huella aprobada. Sin códigos privados.
 */
export async function getOrderSnapshot(batchId: string, db: Db | Tx = prisma): Promise<OrderSnapshot | null> {
  const b = await db.productionBatch.findUnique({ where: { id: batchId } });
  if (!b) return null;
  const [regen, units, skus] = await Promise.all([
    regenerateManifest(batchId, db),
    db.productUnit.findMany({ where: { batchId }, orderBy: { serial: "asc" },
      select: { serial: true, skuId: true, productionStatus: true, petTag: { select: { publicCode: true, status: true } } } }),
    db.productSku.findMany({ where: { line: b.line }, orderBy: { sku: "asc" },
      select: { id: true, sku: true, name: true, line: true, widthMm: true, heightMm: true, material: true, chipModel: true, specStatus: true, active: true } }),
  ]);
  return {
    demo: isDemoEnvironment(),
    batch: { id: b.id, ref: b.ref, label: b.label, line: b.line, unitCount: b.unitCount, manifestSha256: b.manifestSha256, manifestVersion: b.manifestVersion,
      origin: b.manifestOrigin, manifestMatches: regen.matches },
    skus: skus.map(s => ({ ...s, widthMm: s.widthMm === null ? null : Number(s.widthMm), heightMm: s.heightMm === null ? null : Number(s.heightMm) })),
    units: units.map(u => ({ serial: u.serial, publicCode: u.petTag?.publicCode ?? "", skuId: u.skuId, productionStatus: u.productionStatus, sourceStatus: u.petTag?.status ?? "" })),
  };
}
