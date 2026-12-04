const oneDay = 86400000;
const chileDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });

function calendarStamp(value: string) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) return NaN;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp : NaN;
}

export const cermaqBranch = "feature/uv-2-3-cermaq-pilot";
export const cermaqCompany = "smartnfc-uv-historical-pilot";
const projects = new Set(["fijo", "movil", "hibrido"].map(mode => cermaqCompany + "-" + mode));

export function isCermaqPreview() {
  return process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === cermaqBranch;
}

export function cermaqWindow(now: Date) {
  const start = calendarStamp(process.env.SMARTNFC_UV_CERMAQ_START ?? "");
  const day = chileDate.format(now);
  const elapsed = calendarStamp(day) - start;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 30 * oneDay ? { start, day } : null;
}

export function cermaqEnabled(now = new Date()) {
  const host = process.env.VERCEL_BRANCH_URL ?? "";
  const origin = "https://" + host;
  return isCermaqPreview() && cermaqWindow(now) !== null && process.env.SMARTNFC_UV_CERMAQ === "1" &&
    /^smartnfc-git-[a-z0-9-]+-smartnfcchiles-projects\.vercel\.app$/.test(host) &&
    process.env.NEXTAUTH_URL === origin && process.env.NEXT_PUBLIC_APP_URL === origin &&
    process.env.SMARTNFC_MET_UV_ENABLED === "1" && process.env.SMARTNFC_UV_HISTORY === "0";
}

export function isCermaqCampaign(record: { companyId: string; projectId: string }) {
  return record.companyId === cermaqCompany && projects.has(record.projectId);
}
