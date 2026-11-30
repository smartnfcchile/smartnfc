import "./helpers/test-database";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import test from "node:test";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { PET_LAB_NOINDEX, PET_LAB_ROBOTS, petLabGuardMode, petLabRoute } from "../../lib/pet/lab-guard";
import { config, proxy } from "../../proxy";

// Guarda de rutas del Preview Pet (etapa 9.4 A.1). Sin red ni base: el host Neon es ficticio y nunca se contacta.
const ORIGIN = "https://smartnfc-pet-lab-preview.vercel.app";
const HOST = "ep-guard-test-000000-pooler.c-0.us-east-1.aws.neon.tech";
const CODE = "ABCDEFGHJKMNPQRSTWXYZ234567";
const KEY = `${"0123456789abcdef".repeat(2)}.webp`;
// URL ficticia armada con la API URL (sin credenciales literales en el código).
const pgUrl = (user: string, password: string, host: string, db: string) => {
  const u = new URL(`${"postgresql"}://${host}/${db}?sslmode=require&sslaccept=strict`);
  u.username = user; u.password = password;
  return u.toString();
};
const strong = () => { for (;;) { const s = randomBytes(32).toString("base64url"); if (!/(changeme|cambiar|secret|password|prueba|test|example|xxxx)/i.test(s)) return s; } };

function labEnv(): Record<string, string> {
  return {
    VERCEL: "1", VERCEL_ENV: "preview", PET_ENABLED: "1",
    DATABASE_URL: pgUrl("pet_lab_app", strong(), HOST, "smartnfc_pet_lab"),
    PET_DB_EXPECTED_HOST: HOST, PET_DB_EXPECTED_NAME: "smartnfc_pet_lab", PET_DB_MARKER: `smartnfc-pet-lab-${randomBytes(8).toString("hex")}`,
    NEXTAUTH_SECRET: strong(), PET_ACTIVATION_PEPPER: strong(), IP_HASH_SECRET: strong(),
    NEXTAUTH_URL: ORIGIN, NEXT_PUBLIC_APP_URL: ORIGIN, PET_LAB_TAG_ORIGIN: ORIGIN, PET_LAB_SIGNUP: "1",
    EMAIL_DELIVERY: "preview-outbox", PET_PHOTO_STORE: "db", PET_PHOTO_QUOTA_MB: "20",
  };
}

const SCOPED = /^(VERCEL|PET_|EMAIL_|NEXTAUTH_|NEXT_PUBLIC_APP_URL$|IP_HASH_SECRET$|DATABASE_URL$|DIRECT_URL$|RESEND_|BLOB_)/;
async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.entries(process.env).filter(([k]) => SCOPED.test(k)));
  const clear = () => { for (const k of Object.keys(process.env)) if (SCOPED.test(k)) delete process.env[k]; };
  clear(); Object.assign(process.env, env);
  try { return await fn(); } finally { clear(); Object.assign(process.env, saved); }
}

type Token = { id: string; companyId: string; role: string; loginId: string };
const tutorA: Token = { id: "tutor-a", companyId: "co-a", role: "COMPANY_OWNER", loginId: "login-a" };
const superadmin: Token = { id: "sa", companyId: "co-sa", role: "SUPERADMIN", loginId: "login-sa" };
async function call(path: string, init: { method?: string; headers?: Record<string, string>; token?: Token; origin?: string } = {}) {
  const base = init.origin ?? ORIGIN, headers = new Headers(init.headers);
  if (init.token) {
    const cookie = base.startsWith("https:") ? "__Secure-next-auth.session-token" : "next-auth.session-token";
    headers.set("Cookie", `${cookie}=${await encode({ token: init.token, secret: process.env.NEXTAUTH_SECRET! })}`);
  }
  return proxy(new NextRequest(new URL(path, base), { method: init.method, headers }));
}
const passes = (r: Response) => r.headers.get("x-middleware-next") === "1";
const location = (r: Response) => new URL(r.headers.get("location") ?? "", ORIGIN).pathname;

// Inventario real de app/: cada página y handler queda clasificado; lo no listado aquí se niega por defecto.
const ALLOWED = new Set(["/activar-chapita", "/activar-chapita/condiciones", "/activar-chapita/confirmar", "/activar-chapita/privacidad",
  "/dashboard/configuracion", "/dashboard/mascotas", "/login", "/olvide-mi-contrasena", "/restablecer-contrasena", "/pet/[code]", "/superadmin/mascotas",
  "/superadmin/mascotas/buzon", "/api/auth/[...nextauth]", "/api/pet/photo", "/api/pet/photo/[key]", "/api/pet/scan"]);
const SPECIAL: Record<string, string> = { "/": "redirect", "/dashboard": "dashboard", "/superadmin": "redirect" };
const SAMPLE: Record<string, string> = { "[code]": CODE, "[key]": KEY, "[...nextauth]": "session" };
function inventory() {
  return (readdirSync("app", { recursive: true }) as string[]).map(f => f.replace(/\\/g, "/"))
    .filter(f => /(^|\/)(page\.tsx|route\.ts)$/.test(f))
    .map(f => "/" + f.replace(/(^|\/)(page\.tsx|route\.ts)$/, "")).map(p => p.replace(/\/$/, "") || "/");
}

test("modo de la guarda: solo el Preview Pet validado activa la lista; lo contradictorio falla cerrado", () => {
  const lab = labEnv();
  assert.equal(petLabGuardMode({}), "off");
  assert.equal(petLabGuardMode({ VERCEL: "1", VERCEL_ENV: "production" }), "off", "producción comercial sin señales Pet");
  assert.equal(petLabGuardMode({ VERCEL: "1", VERCEL_ENV: "preview", PET_ENABLED: "0" }), "off", "Preview comercial");
  const local = { ...lab }; delete local.VERCEL; delete local.VERCEL_ENV;
  assert.equal(petLabGuardMode(local), "off", "fuera de Vercel no interviene (laboratorio local)");
  assert.equal(petLabGuardMode(lab), "lab");
  const variants: [string, Record<string, string | undefined>][] = [
    ["producción", { VERCEL_ENV: "production" }], ["desarrollo de Vercel", { VERCEL_ENV: "development" }],
    ["sin marcador", { PET_DB_MARKER: undefined }], ["sin secreto", { NEXTAUTH_SECRET: undefined }],
    ["Resend", { RESEND_API_KEY: strong() }], ["Blob", { BLOB_READ_WRITE_TOKEN: strong() }],
    ["DIRECT_URL", { DIRECT_URL: pgUrl("pet_lab_owner", strong(), HOST.replace("-pooler.", "."), "smartnfc_pet_lab") }],
    ["otra base", { DATABASE_URL: pgUrl("pet_lab_app", strong(), "ep-otra-000000-pooler.c-0.us-east-1.aws.neon.tech", "smartnfc_pet_lab") }],
    ["origen comercial", { NEXTAUTH_URL: "https://www.smartnfc.cl" }], ["correo real", { EMAIL_DELIVERY: undefined }],
    ["fotos fuera de la base", { PET_PHOTO_STORE: undefined }], ["Pet apagado con señales", { PET_ENABLED: "0" }],
  ];
  for (const [name, change] of variants) {
    const env: Record<string, string | undefined> = { ...lab, ...change };
    for (const k of Object.keys(change)) if (change[k] === undefined) delete env[k];
    assert.equal(petLabGuardMode(env), "deny", name);
  }
  assert.equal(petLabGuardMode({ VERCEL_ENV: "preview", PET_LAB_TAG_ORIGIN: ORIGIN }), "deny", "señal aislada");
});

test("lista explícita: el inventario completo de app/ queda clasificado y lo demás se niega", () => {
  const routes = inventory();
  assert.ok(routes.length > 90, `inventario incompleto (${routes.length})`);
  for (const route of routes) {
    const path = route.split("/").map(s => SAMPLE[s] ?? (s.startsWith("[") ? "demo-1" : s)).join("/") || "/";
    const kind = petLabRoute(path, new URLSearchParams()).kind;
    assert.equal(kind, SPECIAL[route] ?? (ALLOWED.has(route) ? "allow" : "deny"), route);
  }
  for (const route of ALLOWED) assert.ok(routes.includes(route), `ruta permitida inexistente: ${route}`);
});

test("rutas dinámicas, variantes y optimizador de imágenes", () => {
  const kind = (p: string, q = "") => petLabRoute(p, new URLSearchParams(q)).kind;
  for (const p of [`/pet/${CODE}`, `/pet/${CODE}/`, "/api/auth/csrf", "/api/auth/callback/credentials", "/api/auth/_log", `/api/pet/photo/${KEY}`,
    "/images/pet/luna.webp", "/brand/smartnfc-icon.png", "/brand/smartnfc-logo-nav.png", "/icon.png"]) assert.equal(kind(p), "allow", p);
  for (const p of [`/PET/${CODE}`, `/pet/${CODE}/extra`, "/pet/ABC", "/pet/%2E%2E", `//pet/${CODE}`, "/api/auth/callback/google",
    "/api/auth/signin/google", "/api/pet/photo/../x", `/api/pet/photo/${KEY.replace(".webp", ".png")}`, "/api/pet/photo/%2E%2E%2Fx",
    "/api/pet", "/images/pet/../personas/x.webp", "/images/personas/x.png", "/brand/smartnfc-logo-horizontal.png", "/sitemap.xml",
    "/opengraph-image.png", "/favicon.ico", "/.well-known/x", "/demo/pet", "/privacidad", "/activar-cuenta", "/dashboard/configuracion/perfiles"])
    assert.equal(kind(p), "deny", p);
  assert.equal(kind("/_next/image", "url=/images/pet/luna.webp&w=64&q=75"), "allow");
  for (const url of ["/images/personas/x.png", "/images/pet/../personas/x.webp", "//evil.example/x.webp", "https://evil.example/x.webp",
    `/api/pet/photo/${KEY}`, ""]) assert.equal(kind("/_next/image", `url=${encodeURIComponent(url)}`), "deny", url);
  assert.equal(kind("/robots.txt"), "robots");
});

test("proxy en modo laboratorio: comercial bloqueado, Pet permitido, sesión y redirecciones", async () => {
  await withEnv(labEnv(), async () => {
    const blocked: [string, Record<string, string>?, string?][] = [
      ["/personas"], ["/empresas"], ["/local"], ["/c/demo-1"], ["/club/demo-1"], ["/l/demo-1"], ["/s/demo-1"], ["/blog/demo-1"],
      ["/p/demo-1"], ["/q/demo-1"], ["/t/demo-1"], ["/demo/uv-2"], ["/activar-cuenta"], ["/sitemap.xml"],
      ["/api/track", { "content-type": "application/json" }, "POST"], ["/api/public/leads", {}, "POST"], ["/api/public/events", {}, "POST"],
      ["/api/cron/local-reports", { authorization: "Bearer x" }], ["/api/blob/upload", { origin: ORIGIN }, "POST"],
      ["/api/soluciones/campaign-image"], ["/api/superadmin/cards/demo-1/qr"], ["/api/local/points/demo-1/qr"], ["/api/metrics/details"],
      ["/c/demo-1?_rsc=1", { rsc: "1", "sec-fetch-dest": "empty" }], ["/personas", { "next-action": "abc" }, "POST"],
      ["/_next/image?url=%2Fimages%2Fpersonas%2Fx.png&w=64&q=75"],
    ];
    for (const [path, headers, method] of blocked) {
      const r = await call(path, { headers, method });
      assert.equal(r.status, 404, path);
      assert.equal(r.headers.get("x-robots-tag"), PET_LAB_NOINDEX, path);
      assert.match(r.headers.get("cache-control") ?? "", /no-store/, path);
    }
    for (const [path, init] of [
      ["/dashboard/local", { token: tutorA }], ["/dashboard/mi-tarjeta", { token: tutorA }], ["/superadmin/empresas", { token: superadmin }],
      ["/superadmin/locales", { token: superadmin }], ["/superadmin/soluciones/demo-1", { token: superadmin }],
    ] as const) assert.equal((await call(path, init)).status, 404, `${path} con sesión`);

    for (const [path, headers, method] of [
      [`/pet/${CODE}?s=nfc`], ["/activar-chapita?c=x"], ["/activar-chapita/confirmar?token=x"], ["/login?error=sessionChanged"],
      ["/olvide-mi-contrasena"], ["/api/auth/csrf"], ["/api/auth/providers"], ["/api/auth/callback/credentials", {}, "POST"],
      ["/api/pet/scan", { "sec-fetch-dest": "empty" }, "POST"], [`/api/pet/photo/${KEY}`], ["/images/pet/luna.webp"],
      ["/_next/image?url=%2Fimages%2Fpet%2Fluna.webp&w=64&q=75"], ["/dashboard/mascotas"], ["/superadmin/mascotas/buzon"],
    ] as [string, Record<string, string>?, string?][]) {
      const r = await call(path, { headers, method });
      assert.ok(passes(r), `${path} debe continuar (${r.status})`);
      assert.equal(r.headers.get("x-robots-tag"), PET_LAB_NOINDEX, path);
    }

    // Sin sesión: /dashboard lleva al acceso; las páginas Pet continúan y aplican su propia autorización.
    for (const [path, to, token] of [["/dashboard", "/login"], ["/", "/login"], ["/superadmin", "/superadmin/mascotas"],
      ["/dashboard", "/dashboard/mascotas", tutorA], ["/dashboard?_panel=x", "/dashboard/mascotas", tutorA], ["/dashboard", "/superadmin/mascotas", superadmin]] as const) {
      const r = await call(path, { token });
      assert.equal(r.status, 307, path);
      assert.equal(location(r), to, `${path} → ${to}`);
      assert.equal(r.headers.get("x-robots-tag"), PET_LAB_NOINDEX);
    }
    // La guarda de sesión del panel sigue aplicando sobre las rutas Pet permitidas.
    const action = await call("/dashboard/mascotas", { method: "POST", headers: { "next-action": "abc" } });
    assert.equal(action.status, 409, "acción sin sesión vinculada");
    assert.equal(action.headers.get("x-robots-tag"), PET_LAB_NOINDEX);
    const boot = await call("/dashboard/mascotas", { token: tutorA });
    assert.match(boot.headers.get("content-type") ?? "", /text\/html/, "arranque de pestaña del panel con sesión");
    assert.equal((await call("/api/panel-session")).status, 409);

    const robots = await call("/robots.txt");
    assert.equal(await robots.text(), PET_LAB_ROBOTS);
    assert.equal(robots.headers.get("x-robots-tag"), PET_LAB_NOINDEX);
  });
});

test("proxy con configuración contradictoria: 404 a todo, incluso a Pet", async () => {
  await withEnv({ ...labEnv(), VERCEL_ENV: "production" }, async () => {
    for (const path of [`/pet/${CODE}`, "/login", "/api/auth/csrf", "/dashboard/mascotas", "/", "/personas", "/images/pet/luna.webp"]) {
      const r = await call(path);
      assert.equal(r.status, 404, path);
      assert.equal(r.headers.get("x-robots-tag"), PET_LAB_NOINDEX);
    }
    assert.equal(await (await call("/robots.txt")).text(), PET_LAB_ROBOTS);
  });
});

test("SmartNFC normal: matcher ampliado sin efectos fuera de las rutas del panel", async () => {
  assert.deepEqual(config.matcher, ["/((?!_next/static/).*)"]);
  await withEnv({ VERCEL: "1", VERCEL_ENV: "production", NEXTAUTH_SECRET: strong(), NEXTAUTH_URL: "http://localhost:3000" }, async () => {
    const origin = "http://localhost:3000";
    // Antes estas rutas no pasaban por el proxy: deben continuar intactas, aun como fetch (sec-fetch-dest: empty).
    for (const path of ["/", "/personas", "/c/demo-1?_rsc=1", "/api/track", "/api/public/leads", "/api/local/events/view", "/api/pet/scan",
      "/robots.txt", "/images/personas/x.png", "/_next/image?url=%2Fimages%2Fpersonas%2Fx.png&w=64&q=75"]) {
      const r = await call(path, { origin, method: path.startsWith("/api/") ? "POST" : "GET", headers: { "sec-fetch-dest": "empty", rsc: "1" } });
      assert.ok(passes(r), `${path} debe continuar (${r.status})`);
      assert.equal(r.headers.get("x-robots-tag"), null, path);
    }
    // Las rutas del matcher anterior conservan la vinculación de sesión del panel.
    for (const path of ["/api/panel-session", "/api/local/points/demo-1/qr", "/api/superadmin/cards/demo-1/qr", "/api/physical-designs/demo-1/pdf",
      "/api/local/broadcast-exports/demo-1", "/api/metrics/details", "/api/leads/export", "/api/local/brand-upload"])
      assert.equal((await call(path, { origin, headers: { "sec-fetch-dest": "empty" } })).status, 409, path);
    const boot = await call("/dashboard", { origin, token: tutorA });
    assert.match(boot.headers.get("content-type") ?? "", /text\/html/, "arranque de pestaña del panel");
    assert.ok(passes(await call("/dashboard/local", { origin })), "panel sin sesión: continúa y decide la página");
  });
});
