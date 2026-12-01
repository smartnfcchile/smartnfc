import "./helpers/test-database";
import { selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import test from "node:test";

test("caché nacional persistente, una reserva y ninguna consulta desde la lectura", async () => {
  const url = selectDisposableDatabase(process.env.DMC_TEST_DATABASE_URL, { requireNameIncludes: "uv30_disposable" });
  assert.equal(new URL(url).pathname, "/uv30_disposable");
  const { prisma } = await import("../../lib/prisma");
  const { ingestDmcUv, readDmcUv } = await import("../../lib/soluciones/dmc-uv-store");
  const [identity] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  assert.equal(identity.db, "uv30_disposable");
  try {
    let loads = 0;
    const at = new Date(Date.now() - 3000).toISOString();
    const load = async () => {
      loads++;
      return { datosRecientes: [{ estacion: { codigoNacional: "1", nombreEstacion: "Estación ficticia", latitud: -39, longitud: -73 },
        indiceUV: [{ fecha: at.slice(0, 10).split("-").reverse().join("-"), hora: at.slice(11, 19), indiceUV: "7" }] }] };
    };
    const results = await Promise.all(Array.from({ length: 8 }, () => ingestDmcUv(load)));
    assert.equal(results.filter(result => result.status === "updated").length, 1);
    assert.equal(loads, 1);
    assert.deepEqual(await readDmcUv(), []);
    process.env.SMARTNFC_DMC_UV = "1";
    const [a, b] = await Promise.all([readDmcUv(), readDmcUv()]);
    assert.equal(a[0].reading?.value, 7);
    assert.deepEqual(a, b);
    assert.equal(loads, 1);
    await prisma.dmcUvSnapshot.update({ where: { id: 1 }, data: { attemptedAt: new Date(0) } });
    await assert.rejects(ingestDmcUv(async () => { throw new Error("simulated outage"); }));
    assert.equal((await readDmcUv())[0].reading?.value, 7);
    assert.equal((await ingestDmcUv(load)).status, "throttled");
  } finally {
    delete process.env.SMARTNFC_DMC_UV;
    await prisma.$disconnect();
  }
});
