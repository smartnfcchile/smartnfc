import { createHash, randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { cermaqEnabled, cermaqWindow } from "./uv-cermaq-config";

const preservedWindow = new Date("9999-01-01T00:00:00Z");
const renewalInterval = (3 * 60 + 1) * 60 * 1000;
const pilot = "smartnfc-uv-cermaq";

export async function reserveCermaqAttempt(cell: string, now = new Date()) {
  if (!cermaqEnabled(now)) return false;
  const window = cermaqWindow(now);
  if (!window) return false;
  const { start, day } = window;

  const denied = new Error("Commercial UV budget unavailable");
  const hashedCell = createHash("sha256").update(cell).digest("hex");
  const minute = new Date(Math.floor(now.getTime() / 60000) * 60000);
  try {
    // Separate from the cache transaction, so upstream failure cannot roll back the reservation.
    await prisma.$transaction(async tx => {
      const limits = [
        ["uv23-external-total", pilot, preservedWindow, 3000],
        ["uv23-external-daily", pilot + ":" + day, preservedWindow, 100],
        ["uv23-renew-global", "shared", minute, 180],
        ["uv23-renew-company", pilot, minute, 30],
      ] as const;
      for (const [action, key, window, limit] of limits) {
        const rows = await tx.$queryRaw<{ count: number }[]>`
          INSERT INTO "PublicRateLimit" (id,"keyHash",action,"windowStart",count,"createdAt","updatedAt")
          VALUES (${randomUUID()},${key},${action},(${window}::timestamptz AT TIME ZONE 'UTC'),1,(${new Date(start)}::timestamptz AT TIME ZONE 'UTC'),(${now}::timestamptz AT TIME ZONE 'UTC'))
          ON CONFLICT ("keyHash",action,"windowStart") DO UPDATE
          SET count="PublicRateLimit".count+1,"updatedAt"=EXCLUDED."updatedAt"
          WHERE "PublicRateLimit".count BETWEEN 1 AND ${limit - 1}
            AND "PublicRateLimit"."createdAt"=EXCLUDED."createdAt"
          RETURNING count
        `;
        if (!rows.length) throw denied;
      }
      const cellRows = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO "PublicRateLimit" (id,"keyHash",action,"windowStart",count,"updatedAt")
        VALUES (${randomUUID()},${hashedCell},'uv23-external-cell',(${preservedWindow}::timestamptz AT TIME ZONE 'UTC'),1,(${now}::timestamptz AT TIME ZONE 'UTC'))
        ON CONFLICT ("keyHash",action,"windowStart") DO UPDATE SET "updatedAt"=EXCLUDED."updatedAt"
        WHERE "PublicRateLimit"."updatedAt" <= (${new Date(now.getTime() - renewalInterval)}::timestamptz AT TIME ZONE 'UTC')
        RETURNING id
      `;
      if (!cellRows.length) throw denied;
    }, { maxWait: 250, timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}
