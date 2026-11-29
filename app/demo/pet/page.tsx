import { notFound } from "next/navigation";
import PetProfile from "./PetProfile";

export const metadata = { title: "SmartNFC Pet · Demostración", robots: { index: false, follow: false } };

export default function PetDemo() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <PetProfile />;
}
