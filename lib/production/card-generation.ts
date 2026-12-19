// SmartNFC Core · E1.3 — GENERACIÓN de tarjetas de activación (lógica del generador gráfico fuera de línea).
// MANEJA LA CLAVE DE TARJETAS Y CÓDIGOS PRIVADOS. Isomórfico (navegador y Node), sin red ni almacenamiento.
//
// Entradas: archivo PRIVADO del lote (E1.2), manifiesto PÚBLICO de fabricación aprobado (P2a) y clave de tarjetas.
// Salidas:
//   · PDF CONFIDENCIAL de tarjetas (código privado + QR de control de embalaje SNFCCARD2) → solo propietario / imprenta
//     de tarjetas. Nunca al fabricante de chapitas.
//   · Manifiesto PÚBLICO de tarjetas (P3c v2, solo SHA-256) → se importa en SmartNFC para la conciliación.
//   · Evidencia de generación (solo huellas, cantidades y comprobaciones; sin códigos ni clave).
// No sustituye el protocolo P3c v2: usa la misma derivación, el mismo manifiesto y el mismo PDF que el generador de
// consola, y antes de entregar comprueba que los archivos públicos no contienen ningún secreto.
import { buildCardManifest, CARD_DERIVATION_VERSION, parseCardManifest, reconcileSha256, serializeCardManifest, type CardEntry, type CardManifest } from "./activation-card";
import { renderCardsPdf, type PrintCard } from "./card-pdf";
import { loadCardKey, normalizePassphrase } from "./card-key-custody";
import { deriveCardCodeV2, parsePrivateCsv, type LoadedCardKey, type PrivateRow } from "./card-protocol";
import { parseManifest, sha256Hex, type Manifest } from "./pet-manifest";
import { normalizePrivateFileText } from "./private-file";

export const TOOL_NAME = "SmartNFC · Generador de tarjetas de activación";
export const TOOL_VERSION = "E1.4-1";
export const EVIDENCE_FORMAT = "smartnfc.activation-card-generation-evidence";

export type GenerationMode =
  | { kind: "INITIAL"; firstGenerationConfirmed: boolean }
  | { kind: "REPLACEMENT"; serial: number; cardSeq: number; reason: "DAMAGED" | "LOST"; damagedDestroyed?: boolean; quarantineReleased?: boolean };

export type Check = { id: string; text: string };
export type Inspection =
  | { ok: true; key: LoadedCardKey & { fromBackup: number | null }; manifest: Manifest; rows: Map<string, PrivateRow>; privateFileSha256: string; fictitious: boolean;
      units: Manifest["units"]; checks: Check[]; summary: Summary }
  | { ok: false; errors: string[]; checks: Check[] };
export type Summary = { ref: string; label: string; unitCount: number; numbering: string; keyId: string; keyPurpose: "LAB" | "PRODUCTION";
  fictitious: boolean; productionManifestSha256: string; privateFileSha256: string; kind: "INITIAL" | "REPLACEMENT"; cards: number; serials: string };

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const serialText = (label: string) => label.slice(label.lastIndexOf("-") + 1);

/**
 * Comprueba los tres archivos y el modo de generación. No genera nada. Rechaza archivos incompatibles o alterados:
 * clave adulterada, manifiesto con huella inválida o con códigos privados, archivo privado de otro lote, con unidades
 * de más o de menos, duplicadas o de otra identificación.
 */
export async function inspectInputs(input: { keyText: string; privateCsvText: string; manifestText: string; mode: GenerationMode;
  /** Huella del archivo privado ORIGINAL que SmartNFC registró al crear el lote (ficha del lote). Detecta códigos alterados. */
  confirmedPrivateFileSha256: string;
  /** Contraseña del respaldo cifrado de la clave (E1.4). Obligatoria con un respaldo; las claves de PRODUCCIÓN solo existen cifradas. */
  keyPassphrase?: string }): Promise<Inspection> {
  const checks: Check[] = []; const errors: string[] = [];
  const ok = (id: string, text: string) => { checks.push({ id, text }); };
  const stop = (e: string) => ({ ok: false as const, errors: [...errors, e], checks });

  let key: LoadedCardKey & { fromBackup: number | null };
  try { key = await loadCardKey(input.keyText, input.keyPassphrase); } catch (e) { return stop(`Clave de tarjetas: ${(e as Error).message}`); }
  ok("key", `Clave de tarjetas íntegra (huella ${key.keyId}, ${key.purpose === "LAB" ? "LABORATORIO" : "PRODUCCIÓN"}${key.fromBackup ? `, abierta desde el respaldo cifrado N.º ${key.fromBackup}` : ""}).`);
  const fictitious = key.purpose === "LAB";

  const mp = await parseManifest(input.manifestText);
  if (!mp.ok) return stop(`Manifiesto de fabricación: ${mp.errors.slice(0, 3).map(e => e.message).join(" ")}`);
  const manifest = mp.value;
  ok("manifest", `Manifiesto de fabricación íntegro: lote ${manifest.batch.ref}, ${manifest.unitCount} unidades numeradas 1…${manifest.unitCount} (huella SHA-256 verificada).`);

  const pv = parsePrivateCsv(input.privateCsvText);
  if (!pv.ok) return stop(`Archivo privado: ${pv.error}`);
  const rows = pv.rows;
  if (!rows.length) return stop("Archivo privado: no contiene códigos.");
  const otherRef = rows.find(r => r.ref !== manifest.batch.ref);
  if (otherRef) return stop(`El archivo privado es del lote ${otherRef.ref.slice(0, 40)} y el manifiesto es del lote ${manifest.batch.ref}: no corresponden.`);
  if (rows.some(r => r.label !== manifest.batch.label)) return stop("La identificación del lote en el archivo privado no coincide con la del manifiesto: no corresponden.");
  if (rows.some(r => r.kind !== "COMMERCIAL")) return stop("El archivo privado no es de un lote comercial.");
  const acts = new Set(rows.map(r => r.activationCode));
  if (acts.size !== rows.length) return stop("El archivo privado contiene códigos privados repetidos: está alterado.");
  if (rows.length !== manifest.unitCount) return stop(`El archivo privado tiene ${rows.length} códigos y el lote tiene ${manifest.unitCount} unidades: no corresponden.`);
  const byCode = new Map(rows.map(r => [r.publicCode, r]));
  const missing = manifest.units.filter(u => !byCode.has(u.publicCode));
  if (missing.length) return stop(`${missing.length} unidad(es) del manifiesto no están en el archivo privado (por ejemplo, la N.º ${serialText(missing[0].label)}): no corresponden.`);
  const privateFileSha256 = await sha256Hex(normalizePrivateFileText(input.privateCsvText));
  // El manifiesto de fabricación es público y no contiene huellas de los códigos privados: un código alterado solo se
  // detecta comparando el archivo con la huella que SmartNFC registró al crearlo (E1.2). Misma normalización que E1.2.
  const expected = String(input.confirmedPrivateFileSha256 ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) return stop("Copia la huella del archivo privado desde la ficha del lote en SmartNFC (64 caracteres).");
  if (expected !== privateFileSha256) return stop("El archivo privado no es el original registrado en SmartNFC: su huella no coincide (fue modificado, por ejemplo al abrirlo y guardarlo en una planilla, o es de otra copia). No generes tarjetas con él.");
  ok("private", `Archivo privado ORIGINAL del mismo lote (huella igual a la registrada en SmartNFC): ${rows.length} códigos, uno por unidad, sin repetidos ni sobrantes.`);

  const m = input.mode; const w = String(manifest.unitCount).length < 4 ? 4 : String(manifest.unitCount).length;
  let units = manifest.units;
  if (m.kind === "INITIAL") {
    if (!m.firstGenerationConfirmed) return stop("Confirma que es la primera generación de tarjetas de este lote. Si SmartNFC ya tiene tarjetas registradas, usa «Reposición».");
    ok("mode", `Generación inicial: tarjeta N.º 1 de las ${manifest.unitCount} unidades.`);
  } else {
    if (!Number.isInteger(m.serial) || m.serial < 1 || m.serial > manifest.unitCount) return stop(`Número de chapita inválido: debe estar entre 1 y ${manifest.unitCount}.`);
    if (!Number.isInteger(m.cardSeq) || m.cardSeq < 2 || m.cardSeq > 99) return stop("Número de la tarjeta nueva inválido: debe ser 2 o superior (el que indica SmartNFC).");
    if (m.reason === "DAMAGED" && !m.damagedDestroyed) return stop("Confirma que la tarjeta dañada fue destruida físicamente.");
    if (m.reason === "LOST" && !m.quarantineReleased) return stop("Una tarjeta extraviada solo se repone después de liberar su cuarentena en SmartNFC (tarjeta recuperada y destruida).");
    if (m.reason !== "DAMAGED" && m.reason !== "LOST") return stop("Indica el motivo de la reposición.");
    units = manifest.units.filter(u => u.serial === m.serial);
    ok("mode", `Reposición por ${m.reason === "DAMAGED" ? "daño" : "extravío (cuarentena liberada)"}: chapita N.º ${pad(m.serial, w)}, tarjeta N.º ${m.cardSeq}.`);
  }
  ok("purpose", fictitious ? "Clave de LABORATORIO: las tarjetas se marcan FICTICIO — NO VÁLIDO." : "Clave de PRODUCCIÓN: tarjetas reales, sin marca de ficticio.");
  const summary: Summary = { ref: manifest.batch.ref, label: manifest.batch.label, unitCount: manifest.unitCount, numbering: `${pad(1, w)}–${pad(manifest.unitCount, w)}`,
    keyId: key.keyId, keyPurpose: key.purpose, fictitious, productionManifestSha256: manifest.sha256, privateFileSha256, kind: m.kind, cards: units.length,
    serials: units.length === 1 ? serialText(units[0].label) : `${serialText(units[0].label)}–${serialText(units[units.length - 1].label)}` };
  return { ok: true, key, manifest, rows: byCode, privateFileSha256, fictitious, units, checks, summary };
}

export type GenerationResult = {
  summary: Summary;
  pdf: { filename: string; bytes: Uint8Array; sha256: string };
  cardManifest: { filename: string; text: string; sha256: string; value: CardManifest };
  evidence: { filename: string; text: string };
  /** Solo en memoria, para pruebas y conciliación de laboratorio. Nunca se escribe en ningún archivo público. */
  printCards: PrintCard[];
};

const bytesSha256 = async (b: Uint8Array) => [...new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", b as BufferSource))].map(x => x.toString(16).padStart(2, "0")).join("");

/** Genera PDF, manifiesto público y evidencia. Falla cerrado si un archivo público contuviera un secreto. */
export async function generateCards(input: { keyText: string; privateCsvText: string; manifestText: string; mode: GenerationMode; confirmedPrivateFileSha256: string;
  keyPassphrase?: string; now?: Date; buildSha256?: string }): Promise<GenerationResult> {
  const ins = await inspectInputs(input);
  if (!ins.ok) throw new Error(ins.errors.join(" "));
  const { key, manifest, rows, fictitious, units, summary, checks } = ins;
  const seq = input.mode.kind === "REPLACEMENT" ? input.mode.cardSeq : 1;
  const cards: CardEntry[] = []; const print: PrintCard[] = []; const secrets: string[] = [];
  for (const u of units) {
    const row = rows.get(u.publicCode)!;
    const code = await deriveCardCodeV2(key, row.activationCode, u.publicCode, seq);
    secrets.push(row.activationCode, code);
    cards.push({ serial: u.serial, publicCode: u.publicCode, cardSeq: seq, reconcileSha256: await reconcileSha256(code) });
    print.push({ serial: u.serial, serialText: serialText(u.label), cardSeq: seq, activationCode: row.activationCode, cardCode: code });
  }
  const generatedAt = (input.now ?? new Date()).toISOString();
  const value = await buildCardManifest({ kind: input.mode.kind, derivation: { version: CARD_DERIVATION_VERSION, keyId: key.keyId, keyPurpose: key.purpose },
    batch: { ref: manifest.batch.ref }, productionManifestSha256: manifest.sha256, generatedAt, cards });
  const text = serializeCardManifest(value);
  const check = await parseCardManifest(text);
  if (!check.ok) throw new Error(`Autoverificación del manifiesto fallida: ${check.errors.join(" ")}`);
  const pdfBytes = await renderCardsPdf({ batchRef: manifest.batch.ref, fictitious, keyId: key.keyId, keyPurpose: key.purpose, cards: print });
  const tag = input.mode.kind === "REPLACEMENT" ? `-REPOSICION-${print[0].serialText}-T${seq}` : "";
  const pdfSha = await bytesSha256(pdfBytes);
  const mode = input.mode;
  const evidence = {
    format: EVIDENCE_FORMAT, version: 1,
    aviso: "Evidencia de generación SIN información privada: no contiene códigos privados, códigos de conciliación ni la clave.",
    herramienta: { nombre: TOOL_NAME, version: TOOL_VERSION, buildSha256: input.buildSha256 ?? null },
    generadoEn: generatedAt,
    lote: { ref: manifest.batch.ref, identificacion: manifest.batch.label, unidades: manifest.unitCount, numeracion: summary.numbering },
    tipo: mode.kind,
    ...(mode.kind === "REPLACEMENT" ? { reposicion: { chapita: print[0].serialText, tarjeta: seq, motivo: mode.reason === "DAMAGED" ? "DAÑADA (destruida)" : "EXTRAVIADA (cuarentena liberada)" } } : {}),
    clave: { keyId: key.keyId, proposito: key.purpose, derivacion: `v${CARD_DERIVATION_VERSION}`, origen: key.fromBackup ? `respaldo cifrado N.º ${key.fromBackup}` : "archivo de clave de laboratorio" },
    ficticio: fictitious,
    tarjetas: { cantidad: cards.length, chapitas: summary.serials, numeroTarjeta: seq },
    huellas: {
      manifiestoFabricacionSha256: manifest.sha256,
      archivoPrivadoSha256Normalizado: ins.privateFileSha256,
      manifiestoTarjetasSha256: value.sha256,
      pdfTarjetasSha256: pdfSha,
    },
    comprobaciones: checks.map(c => c.text),
    archivos: { confidencial: `TARJETAS-IMPRENTA-CONFIDENCIAL-${manifest.batch.ref}${tag}.pdf`, publico: `TARJETAS-MANIFIESTO-PUBLICO-${manifest.batch.ref}${tag}.json` },
  };
  const evidenceText = `${JSON.stringify(evidence, null, 2)}\n`;
  // Separación estricta: ningún secreto en los archivos públicos (manifiesto y evidencia).
  const keyMaterial = (() => { try { return String(JSON.parse(input.keyText.replace(/^﻿/, "")).key ?? ""); } catch { return ""; } })();
  const pass = input.keyPassphrase ? normalizePassphrase(input.keyPassphrase) : "";
  for (const pub of [text, evidenceText]) {
    if (secrets.some(s => pub.includes(s)) || (keyMaterial && pub.includes(keyMaterial)) || (pass && pub.toUpperCase().replace(/[\s-]/g, "").includes(pass))) throw new Error("Autoverificación fallida: un archivo público contendría información privada. No se entrega nada.");
  }
  return {
    summary,
    pdf: { filename: evidence.archivos.confidencial, bytes: pdfBytes, sha256: pdfSha },
    cardManifest: { filename: evidence.archivos.publico, text, sha256: value.sha256, value },
    evidence: { filename: `EVIDENCIA-GENERACION-TARJETAS-${manifest.batch.ref}${tag}.json`, text: evidenceText },
    printCards: print,
  };
}
