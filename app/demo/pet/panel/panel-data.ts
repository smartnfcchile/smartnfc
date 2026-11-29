// Datos 100% ficticios para el panel de demostración. Estado solo en memoria del navegador.
import { simon } from "../data";

export type TagStatus = "activa" | "sin-vincular" | "pausada";
export type Contact = { id: string; name: string; relation: string; phone: string; whatsapp: boolean; call: boolean; visible: boolean };
export type Visibility = { breed: boolean; age: boolean; traits: boolean; approach: boolean };
export type Pet = {
  id: string; name: string; species: string; breed: string; age: string; photo: string | null; photoAlt: string;
  traits: string[]; approach: string[]; lost: boolean; lostPlace: string; lostSince: string;
  tag: { status: TagStatus; code: string; lastRead: string };
  contacts: Contact[]; visibility: Visibility; reads7d: number[]; reads30d: number; nfcShare: number;
};

const allVisible: Visibility = { breed: true, age: true, traits: true, approach: true };

export const initialPets: Pet[] = [
  {
    id: "simon", name: simon.name, species: simon.species, breed: simon.breed, age: simon.age, photo: simon.photo, photoAlt: simon.photoAlt,
    traits: simon.traits, approach: simon.approach, lost: false, lostPlace: simon.lost.place, lostSince: simon.lost.since,
    tag: { status: "activa", code: "PET-7K2Q", lastRead: "Hace 2 horas" },
    contacts: [
      { id: "c1", name: "Camila (ficticio)", relation: "Tutora", phone: "+56 9 0000 0000", whatsapp: true, call: true, visible: true },
      { id: "c2", name: "Diego (ficticio)", relation: "Familiar", phone: "+56 9 0000 0001", whatsapp: false, call: true, visible: false },
    ],
    visibility: allVisible, reads7d: [2, 0, 3, 1, 4, 2, 5], reads30d: 38, nfcShare: 71,
  },
  {
    id: "luna", name: "Luna", species: "Gato", breed: "Doméstico pelo largo", age: "2 años", photo: "/images/pet/luna.webp",
    photoAlt: "Luna, una gata atigrada de ojos azules", traits: ["Tímida", "No sale de casa", "Le gusta esconderse"],
    approach: ["No intentes tomarla en brazos.", "Ofrécele un espacio tranquilo y avísanos."], lost: false, lostPlace: "", lostSince: "",
    tag: { status: "activa", code: "PET-3M9X", lastRead: "Hace 5 días" },
    contacts: [{ id: "c1", name: "Camila (ficticio)", relation: "Tutora", phone: "+56 9 0000 0000", whatsapp: true, call: true, visible: true }],
    visibility: allVisible, reads7d: [0, 1, 0, 0, 0, 1, 0], reads30d: 6, nfcShare: 50,
  },
  {
    id: "rocco", name: "Rocco", species: "Perro", breed: "Border Collie", age: "7 años", photo: "/images/pet/rocco.webp",
    photoAlt: "Rocco, un Border Collie café y blanco", traits: ["Muy activo", "Obediente"], approach: ["Dile «Rocco, quieto» con voz firme y calmada."],
    lost: false, lostPlace: "", lostSince: "", tag: { status: "sin-vincular", code: "PET-8D4L", lastRead: "Sin lecturas" },
    contacts: [{ id: "c1", name: "Camila (ficticio)", relation: "Tutora", phone: "+56 9 0000 0000", whatsapp: true, call: true, visible: true }],
    visibility: allVisible, reads7d: [0, 0, 0, 0, 0, 0, 0], reads30d: 0, nfcShare: 0,
  },
];

export const photoCredits = "Fotos: Shixart1985 (CC BY 2.0), AdinaVoicu (CC0), John Haslam (CC BY 2.0) · Wikimedia Commons";
