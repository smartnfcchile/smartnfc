import { NextResponse } from "next/server";
import { requireScopedDesign } from "../../../../../lib/physical-card/auth";
import { renderCardPdf } from "../../../../../lib/physical-card/render-pdf";
import type { CardSideDesign } from "../../../../../lib/physical-card/templates";
import { getPublicUrl } from "../../../../../lib/public-url";

// C2b · PDF con el dibujador común: misma composición, colores, tipografía y posiciones que la vista previa y el SVG.
export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const { designId } = await params; const scoped = await requireScopedDesign(designId).catch(() => null);
  if (!scoped) return NextResponse.json({ error: "No encontrado" }, { status: 404 });
  const target = getPublicUrl(`/c/${scoped.design.card.slug}`);
  const sides = [scoped.design.frontDesign, scoped.design.backDesign] as unknown as CardSideDesign[];
  const bytes = await renderCardPdf(sides, { qrValue: target, title: scoped.design.name });
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${scoped.design.id}-impresion.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
