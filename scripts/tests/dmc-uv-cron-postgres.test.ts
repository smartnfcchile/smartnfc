import "./helpers/test-database";
import { selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import test, { mock } from "node:test";

// Simulated only: node:https is replaced before the store loads, so no external request can leave the process.
test("ingesta automática autorizada e intervalo estricto entre consultas manuales y automáticas", async () => {
  const url = selectDisposableDatabase(process.env.DMC_TEST_DATABASE_URL, { requireNameIncludes: "uv30_disposable" });
  assert.equal(new URL(url).hostname, "127.0.0.1");
  const requests: URL[] = [];
  const at = new Date(Date.now() - 60_000).toISOString();
  const payload = JSON.stringify({ datosRecientes: [{ estacion: { codigoNacional: "1", nombreEstacion: "Estación simulada", latitud: -39, longitud: -73 },
    indiceUV: [{ fecha: at.slice(0, 10).split("-").reverse().join("-"), hora: at.slice(11, 19), indiceUV: "6" }] }] });
  mock.method(https, "get", (target: URL, _options: unknown, callback: (response: EventEmitter & { statusCode: number; destroy(): void }) => void) => {
    requests.push(new URL(target));
    const response = Object.assign(new EventEmitter(), { statusCode: 200, destroy() {} });
    queueMicrotask(() => { callback(response); response.emit("data", Buffer.from(payload)); response.emit("end"); });
    return new EventEmitter();
  });
  syncBuiltinESMExports();

  const env = { SMARTNFC_DMC_UV: "1", SMARTNFC_DMC_UV_AUTO: "1", SMARTNFC_DMC_UV_INTERVAL_MINUTES: "15",
    CRON_SECRET: "test-only-cron-secret", SMARTNFC_DMC_USER: "usuario-simulado", SMARTNFC_DMC_TOKEN: "token-simulado" };
  Object.assign(process.env, env);
  const { prisma } = await import("../../lib/prisma");
  const { ingestDmcUv, readDmcUv } = await import("../../lib/soluciones/dmc-uv-store");
  const { GET } = await import("../../app/api/cron/dmc-uv/route");
  const cron = () => GET(new Request("http://127.0.0.1/api/cron/dmc-uv", { headers: { authorization: "Bearer test-only-cron-secret" } }));
  const setLastAttempt = (msAgo: number) => prisma.dmcUvSnapshot.upsert({
    where: { id: 1 }, create: { id: 1, stations: [], attemptedAt: new Date(Date.now() - msAgo) },
    update: { attemptedAt: new Date(Date.now() - msAgo) },
  });
  const interval = 15 * 60_000;
  try {
    // One second before the interval ends: no query, neither automatic nor manual.
    await setLastAttempt(interval - 1_000);
    assert.deepEqual(await (await cron()).json(), { status: "throttled" });
    let manualLoads = 0;
    assert.equal((await ingestDmcUv(async () => { manualLoads++; return {}; })).status, "throttled");
    assert.equal(manualLoads, 0);
    assert.equal(requests.length, 0);

    // Interval elapsed: one authorized automatic ingestion through the real store and parser.
    await setLastAttempt(interval + 1_000);
    const first = await (await cron()).json();
    assert.equal(first.status, "updated");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].hostname, "climatologia.meteochile.gob.cl");
    assert.equal((await readDmcUv()).find(station => station.code === "1")?.reading?.value, 6);

    // Right after it, both a manual and an automatic call are throttled; no extra request.
    assert.equal((await ingestDmcUv(async () => { manualLoads++; return {}; })).status, "throttled");
    assert.deepEqual(await (await cron()).json(), { status: "throttled" });
    assert.equal(manualLoads, 0);
    assert.equal(requests.length, 1);

    // Concurrent automatic calls after the interval: exactly one national query.
    await setLastAttempt(interval + 1_000);
    const results = await Promise.all(Array.from({ length: 6 }, async () => (await cron()).json()));
    assert.equal(results.filter(result => result.status === "updated").length, 1);
    assert.equal(requests.length, 2);

    // Closed connection before anything is committed: one retry reserves and queries exactly once.
    const closed = () => Object.assign(new Error("Server has closed the connection."), { code: "P1017" });
    const realTransaction = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    // Prisma's client is a proxy, so node:test mock.method cannot wrap it; swap and restore explicitly.
    const swap = (fake: (...args: unknown[]) => Promise<unknown>) => {
      Object.assign(prisma, { $transaction: fake });
      assert.equal(prisma.$transaction, fake);
      return { mock: { restore: () => Object.assign(prisma, { $transaction: realTransaction }) } };
    };
    let attempts = 0;
    await setLastAttempt(interval + 1_000);
    const lostBefore = swap(async (...args: unknown[]) => {
      if (attempts++ === 0) throw closed();
      return realTransaction(...args);
    });
    assert.deepEqual(await (await cron()).json(), { status: "updated", stations: (await readDmcUv()).length });
    assert.equal(attempts, 2);
    assert.equal(requests.length, 3);
    lostBefore.mock.restore();

    // Reservation committed but its response lost: the retry sees attemptedAt and does not query the DMC.
    attempts = 0;
    await setLastAttempt(interval + 1_000);
    const lostAfter = swap(async (...args: unknown[]) => {
      const result = await realTransaction(...args);
      if (attempts++ === 0) throw closed();
      return result;
    });
    assert.deepEqual(await (await cron()).json(), { status: "throttled" });
    assert.equal(attempts, 2);
    assert.equal(requests.length, 3);
    lostAfter.mock.restore();

    // Any other database error: no retry, no DMC query.
    attempts = 0;
    await setLastAttempt(interval + 1_000);
    const other = swap(async () => { attempts++; throw new Error("otro error"); });
    assert.equal((await cron()).status, 503);
    assert.equal(attempts, 1);
    assert.equal(requests.length, 3);
    other.mock.restore();
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
    for (const key of Object.keys(env)) delete process.env[key];
    await prisma.$disconnect();
  }
});
