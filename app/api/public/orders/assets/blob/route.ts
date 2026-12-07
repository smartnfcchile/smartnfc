// C3b.1 · Permiso temporal de SUBIDA DIRECTA a Vercel Blob privado (handleUpload). PREPARADO, NO CONECTADO: solo opera
// con ORDER_ASSETS_BACKEND=blob y un almacén autorizado. El permiso se limita a la ruta exacta de un archivo pendiente
// del pedido, su tipo y su peso declarados, sin sobrescribir y por pocos minutos. No marca nada como recibido: eso lo hace
// /complete después de descargar y validar el archivo.
import { NextResponse } from "next/server";
import { ORDER_NUMBER, ordersEnabled } from "../../../../../../lib/orders/rules";

const noStore = { "Cache-Control": "no-store" };
export async function POST(request: Request) {
  if (!ordersEnabled() || process.env.ORDER_ASSETS_BACKEND !== "blob") return NextResponse.json({ error: "No disponible." }, { status: 404, headers: noStore });
  const { handleUpload } = await import("@vercel/blob/client");
  const { AssetRejectedError, directUploadTarget } = await import("../../../../../../lib/orders/service");
  const { directUploadConstraints, directUploadToken } = await import("../../../../../../lib/orders/blob-storage");
  const { resolveAssetPrefix } = await import("../../../../../../lib/orders/asset-storage");
  let token: string, prefix: ReturnType<typeof resolveAssetPrefix>;
  try { token = directUploadToken(); prefix = resolveAssetPrefix(); } catch { return NextResponse.json({ error: "No disponible." }, { status: 503, headers: noStore }); }
  try {
    const body = await request.json();
    const r = await handleUpload({
      request, body, token, // C3b.2 · firma con el almacén privado; nunca BLOB_READ_WRITE_TOKEN
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const p = JSON.parse(clientPayload ?? "{}") as { number?: string; token?: string };
        if (!ORDER_NUMBER.test(p.number ?? "") || !/^[A-Za-z0-9_-]{20,64}$/.test(p.token ?? "")) throw new AssetRejectedError("Solicitud no válida.", 400);
        const t = await directUploadTarget(p.number!, p.token!, pathname, new Date(), prefix);
        return directUploadConstraints(t.contentType, t.maxBytes, t.validUntil);
      },
      onUploadCompleted: async () => { /* la validación ocurre en /complete (no depende del aviso del proveedor) */ },
    });
    return NextResponse.json(r, { headers: noStore });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AssetRejectedError ? e.message : "No se pudo autorizar la subida." }, { status: e instanceof AssetRejectedError ? e.status : 400, headers: noStore });
  }
}
