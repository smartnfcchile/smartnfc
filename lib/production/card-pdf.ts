// SmartNFC Core · P3c — PDF de TARJETAS DE ACTIVACIÓN para la imprenta (CONFIDENCIAL: recibe códigos privados).
//
// Módulo puro (navegador y Node): lo usan el generador fuera de línea (card-kit.ts) y el generador gráfico E1.3.
// No conoce la clave de tarjetas: recibe ya derivado el código de conciliación de cada tarjeta.
import { qrModules } from "../qr/svg";
import { CARD_DERIVATION_VERSION, cardQrText, type CardKeyPurpose } from "./activation-card";
import { createSheetContext, drawTextMm, mmToPt, pdfSafe } from "./qr-sheet";

const ptToMm = (pt: number) => pt * 25.4 / 72;

export type PrintCard = { serial: number; serialText: string; cardSeq: number; activationCode: string; cardCode: string };
export const groupCode = (c: string) => c.match(/.{1,4}/g)!.join(" ");

/**
 * PDF de tarjetas para la imprenta (CONFIDENCIAL: contiene códigos privados). Tamaño tarjeta 85,6 × 54 mm,
 * 2 × 5 por A4, con contorno de corte de cada tarjeta. Cada tarjeta: n.º de chapita, código privado y QR de conciliación (vectorial).
 */
export async function renderCardsPdf(input: { batchRef: string; fictitious: boolean; keyId: string; keyPurpose: CardKeyPurpose; cards: PrintCard[] }) {
  const ctx = await createSheetContext({ title: `Tarjetas de activación ${input.batchRef}`, subject: "CONFIDENCIAL: contiene códigos privados de activación", creator: "SmartNFC Core P3c" });
  const { lib, pdf } = ctx; const grey = lib.cmyk(0, 0, 0, 0.35);
  const W = 210, H = 297, CW = 85.6, CH = 54, cols = 2, rows = 5, mx = (W - cols * CW) / 2, my = 16;
  const QR = 16, quiet = 4;
  for (let p = 0; p * cols * rows < input.cards.length; p++) {
    const page = pdf.addPage([mmToPt(W), mmToPt(H)]);
    const head = (t: string, y: number, size: number, bold: boolean) => {
      // Ningún texto de cabecera puede salir de los márgenes de la hoja (se verifica, no se recorta en silencio).
      if ((bold ? ctx.bold : ctx.regular).widthOfTextAtSize(t, size) > mmToPt(W - 2 * mx)) throw new Error("Texto de cabecera fuera de la superficie de impresión.");
      drawTextMm(ctx, page, t, mx, y, size, bold, H);
    };
    head(`CONFIDENCIAL — CONTIENE CÓDIGOS PRIVADOS · Lote ${input.batchRef} · Página ${p + 1}${input.fictitious ? " · FICTICIO: NO VÁLIDO PARA ACTIVAR" : ""}`, 6, 7, true);
    head(`Imprimir al 100 %. Cada tarjeta va con la chapita de su mismo número. No separar el código privado del QR de conciliación.${input.keyPurpose === "LAB" ? " Clave de LABORATORIO." : ""}`, 10, 6, false);
    input.cards.slice(p * cols * rows, (p + 1) * cols * rows).forEach((c, i) => {
      const x = mx + (i % cols) * CW, y = my + Math.floor(i / cols) * CH;
      page.drawRectangle({ x: mmToPt(x), y: mmToPt(H - y - CH), width: mmToPt(CW), height: mmToPt(CH), borderColor: grey, borderWidth: 0.3 });
      // QR de conciliación (control interno de embalaje), vectorial. Zona de silencio = 4 módulos (ISO/IEC 18004).
      const { size, data } = qrModules(cardQrText(c.cardCode));
      const mod = QR / size, qx = x + CW - QR - quiet - 2, qy = y + 8, qz = 4 * mod;
      const zone = { x0: qx - qz, x1: qx + QR + qz, y0: qy - qz, y1: qy + QR + qz };
      // Todo texto se verifica: dentro de la tarjeta (margen 1 mm) y FUERA de la zona de silencio del QR.
      const put = (t: string, tx: number, ty: number, pt: number, bold: boolean) => {
        const box = { x0: tx, x1: tx + ptToMm((bold ? ctx.bold : ctx.regular).widthOfTextAtSize(pdfSafe(t), pt)), y0: ty, y1: ty + ptToMm(pt * 1.05) };
        if (box.x0 < x + 1 || box.x1 > x + CW - 1 || box.y0 < y + 1 || box.y1 > y + CH - 1) throw new Error("Texto de la tarjeta fuera de su superficie.");
        if (box.x1 > zone.x0 && box.x0 < zone.x1 && box.y1 > zone.y0 && box.y0 < zone.y1) throw new Error("Texto de la tarjeta dentro de la zona de silencio del QR.");
        drawTextMm(ctx, page, t, tx, ty, pt, bold, H);
      };
      put("SmartNFC Pet · Tarjeta de activación", x + 4, y + 4, 8, true);
      put(`Chapita N.º ${c.serialText}`, x + 4, y + 10, 11, true);
      put("Tu código privado de activación:", x + 4, y + 20, 7, false);
      // El código privado usa 12 pt; si sus caracteres son anchos se reduce hasta caber antes de la zona de silencio (mín. 9 pt).
      const code = groupCode(c.activationCode), room = mmToPt(zone.x0 - 0.8 - (x + 4));
      const codePt = Math.min(12, Math.floor((12 * room / ctx.bold.widthOfTextAtSize(code, 12)) * 10) / 10);
      if (codePt < 9) throw new Error("El código privado no cabe legible en la tarjeta.");
      put(code, x + 4, y + 24, codePt, true);
      put("Actívala en smartnfc.cl/activar-chapita", x + 4, y + 33, 6.5, false);
      if (input.fictitious) put("FICTICIO — NO VÁLIDO", x + 4, y + 40, 9, true);
      put(`Tarjeta ${c.cardSeq} · Lote ${input.batchRef} · v${CARD_DERIVATION_VERSION}/${input.keyId.slice(0, 6)}`, x + 4, y + CH - 6, 5.5, false);
      const ops = [lib.pushGraphicsState(), lib.setFillingCmykColor(0, 0, 0, 1)];
      for (let r = 0; r < size; r++) for (let col = 0; col < size; col++) if (data[r * size + col])
        ops.push(lib.rectangle(mmToPt(qx + col * mod), mmToPt(H - (qy + (r + 1) * mod)), mmToPt(mod), mmToPt(mod)));
      ops.push(lib.fill(), lib.popGraphicsState());
      page.pushOperators(...ops);
      put("Control de embalaje", qx - 1, zone.y1 + 0.4, 5.5, true);
      put("(no sirve para activar)", qx - 1.5, zone.y1 + 2.8, 5, false);
    });
  }
  return pdf.save({ useObjectStreams: false });
}
