import { readFile } from "node:fs/promises";
import { prisma } from "../lib/prisma";
import { ingestDmcUv } from "../lib/soluciones/dmc-uv-store";

async function main() {
  if (process.env.VERCEL_ENV || process.env.NODE_ENV === "production") throw new Error();
  for (const variable of ["DATABASE_URL", "DIRECT_URL"]) {
    const url = new URL(process.env[variable] ?? "");
    if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
        url.pathname !== "/uv30_disposable" || url.search || url.hash) throw new Error();
  }
  const [identity] = await prisma.$queryRaw<{ db: string; local: boolean }[]>`
    SELECT current_database() AS db, inet_server_addr() = '127.0.0.1'::inet AS local
  `;
  if (!identity?.local || identity.db !== "uv30_disposable") throw new Error();
  const [path, ...extra] = process.argv.slice(2);
  if (!path || extra.length) throw new Error();
  const result = path === "--live"
    ? await ingestDmcUv()
    : await ingestDmcUv(async () => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path))));
  console.log(JSON.stringify(result));
}
main().catch(() => {
  console.error("La actualización DMC no se completó. Revisa el destino local, el formato y la configuración.");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
