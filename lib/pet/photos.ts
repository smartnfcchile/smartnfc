import { prisma } from "../prisma";
import { processPetPhoto } from "./photo-image";
import { keyFromPhotoUrl, newPhotoKey, petPhotoStore, photoUrlForKey, type PetPhotoStore } from "./photo-store";
import { PetError, replacePetPhoto, setPetPhoto, type PetActor } from "./repo";

type Db = typeof prisma;
const requireStore = (store: PetPhotoStore | null) => {
  if (!store) throw new PetError("La carga de fotos no está disponible en este entorno.");
  return store;
};
// Borra el archivo de la foto anterior solo si era una foto subida (no las fotos de prueba del laboratorio).
async function dropPrevious(store: PetPhotoStore | null, previous: string | null) {
  const key = keyFromPhotoUrl(previous);
  if (key && store) await store.delete(key).catch(() => console.error("[pet-photo] no se pudo borrar un archivo anterior"));
}

// Sube (o cambia) la foto: procesa, guarda con clave aleatoria y apunta la mascota a ella. Si la mascota no es
// del tutor o falla la base, el archivo nuevo se borra; la foto anterior se borra solo tras confirmar el cambio.
export async function uploadPetPhoto(actor: PetActor, petId: string, input: Buffer, db: Db = prisma, store = petPhotoStore()) {
  const s = requireStore(store);
  const webp = await processPetPhoto(input);
  const key = newPhotoKey();
  await s.put(key, webp);
  let previous: string | null;
  try { ({ previous } = await replacePetPhoto(actor, petId, photoUrlForKey(key), db)); }
  catch (e) { await s.delete(key); throw e; }
  await dropPrevious(s, previous);
  return { photoUrl: photoUrlForKey(key), bytes: webp.length };
}

export async function removePetPhoto(actor: PetActor, petId: string, db: Db = prisma, store = petPhotoStore()) {
  const { previous } = await replacePetPhoto(actor, petId, null, db);
  await dropPrevious(store, previous);
}

export async function setLabPetPhoto(actor: PetActor, petId: string, photoUrl: string, db: Db = prisma, store = petPhotoStore()) {
  const { previous } = await setPetPhoto(actor, petId, photoUrl, db); // solo rutas de prueba fijas
  await dropPrevious(store, previous);
}

// Archivos sin mascota que los referencie (p. ej. tras un fallo entre el borrado y la base). Solo los mayores
// de una hora, para no tocar cargas en curso. Lo usa el mantenimiento.
export async function orphanPhotoKeys(now = new Date(), db: Db = prisma, store = petPhotoStore()) {
  if (!store) return [];
  const files = (await store.list()).filter(f => +now - +f.modifiedAt > 3_600_000);
  if (!files.length) return [];
  const used = new Set((await db.pet.findMany({ where: { photoUrl: { in: files.map(f => photoUrlForKey(f.key)) } }, select: { photoUrl: true } })).map(p => keyFromPhotoUrl(p.photoUrl)));
  return files.map(f => f.key).filter(k => !used.has(k));
}
