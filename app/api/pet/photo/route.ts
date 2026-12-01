import { getCurrentUserContext } from "../../../../lib/permissions";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { PET_UNAVAILABLE, petAvailable } from "../../../../lib/pet/flags";
import { PET_PHOTO_MAX_BYTES } from "../../../../lib/pet/photo-image";
import { uploadPetPhoto } from "../../../../lib/pet/photos";
import { loadPanel } from "../../../../lib/pet/panel-view";
import { PetError } from "../../../../lib/pet/repo";

// Carga de la foto de una mascota (multipart: petId + file). Route Handler para no depender del límite de cuerpo
// de las acciones de servidor. El actor sale de la sesión revalidada; el repositorio comprueba el propietario.
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!(await petAvailable())) return json({ ok: false, error: PET_UNAVAILABLE }, 404);
  let user: Awaited<ReturnType<typeof getCurrentUserContext>>;
  try { user = await getCurrentUserContext(); } catch { return json({ ok: false, error: "Tu sesión expiró. Vuelve a ingresar." }, 401); }
  if (Number(request.headers.get("content-length") ?? 0) > PET_PHOTO_MAX_BYTES + 64 * 1024) return json({ ok: false, error: "La imagen supera 2 MB." }, 413);
  if (!(await checkRateLimit(`user:${user.id}`, "PET_PHOTO_UPLOAD")).allowed) return json({ ok: false, error: "Demasiadas cargas. Espera unos minutos." }, 429);
  let form: FormData;
  try { form = await request.formData(); } catch { return json({ ok: false, error: "Solicitud inválida." }, 400); }
  const petId = form.get("petId"), file = form.get("file");
  if (typeof petId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(petId) || !(file instanceof File)) return json({ ok: false, error: "Solicitud inválida." }, 400);
  if (file.size > PET_PHOTO_MAX_BYTES) return json({ ok: false, error: "La imagen supera 2 MB." }, 413);
  const actor = { userId: user.id, companyId: user.companyId };
  try {
    await uploadPetPhoto(actor, petId, Buffer.from(await file.arrayBuffer()));
    return json({ ok: true, pets: await loadPanel(actor) });
  } catch (e) {
    if (e instanceof PetError) return json({ ok: false, error: e.message }, 422);
    console.error("[pet-photo] error interno", e instanceof Error ? e.name : "desconocido");
    return json({ ok: false, error: "No se pudo guardar la foto. Intenta nuevamente." }, 500);
  }
}
