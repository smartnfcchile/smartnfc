import { prisma } from "./prisma";
import { hashIp } from "./security";

export type RateLimitAction = "LOCAL_VIEW" | "LOCAL_SUBSCRIBE" | "LOCAL_WHATSAPP_REDIRECT" | "LOCAL_VCF_DOWNLOAD" | "PUBLIC_LEAD_CAPTURE" | "PUBLIC_EVENT_TRACK" | "PASSWORD_RESET" | "LOCAL_BRAND_UPLOAD" | "CAMPAIGN_IMAGE_UPLOAD" | "PET_VIEW" | "PET_LOOKUP_MISS" | "PET_SCAN" | "PET_ACTIVATION" | "PET_ACTIVATION_TAG" | "PET_ACTIVATION_TAG_STRICT" | "PET_SIGNUP" | "PET_SIGNUP_EMAIL" | "PET_SIGNUP_VERIFY" | "PET_PHOTO_UPLOAD" | "PET_ACCOUNT_DELETE" | "COMMERCIAL_REQUEST" | "COMMERCIAL_REQUEST_DAILY" | "PUBLIC_ORDER" | "PUBLIC_ORDER_DAILY" | "PUBLIC_ORDER_ASSET" | "PUBLIC_ORDER_REVIEW";

interface RateLimitConfig {
  limit: number;
  windowSeconds: number;
}

const ACTION_CONFIGS: Record<RateLimitAction, RateLimitConfig> = {
  LOCAL_VIEW: { limit: 30, windowSeconds: 60 },            // 30 por minuto
  LOCAL_SUBSCRIBE: { limit: 5, windowSeconds: 600 },        // 5 por 10 minutos (600s)
  LOCAL_WHATSAPP_REDIRECT: { limit: 10, windowSeconds: 600 }, // 10 por 10 minutos (600s)
  LOCAL_VCF_DOWNLOAD: { limit: 10, windowSeconds: 600 },     // 10 por 10 minutos (600s)
  PUBLIC_LEAD_CAPTURE: { limit: 5, windowSeconds: 600 },     // 5 por 10 minutos (600s)
  PUBLIC_EVENT_TRACK: { limit: 120, windowSeconds: 60 },     // analítica pública, evita inundación
  PASSWORD_RESET: { limit: 3, windowSeconds: 900 },          // 3 solicitudes por 15 minutos
  CAMPAIGN_IMAGE_UPLOAD: { limit: 20, windowSeconds: 600 },
  LOCAL_BRAND_UPLOAD: { limit: 30, windowSeconds: 600 },     // 30 imágenes por 10 minutos por usuario (logo, portada, promociones)
  PET_VIEW: { limit: 30, windowSeconds: 60 },              // fichas Pet consultadas por IP
  PET_LOOKUP_MISS: { limit: 10, windowSeconds: 600 },      // códigos Pet inexistentes o inactivos por IP (anti-enumeración)
  PET_SCAN: { limit: 1, windowSeconds: 1800 },             // una lectura por IP y chapita cada 30 minutos
  PET_ACTIVATION: { limit: 10, windowSeconds: 600 },       // intentos de activación de chapitas por IP
  PET_ACTIVATION_TAG: { limit: 5, windowSeconds: 1800 },   // fallos de activación por IP y chapita (solo cuentan los fallos)
  PET_ACTIVATION_TAG_STRICT: { limit: 1, windowSeconds: 600 }, // fallos por IP y chapita mientras la chapita registra intentos anómalos
  PET_SIGNUP: { limit: 3, windowSeconds: 3600 },           // solicitudes de registro Pet por IP
  PET_SIGNUP_EMAIL: { limit: 3, windowSeconds: 3600 },     // solicitudes de registro por correo (evita inundar un buzón)
  PET_SIGNUP_VERIFY: { limit: 10, windowSeconds: 600 },    // confirmaciones de correo por IP
  PET_PHOTO_UPLOAD: { limit: 20, windowSeconds: 600 },     // fotos Pet subidas por cuenta
  PET_ACCOUNT_DELETE: { limit: 5, windowSeconds: 1800 },   // intentos de eliminación de cuenta Pet (reautenticación) por cuenta
  COMMERCIAL_REQUEST: { limit: 5, windowSeconds: 600 },     // B2: registros de solicitudes comerciales por IP
  COMMERCIAL_REQUEST_DAILY: { limit: 20, windowSeconds: 86400 }, // B2: tope diario por IP
  PUBLIC_ORDER: { limit: 5, windowSeconds: 600 },             // C3a: pedidos como invitado por IP
  PUBLIC_ORDER_DAILY: { limit: 20, windowSeconds: 86400 },    // C3a: tope diario por IP
  PUBLIC_ORDER_ASSET: { limit: 80, windowSeconds: 600 },      // C3a: originales de imágenes por IP
  PUBLIC_ORDER_REVIEW: { limit: 20, windowSeconds: 600 }       // D1: aceptación del total con enlace privado, por IP
};

/**
 * Verifica y registra de forma persistente el rate limiting en la base de datos (Neon).
 * Retorna si el request es permitido y el número de intentos restantes (Requisito Parte C).
 */
export async function checkRateLimit(
  ip: string,
  action: RateLimitAction,
  keyPart?: string
): Promise<{ allowed: boolean; remaining: number }> {
  const config = ACTION_CONFIGS[action];
  if (!config) {
    return { allowed: true, remaining: 999 };
  }

  // Clave enmascarada del rate limit (Requisito C-5)
  const rawKey = `${ip.trim()}:${action}:${keyPart || ""}`;
  const keyHash = hashIp(rawKey);

  const now = new Date();
  const timeMs = now.getTime();
  const windowMs = config.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(timeMs / windowMs) * windowMs);

  try {
    // Upsert atómico seguro frente a concurrencia (Requisito C-6)
    const limit = await prisma.publicRateLimit.upsert({
      where: {
        keyHash_action_windowStart: {
          keyHash,
          action,
          windowStart
        }
      },
      update: {
        count: { increment: 1 }
      },
      create: {
        keyHash,
        action,
        windowStart,
        count: 1
      }
    });

    const allowed = limit.count <= config.limit;
    const remaining = Math.max(0, config.limit - limit.count);

    // Limpieza probabilística rápida para registros > 24 horas (Requisito C-8 / Parte B)
    if (Math.random() < 0.01) {
      const cutOff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      try {
        await prisma.publicRateLimit.deleteMany({
          where: {
            windowStart: { lt: cutOff }
          }
        });
      } catch (cleanErr) {
        console.error("Error silencioso al limpiar rate limits antiguos:", cleanErr);
      }
    }

    return { allowed, remaining };
  } catch (err) {
    console.error("No se pudo aplicar el límite de solicitudes.");
    // En producción se prioriza no aceptar tráfico público sin protección.
    return process.env.NODE_ENV === "production"
      ? { allowed: false, remaining: 0 }
      : { allowed: true, remaining: 1 };
  }
}

/**
 * Consulta si una clave ya superó su límite en la ventana actual, sin registrar un intento.
 */
export async function isRateLimited(ip: string, action: RateLimitAction, keyPart?: string): Promise<boolean> {
  const config = ACTION_CONFIGS[action];
  const windowMs = config.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const keyHash = hashIp(`${ip.trim()}:${action}:${keyPart || ""}`);
  try {
    const row = await prisma.publicRateLimit.findUnique({ where: { keyHash_action_windowStart: { keyHash, action, windowStart } }, select: { count: true } });
    return (row?.count ?? 0) >= config.limit;
  } catch {
    return process.env.NODE_ENV === "production";
  }
}
