import type { MetUvSeries } from "./met-uv";
import history from "./uv-preview-history.json";

export const historicalCompanyId = "smartnfc-uv-historical-pilot";
export const historicalLabel = "27/11/2026 · Demostración histórica";
export const livePilotLabel = "Piloto tecnológico · Pronóstico no oficial";
export const historicalInstant = "2026-11-27T16:05:00Z";

export function isUvPreview() {
  return process.env.VERCEL_ENV === "preview" &&
    process.env.VERCEL_GIT_COMMIT_REF === "feature/uv-2-2-smartnfc-geo";
}

export function historicalPreviewEnabled() {
  const branchHost = process.env.VERCEL_BRANCH_URL ?? "";
  return isUvPreview() &&
    /^smartnfc-git-[a-z0-9-]+-smartnfcchiles-projects\.vercel\.app$/.test(branchHost) &&
    process.env.NEXTAUTH_URL === "https://" + branchHost &&
    process.env.SMARTNFC_MET_UV_ENABLED === "0" &&
    process.env.SMARTNFC_UV_LIVE_PILOT !== "1" &&
    process.env.SMARTNFC_UV_HISTORY === "1";
}

export function livePilotEnabled() {
  const origin = "https://smartnfc-git-feature-uv-2-2-smar-68ac5a-smartnfcchiles-projects.vercel.app";
  return isUvPreview() &&
    "https://" + process.env.VERCEL_BRANCH_URL === origin &&
    process.env.NEXTAUTH_URL === origin &&
    process.env.NEXT_PUBLIC_APP_URL === origin &&
    process.env.SMARTNFC_UV_LIVE_PILOT === "1" &&
    process.env.SMARTNFC_UV_HISTORY === "0" &&
    process.env.SMARTNFC_MET_UV_ENABLED === "1";
}

const places = new Map([
  ["v1:-3981:-7325", "Valdivia"],
  ["v1:-4190:-7291", "Queullin"],
  ["v1:-4540:-7269", "Puerto Aysen"],
  ["v1:-2365:-7040", "Antofagasta"],
]);

export function historicalForecast(cell: string): MetUvSeries | null {
  const row = history.find(place => place.name === places.get(cell));
  return row ? { samples: row.samples, updatedAt: row.updatedAt } : null;
}
