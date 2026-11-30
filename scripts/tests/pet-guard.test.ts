import "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompanyProductLicense, CompanyCapabilityOverride, CompanyLimitOverride } from "@prisma/client";
import { resolveEntitlements, type EntitlementInput } from "../../lib/entitlements/resolve";
import { PET } from "../../lib/entitlements/catalog";
import { petAvailable, petFlagOn, isProductionDeployment } from "../../lib/pet/flags";
import { checkPetDatabaseUrl, expectedPetDb } from "../../lib/pet/db-guard";

// Interruptor maestro (C2), resolver con Pet apagado (C1) y guarda de base independiente para Preview. Sin base de datos.
const now = new Date("2026-11-30T12:00:00Z");
const license = (planCode: CompanyProductLicense["planCode"]): CompanyProductLicense =>
  ({ id: "l-" + planCode, companyId: "a", product: planCode.startsWith("LOCAL") ? "LOCAL" : "EMPRESAS", planCode, status: "ACTIVE", includedIdentities: 12, authorizedExtraIdentities: 0, includedBranches: 12, includedCampaigns: 1, includedTouchpoints: 3, startsAt: new Date(+now - 86_400_000), expiresAt: null, createdAt: now, updatedAt: now, notes: null } as unknown as CompanyProductLicense);
const override = (capability: string): CompanyCapabilityOverride =>
  ({ id: "o-" + capability, companyId: "a", capability, enabled: true, reason: "test", startsAt: new Date(+now - 1000), expiresAt: null, revokedAt: null, authorUserId: "u", revokedByUserId: null, createdAt: now });
const limitOverride = (limit: string, value: number): CompanyLimitOverride =>
  ({ id: "lo-" + limit, companyId: "a", limit, value, reason: "test", startsAt: new Date(+now - 1000), expiresAt: null, revokedAt: null, authorUserId: "u", revokedByUserId: null, createdAt: now });
const input = (patch: Partial<EntitlementInput> = {}): EntitlementInput =>
  ({ companyId: "a", isActive: true, maxIdentities: 5, profileRights: 1, licenses: [], capabilityOverrides: [], limitOverrides: [], ...patch });
const withoutPet = (caps: string[]) => caps.filter(c => !(PET as readonly string[]).includes(c)).sort();

test("C2: PET_ENABLED solo se activa con el valor explícito 1", () => {
  for (const v of [undefined, "", "0", "true", "TRUE", "yes", " 1"]) assert.equal(petFlagOn({ PET_ENABLED: v }), false, String(v));
  assert.equal(petFlagOn({ PET_ENABLED: "1" }), true);
  assert.equal(isProductionDeployment({ VERCEL_ENV: "production" }), true);
  for (const v of [undefined, "preview", "development"]) assert.equal(isProductionDeployment({ VERCEL_ENV: v }), false);
});

test("C1: con Pet apagado no hay derechos ni overrides Pet; el resto de capacidades no cambia", () => {
  const rich = { petProfileRights: 3, licenses: [license("EMPRESAS_PROFILE")], capabilityOverrides: [override("PET_PROFILES")], limitOverrides: [limitOverride("MAX_PETS", 9)] };
  const on = resolveEntitlements(input(rich), now), off = resolveEntitlements(input({ ...rich, petEnabled: false }), now);
  assert.ok(on.capabilities.includes("PET_PROFILES"));
  assert.ok(!off.capabilities.includes("PET_PROFILES"));
  assert.equal(off.limits.MAX_PETS, 0);
  assert.deepEqual(withoutPet(off.capabilities), withoutPet(on.capabilities));
  for (const k of Object.keys(on.limits) as (keyof typeof on.limits)[]) if (k !== "MAX_PETS") assert.equal(off.limits[k], on.limits[k], k);
});

test("Preview: guarda de base Pet con host, base y marcador exactos", () => {
  // Hosts en loopback para cumplir la guarda general de las suites; la lógica de coincidencia exacta es la misma.
  const exp = { host: "127.0.0.1", database: "pet_preview_disposable", marker: "smartnfc-pet-preview-a1b2c3d4" };
  const url = (u: string) => checkPetDatabaseUrl(u, exp);
  const ok = "postgresql://127.0.0.1:5432/pet_preview_disposable";
  assert.deepEqual(url(ok + "?sslmode=require"), { ok: true });
  const bad = [
    "postgresql://localhost:5432/pet_preview_disposable", // alias del mismo host: se exige el host exacto
    "postgresql://[::1]:5432/pet_preview_disposable",
    `postgresql://${exp.host}.evil.test/pet_preview_disposable`,
    "postgresql://127.0.0.1:5432/block2_disposable_local",
    "postgresql://127.0.0.1:5432/pet_preview_disposable_x",
    `${ok}?${"host"}=otro-servidor`,
    `${ok}?${"hostaddr"}=10.0.0.1`,
    "postgresql://127.0.0.1:5432/pet_preview_disposable?dbname=otra",
    "postgresql://127.0.0.1:5432/pet_preview_disposable?options=-csearch_path%3Dx",
    "mysql://127.0.0.1:5432/pet_preview_disposable",
    "no-es-una-url", "",
  ];
  for (const b of bad) assert.equal(url(b).ok, false, b);
  assert.equal(checkPetDatabaseUrl(ok, null).ok, false, "sin expectativas configuradas");
  assert.equal(checkPetDatabaseUrl(ok, { ...exp, marker: "x" }).ok, false, "marcador débil");
  assert.equal(expectedPetDb({ PET_DB_EXPECTED_HOST: exp.host, PET_DB_EXPECTED_NAME: exp.database }), null, "las tres variables son obligatorias");
});

test("Preview: Pet habilitado sin base verificada queda no disponible (falla cerrada)", async () => {
  const origErr = console.error; console.error = () => {};
  try {
    assert.equal(await petAvailable({ PET_ENABLED: "1", VERCEL_ENV: "preview", DATABASE_URL: "postgresql://127.0.0.1:5432/pet_preview_disposable" }), false, "sin variables de identidad");
    assert.equal(await petAvailable({ PET_ENABLED: "1", VERCEL_ENV: "preview", DATABASE_URL: "postgresql://127.0.0.1:5432/pet_preview_disposable", PET_DB_EXPECTED_HOST: "localhost", PET_DB_EXPECTED_NAME: "pet_preview_disposable", PET_DB_MARKER: "smartnfc-pet-preview-a1b2c3d4" }), false, "host distinto");
    assert.equal(await petAvailable({ VERCEL_ENV: "preview" }), false, "apagado por defecto también en Preview");
    assert.equal(await petAvailable({ PET_ENABLED: "1" }), true, "laboratorio local");
  } finally { console.error = origErr; }
});

test("registro de tutores: laboratorio solo fuera de producción; producción exige PET_SIGNUP=1 y textos aprobados", async () => {
  const { petSignupEnabled, petLabSignup, petLegalApproved } = await import("../../lib/pet/activation");
  assert.equal(petSignupEnabled({}), false);
  assert.equal(petSignupEnabled({ PET_LAB_SIGNUP: "1" }), true);
  assert.equal(petLabSignup({ PET_LAB_SIGNUP: "1", VERCEL_ENV: "production" }), false);
  assert.equal(petSignupEnabled({ PET_LAB_SIGNUP: "1", VERCEL_ENV: "production" }), false, "el registro de laboratorio nunca abre producción");
  assert.equal(petSignupEnabled({ PET_SIGNUP: "1", VERCEL_ENV: "preview" }), false, "PET_SIGNUP solo aplica en producción");
  // Textos vigentes provisionales: producción permanece cerrada aunque se defina PET_SIGNUP=1.
  assert.equal(petLegalApproved(), false);
  assert.equal(petSignupEnabled({ PET_SIGNUP: "1", VERCEL_ENV: "production" }), false);
  assert.equal(petLegalApproved("2026-12-01", "2026-12-01"), true);
  assert.equal(petLegalApproved("2026-12-01", "lab-x"), false);
});
