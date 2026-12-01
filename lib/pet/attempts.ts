import { checkRateLimit, isRateLimited } from "../rateLimit";
import { normalizeCode } from "./codes";
import { tagAnomalyActive } from "./repo";

// Límites por solicitante para toda verificación de códigos de activación (C3, etapa 8.4). Ninguna vía verifica
// códigos sin pasar por aquí. El contador global de la chapita nunca rechaza el código correcto; estos sí limitan:
// - PET_ACTIVATION: 10 intentos / 10 min por IP y, con sesión, por cuenta (cuenta todos los intentos);
// - PET_ACTIVATION_TAG: 5 fallos / 30 min por IP y chapita;
// - PET_ACTIVATION_TAG_STRICT: 1 fallo / 10 min por IP y chapita mientras la chapita registra intentos anómalos.
// Al agotarse un límite se rechaza cualquier intento (también el correcto) del mismo solicitante: nunca de otros.
export type Requester = { ip: string; userId?: string };
const tagKey = (publicCode: string) => normalizeCode(String(publicCode ?? "")).slice(0, 64);

export async function activationAttemptBlocked(req: Requester, publicCode: string): Promise<boolean> {
  const tag = tagKey(publicCode);
  const perIp = await checkRateLimit(req.ip, "PET_ACTIVATION");
  const perUser = req.userId ? await checkRateLimit(`user:${req.userId}`, "PET_ACTIVATION") : { allowed: true };
  if (!perIp.allowed || !perUser.allowed) return true;
  if (!tag) return false;
  if (await isRateLimited(req.ip, "PET_ACTIVATION_TAG", tag)) return true;
  return (await tagAnomalyActive(tag)) && (await isRateLimited(req.ip, "PET_ACTIVATION_TAG_STRICT", tag));
}

// Registra un fallo del solicitante (después de una verificación negativa). Los aciertos no consumen estos cupos.
export async function recordActivationFailure(req: Requester, publicCode: string) {
  const tag = tagKey(publicCode);
  if (!tag) return;
  await checkRateLimit(req.ip, "PET_ACTIVATION_TAG", tag);
  if (await tagAnomalyActive(tag)) await checkRateLimit(req.ip, "PET_ACTIVATION_TAG_STRICT", tag);
}
