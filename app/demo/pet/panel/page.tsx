import { notFound } from "next/navigation";
import PetPanel from "./PetPanel";

export const metadata = { title: "Panel del tutor · SmartNFC Pet · Demostración", robots: { index: false, follow: false } };

export default function PetPanelDemo() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <PetPanel />;
}
