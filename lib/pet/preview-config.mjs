// Configuración del Preview de laboratorio SmartNFC Pet (etapa 9.2). JavaScript sin dependencias: lo usan el
// verificador previo al despliegue (prebuild, sin tsx) y el código de la aplicación. Falla cerrado ante cualquier duda
// y nunca incluye valores de variables en sus mensajes (solo nombres).

export const PET_COMMERCIAL_ORIGIN = "https://www.smartnfc.cl";
export const PET_PREVIEW_DB_NAME = "smartnfc_pet_lab";
export const PET_PREVIEW_RUNTIME_ROLE = "pet_lab_app";
export const PET_PREVIEW_OWNER_ROLE = "pet_lab_owner";
export const NTAG213_USER_BYTES = 144;
// Marcador de identidad declarado por la propia base (solo lectura). Fuentes:
// - comentario persistente de la base (COMMENT ON DATABASE): solo su dueño puede fijarlo. Única fuente válida en Neon.
// - parámetro smartnfc.pet_env (ALTER DATABASE … SET, requiere superusuario): solo en el laboratorio local. Un cliente
//   puede fijar ese parámetro en su propia sesión, por eso nunca sustituye al comentario en Neon.
export const PET_MARKER_SQL = "SELECT current_database() AS db, nullif(current_setting('smartnfc.pet_env', true), '') AS setting, shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') AS comment";

/** Marcador efectivo según el host: en Neon solo el comentario; en local, el parámetro o, en su defecto, el comentario.
 * @param {{ setting?: string | null, comment?: string | null } | undefined} row @param {string | undefined} host */
export function petMarkerFrom(row, host) {
  if (!row) return null;
  return /.neon.tech$/i.test(String(host ?? "")) ? (row.comment ?? null) : (row.setting ?? row.comment ?? null);
}
const MARKER_RE = /^smartnfc-pet-[a-z0-9-]{8,64}$/;

/** Hosts comerciales: nunca son origen de laboratorio. */
const isCommercialHost = (h) => h === "smartnfc.cl" || h.endsWith(".smartnfc.cl");

/**
 * Origen de laboratorio para chapitas LAB: https, solo origen (sin ruta, consulta ni credenciales), dominio de
 * Vercel (*.vercel.app) y nunca un dominio comercial. Si se indica `authorized`, debe coincidir exactamente.
 * @param {string | undefined} raw
 * @param {string | undefined} [authorized]
 * @returns {{ ok: true, origin: string } | { ok: false, reason: string }}
 */
export function checkLabOrigin(raw, authorized) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { return { ok: false, reason: "origen LAB inválido" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "el origen LAB debe usar https" };
  if (u.username || u.password || u.port || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return { ok: false, reason: "el origen LAB debe ser solo esquema y dominio" };
  const host = u.hostname.toLowerCase();
  if (isCommercialHost(host)) return { ok: false, reason: "el origen LAB no puede ser un dominio comercial" };
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(host)) return { ok: false, reason: "el origen LAB debe ser un dominio *.vercel.app del proyecto de laboratorio" };
  if (authorized !== undefined) {
    const a = checkLabOriginShape(authorized);
    if (!a || a !== u.origin) return { ok: false, reason: "el origen LAB no coincide con el origen autorizado del Preview" };
  }
  return { ok: true, origin: u.origin };
}
const checkLabOriginShape = (raw) => { try { const u = new URL(String(raw ?? "").trim()); return u.protocol === "https:" ? u.origin : null; } catch { return null; } };

/**
 * Bytes que ocupa en la memoria de usuario de un NTAG213 el mensaje NDEF con un registro URI (TLV incluido).
 * @param {string} url
 */
export function ndefUriTlvBytes(url) {
  const prefixes = ["https://www.", "http://www.", "https://", "http://"]; // códigos URI 0x02, 0x01, 0x04, 0x03
  const p = prefixes.find(x => url.startsWith(x));
  const payload = 1 + new TextEncoder().encode(p ? url.slice(p.length) : url).length;
  const record = 1 + 1 + (payload > 255 ? 4 : 1) + 1 + payload; // cabecera, largo de tipo, largo de carga, tipo "U", carga
  const tlvLen = record > 254 ? 3 : 1;
  return 1 + tlvLen + record + 1; // etiqueta 0x03, largo, mensaje, terminador 0xFE
}

/**
 * Verificación estática de la URL de base contra la identidad esperada (equivalente a db-guard.checkPetDatabaseUrl).
 * @returns {{ ok: true, user: string } | { ok: false, reason: string }}
 */
export function checkPreviewDbUrl(raw, exp, label = "DATABASE_URL") {
  let u;
  try { u = new URL(String(raw ?? "")); } catch { return { ok: false, reason: `${label} inválida o ausente` }; }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") return { ok: false, reason: `${label}: protocolo no PostgreSQL` };
  for (const k of u.searchParams.keys()) if (["host", "hostaddr", "dbname", "service", "options"].includes(k.toLowerCase())) return { ok: false, reason: `${label}: parámetro no permitido (${k})` };
  const host = u.hostname.toLowerCase();
  if (!exp.hosts.includes(host)) return { ok: false, reason: `${label}: host distinto del esperado` };
  if (decodeURIComponent(u.pathname.replace(/^\//, "")) !== exp.database) return { ok: false, reason: `${label}: base distinta de la esperada` };
  return { ok: true, user: decodeURIComponent(u.username) };
}

const REQUIRED_SECRETS = ["NEXTAUTH_SECRET", "PET_ACTIVATION_PEPPER", "IP_HASH_SECRET"];
const FILE_ALLOWED = new Set(["VERCEL_ENV", "DATABASE_URL", "DIRECT_URL", "PET_ENABLED", "PET_DB_EXPECTED_HOST", "PET_DB_EXPECTED_NAME", "PET_DB_MARKER",
  ...REQUIRED_SECRETS, "NEXTAUTH_URL", "NEXT_PUBLIC_APP_URL", "PET_LAB_SIGNUP", "EMAIL_DELIVERY", "EMAIL_FROM", "PET_PHOTO_STORE", "PET_PHOTO_QUOTA_MB", "PET_LAB_TAG_ORIGIN"]);
const FORBIDDEN_EXACT = ["PET_CONTACT_LINKS", "PET_TRUST_PROXY_HEADERS", "PET_PHOTO_DIR", "EMAIL_LAB_OUTBOX_FILE", "PET_SEED_DATABASE_URL",
  "POSTGRES_URL", "POSTGRES_PRISMA_URL", "POSTGRES_URL_NON_POOLING", "POSTGRES_URL_NO_SSL", "DATABASE_URL_UNPOOLED", "PGHOST", "PGHOST_UNPOOLED", "PGUSER", "PGPASSWORD", "PGDATABASE"];
const FORBIDDEN_PREFIX = ["RESEND_", "BLOB_", "NEON_", "POSTGRES_"];
// Credenciales de proveedores u otros servicios (nombres típicos). Las variables de sistema VERCEL_* se ignoran.
const CREDENTIAL_RE = /(API_KEY|SECRET_KEY|ACCESS_KEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|WEBHOOK_SECRET|CLIENT_SECRET|_PASSWORD)$/;
const WEAK_SECRET_RE = /(changeme|cambiar|secret|password|prueba|test|example|xxxx)/i;

/**
 * Verificación estática de la configuración del Preview Pet. No imprime valores.
 * - mode "file": archivo de variables que se cargará en el proyecto Vercel (lista blanca estricta).
 * - mode "build": entorno del build en Vercel (lista negra; las variables de sistema existen).
 * - migrate: además exige DIRECT_URL con el rol propietario (solo para migrar desde el equipo local).
 * @param {Record<string, string | undefined>} env
 * @param {{ mode: "file" | "build" | "runtime", migrate?: boolean }} opts (runtime: guarda de rutas; solo comprobaciones generales)
 * @returns {{ ok: boolean, failures: string[] }}
 */
export function verifyPreviewConfig(env, opts) {
  const f = [];
  const has = (k) => env[k] !== undefined && env[k] !== "";
  const target = opts.mode === "file" ? (env.VERCEL_ENV ?? "preview") : env.VERCEL_ENV;
  if (target !== "preview") f.push("entorno no autorizado: solo VERCEL_ENV=preview");
  if (env.PET_ENABLED !== "1") f.push("PET_ENABLED debe ser 1");

  // Variables no autorizadas o prohibidas.
  for (const k of Object.keys(env)) {
    if (!has(k)) continue;
    if (FORBIDDEN_EXACT.includes(k) || FORBIDDEN_PREFIX.some(p => k.startsWith(p))) f.push(`variable prohibida: ${k}`);
    else if (opts.mode === "file" && !FILE_ALLOWED.has(k)) f.push(`variable no autorizada: ${k}`);
    else if (opts.mode === "build" && !k.startsWith("VERCEL_") && !FILE_ALLOWED.has(k) && CREDENTIAL_RE.test(k)) f.push(`posible credencial no autorizada: ${k}`);
  }
  if (opts.mode === "build" && has("DIRECT_URL")) f.push("DIRECT_URL no debe cargarse en Vercel (solo para migrar desde el equipo local)");
  if (opts.migrate && !has("DIRECT_URL")) f.push("DIRECT_URL requerida para migrar");

  // Identidad de la base.
  const host = env.PET_DB_EXPECTED_HOST?.trim().toLowerCase() ?? "";
  if (env.PET_DB_EXPECTED_NAME !== PET_PREVIEW_DB_NAME) f.push(`PET_DB_EXPECTED_NAME debe ser ${PET_PREVIEW_DB_NAME}`);
  if (!MARKER_RE.test(env.PET_DB_MARKER ?? "")) f.push("PET_DB_MARKER ausente o con formato inválido");
  if (!/\.neon\.tech$/.test(host) || !/-pooler\./.test(host)) f.push("PET_DB_EXPECTED_HOST debe ser el host pooled de Neon (…-pooler….neon.tech)");
  const db = checkPreviewDbUrl(env.DATABASE_URL, { hosts: [host], database: PET_PREVIEW_DB_NAME });
  if (!db.ok) f.push(db.reason);
  else if (db.user !== PET_PREVIEW_RUNTIME_ROLE) f.push(`DATABASE_URL debe usar el rol ${PET_PREVIEW_RUNTIME_ROLE}`);
  if (has("DIRECT_URL")) {
    const d = checkPreviewDbUrl(env.DIRECT_URL, { hosts: [host.replace("-pooler.", ".")], database: PET_PREVIEW_DB_NAME }, "DIRECT_URL");
    if (!d.ok) f.push(d.reason);
    else if (d.user !== PET_PREVIEW_OWNER_ROLE) f.push(`DIRECT_URL debe usar el rol ${PET_PREVIEW_OWNER_ROLE}`);
  }

  // Secretos propios: presentes, largos y distintos entre sí.
  const secrets = REQUIRED_SECRETS.map(k => [k, env[k] ?? ""]);
  for (const [k, v] of secrets) {
    if (!v) f.push(`secreto ausente: ${k}`);
    else if (v.length < 32 || new Set(v).size < 12 || WEAK_SECRET_RE.test(v)) f.push(`secreto débil: ${k}`);
  }
  if (new Set(secrets.map(([, v]) => v).filter(Boolean)).size !== secrets.filter(([, v]) => v).length) f.push("los secretos deben ser distintos entre sí");

  // Orígenes: todos el mismo dominio de laboratorio; nunca el comercial.
  const lab = checkLabOrigin(env.PET_LAB_TAG_ORIGIN, env.NEXT_PUBLIC_APP_URL);
  if (!lab.ok) f.push(`PET_LAB_TAG_ORIGIN: ${lab.reason}`);
  for (const k of ["NEXTAUTH_URL", "NEXT_PUBLIC_APP_URL"]) {
    const o = checkLabOrigin(env[k]);
    if (!o.ok) f.push(`${k}: ${o.reason}`);
    else if (lab.ok && o.origin !== lab.origin) f.push(`${k} debe coincidir con PET_LAB_TAG_ORIGIN`);
  }

  // Funciones del laboratorio.
  if (env.EMAIL_DELIVERY !== "preview-outbox") f.push("EMAIL_DELIVERY debe ser preview-outbox (correo simulado)");
  if (env.PET_PHOTO_STORE !== "db") f.push("PET_PHOTO_STORE debe ser db");
  if (env.PET_LAB_SIGNUP !== "1") f.push("PET_LAB_SIGNUP debe ser 1 (registro de tutores ficticios)");
  if (has("PET_PHOTO_QUOTA_MB") && !(/^\d+$/.test(env.PET_PHOTO_QUOTA_MB) && +env.PET_PHOTO_QUOTA_MB >= 1 && +env.PET_PHOTO_QUOTA_MB <= 400)) f.push("PET_PHOTO_QUOTA_MB debe estar entre 1 y 400");
  return { ok: f.length === 0, failures: f };
}

/**
 * Lector mínimo de archivos KEY=VALUE (sin interpolación). Ignora comentarios y líneas vacías.
 * @param {string} text
 */
export function parseEnvFile(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}
