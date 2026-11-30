// El registro autónomo de tutores existe solo en el laboratorio: requiere PET_LAB_SIGNUP=1 explícito
// y nunca se habilita en el entorno de producción de Vercel.
export const petSignupEnabled = () => process.env.PET_LAB_SIGNUP === "1" && process.env.VERCEL_ENV !== "production";
