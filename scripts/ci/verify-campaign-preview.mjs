const branch = process.env.VERCEL_GIT_COMMIT_REF;
const origins = new Map([
  ["feature/campaign-landing-stage-1", "https://smartnfc-git-feature-campaign-la-eae2ec-smartnfcchiles-projects.vercel.app"],
  ["feature/campaign-landing-editor-v1", "https://smartnfc-git-feature-campaign-la-993022-smartnfcchiles-projects.vercel.app"],
]);
const commercialBranch = branch === "feature/uv-2-3-cermaq-pilot";
const uvPreview = commercialBranch || branch === "feature/uv-2-2-smartnfc-geo";
const branchHost = process.env.VERCEL_BRANCH_URL ?? "";
const uvOrigin = /^smartnfc-git-[a-z0-9-]+-smartnfcchiles-projects\.vercel\.app$/.test(branchHost)
  ? "https://" + branchHost
  : undefined;
const origin = uvPreview ? uvOrigin : origins.get(branch);
const db = "smartnfc_laboratorio";
const hosts = {
  DATABASE_URL: "ep-square-king-bflga6pu-pooler.c-5.us-west-2.aws.neon.tech",
  DIRECT_URL: "ep-square-king-bflga6pu.c-5.us-west-2.aws.neon.tech",
};

async function diagnose() {
  if (process.env.VERCEL_ENV !== "preview" || !origin) {
    console.log("LAB_DIAGNOSTIC scope-rejected");
    return false;
  }
  const urls = Object.entries(hosts).map(([key, host]) => {
    const url = URL.parse(process.env[key] ?? "");
    const allowed = url && url.protocol === "postgresql:" && url.hostname === host &&
      (!url.port || url.port === "5432") && url.pathname === "/" + db &&
      url.username && url.password && !url.hash &&
      url.searchParams.getAll("sslmode").length === 1 && url.searchParams.get("sslmode") === "require" &&
      [...url.searchParams.keys()].every(p => p === "sslmode" || p === "channel_binding");
    if (!allowed) console.log(`LAB_DIAGNOSTIC ${key} destination-rejected`);
    return [key, allowed ? url : null];
  });
  if (urls.some(([, url]) => !url)) {
    for (const [key, url] of urls) if (url) console.log(`LAB_DIAGNOSTIC ${key} not-attempted`);
    return false;
  }
  const { PrismaClient } = await import("@prisma/client");
  let passed = true;
  for (const [key, url] of urls) {
    let client;
    try {
      url.searchParams.set("connect_timeout", "8");
      client = new PrismaClient({ datasourceUrl: url.href, log: [] });
      const verified = await client.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const [row] = await tx.$queryRaw`
          SELECT current_database() = 'smartnfc_laboratorio'
            AND current_setting('transaction_read_only') = 'on'
            AND EXISTS (SELECT 1 FROM "Company" WHERE id = 'preview-fixture-a')
            AND to_regclass('public."CampaignLanding"') IS NOT NULL
            AND (NOT ${uvPreview} OR (
              to_regclass('public."CampaignUvCache"') IS NOT NULL
              AND to_regclass('public."CampaignUvProviderState"') IS NOT NULL
            )) AS verified
        `;
        return row?.verified === true;
      }, { maxWait: 11000, timeout: 12000 });
      console.log(`LAB_DIAGNOSTIC ${key} ${verified ? "authenticated-lab" : "identity-rejected"}`);
      passed &&= verified;
    } catch {
      passed = false;
      console.log(`LAB_DIAGNOSTIC ${key} connection-failed`);
    } finally {
      if (client) await client.$disconnect().catch(() => {});
    }
  }
  return passed;
}

const disabled = ["RESEND_API_KEY", "EMAIL_FROM", "BLOB_READ_WRITE_TOKEN", "BLOB_STORE_ID", "BLOB_WEBHOOK_PUBLIC_KEY"];
if (uvPreview) disabled.push("NEXT_PUBLIC_SALES_WHATSAPP");
const failed = disabled.filter(key => process.env[key] !== "");
const liveRequested = process.env.SMARTNFC_UV_LIVE_PILOT === "1";
const commercial = commercialBranch && process.env.VERCEL_ENV === "preview" && !!origin &&
  process.env.SMARTNFC_UV_CERMAQ === "1" && process.env.SMARTNFC_UV_HISTORY === "0" &&
  process.env.SMARTNFC_MET_UV_ENABLED === "1" &&
  /^20\d{2}-\d{2}-\d{2}$/.test(process.env.SMARTNFC_UV_CERMAQ_START ?? "") &&
  /^[a-f0-9]{64}$/.test(process.env.SMARTNFC_UV_CERMAQ_CODE_SHA256 ?? "");
const livePilot = !commercialBranch && uvPreview && process.env.VERCEL_ENV === "preview" && liveRequested &&
  origin === "https://smartnfc-git-feature-uv-2-2-smar-68ac5a-smartnfcchiles-projects.vercel.app" &&
  process.env.SMARTNFC_UV_HISTORY === "0" &&
  process.env.SMARTNFC_MET_UV_ENABLED === "1";
if (uvPreview && liveRequested && !livePilot) failed.push("SMARTNFC_UV_LIVE_PILOT configuration");
if (commercialBranch && process.env.SMARTNFC_UV_CERMAQ === "1" && !commercial) failed.push("SMARTNFC_UV_CERMAQ configuration");
if (uvPreview && !livePilot && !commercial && process.env.SMARTNFC_MET_UV_ENABLED !== "0") failed.push("SMARTNFC_MET_UV_ENABLED");
if (process.env.LOCAL_REPORT_EMAIL_MODE !== "disabled") failed.push("LOCAL_REPORT_EMAIL_MODE");
if (!/^[A-Za-z0-9_-]{64}$/.test(process.env.NEXTAUTH_SECRET ?? "")) failed.push("NEXTAUTH_SECRET");
if (!origin) failed.push("VERCEL_BRANCH_URL");
if (!origin || process.env.NEXTAUTH_URL !== origin) failed.push("NEXTAUTH_URL");
if (!origin || process.env.NEXT_PUBLIC_APP_URL !== origin) failed.push("NEXT_PUBLIC_APP_URL");
if (failed.length) {
  console.log("LAB_DIAGNOSTIC auxiliary-rejected " + failed.join(", "));
  throw new Error("Campaign Preview: auxiliary isolation verification failed");
}
console.log("LAB_DIAGNOSTIC auxiliary-verified");
if (!await diagnose()) throw new Error("Campaign Preview: laboratory verification failed");
console.log("Campaign Preview: isolated authentication, email and storage configuration verified");
if (uvPreview) {
  console.log("LAB_DIAGNOSTIC official-origin " + origin);
  if (!livePilot && !commercial && (commercialBranch || process.env.SMARTNFC_UV_HISTORY !== "1")) {
    console.log("LAB_DIAGNOSTIC completed; diagnostic build intentionally stopped before serving");
    process.exitCode = 42;
  }
}
