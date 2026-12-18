// SmartNFC Core · P3a — PDF vectorial con los 5 QR FICTICIOS del laboratorio NFC (LAB-P3A-0001…0005).
// Reutiliza el generador vectorial de P2a (QR en negro 100 % K con zona de silencio y número bajo cada QR).
// Uso: npx.cmd tsx scripts/nfc-lab/make-lab-sheet.ts <salida.pdf> [tamañoQRmm]
import { writeFileSync } from "node:fs";
import { DEFAULT_OPTIONS, computeUnitsLayout, createSheetContext, drawQrPages, type SheetOptions } from "../../lib/production/qr-sheet";
import { LAB_BATCH, LAB_IDENTITIES, LAB_MARK } from "./lab-core.mjs";

export async function renderLabSheet(qrMm = 20): Promise<Uint8Array> {
  const o: SheetOptions = { ...DEFAULT_OPTIONS, qrMm };
  const units = LAB_IDENTITIES.map(i => ({ serial: i.serial, label: i.label, publicCode: i.publicCode, qrUrl: i.qrUrl, nfcUrl: i.nfcUrl }));
  const res = computeUnitsLayout(units, o);
  if (!res.ok) throw new Error(res.errors.join(" "));
  const ctx = await createSheetContext({ title: `${LAB_BATCH} · QR de laboratorio`, subject: `${LAB_MARK} · identidades ficticias`, creator: "SmartNFC Core P3a" });
  drawQrPages(ctx, res.layout, o, () => [
    { text: `${LAB_MARK} · ${LAB_BATCH} · 5 identidades FICTICIAS`, dyMm: 0, size: 9, bold: true },
    { text: "Cada QR identifica la unidad; el chip NFC se programa con la URL ?s=nfc de la misma identidad. Códigos imposibles en lotes comerciales.", dyMm: 4.4, size: 6.5 },
    { text: `QR ${qrMm} mm sin zona de silencio · Imprimir al 100 %, sin ajustar a la página · Un QR por chip de laboratorio`, dyMm: 7.8, size: 6.5 },
  ]);
  return ctx.pdf.save({ useObjectStreams: false });
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/nfc-lab/make-lab-sheet.ts")) {
  const out = process.argv[2];
  if (!out) throw new Error("Indica la ruta del PDF de salida (fuera del repositorio).");
  renderLabSheet(Number(process.argv[3] ?? 20)).then(b => { writeFileSync(out, b); console.log(`PDF de laboratorio: ${out} (${b.length} bytes)`); });
}
