// Datos FICTICIOS para las pruebas de SmartNFC Core P2a. Nunca usan la base: el CSV público se obtiene con el
// exportador real (exportBatchPublic) alimentado por un cliente simulado en memoria.
// DATABASE_URL apunta a un host inexistente antes de cargar cualquier módulo que construya PrismaClient.
process.env.DATABASE_URL = "postgresql://p2a-no-database.invalid:5432/none";

import { PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH } from "../../../lib/production/pet-manifest";

/** Generador pseudoaleatorio determinista (mulberry32): mismas semillas → mismos códigos ficticios. */
export function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function fakeCodes(count: number, seed: number, length = PET_PUBLIC_CODE_LENGTH) {
  const rnd = prng(seed), out = new Set<string>();
  while (out.size < count) {
    let s = "";
    for (let i = 0; i < length; i++) s += PET_CODE_ALPHABET[Math.floor(rnd() * PET_CODE_ALPHABET.length)];
    out.add(s);
  }
  return [...out];
}

export const FAKE_LABEL = "DEMO FICTICIO - NO FABRICAR";
// createdAt 2099-12-31 y sufijo DEMO01 → referencia PET-COM-20991231-DEMO01 (inequívocamente ficticia).
const FAKE_BATCH_ID = "cfakebatchp2a00000demo01";

/** CSV público ficticio producido por el exportador real de SmartNFC Pet. */
export async function fakePublicCsv(count: number, seed = 1, opts: { statuses?: string[] } = {}) {
  const { exportBatchPublic } = await import("../../../lib/pet/inventory");
  const codes = fakeCodes(count, seed);
  const batch = { id: FAKE_BATCH_ID, label: FAKE_LABEL, kind: "COMMERCIAL", quantity: count, createdAt: new Date("2099-12-31T12:00:00Z"),
    tags: codes.map((publicCode, i) => ({ publicCode, status: opts.statuses?.[i] ?? "UNASSIGNED" })).sort((a, b) => (a.publicCode < b.publicCode ? -1 : 1)) };
  const db = { petTagBatch: { findUnique: async () => batch } } as unknown as Parameters<typeof exportBatchPublic>[1];
  const r = await exportBatchPublic(FAKE_BATCH_ID, db);
  return { ...r, codes };
}

/** Invierte el orden de las filas de datos de un CSV (conserva comentarios y encabezado). */
export function shuffleCsvRows(csv: string, seed = 7) {
  const lines = csv.replace(/\r\n$/, "").split("\r\n");
  const head = lines.filter(l => l.startsWith("#") || l.startsWith("﻿#") || l.startsWith("lote,"));
  const rows = lines.filter(l => !head.includes(l));
  const rnd = prng(seed);
  for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
  return [...head, ...rows].join("\r\n") + "\r\n";
}
