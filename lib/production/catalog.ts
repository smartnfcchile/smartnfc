// SmartNFC Core · P1 — catálogo maestro de productos físicos (ProductSku).
// Alta, edición controlada y habilitación con auditoría. Sin precios, costos ni proveedores. Sin eliminación:
// el código SKU y la familia son permanentes (también lo impone el trigger product_sku_guard).
import { Prisma, type PrismaClient, type ProductLine, type ProductSpecStatus } from "@prisma/client";
import { prisma } from "../prisma";
import { ProductionError } from "./identity";
import { assertNoPrivateCode } from "./private-text";

type Db = PrismaClient;

/** Familias soportadas hoy. Una familia nueva llega con su etapa (enum ProductLine + migración). */
export const SUPPORTED_LINES: readonly ProductLine[] = ["PET"];
export const SPEC_STATUSES: readonly ProductSpecStatus[] = ["REFERENCE", "CONFIRMED"];
const SKU_RE = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;
const ATTR_KEY_RE = /^[a-z][a-zA-Z0-9]{0,30}$/;

export type SkuInput = {
  sku?: string; line?: string; name: string; attributes: Record<string, string>;
  widthMm: string | number | null; heightMm: string | number | null; material: string | null; chipModel: string | null; specStatus: string;
};
export type SkuFields = { name: string; attributes: Record<string, string>; widthMm: string | null; heightMm: string | null;
  material: string | null; chipModel: string | null; specStatus: ProductSpecStatus };

const optText = (v: unknown, max: number, field: string) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (s.length > max) throw new ProductionError(`${field} supera ${max} caracteres.`);
  return s;
};
const dimension = (v: unknown, field: string) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const s = String(v).trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s) || Number(s) <= 0) throw new ProductionError(`${field}: indica milímetros positivos (máx. 2 decimales).`);
  return Number(s).toFixed(2);
};

/** Valida y normaliza los campos editables. Puro: sin base de datos. */
export function validateSkuFields(input: SkuInput): SkuFields {
  const name = String(input?.name ?? "").trim();
  if (!name || name.length > 120) throw new ProductionError("El nombre comercial es obligatorio (máx. 120 caracteres).");
  const raw = input?.attributes ?? {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new ProductionError("Atributos inválidos.");
  const entries = Object.entries(raw).filter(([k]) => k.trim());
  if (entries.length > 12) throw new ProductionError("Máximo 12 atributos de variante.");
  const attributes: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!ATTR_KEY_RE.test(k)) throw new ProductionError(`Atributo «${k.slice(0, 32)}»: usa letras y números, comenzando con minúscula.`);
    const val = String(v ?? "").trim();
    if (!val || val.length > 60) throw new ProductionError(`Atributo «${k}»: valor obligatorio (máx. 60 caracteres).`);
    attributes[k] = val;
  }
  const specStatus = String(input?.specStatus ?? "REFERENCE") as ProductSpecStatus;
  if (!SPEC_STATUSES.includes(specStatus)) throw new ProductionError("Estado de especificación inválido.");
  const fields: SkuFields = { name, attributes, widthMm: dimension(input?.widthMm, "Ancho"), heightMm: dimension(input?.heightMm, "Alto"),
    material: optText(input?.material, 120, "La materialidad"), chipModel: optText(input?.chipModel, 80, "El modelo de chip"), specStatus };
  // Una ficha CONFIRMADA habilita la fabricación (asistente de lotes): exige la especificación física completa.
  if (specStatus === "CONFIRMED") {
    const missing = [!fields.widthMm && "ancho", !fields.heightMm && "alto", !fields.material && "materialidad", !fields.chipModel && "modelo de chip"].filter(Boolean);
    if (missing.length) throw new ProductionError(`No se puede confirmar la especificación: falta ${missing.join(", ")}. Mantén el SKU como referencial hasta validar la muestra física.`);
  }
  return fields;
}

export function validateNewSku(input: SkuInput) {
  const sku = String(input?.sku ?? "").trim().toUpperCase();
  if (!SKU_RE.test(sku) || sku.length > 40) throw new ProductionError("Código SKU inválido: mayúsculas, números y guiones (p. ej. PET-STD-PM), máx. 40.");
  const line = String(input?.line ?? "") as ProductLine;
  if (!SUPPORTED_LINES.includes(line)) throw new ProductionError("Familia de producto no soportada.");
  return { sku, line, ...validateSkuFields(input) };
}

const toView = (s: Prisma.ProductSkuGetPayload<object> & { _count?: { units: number } }) => ({
  id: s.id, sku: s.sku, line: s.line, name: s.name, attributes: (s.attributes ?? {}) as Record<string, string>,
  widthMm: s.widthMm?.toFixed(2) ?? null, heightMm: s.heightMm?.toFixed(2) ?? null, material: s.material, chipModel: s.chipModel,
  specStatus: s.specStatus, active: s.active, units: s._count?.units ?? 0, updatedAt: s.updatedAt.toISOString(),
});
export type SkuView = ReturnType<typeof toView>;

export async function listSkus(db: Db = prisma) {
  return (await db.productSku.findMany({ orderBy: [{ line: "asc" }, { sku: "asc" }], include: { _count: { select: { units: true } } } })).map(toView);
}

const audit = (db: Db | Prisma.TransactionClient, actorUserId: string, action: string, id: string, metadata: unknown) =>
  db.adminAuditLog.create({ data: { actorUserId, action, entityType: "ProductSku", entityId: id, metadata: JSON.stringify(metadata) } });

/** E1.7: la ficha llega a las órdenes, a sus archivos públicos y a la auditoría. */
const assertPublic = (db: Db, v: SkuFields & { sku?: string }) => assertNoPrivateCode(db, { "Código SKU": v.sku, Nombre: v.name, Materialidad: v.material, "Modelo de chip": v.chipModel,
  ...Object.fromEntries(Object.entries(v.attributes).map(([k, t]) => [`Atributo ${k}`, t])) });

export async function createSku(input: SkuInput, actorUserId: string, db: Db = prisma) {
  const v = validateNewSku(input);
  await assertPublic(db, v);
  try {
    return await db.$transaction(async tx => {
      const s = await tx.productSku.create({ data: { ...v, attributes: v.attributes } });
      await audit(tx, actorUserId, "PRODUCT_SKU_CREATE", s.id, { sku: s.sku, line: s.line, after: v });
      return toView(s);
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ProductionError(`El SKU ${v.sku} ya existe.`);
    throw e;
  }
}

/** Edición controlada: el código y la familia no se editan; la auditoría guarda valor anterior y nuevo por campo. */
export async function updateSku(id: string, input: SkuInput, actorUserId: string, db: Db = prisma) {
  const v = validateSkuFields(input);
  await assertPublic(db, v);
  return db.$transaction(async tx => {
    const cur = await tx.productSku.findUnique({ where: { id: String(id) } });
    if (!cur) throw new ProductionError("SKU no encontrado.");
    const before = toView(cur);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ["name", "attributes", "widthMm", "heightMm", "material", "chipModel", "specStatus"] as const) {
      if (JSON.stringify(before[k]) !== JSON.stringify(v[k])) changes[k] = { from: before[k], to: v[k] };
    }
    if (!Object.keys(changes).length) return before;
    const s = await tx.productSku.update({ where: { id: cur.id }, data: { ...v, attributes: v.attributes } });
    await audit(tx, actorUserId, "PRODUCT_SKU_UPDATE", s.id, { sku: s.sku, changes });
    return toView(s);
  });
}

/** Habilitar/deshabilitar. Deshabilitado: conserva sus relaciones y no puede asignarse a nuevas unidades. */
export async function setSkuActive(id: string, active: boolean, actorUserId: string, db: Db = prisma) {
  return db.$transaction(async tx => {
    const cur = await tx.productSku.findUnique({ where: { id: String(id) } });
    if (!cur) throw new ProductionError("SKU no encontrado.");
    if (cur.active === active) return toView(cur);
    const s = await tx.productSku.update({ where: { id: cur.id }, data: { active } });
    await audit(tx, actorUserId, active ? "PRODUCT_SKU_ENABLE" : "PRODUCT_SKU_DISABLE", s.id, { sku: s.sku, from: cur.active, to: active });
    return toView(s);
  });
}
