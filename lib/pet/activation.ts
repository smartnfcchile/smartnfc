import { PET_PRIVACY_VERSION, PET_TERMS_VERSION } from "./legal-versions";

// Registro autónomo de tutores.
// - Laboratorio: PET_LAB_SIGNUP=1 explícito y nunca en producción (correos ficticios .test, buzón simulado).
// - Producción: PET_SIGNUP=1 explícito y solo con textos legales aprobados. Mientras las versiones vigentes sean
//   las provisionales de laboratorio ("lab-…"), el registro comercial queda cerrado aunque se defina la variable.
type Env = Record<string, string | undefined>;
export const petLegalApproved = (terms = PET_TERMS_VERSION, privacy = PET_PRIVACY_VERSION) =>
  !terms.startsWith("lab-") && !privacy.startsWith("lab-");
export const petLabSignup = (env: Env = process.env) => env.PET_LAB_SIGNUP === "1" && env.VERCEL_ENV !== "production";
export const petSignupEnabled = (env: Env = process.env) =>
  env.VERCEL_ENV === "production" ? env.PET_SIGNUP === "1" && petLegalApproved() : petLabSignup(env);
