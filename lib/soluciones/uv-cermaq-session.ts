import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "../prisma";
import { cermaqEnabled } from "./uv-cermaq-config";

const name = "__Host-smartnfc-uv-cermaq";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sessionAction = "uv23-session";
const sessionSeconds = 8 * 3600;

export async function getCermaqSession() {
  if (!cermaqEnabled()) return null;
  const value = (await cookies()).get(name)?.value;
  if (!value || !/^[a-f0-9]{64}$/.test(value)) return null;
  const id = hash(value);
  try {
    const row = await prisma.publicRateLimit.findFirst({
      where: { id, action: sessionAction, count: 1, windowStart: { gt: new Date() } },
      select: { id: true },
    });
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export function verifyCermaqAccessCode(code: string) {
  const expected = process.env.SMARTNFC_UV_CERMAQ_CODE_SHA256 ?? "";
  return cermaqEnabled() && /^[a-f0-9]{64}$/.test(expected) && code.length >= 32 && code.length <= 128 &&
    timingSafeEqual(Buffer.from(hash(code), "hex"), Buffer.from(expected, "hex"));
}

export async function createCermaqSession(code: string) {
  if (!verifyCermaqAccessCode(code)) return false;
  try {
    const minute = new Date(Math.floor(Date.now() / 60000) * 60000);
    const rows = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "PublicRateLimit" (id,"keyHash",action,"windowStart",count,"updatedAt")
      VALUES (${randomUUID()},'shared','uv23-session-open',(${minute}::timestamptz AT TIME ZONE 'UTC'),1,(now() AT TIME ZONE 'UTC'))
      ON CONFLICT ("keyHash",action,"windowStart") DO UPDATE
      SET count="PublicRateLimit".count+1,"updatedAt"=(now() AT TIME ZONE 'UTC')
      WHERE "PublicRateLimit".count < 600 RETURNING count
    `;
    if (!rows.length) return false;
    const value = randomBytes(32).toString("hex");
    const id = hash(value);
    await prisma.publicRateLimit.create({ data: {
      id, keyHash: id, action: sessionAction, windowStart: new Date(Date.now() + sessionSeconds * 1000),
    } });
    (await cookies()).set(name, value, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: sessionSeconds });
    return true;
  } catch {
    return false;
  }
}
