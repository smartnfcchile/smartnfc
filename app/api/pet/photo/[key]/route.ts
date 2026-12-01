import { getCurrentUserContext } from "../../../../../lib/permissions";
import { petAvailable } from "../../../../../lib/pet/flags";
import { isPhotoKey, petPhotoStore, photoUrlForKey } from "../../../../../lib/pet/photo-store";
import { photoAccess } from "../../../../../lib/pet/repo";

// Lectura de una foto subida. Pública solo si su mascota tiene ficha activa; si no, solo para la cuenta dueña.
// Cualquier otro caso (clave inválida, foto de otro tutor sin ficha pública, borrada) responde el mismo 404.
const notFound = () => new Response("No encontrado", { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  if (!(await petAvailable()) || !isPhotoKey(key)) return notFound();
  const viewer = await getCurrentUserContext().catch(() => null);
  if (!(await photoAccess(photoUrlForKey(key), viewer?.companyId ?? null))) return notFound();
  const data = await petPhotoStore()?.get(key);
  if (!data) return notFound();
  return new Response(new Uint8Array(data), { headers: {
    "Content-Type": "image/webp", "Content-Length": String(data.length), "X-Content-Type-Options": "nosniff",
    // Privada en cachés compartidas: al quitar la ficha pública o la foto, deja de servirse de inmediato.
    "Cache-Control": "private, max-age=300", "Content-Disposition": "inline",
  } });
}
