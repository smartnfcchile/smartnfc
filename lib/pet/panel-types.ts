// Modelo de vista del panel del tutor: compartido por la demostración y el panel con persistencia.
export type TagStatus = "activa" | "sin-vincular" | "pausada";
export type Contact = { id: string; name: string; relation: string; phone: string; whatsapp: boolean; call: boolean; visible: boolean; revoked?: boolean };
export type Visibility = { breed: boolean; age: boolean; traits: boolean; approach: boolean };
export type Pet = {
  id: string; name: string; species: string; breed: string; age: string; photo: string | null; photoAlt: string;
  traits: string[]; approach: string[]; lost: boolean; lostPlace: string; lostSince: string;
  tag: { id?: string; status: TagStatus; code: string; lastRead: string };
  contacts: Contact[]; visibility: Visibility; reads7d: number[]; reads30d: number; readsTotal: number;
};

// Fotos ficticias locales permitidas en el laboratorio (sin almacenamiento externo).
export const LAB_PET_PHOTOS = ["/images/pet/simon.webp", "/images/pet/luna.webp", "/images/pet/rocco.webp"] as const;
