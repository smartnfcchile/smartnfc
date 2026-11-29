import "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompanyProductLicense, CompanyCapabilityOverride, CompanyLimitOverride } from "@prisma/client";
import { resolveEntitlements, type EntitlementInput } from "../../lib/entitlements/resolve";
import { PET } from "../../lib/entitlements/catalog";

const now = new Date("2026-11-29T12:00:00Z");
function license(planCode: CompanyProductLicense["planCode"], status: CompanyProductLicense["status"] = "ACTIVE"): CompanyProductLicense {
  return { id: "l-" + planCode, companyId: "a", product: planCode.startsWith("LOCAL") ? "LOCAL" : "EMPRESAS", planCode, status, includedIdentities: 12, authorizedExtraIdentities: 0, includedBranches: 12, includedCampaigns: 4, includedTouchpoints: 20, maxActiveTouchpointsPerLocation: null, startsAt: null, expiresAt: null, renewsAt: null, notes: null, createdAt: now, updatedAt: now };
}
const override = (capability: string, enabled: boolean): CompanyCapabilityOverride =>
  ({ id: "o-" + capability, companyId: "a", capability, enabled, reason: "test", startsAt: new Date(+now - 1000), expiresAt: null, revokedAt: null, authorUserId: "u", revokedByUserId: null, createdAt: now });
const limitOverride = (limit: string, value: number): CompanyLimitOverride =>
  ({ id: "lo-" + limit, companyId: "a", limit, value, reason: "test", startsAt: new Date(+now - 1000), expiresAt: null, revokedAt: null, authorUserId: "u", revokedByUserId: null, createdAt: now });
const input = (patch: Partial<EntitlementInput> = {}): EntitlementInput =>
  ({ companyId: "a", isActive: true, maxIdentities: 5, profileRights: 0, licenses: [], capabilityOverrides: [], limitOverrides: [], ...patch });
const withoutPet = (caps: string[]) => caps.filter(c => !(PET as readonly string[]).includes(c)).sort();

test("Pet: sin derechos no hay PET_PROFILES y MAX_PETS es 0; cada chapita activada suma un cupo", () => {
  const none = resolveEntitlements(input(), now);
  assert.ok(!none.capabilities.includes("PET_PROFILES"));
  assert.equal(none.limits.MAX_PETS, 0);
  const two = resolveEntitlements(input({ petProfileRights: 2 }), now);
  assert.ok(two.capabilities.includes("PET_PROFILES"));
  assert.equal(two.limits.MAX_PETS, 2);
  assert.equal(two.sources.PET_PROFILES, "PET_PROFILE_RIGHT");
});

test("Pet: una empresa inactiva no conserva PET_PROFILES", () => {
  assert.ok(!resolveEntitlements(input({ isActive: false, petProfileRights: 3 }), now).capabilities.includes("PET_PROFILES"));
});

test("Pet no altera Personas, Empresas, Teams, Local ni legacy (no regresión)", () => {
  const scenarios: Partial<EntitlementInput>[] = [
    { profileRights: 1 },
    { licenses: [license("EMPRESAS_PRO")] },
    { licenses: [license("EMPRESAS_PRO", "EXPIRED")], profileRights: 1 },
    { licenses: [license("EMPRESAS_TEAM_10")] },
    { licenses: [license("LOCAL_PACK_3")] },
    { licenses: [license("LOCAL_PRO", "SUSPENDED")] },
    { licenses: [license("EMPRESAS_CRECE"), license("LOCAL_IMPULSA")] },
  ];
  for (const s of scenarios) {
    const before = resolveEntitlements(input(s), now), after = resolveEntitlements(input({ ...s, petProfileRights: 4 }), now);
    assert.deepEqual(withoutPet(after.capabilities), withoutPet(before.capabilities));
    assert.deepEqual({ ...after.limits, MAX_PETS: 0 }, before.limits);
    assert.equal(after.localOperational, before.localOperational);
    assert.equal(after.empresasOperational, before.empresasOperational);
    assert.ok(!before.capabilities.includes("PET_PROFILES"), "ninguna licencia Empresas/Local otorga Pet");
  }
});

test("Overrides Pet: eje propio, no condicionado por Local ni por Empresas vencido", () => {
  const expired = [license("EMPRESAS_PRO", "EXPIRED")];
  assert.ok(resolveEntitlements(input({ licenses: expired, capabilityOverrides: [override("PET_PROFILES", true)] }), now).capabilities.includes("PET_PROFILES"));
  // Un override que habilita CRM sigue bloqueado por la licencia Empresas vencida (comportamiento previo intacto).
  assert.ok(!resolveEntitlements(input({ licenses: expired, capabilityOverrides: [override("CRM", true)] }), now).capabilities.includes("CRM"));
  assert.ok(!resolveEntitlements(input({ petProfileRights: 1, capabilityOverrides: [override("PET_PROFILES", false)] }), now).capabilities.includes("PET_PROFILES"));
});

test("MAX_PETS: el override solo aplica con PET_PROFILES y no toca límites Local/Empresas", () => {
  assert.equal(resolveEntitlements(input({ limitOverrides: [limitOverride("MAX_PETS", 5)] }), now).limits.MAX_PETS, 0);
  const e = resolveEntitlements(input({ petProfileRights: 1, licenses: [license("LOCAL_PRO")], limitOverrides: [limitOverride("MAX_PETS", 5)] }), now);
  assert.equal(e.limits.MAX_PETS, 5);
  assert.equal(e.limits.MAX_LOCATIONS, 1);
});
