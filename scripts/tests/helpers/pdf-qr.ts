// Auxiliares de prueba sin dependencias para SmartNFC Core (P2b):
//  - readPdf: lector mínimo de los PDF que genera pdf-lib sin object streams (MediaBox, operadores, textos).
//  - groupsToGrids: reconstruye la matriz de módulos de cada QR desde sus rectángulos negros.
//  - decodeQr: DECODIFICADOR INDEPENDIENTE (no usa la librería `qrcode`): lee la información de formato, quita la
//    máscara, recorre el zigzag, separa los bloques y lee el segmento en modo byte. Cubre versiones 1–6, nivel M,
//    que es lo que producen las URL Pet (61 caracteres → versión 4-M). Datos sin errores: no corrige con Reed-Solomon.
import { inflateSync } from "node:zlib";

export type Rect = { x: number; y: number; w: number; h: number };
export type Group = { k: number; rects: Rect[] };
export type PdfPage = { mediaBox: number[]; groups: Group[]; texts: { x: number; y: number; s: string; size: number; bold: boolean }[]; raw: string };

export function readPdf(bytes: Uint8Array): { pages: PdfPage[]; latin: string; images: number } {
  const buf = Buffer.from(bytes);
  const latin = buf.toString("latin1");
  const objects = new Map<number, { dict: string; stream?: Buffer }>();
  const re = /(\d+) 0 obj\s*([\s\S]*?)endobj/g;
  for (let m; (m = re.exec(latin));) {
    const body = m[2], si = body.indexOf("stream");
    if (si < 0) { objects.set(+m[1], { dict: body }); continue; }
    const dict = body.slice(0, si);
    const pos = m.index + m[0].indexOf("stream") + "stream".length;
    const start = pos + (latin[pos] === "\r" ? 2 : 1);
    const len = Number(/\/Length (\d+)/.exec(dict)![1]);
    const data = buf.subarray(start, start + len);
    objects.set(+m[1], { dict, stream: /FlateDecode/.test(dict) ? inflateSync(data) : data });
  }
  const pages: PdfPage[] = [];
  for (const [, o] of [...objects].sort((a, b) => a[0] - b[0])) {
    if (!/\/Type \/Page\b/.test(o.dict)) continue;
    const mediaBox = /\/MediaBox \[([^\]]+)\]/.exec(o.dict)![1].trim().split(/\s+/).map(Number);
    const refs = [...(/\/Contents (\[[^\]]*\]|\d+ 0 R)/.exec(o.dict)![1].matchAll(/(\d+) 0 R/g))].map(r => +r[1]);
    const raw = refs.map(r => objects.get(r)!.stream!.toString("latin1")).join("\n");
    const groups: Group[] = [], texts: PdfPage["texts"] = [];
    let k = -1, cur: Rect[] = [], size = 0, font = "";
    for (const line of raw.split("\n")) {
      const t = line.trim().split(/\s+/), op = t[t.length - 1];
      if (op === "k") k = Number(t[3]);
      else if (op === "re") cur.push({ x: +t[0], y: +t[1], w: +t[2], h: +t[3] });
      else if (op === "f") { groups.push({ k, rects: cur }); cur = []; }
      else if (op === "Tf") { font = t[0]; size = +t[1]; }
      else if (op === "Tm") texts.push({ x: +t[4], y: +t[5], s: "", size, bold: font.startsWith("/Helvetica-Bold") });
      else if (op === "Tj" && texts.length) texts[texts.length - 1].s = decodeHexText(line.trim());
    }
    pages.push({ mediaBox, groups, texts, raw });
  }
  const images = [...objects.values()].filter(o => /\/Subtype \/Image/.test(o.dict)).length;
  return { pages, latin, images };
}
function decodeHexText(tj: string) {
  const m = /^<([0-9A-F]*)> Tj$/.exec(tj);
  // WinAnsi (Helvetica estándar): 0x85 …, 0x96 –, 0x97 —; el resto coincide con latin1 en lo que usamos.
  const WIN: Record<number, string> = { 0x85: "…", 0x96: "–", 0x97: "—", 0x95: "•" };
  return m ? [...Buffer.from(m[1], "hex")].map(b => WIN[b] ?? String.fromCharCode(b)).join("") : tj;
}
/** Texto completo de una página (concatenado). */
export const pageText = (p: PdfPage) => p.texts.map(t => t.s).join("\n");

/** Matriz de módulos desde los rectángulos negros de un QR, con su caja y tamaño de módulo (pt). */
export function rebuild(rects: Rect[]) {
  const x0 = Math.min(...rects.map(r => r.x)), x1 = Math.max(...rects.map(r => r.x + r.w));
  const y0 = Math.min(...rects.map(r => r.y)), y1 = Math.max(...rects.map(r => r.y + r.h));
  const mod = Math.min(...rects.map(r => r.h));
  const size = Math.round((x1 - x0) / mod);
  const grid = new Uint8Array(size * size);
  for (const r of rects) {
    const row = Math.round((y1 - (r.y + r.h)) / mod), c0 = Math.round((r.x - x0) / mod), n = Math.round(r.w / mod);
    for (let c = c0; c < c0 + n; c++) grid[row * size + c] = 1;
  }
  return { size, grid, bbox: { x0, x1, y0, y1 }, mod };
}

// ─── Decodificador QR (versiones 1–6, nivel M) ────────────────────────────────────────────────────────────

const ALIGN: Record<number, number[]> = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34] };
/** Nivel M: [bloques, palabras de datos por bloque, palabras totales]. */
const BLOCKS_M: Record<number, [number, number, number]> = { 1: [1, 16, 26], 2: [1, 28, 44], 3: [1, 44, 70], 4: [2, 32, 100], 5: [2, 43, 134], 6: [4, 27, 172] };
const EC_BITS: Record<string, number> = { L: 1, M: 0, Q: 3, H: 2 };
const MASKS: ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0, i => i % 2 === 0, (_i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => (i * j) % 2 + (i * j) % 3 === 0,
  (i, j) => ((i * j) % 2 + (i * j) % 3) % 2 === 0, (i, j) => ((i + j) % 2 + (i * j) % 3) % 2 === 0,
];
function formatCode(ec: number, mask: number) {
  const data = (ec << 3) | mask;
  let rem = data << 10;
  for (let b = 14; b >= 10; b--) if (rem & (1 << b)) rem ^= 0x537 << (b - 10);
  return ((data << 10) | rem) ^ 0x5412;
}

export function decodeQr(size: number, grid: Uint8Array): { text: string; version: number; ec: string; mask: number } {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || !BLOCKS_M[version]) throw new Error(`Versión QR no soportada por el decodificador de prueba (lado ${size}).`);
  const at = (x: number, y: number) => grid[y * size + x];
  // Información de formato (copia junto al buscador superior izquierdo).
  let bits = 0;
  for (let x = 0; x < 6; x++) bits = (bits << 1) | at(x, 8);
  bits = (bits << 1) | at(7, 8); bits = (bits << 1) | at(8, 8); bits = (bits << 1) | at(8, 7);
  for (let y = 5; y >= 0; y--) bits = (bits << 1) | at(8, y);
  let ec = "", mask = -1;
  for (const [name, e] of Object.entries(EC_BITS)) for (let m = 0; m < 8; m++) if (formatCode(e, m) === bits) { ec = name; mask = m; }
  if (mask < 0) throw new Error("Información de formato ilegible.");
  if (ec !== "M") throw new Error(`Nivel de corrección ${ec}: el decodificador de prueba solo cubre M.`);

  // Zonas de función: buscadores + separadores + formato, temporización y patrones de alineación.
  const fn = new Uint8Array(size * size);
  const mark = (x0: number, y0: number, w: number, h: number) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) fn[y * size + x] = 1; };
  mark(0, 0, 9, 9); mark(size - 8, 0, 8, 9); mark(0, size - 8, 9, 8);
  mark(6, 0, 1, size); mark(0, 6, size, 1);
  const al = ALIGN[version];
  for (const cy of al) for (const cx of al) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === al[al.length - 1]) || (cx === al[al.length - 1] && cy === 6)) continue;
    mark(cx - 2, cy - 2, 5, 5);
  }
  // Lectura en zigzag desde la esquina inferior derecha, en pares de columnas.
  const stream: number[] = [];
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let k = 0; k < size; k++) {
      const row = up ? size - 1 - k : k;
      for (const c of [col, col - 1]) {
        if (fn[row * size + c]) continue;
        stream.push(at(c, row) ^ (MASKS[mask](row, c) ? 1 : 0));
      }
    }
    up = !up;
  }
  const [nBlocks, dataPer, total] = BLOCKS_M[version];
  const codewords: number[] = [];
  for (let i = 0; i < total; i++) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | stream[i * 8 + k]; codewords.push(b); }
  // Desentrelazado: las palabras de datos van intercaladas bloque por bloque.
  const blocks: number[][] = Array.from({ length: nBlocks }, () => []);
  for (let i = 0; i < dataPer * nBlocks; i++) blocks[i % nBlocks].push(codewords[i]);
  const data = blocks.flat();
  // Segmentos (la librería `qrcode` combina modo byte y alfanumérico): byte, alfanumérico o numérico, hasta el terminador.
  let pos = 0;
  const read = (n: number) => { let v = 0; for (let k = 0; k < n; k++) { const byte = data[(pos >> 3)]; v = (v << 1) | ((byte >> (7 - (pos & 7))) & 1); pos++; } return v; };
  const AN = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
  const bytes: number[] = [];
  while (pos + 4 <= data.length * 8) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 0b0100) { const len = read(8); for (let i = 0; i < len; i++) bytes.push(read(8)); }
    else if (mode === 0b0010) {
      let len = read(9);
      for (; len >= 2; len -= 2) { const v = read(11); bytes.push(AN.charCodeAt(Math.floor(v / 45)), AN.charCodeAt(v % 45)); }
      if (len) bytes.push(AN.charCodeAt(read(6)));
    } else if (mode === 0b0001) {
      let len = read(10);
      for (; len >= 3; len -= 3) bytes.push(...String(read(10)).padStart(3, "0").split("").map(c => c.charCodeAt(0)));
      if (len === 2) bytes.push(...String(read(7)).padStart(2, "0").split("").map(c => c.charCodeAt(0)));
      else if (len === 1) bytes.push(String(read(4)).charCodeAt(0));
    } else throw new Error(`Modo ${mode.toString(2)} no soportado.`);
  }
  return { text: Buffer.from(bytes).toString("utf8"), version, ec, mask };
}
