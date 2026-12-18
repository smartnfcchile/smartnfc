// SmartNFC Core · E1.2 — asistente de creación de lotes comerciales desde Superadmin.
//
// Una sola transacción crea las identidades del producto (adaptador por familia; hoy SmartNFC Pet), fija la numeración
// permanente 1…N dentro del lote (manifiesto P2a con la misma huella y reglas), registra el lote en Core con el SKU de
// cada unidad y deja la auditoría. Si cualquier paso falla, no queda nada.
//
// Duplicados: cada creación lleva una CLAVE DE SOLICITUD (UUID) que el navegador genera una vez por asistente. Un doble
// clic, una interrupción o un reintento con la misma clave devuelven el lote ya creado y nunca crean otro (registro
// inmutable ProductionBatchCreation + bloqueo consultivo por clave + restricción única). La misma clave con datos
// distintos se rechaza.
//
// Códigos privados: existen en claro solo en la respuesta de la creación (archivo privado que se entrega UNA vez); en la
// base queda solo su HMAC y la huella SHA-256 del archivo entregado. Si la respuesta se pierde (conexión, recarga), NUNCA
// se crea otro lote ni se regeneran códigos automáticamente: la referencia se recupera con la clave de solicitud o desde
// la lista de lotes recientes, y el archivo encontrado (p. ej. en Descargas) se verifica por su huella en el navegador,
// sin enviarlo. La confirmación de entrega queda auditada (PRODUCTION_BATCH_PRIVATE_FILE_CONFIRMED). No dependen de ningún proveedor: el lote y sus archivos son iguales para cualquier fabricante.
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient, type ProductLine } from "@prisma/client";
import { prisma } from "../prisma";
import { batchRef, toCsv } from "../pet/inventory";
import { PetError, insertTagBatchTx, isUniqueViolation } from "../pet/repo";
import { ProductionError, registerPetManifestTx } from "./identity";
import { manifestFromSerials, ordinal, type Manifest } from "./pet-manifest";
import { normalizePrivateFileText } from "./private-file";
import { assertNoPrivateCode } from "./private-text";
import { PRIVATE_FILE_CONFIRMED, isPrivateFileConfirmed } from "./creation-guard";
export { PRIVATE_FILE_CONFIRMED };

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export const MAX_NEW_BATCH_UNITS = 1000;
export const MAX_PLAN_LINES = 20;
const SHA_RE = /^[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Familia de productos: cómo se crean sus identidades y su archivo privado. Agregar una familia = agregar un adaptador. */
type LineAdapter = {
  line: ProductLine;
  name: string;
  create(tx: Tx, input: { label: string; quantity: number; actorUserId: string }): Promise<{
    sourceId: string; ref: string; manifest: Manifest; privateFile: { filename: string; csv: string };
  }>;
};

const PET_ADAPTER: LineAdapter = {
  line: "PET",
  name: "SmartNFC Pet (chapitas)",
  async create(tx, input) {
    const { batch, codes } = await insertTagBatchTx(tx, { label: input.label, quantity: input.quantity, kind: "COMMERCIAL", createdByUserId: input.actorUserId });
    // Mismo orden de bloqueo que la importación P1 (el trigger de pertenencia de PetTag espera este bloqueo).
    await tx.$queryRaw`SELECT "id" FROM "PetTagBatch" WHERE "id" = ${batch.id} FOR UPDATE`;
    const ref = batchRef(batch.id, batch.createdAt, batch.kind);
    // Numeración permanente del manifiesto P2a: ordinal ascendente del código público (MANIFEST_NUMBERING).
    const sorted = [...codes].sort((a, b) => ordinal(a.publicCode, b.publicCode));
    const manifest = await manifestFromSerials({ ref, label: batch.label, units: sorted.map((c, i) => ({ serial: i + 1, publicCode: c.publicCode })) });
    // Mismo formato que el archivo privado de Mascotas (lo lee el generador fuera de línea de tarjetas; una prueba lo verifica).
    // No se importa card-kit: ese módulo solo lo usa el generador fuera de línea.
    const csv = toCsv(["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"], sorted.map(c => [ref, batch.label, c.publicCode, c.activationCode, "COMMERCIAL"]), [
      "CONFIDENCIAL: códigos privados de activación. Se entregan una sola vez y no pueden recuperarse.",
      "Guárdalo de forma segura y no lo envíes junto al archivo de códigos públicos ni al fabricante de las chapitas.",
    ]);
    return { sourceId: batch.id, ref, manifest, privateFile: { filename: `${ref}-codigos-PRIVADOS.csv`, csv } };
  },
};

const ADAPTERS: Partial<Record<ProductLine, LineAdapter>> = { PET: PET_ADAPTER };

export type PlanLineInput = { skuId: string; quantity: number };
export type NewBatchInput = { line: string; label: string; notes?: string | null; lines: PlanLineInput[]; requestKey: string; actorUserId: string };
export type PlanLine = { skuId: string; sku: string; name: string; quantity: number; from: number; to: number };
export type NewBatchResult =
  | { status: "created"; batchId: string; ref: string; unitCount: number; plan: PlanLine[]; manifestSha256: string; privateFile: { filename: string; csv: string; count: number; sha256: string } }
  | { status: "already_created"; batchId: string; ref: string; unitCount: number; plan: PlanLine[]; privateFilename: string; delivered: boolean };
/** Solo para pruebas: puntos de falla/pausa dentro de la transacción de creación. La acción de servidor no los usa. */
export type CreationHooks = { afterIdentities?: (tx: Tx) => Promise<void>; beforeCommit?: (tx: Tx) => Promise<void> };

/** Familias y SKU disponibles para el asistente (sin efectos). Solo SKU activos; solo los CONFIRMADOS se pueden elegir. */
export async function getBatchCreationOptions(db: Db = prisma) {
  const skus = await db.productSku.findMany({ where: { active: true }, orderBy: [{ line: "asc" }, { sku: "asc" }],
    select: { id: true, sku: true, name: true, line: true, widthMm: true, heightMm: true, material: true, chipModel: true, specStatus: true } });
  return {
    maxUnits: MAX_NEW_BATCH_UNITS,
    lines: (Object.values(ADAPTERS) as LineAdapter[]).map(a => ({ line: a.line, name: a.name })),
    // Los que se pueden fabricar (ficha confirmada) primero; luego los de referencia, visibles pero no elegibles.
    skus: [...skus].sort((a, b) => Number(b.specStatus === "CONFIRMED") - Number(a.specStatus === "CONFIRMED")).map(s => ({ id: s.id, sku: s.sku, name: s.name, line: s.line, widthMm: s.widthMm?.toString() ?? null, heightMm: s.heightMm?.toString() ?? null,
      material: s.material, chipModel: s.chipModel, specStatus: s.specStatus, selectable: s.specStatus === "CONFIRMED" })),
  };
}

function validate(input: NewBatchInput) {
  const requestKey = String(input?.requestKey ?? "").toLowerCase();
  if (!UUID_RE.test(requestKey)) throw new ProductionError("Solicitud inválida: falta la clave de la solicitud. Recarga el asistente.");
  const adapter = ADAPTERS[String(input?.line) as ProductLine];
  if (!adapter) throw new ProductionError("Selecciona una familia de productos disponible.");
  const label = String(input?.label ?? "").trim().replace(/\s+/g, " ");
  if (!label || label.length > 80) throw new ProductionError("El nombre del lote es obligatorio (máximo 80 caracteres).");
  const notesRaw = input?.notes == null ? "" : String(input.notes).trim();
  if (notesRaw.length > 500) throw new ProductionError("Las observaciones admiten máximo 500 caracteres.");
  if (!Array.isArray(input?.lines) || !input.lines.length) throw new ProductionError("Agrega al menos un SKU con su cantidad.");
  if (input.lines.length > MAX_PLAN_LINES) throw new ProductionError(`Máximo ${MAX_PLAN_LINES} SKU por lote.`);
  const lines = input.lines.map(l => ({ skuId: String(l?.skuId ?? ""), quantity: Number(l?.quantity) }));
  for (const l of lines) {
    if (!ID_RE.test(l.skuId)) throw new ProductionError("SKU inválido.");
    if (!Number.isSafeInteger(l.quantity) || l.quantity < 1) throw new ProductionError("Cada cantidad debe ser un número entero mayor que cero.");
  }
  if (new Set(lines.map(l => l.skuId)).size !== lines.length) throw new ProductionError("Cada SKU puede aparecer una sola vez.");
  const total = lines.reduce((n, l) => n + l.quantity, 0);
  if (total > MAX_NEW_BATCH_UNITS) throw new ProductionError(`Un lote admite máximo ${MAX_NEW_BATCH_UNITS} unidades (indicaste ${total}).`);
  const notes = notesRaw || null;
  const requestSha256 = createHash("sha256").update(JSON.stringify([adapter.line, label, notes, lines.map(l => [l.skuId, l.quantity])])).digest("hex");
  return { requestKey, adapter, label, notes, lines, total, requestSha256 };
}

const planFrom = (raw: Prisma.JsonValue): PlanLine[] => raw as unknown as PlanLine[];

const privateFilename = (ref: string) => `${ref}-codigos-PRIVADOS.csv`;
const fileSha = (csv: string) => createHash("sha256").update(normalizePrivateFileText(csv), "utf8").digest("hex");
const isDelivered = (db: Db | Tx, batchId: string) => isPrivateFileConfirmed(batchId, db);

async function existingCreation(db: Db | Tx, requestKey: string, requestSha256: string): Promise<NewBatchResult | null> {
  const c = await db.productionBatchCreation.findUnique({ where: { requestKey }, include: { productionBatch: { select: { id: true, ref: true, unitCount: true } } } });
  if (!c) return null;
  if (c.requestSha256 !== requestSha256) throw new ProductionError("Esta solicitud ya se usó para crear otro lote con datos distintos. Pulsa «Empezar un lote nuevo» para crear otro.");
  return { status: "already_created", batchId: c.productionBatch.id, ref: c.productionBatch.ref, unitCount: c.productionBatch.unitCount, plan: planFrom(c.plan),
    privateFilename: privateFilename(c.productionBatch.ref), delivered: await isDelivered(db, c.productionBatch.id) };
}

export async function createCommercialBatch(input: NewBatchInput, db: Db = prisma, hooks: CreationHooks = {}): Promise<NewBatchResult> {
  const v = validate(input);
  const prior = await existingCreation(db, v.requestKey, v.requestSha256);
  if (prior) return prior;
  // E1.7: la identificación del lote es permanente y llega a las órdenes y a sus archivos públicos.
  await assertNoPrivateCode(db, { "Nombre del lote": v.label, Observaciones: v.notes });
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        // Serializa reintentos simultáneos de la MISMA solicitud: el segundo espera y encuentra el lote ya creado.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"production-batch-creation:" + v.requestKey}, 0))`;
        const again = await existingCreation(tx, v.requestKey, v.requestSha256);
        if (again) return again;
        // SKU: existen, son de la familia, están activos y CONFIRMADOS. FOR SHARE evita que se deshabiliten a mitad.
        const skus = await tx.$queryRaw<{ id: string; sku: string; name: string; line: string; active: boolean; specStatus: string }[]>`
          SELECT id, sku, name, line::text AS line, active, "specStatus"::text AS "specStatus" FROM "ProductSku"
          WHERE id = ANY(${v.lines.map(l => l.skuId)}::text[]) ORDER BY id FOR SHARE`;
        const byId = new Map(skus.map(s => [s.id, s]));
        for (const l of v.lines) {
          const s = byId.get(l.skuId);
          if (!s) throw new ProductionError("Uno de los SKU no existe.");
          if (s.line !== v.adapter.line) throw new ProductionError(`El SKU ${s.sku} pertenece a otra familia de productos.`);
          if (!s.active) throw new ProductionError(`El SKU ${s.sku} está deshabilitado.`);
          if (s.specStatus !== "CONFIRMED") throw new ProductionError(`El SKU ${s.sku} todavía no tiene su ficha confirmada (material, medidas y chip). Confírmala en el Catálogo antes de fabricarlo.`);
        }
        // Plan: tramos consecutivos de numeración por SKU, en el orden indicado.
        let next = 1;
        const plan: PlanLine[] = v.lines.map(l => { const s = byId.get(l.skuId)!; const p = { skuId: s.id, sku: s.sku, name: s.name, quantity: l.quantity, from: next, to: next + l.quantity - 1 }; next += l.quantity; return p; });
        const skuBySerial = new Map<number, string>();
        for (const p of plan) for (let n = p.from; n <= p.to; n++) skuBySerial.set(n, p.skuId);

        const made = await v.adapter.create(tx, { label: v.label, quantity: v.total, actorUserId: input.actorUserId });
        if (hooks.afterIdentities) await hooks.afterIdentities(tx);
        const privateFileSha256 = fileSha(made.privateFile.csv);
        const created = await registerPetManifestTx(tx, made.manifest, made.sourceId, input.actorUserId, {
          skuBySerial, auditAction: "PRODUCTION_BATCH_CREATE",
          auditExtra: { requestKey: v.requestKey, notes: v.notes, plan: plan.map(p => ({ sku: p.sku, quantity: p.quantity, from: p.from, to: p.to })) },
        });
        await tx.productionBatchCreation.create({ data: {
          requestKey: v.requestKey, requestSha256: v.requestSha256, privateFileSha256, productionBatchId: created.id, line: v.adapter.line,
          label: v.label, notes: v.notes, plan: plan as unknown as Prisma.InputJsonValue, actorUserId: input.actorUserId,
        } });
        if (hooks.beforeCommit) await hooks.beforeCommit(tx);
        return { status: "created" as const, batchId: created.id, ref: created.ref, unitCount: created.unitCount, plan, manifestSha256: created.manifestSha256,
          privateFile: { ...made.privateFile, count: created.unitCount, sha256: privateFileSha256 } };
      }, { timeout: 120_000, maxWait: 30_000 });
    } catch (e) {
      if (e instanceof PetError) throw new ProductionError(e.message);
      if (!isUniqueViolation(e)) throw e;
      // Otra petición con la misma clave ganó (restricción única): devolver ese lote. Si fue una colisión de código
      // (prácticamente imposible), se revierte todo y se reintenta con códigos nuevos.
      const won = await existingCreation(db, v.requestKey, v.requestSha256);
      if (won) return won;
      if (attempt >= 3) throw e;
    }
  }
}

// ─── Recuperación tras una interrupción (sin códigos privados) ─────────────────────────────────────────────────────

export type CreationView = { batchId: string; ref: string; label: string; notes: string | null; unitCount: number; plan: PlanLine[]; createdAt: string;
  privateFilename: string; delivered: boolean;
  /** Huella SHA-256 (normalizada) del archivo privado original; solo una vez confirmada su recepción. No es un secreto:
   *  el generador de tarjetas sin conexión (E1.3) la usa para rechazar un archivo privado modificado. */
  privateFileSha256: string | null };

async function toView(db: Db, c: { productionBatchId: string; label: string; notes: string | null; plan: Prisma.JsonValue; createdAt: Date; privateFileSha256: string;
  productionBatch: { ref: string; unitCount: number } }): Promise<CreationView> {
  const delivered = await isDelivered(db, c.productionBatchId);
  return { batchId: c.productionBatchId, ref: c.productionBatch.ref, label: c.label, notes: c.notes, unitCount: c.productionBatch.unitCount, plan: planFrom(c.plan),
    createdAt: c.createdAt.toISOString(), privateFilename: privateFilename(c.productionBatch.ref), delivered, privateFileSha256: delivered ? c.privateFileSha256 : null };
}

/** ¿Esta clave de solicitud ya creó un lote? Solo lectura; la usa el asistente al recargarse o tras perder la conexión. */
export async function findCreationByRequestKey(requestKey: string, db: Db = prisma): Promise<CreationView | null> {
  const key = String(requestKey ?? "").toLowerCase();
  if (!UUID_RE.test(key)) throw new ProductionError("Solicitud inválida.");
  const c = await db.productionBatchCreation.findUnique({ where: { requestKey: key }, include: { productionBatch: { select: { ref: true, unitCount: true } } } });
  return c ? toView(db, c) : null;
}

/** Lotes creados con el asistente, más recientes primero, con el estado de entrega del archivo privado. */
export async function listRecentCreations(limit = 10, db: Db = prisma): Promise<CreationView[]> {
  const rows = await db.productionBatchCreation.findMany({ orderBy: { createdAt: "desc" }, take: Math.min(Math.max(1, limit), 50),
    include: { productionBatch: { select: { ref: true, unitCount: true } } } });
  return Promise.all(rows.map(c => toView(db, c)));
}

/** Datos de creación de un lote (para su ficha): identificación, observaciones, plan y estado de entrega; nunca códigos. */
export async function getBatchCreation(batchId: string, db: Db = prisma): Promise<CreationView | null> {
  const c = await db.productionBatchCreation.findUnique({ where: { productionBatchId: batchId }, include: { productionBatch: { select: { ref: true, unitCount: true } } } });
  return c ? toView(db, c) : null;
}

/**
 * Confirma que el propietario tiene el archivo privado ORIGINAL GUARDADO: el usuario selecciona el archivo desde su equipo
 * (no se usa la copia en memoria del navegador) y el navegador calcula la huella SHA-256 de su contenido normalizado
 * (ver private-file.ts) (recién descargado o encontrado después) y envía SOLO esa huella. Si coincide con la registrada al crear el lote,
 * se audita la entrega. Idempotente. Nunca recibe, guarda ni regenera códigos.
 */
export async function confirmPrivateFile(input: { batchId: string; fileSha256: string; actorUserId: string }, db: Db = prisma) {
  const sha = String(input.fileSha256 ?? "").toLowerCase();
  if (!SHA_RE.test(sha)) throw new ProductionError("Huella del archivo inválida.");
  const c = await db.productionBatchCreation.findUnique({ where: { productionBatchId: input.batchId }, include: { productionBatch: { select: { ref: true } } } });
  if (!c) throw new ProductionError("Este lote no fue creado con el asistente.");
  if (c.privateFileSha256 !== sha) throw new ProductionError(`Ese archivo no es el archivo privado original del lote ${c.productionBatch.ref} (o fue modificado, por ejemplo al abrirlo y guardarlo en una planilla). Busca el archivo ${privateFilename(c.productionBatch.ref)} sin modificar.`);
  return db.$transaction(async tx => {
    // Serializa confirmaciones simultáneas del mismo lote: una sola auditoría de entrega.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"production-batch-private-file:" + input.batchId}, 0))`;
    if (await isDelivered(tx, input.batchId)) return { ref: c.productionBatch.ref, alreadyConfirmed: true };
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: PRIVATE_FILE_CONFIRMED, entityType: "ProductionBatch", entityId: input.batchId,
      metadata: JSON.stringify({ ref: c.productionBatch.ref, method: "local-file-sha256" }) } });
    return { ref: c.productionBatch.ref, alreadyConfirmed: false };
  });
}
