import "./helpers/test-database";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";

// No database and no network: Prisma calls are replaced in memory and the DMC file comes from a fixture.
const fixture = readFileSync(new URL("./fixtures/dmc-pronraduv-20261213.txt", import.meta.url), "utf8");
Object.assign(process.env, { CRON_SECRET: "test-secret", SMARTNFC_DMC_UV_FORECAST: "1" });
delete process.env.SMARTNFC_DMC_UV_AUTO;

type Row = { id: number; forecast: unknown; attemptedAt: Date };
async function setup() {
  const { prisma } = await import("../../lib/prisma");
  const store = await import("../../lib/soluciones/dmc-uv-store");
  const rows = new Map<number, Row>();
  const calls = { ids: new Set<number>(), updates: 0, transactions: 0 };
  let locked = true, failTransaction: Error | null = null, failOnce: Error | null = null;
  const delegate = {
    findUnique: async ({ where }: { where: { id: number } }) => { calls.ids.add(where.id); return rows.get(where.id) ?? null; },
    upsert: async ({ where, create, update }: { where: { id: number }; create: Row; update: Partial<Row> }) => {
      calls.ids.add(where.id);
      rows.set(where.id, { ...(rows.get(where.id) ?? create), ...update });
    },
    updateMany: async ({ where, data }: { where: { id: number; attemptedAt: Date }; data: Partial<Row> }) => {
      calls.ids.add(where.id);
      calls.updates++;
      const row = rows.get(where.id);
      if (!row || +row.attemptedAt !== +where.attemptedAt) return { count: 0 };
      rows.set(where.id, { ...row, ...data });
      return { count: 1 };
    },
  };
  // Any access to the observed-readings table fails the test: the forecast never touches it.
  const forbidden = new Proxy({}, { get: () => { throw new Error("DmcUvSnapshot accessed"); } });
  const tx = { $queryRaw: async () => [{ locked }], dmcUvForecast: delegate, dmcUvSnapshot: forbidden };
  Object.assign(prisma, {
    dmcUvForecast: delegate,
    $transaction: async (step: (client: typeof tx) => Promise<unknown>) => {
      calls.transactions++;
      if (failOnce) { const error = failOnce; failOnce = null; throw error; }
      if (failTransaction) throw failTransaction;
      return step(tx);
    },
  });
  return {
    store, rows, calls,
    lock: (value: boolean) => { locked = value; },
    fail: (error: Error | null) => { failTransaction = error; },
    failFirst: (error: Error) => { failOnce = error; },
  };
}

test("daily forecast: one download per Chilean day after 00:30, hourly retry after a failure, own table only", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T03:20:00Z") }); // 00:20 in Santiago
  try {
    const { store, rows, calls } = await setup();
    let loads = 0;
    const load = async () => { loads++; return fixture; };
    assert.deepEqual(await store.ingestDmcUvForecast(load), { status: "throttled" }, "nothing before 00:30");
    mock.timers.setTime(Date.parse("2026-12-14T03:30:00Z")); // 00:30
    assert.deepEqual(await store.ingestDmcUvForecast(load), { status: "updated", entries: 222 });
    for (let i = 0; i < 95; i++) { // 00:45 … 00:15 of the next day: 96 runs in one Chilean forecast day
      mock.timers.setTime(Date.parse("2026-12-14T03:30:00Z") + (i + 1) * 15 * 60_000);
      await store.ingestDmcUvForecast(load);
    }
    assert.equal(loads, 1, "96 cron runs in a day produce exactly one download");
    assert.deepEqual([...calls.ids], [1], "only the single DmcUvForecast row");
    const stored = rows.get(1)!.forecast as { entries: { code: string; date: string; value: number }[] };
    assert.ok(stored.entries.some(item => item.code === "SCTE" && item.date === "2026-12-14"));
    mock.timers.setTime(Date.parse("2026-12-15T04:00:00Z"));
    assert.equal((await store.ingestDmcUvForecast(load)).status, "updated", "next day downloads again");
    assert.equal(loads, 2);
  } finally { mock.timers.reset(); }
});

test("daily forecast failures keep stored data and retry at most hourly; lock contention never downloads", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T04:00:00Z") });
  try {
    const { store, rows, lock } = await setup();
    let loads = 0;
    const broken = async () => { loads++; throw new Error("network"); };
    await assert.rejects(store.ingestDmcUvForecast(broken));
    mock.timers.setTime(Date.parse("2026-12-14T04:45:00Z"));
    assert.deepEqual(await store.ingestDmcUvForecast(broken), { status: "throttled" });
    mock.timers.setTime(Date.parse("2026-12-14T05:01:00Z"));
    await assert.rejects(store.ingestDmcUvForecast(async () => { loads++; return fixture.replace("/* meteoweb", "/* x"); }));
    assert.equal(loads, 2);
    assert.deepEqual(rows.get(1)!.forecast, {}, "nothing stored from failed or rejected downloads");
    mock.timers.setTime(Date.parse("2026-12-14T06:02:00Z"));
    lock(false);
    assert.deepEqual(await store.ingestDmcUvForecast(async () => { loads++; return fixture; }), { status: "throttled" });
    assert.equal(loads, 2);
  } finally { mock.timers.reset(); }
});

test("daily forecast: one retry only on a closed connection, before any download", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T04:00:00Z") });
  try {
    const { store, calls, failFirst, fail } = await setup();
    let loads = 0;
    failFirst(Object.assign(new Error("Server has closed the connection"), { code: "P1017" }));
    assert.equal((await store.ingestDmcUvForecast(async () => { loads++; return fixture; })).status, "updated");
    assert.equal(calls.transactions, 2);
    assert.equal(loads, 1);
    mock.timers.setTime(Date.parse("2026-12-15T04:00:00Z"));
    fail(new Error("other database error"));
    await assert.rejects(store.ingestDmcUvForecast(async () => { loads++; return fixture; }));
    assert.equal(calls.transactions, 3, "no retry for other errors");
    assert.equal(loads, 1);
  } finally { mock.timers.reset(); }
});

test("cron route: forecast switch is independent; observed-only responses are unchanged", async () => {
  const { lock, fail } = await setup();
  const { GET } = await import("../../app/api/cron/dmc-uv/route");
  const call = (auth = "Bearer test-secret") => GET(new Request("https://x.test/api/cron/dmc-uv", { headers: { authorization: auth } }));
  lock(false);
  assert.equal((await call("Bearer nope")).status, 401);
  let response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { forecast: "throttled" });
  fail(new Error("database down"));
  response = await call();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { forecast: "failed" });
  // Observed step enabled without credentials: same 503 as before, forecast reported alongside.
  Object.assign(process.env, { SMARTNFC_DMC_UV_AUTO: "1", SMARTNFC_DMC_UV: "1" });
  delete process.env.SMARTNFC_DMC_USER; delete process.env.SMARTNFC_DMC_TOKEN;
  response = await call();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "No se pudo completar el proceso.", forecast: "failed" });
  // A forecast failure never blocks the observed step.
  Object.assign(process.env, { SMARTNFC_DMC_USER: "u", SMARTNFC_DMC_TOKEN: "t" });
  response = await call();
  assert.equal(response.status, 503, "observed transaction also fails here because the shared mock is down");
  fail(null);
  lock(false);
  response = await call();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "throttled", forecast: "throttled" });
  // Forecast switch off: exactly the previous observed-only response.
  delete process.env.SMARTNFC_DMC_UV_FORECAST;
  response = await call();
  assert.deepEqual(await response.json(), { status: "throttled" });
  delete process.env.SMARTNFC_DMC_UV_AUTO;
  assert.equal((await call()).status, 404);
});
