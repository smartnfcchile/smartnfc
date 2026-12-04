import { NextResponse } from "next/server";
import { requireScopedDesign } from "../../../../../lib/physical-card/auth";
import { renderCardSvg } from "../../../../../lib/physical-card/render";
import type { CardSideDesign } from "../../../../../lib/physical-card/templates";
import { getPublicUrl } from "../../../../../lib/public-url";

// C2b · SVG con el dibujador común: misma composición que la vista previa del editor, lienzo CR80 con 3 mm de sangrado.
export async function GET(request: Request, { params }: { params: Promise<{ designId: string }> }) {
  const { designId } = await params; const scoped = await requireScopedDesign(designId).catch(() => null);
  if (!scoped) return NextResponse.json({ error: "No encontrado" }, { status: 404 });
  const sideName = new URL(request.url).searchParams.get("side") === "back" ? "back" : "front";
  const side = scoped.design[sideName === "back" ? "backDesign" : "frontDesign"] as unknown as CardSideDesign;
  const publicUrl = getPublicUrl(`/c/${scoped.design.card.slug}`);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n` + renderCardSvg(side, { qrValue: publicUrl, view: "bleed", title: scoped.design.name });
  return new NextResponse(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Content-Disposition": `attachment; filename="${sideName}-${scoped.design.id}.svg"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
