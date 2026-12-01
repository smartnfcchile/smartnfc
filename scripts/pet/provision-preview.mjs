// Aprovisionamiento de la base del Preview de laboratorio SmartNFC Pet (etapa 9.3). Nunca imprime contraseñas,
// cadenas de conexión ni secretos: solo nombres, hosts e identificadores no sensibles.
//   inspect  --owner-url <archivo> --expect-host <host directo>        Solo lectura: identidad y estado de la base.
//   plan     --owner-url … --expect-host … --origin <https://….vercel.app>   Muestra el SQL previsto (sin contraseñas).
//   apply    --owner-url … --expect-host … --origin … --out <dir> --confirm smartnfc_pet_lab
//            Crea pet_lab_app (privilegios mínimos), fija el marcador (comentario de la base) y escribe los archivos de
//            variables. Las credenciales quedan en disco (*.pending, fsync y relectura) ANTES del commit; tras él se renombran.
//   recover  --out <dir>   Si apply terminó con estado incierto o sin renombrar: según la base real, completa (identidad
//            en vivo con las credenciales pendientes) o descarta (base sin cambios). Nunca regenera credenciales.
//   finalize --vars <dir>/pet-preview-migrate.vars   Tras migrar: quita a pet_lab_app el acceso al historial.
//   verify   --vars <dir>/pet-preview-migrate.vars   Solo lectura: identidad en vivo, historial, permisos.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PET_PREVIEW_DB_NAME, PET_PREVIEW_OWNER_ROLE, PET_PREVIEW_RUNTIME_ROLE, checkLabOrigin, parseEnvFile, verifyPreviewConfig } from "../../lib/pet/preview-config.mjs";
import { verifyEnvFile, verifyLiveIdentity } from "./verify-preview-env.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NEON_DIRECT_HOST = /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/;
const OWNER_PARAMS = new Set(["sslmode", "channel_binding", "connect_timeout", "sslaccept"]);
export const PHOTO_QUOTA_MB = "20";

/** Valida la cadena del propietario sin exponerla. Devuelve la URL normalizada (TLS obligatorio y certificado verificado). */
export function checkOwnerUrl(raw, expectHost, names = { owner: PET_PREVIEW_OWNER_ROLE, database: PET_PREVIEW_DB_NAME }) {
  const failures = [];
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { return { ok: false, failures: ["cadena del propietario inválida"] }; }
  if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") failures.push("protocolo no PostgreSQL");
  if (decodeURIComponent(u.username) !== names.owner) failures.push(`el rol debe ser ${names.owner}`);
  if (!u.password) failures.push("falta la contraseña del propietario");
  const host = u.hostname.toLowerCase();
  if (host !== String(expectHost ?? "").toLowerCase()) failures.push("host distinto del esperado");
  if (!NEON_DIRECT_HOST.test(host) || host.includes("-pooler")) failures.push("se requiere el host directo de Neon (sin pooler)");
  if (u.port && u.port !== "5432") failures.push("puerto inesperado");
  if (decodeURIComponent(u.pathname.slice(1)) !== names.database) failures.push(`la base debe ser ${names.database}`);
  for (const [k, v] of u.searchParams) {
    if (!OWNER_PARAMS.has(k)) failures.push(`parámetro no permitido (${k})`);
    if (k === "sslmode" && !["require", "verify-full"].includes(v)) failures.push("sslmode debe exigir TLS");
    if (k === "sslaccept" && v !== "strict") failures.push("sslaccept debe ser strict (certificado verificado)");
  }
  if (!u.searchParams.has("sslmode")) failures.push("falta sslmode=require");
  if (failures.length) return { ok: false, failures };
  const url = pgUrl(names.owner, decodeURIComponent(u.password), host, names.database);
  return { ok: true, failures, url, host };
}

/** URL de conexión con TLS obligatorio y certificado verificado; usuario y contraseña se codifican con la API URL. */
export function pgUrl(user, password, host, database) {
  // sslaccept=strict: Prisma valida el certificado y el nombre del servidor (por defecto los aceptaría sin validar).
  const u = new URL(`postgresql://${host}/${database}?sslmode=require&sslaccept=strict`);
  u.username = user; u.password = password;
  return u.toString();
}

/** ep-x.region.aws.neon.tech → ep-x-pooler.region.aws.neon.tech */
export const pooledHost = (direct) => direct.replace(/^(ep-[a-z0-9-]+?)\./, "$1-pooler.");

/** Verificador SCRAM-SHA-256: la contraseña en claro nunca viaja al servidor ni a sus registros. */
export function scramVerifier(password, salt = randomBytes(16), iterations = 4096) {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const clientKey = createHmac("sha256", salted).update("Client Key").digest();
  const stored = createHash("sha256").update(clientKey).digest();
  const server = createHmac("sha256", salted).update("Server Key").digest();
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored.toString("base64")}:${server.toString("base64")}`;
}

const q = (id) => `"${id.replace(/"/g, '""')}"`;
const lit = (s) => `'${s.replace(/'/g, "''")}'`;

/** SQL de aprovisionamiento. Con verifier null, la contraseña aparece redactada (para mostrar el plan). */
// Contraseña del rol: `verifier` (SCRAM calculado localmente; PostgreSQL local) o `plaintext` (solo Neon: su plano de
// control exige la contraseña original y la convierte a SCRAM). Sin ninguna, el plan se muestra redactado.
/** @param {{ owner?: string, app?: string, database?: string, marker: string, verifier?: string | null, plaintext?: string }} opts */
export function buildPlan({ owner = PET_PREVIEW_OWNER_ROLE, app = PET_PREVIEW_RUNTIME_ROLE, database = PET_PREVIEW_DB_NAME, marker, verifier, plaintext }) {
  if (verifier && plaintext) throw new Error("buildPlan: usar verifier o plaintext, no ambos");
  const pw = verifier ? lit(verifier) : plaintext ? lit(plaintext) : "'<contraseña redactada>'";
  return [
    `CREATE ROLE ${q(app)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT PASSWORD ${pw}`,
    `REVOKE ALL ON DATABASE ${q(database)} FROM PUBLIC`,
    `GRANT CONNECT ON DATABASE ${q(database)} TO ${q(app)}`,
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC`,
    `GRANT USAGE ON SCHEMA public TO ${q(app)}`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${q(owner)} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${q(app)}`,
    `ALTER DEFAULT PRIVILEGES FOR ROLE ${q(owner)} IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${q(app)}`,
    // Marcador: comentario de la base (solo su dueño puede fijarlo; en Neon no hay superusuario para ALTER DATABASE SET).
    `COMMENT ON DATABASE ${q(database)} IS ${lit(marker)}`,
  ];
}

const toPlain = (v) => (typeof v === "bigint" ? Number(v) : v);

/** Estado de la base vista por el propietario. Solo lectura. */
export async function inspectDatabase(client, { app = PET_PREVIEW_RUNTIME_ROLE } = {}) {
  const [r] = await client.$queryRawUnsafe(`SELECT current_database() AS db, current_user AS "user",
      (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS "dbOwner",
      current_setting('server_version_num')::int / 10000 AS "pgMajor",
      (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS "isSuper",
      (SELECT rolcreaterole FROM pg_roles WHERE rolname = current_user) AS "canCreateRole",
      (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') AS "publicTables",
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS "appRoleExists",
      coalesce(nullif(current_setting('smartnfc.pet_env', true), ''), shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database'), '') AS marker,
      coalesce(current_setting('neon.endpoint_id', true), '') AS "neonEndpoint",
      coalesce(current_setting('neon.timeline_id', true), '') AS "neonTimeline"`, app);
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toPlain(v)]));
}

/** Condiciones para aprovisionar: base exacta, propietario exacto, vacía, sin rol de aplicación ni marcador. */
export function provisionBlockers(s, { owner = PET_PREVIEW_OWNER_ROLE, database = PET_PREVIEW_DB_NAME } = {}) {
  const b = [];
  if (s.db !== database) b.push("la base conectada no es la esperada");
  if (s.user !== owner) b.push("el rol conectado no es el propietario esperado");
  if (s.dbOwner !== owner) b.push("la base no pertenece al propietario esperado");
  if (s.isSuper) b.push("el rol conectado es superusuario (no corresponde a Neon)");
  if (!s.canCreateRole) b.push("el propietario no puede crear roles");
  if (s.publicTables !== 0) b.push("la base no está vacía");
  if (s.appRoleExists) b.push("el rol de aplicación ya existe");
  if (s.marker) b.push("la base ya tiene marcador de identidad");
  return b;
}

/** Aplica el plan en una única transacción, revalidando la identidad dentro de ella. */
// Solo esta transacción administrativa: abrirla en Neon puede superar los 2 s por defecto de Prisma (picos medidos de
// ~2 s con ~300 ms por ida y vuelta). Los tiempos globales de Prisma no cambian.
export const PROVISION_TX_OPTIONS = Object.freeze({ maxWait: 15_000, timeout: 60_000 });

export async function applyPlan(client, statements, expect, { redact = /** @type {string[]} */ ([]) } = {}) {
  let phase = "apertura de la transacción";
  try {
    await client.$transaction(async (tx) => {
      phase = "validación de identidad";
      const blockers = provisionBlockers(await inspectDatabase(tx, expect), expect);
      if (blockers.length) throw new Error(`aprovisionamiento rechazado: ${blockers.join("; ")}`);
      for (const [i, s] of statements.entries()) {
        phase = `sentencia ${i + 1} (${statementKind(s)})`;
        try { await tx.$executeRawUnsafe(s); }
        catch (e) { throw new Error(`sentencia ${i + 1} (${statementKind(s)}) falló: ${pgErrorSummary(e, redact)}`); }
      }
      phase = "confirmación de la transacción";
    }, { ...PROVISION_TX_OPTIONS });
  } catch (e) {
    if (e instanceof Error && /^(aprovisionamiento rechazado|sentencia \d+ )/.test(e.message)) throw e;
    throw new Error(`fase ${phase}: ${pgErrorSummary(e, redact)}`);
  }
}

/** Tipo de sentencia sin argumentos (nunca incluye contraseñas ni el marcador). */
export const statementKind = (sql) => sql.trim().split(/\s+/).slice(0, 3).filter(w => /^[A-Z]+$/.test(w)).join(" ") || "SQL";

/** Código (Prisma P…, SQLSTATE) y mensaje, sin verificadores SCRAM, marcadores, literales, credenciales ni URL. */
export function pgErrorSummary(e, redact = /** @type {string[]} */ ([])) {
  const err = /** @type {any} */ (e) ?? {};
  const meta = err.meta ?? {}, text = String(err.message ?? "");
  const sqlstate = meta.code ?? /Code: `?([0-9A-Z]{5})/.exec(text)?.[1];
  const prisma = typeof err.code === "string" && /^P\d{4}$/.test(err.code) ? err.code : undefined;
  const code = [prisma, sqlstate && `SQLSTATE ${sqlstate}`].filter(Boolean).join(" · ") || `${err.name ?? err.constructor?.name ?? "Error"} sin código`;
  let rawMsg = String(meta.message ?? /Message: `?([^`\n]+)/.exec(text)?.[1] ?? text.split("\n").map(l => l.trim()).filter(Boolean).pop() ?? "");
  for (const secret of redact) if (secret) rawMsg = rawMsg.split(secret).join("<secreto>");
  const msg = rawMsg
    .replace(/SCRAM-SHA-256\$[^\s'"]+/g, "<verificador>").replace(/postgres(ql)?:\/\/\S+/g, "<url>")
    .replace(/smartnfc-pet-[a-z0-9-]+/gi, "<marcador>").replace(/'[^']*'/g, "'…'").replace(/\s+/g, " ").trim().slice(0, 200);
  return `${code}${msg ? ` · ${msg}` : ""}`;
}

const secret = () => {
  for (;;) { const s = randomBytes(32).toString("base64url"); if (!/(changeme|cambiar|secret|password|prueba|test|example|xxxx)/i.test(s)) return s; }
};

/** Genera marcador, contraseña de aplicación, secretos y las variables del Preview. Valida con el verificador. */
export function generateConfig({ ownerUrl, directHost, origin }) {
  const marker = `smartnfc-pet-lab-${randomBytes(8).toString("hex")}`;
  const appPassword = randomBytes(32).toString("base64url");
  const pooled = pooledHost(directHost);
  const vars = {
    DATABASE_URL: pgUrl(PET_PREVIEW_RUNTIME_ROLE, appPassword, pooled, PET_PREVIEW_DB_NAME),
    PET_ENABLED: "1", PET_DB_EXPECTED_HOST: pooled, PET_DB_EXPECTED_NAME: PET_PREVIEW_DB_NAME, PET_DB_MARKER: marker,
    NEXTAUTH_SECRET: secret(), PET_ACTIVATION_PEPPER: secret(), IP_HASH_SECRET: secret(),
    NEXTAUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin, PET_LAB_TAG_ORIGIN: origin,
    PET_LAB_SIGNUP: "1", EMAIL_DELIVERY: "preview-outbox", PET_PHOTO_STORE: "db", PET_PHOTO_QUOTA_MB: PHOTO_QUOTA_MB,
  };
  const migrateVars = { ...vars, DIRECT_URL: ownerUrl };
  const failures = [...verifyPreviewConfig(vars, { mode: "file" }).failures, ...verifyPreviewConfig(migrateVars, { mode: "file", migrate: true }).failures];
  return { ok: failures.length === 0, failures, marker, appPassword, vars, migrateVars };
}

export const VAR_FILES = ["pet-preview.vars", "pet-preview-migrate.vars"];
const MIGRATE_FILE = VAR_FILES[1];

/** Escritura durable: crea (sin sobrescribir), sincroniza a disco y relee para confirmar el contenido. */
function writeDurable(path, text) {
  const fd = openSync(path, "wx", 0o600);
  try { writeSync(fd, text, null, "utf8"); fsyncSync(fd); } finally { closeSync(fd); }
  if (readFileSync(path, "utf8") !== text) throw new Error("relectura distinta");
}

const rejected = (e) => e instanceof Error && e.message.startsWith("aprovisionamiento rechazado");

/**
 * Aplica el plan con recuperación segura. Orden: archivos *.pending durables → transacción → renombrar.
 * - Fallo al escribir los pendientes: no se toca la base.
 * - Fallo de la transacción: se consulta la base real con una conexión nueva; solo si está sin cambios se borran los
 *   pendientes. Si el rol o el marcador existen (commit confirmado o incierto) se conservan para `recover`.
 * - Fallo al renombrar tras el commit: los pendientes se conservan para `recover`.
 */
export async function provisionApply({ client: db, statements, expect = {}, out, texts, inspectAfter, redact = /** @type {string[]} */ ([]), fsx = { rename: renameSync } }) {
  const paths = VAR_FILES.map(f => join(out, f));
  if (paths.some(p => existsSync(p) || existsSync(`${p}.pending`))) return { ok: false, state: "sin cambios", failures: ["ya existen archivos de variables (finales o pendientes); usar recover o revisarlos"] };
  const written = [];
  try { for (const [i, p] of paths.entries()) { writeDurable(`${p}.pending`, texts[i]); written.push(`${p}.pending`); } }
  catch {
    for (const p of written) rmSync(p, { force: true });
    return { ok: false, state: "sin cambios", failures: ["no se pudieron escribir las credenciales; la base no se modificó"] };
  }
  try { await applyPlan(db, statements, expect, { redact }); }
  catch (e) {
    let st = null;
    try { st = await inspectAfter(); } catch { /* estado desconocido */ }
    const detail = e instanceof Error && /^(aprovisionamiento rechazado|sentencia \d+ |fase )/.test(e.message) ? e.message : `fase desconocida: ${pgErrorSummary(e, redact)}`;
    if (rejected(e) || (st && !st.appRoleExists && !st.marker)) {
      for (const p of written) rmSync(p, { force: true });
      return { ok: false, state: "sin cambios", failures: rejected(e) ? [detail] : ["la transacción falló y se revirtió (nada aplicado)", detail] };
    }
    return { ok: false, state: "incierto", failures: ["la transacción informó un error pero la base no está limpia o no se pudo consultar; credenciales conservadas como *.pending: ejecutar recover", detail] };
  }
  try { for (const p of paths) fsx.rename(`${p}.pending`, p); }
  catch { return { ok: false, state: "confirmado", failures: ["la base quedó aprovisionada pero no se pudieron renombrar los archivos; credenciales conservadas como *.pending: ejecutar recover"] }; }
  return { ok: true, state: "confirmado", failures: [] };
}

/**
 * Recuperación sin regenerar credenciales. Con las credenciales pendientes: si ambas conexiones verifican identidad en
 * vivo (la contraseña de la aplicación entra y el marcador coincide), completa los archivos; si la base está sin rol ni
 * marcador, descarta los pendientes; cualquier otro estado se detiene sin tocar nada.
 */
export async function recoverProvision({ out, live = verifyLiveIdentity, inspectOwner, fsx = { rename: renameSync } }) {
  const paths = VAR_FILES.map(f => join(out, f));
  const pending = paths.filter(p => existsSync(`${p}.pending`)).map(p => `${p}.pending`);
  if (!pending.length) return { ok: false, action: "nada", failures: ["no hay archivos pendientes"] };
  const src = existsSync(`${paths[1]}.pending`) ? `${paths[1]}.pending` : paths[1];
  let env;
  try { env = parseEnvFile(readFileSync(src, "utf8")); } catch { return { ok: false, action: "nada", failures: ["no se pudo leer el archivo de migración"] }; }
  const l = await live(env, ["DATABASE_URL", "DIRECT_URL"]);
  if (l.ok) {
    try { for (const p of pending) fsx.rename(p, p.slice(0, -".pending".length)); }
    catch { return { ok: false, action: "nada", failures: ["no se pudieron renombrar los archivos pendientes"] }; }
    return { ok: true, action: "completado", failures: [] };
  }
  let st = null;
  try { st = await inspectOwner(env.DIRECT_URL); } catch { /* sin acceso */ }
  if (st && !st.appRoleExists && !st.marker) {
    for (const p of pending) rmSync(p, { force: true });
    return { ok: true, action: "descartado", failures: [] };
  }
  return { ok: false, action: "nada", failures: ["estado inconsistente (identidad no verificada y base no limpia): intervención manual; no se modificó nada", ...l.failures] };
}

const serialize = (vars) => `# SmartNFC Pet · Preview de laboratorio. Secretos: no compartir ni versionar.\n${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n")}\n`;
const outsideRepos = (p) => !/smartnfc-pet-lab|super-tarjetasnfc/i.test(resolve(p));

function args(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  return { cmd: argv[0], ownerFile: get("--owner-url"), expectHost: get("--expect-host"), origin: get("--origin"), out: get("--out"), confirm: get("--confirm"), vars: get("--vars") };
}

async function client(url) {
  const { PrismaClient } = await import("@prisma/client");
  return new PrismaClient({ datasources: { db: { url } } });
}

/** Comprobaciones posteriores a la migración. Solo lectura; identidad en vivo sin caché. */
export async function verifyProvisioned(env, { owner = PET_PREVIEW_OWNER_ROLE, app = PET_PREVIEW_RUNTIME_ROLE, migrationsDir = join(REPO, "prisma/migrations"), live = verifyLiveIdentity, connect = client } = {}) {
  const checks = [];
  const add = (name, ok) => checks.push({ name, ok: !!ok });
  const l = await live(env, ["DATABASE_URL", "DIRECT_URL"]);
  add("identidad en vivo de DATABASE_URL y DIRECT_URL (base y marcador)", l.ok);
  if (!l.ok) return { ok: false, checks };
  const expected = readdirSync(migrationsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  const o = await connect(env.DIRECT_URL), a = await connect(env.DATABASE_URL);
  try {
    const rows = await o.$queryRawUnsafe(`SELECT migration_name AS name, finished_at IS NOT NULL AND rolled_back_at IS NULL AS ok FROM "_prisma_migrations" ORDER BY migration_name`);
    add(`historial: ${expected.length} migraciones aprobadas, todas completas`, rows.length === expected.length && rows.every((r, i) => r.ok && r.name === expected[i]));
    const [who] = await a.$queryRawUnsafe(`SELECT current_user AS "user", r.rolsuper, r.rolcreaterole, r.rolcreatedb, r.rolbypassrls, r.rolreplication,
        has_schema_privilege('public', 'CREATE') AS "schemaCreate", has_database_privilege(current_database(), 'CREATE') AS "dbCreate",
        (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = current_database()) AS "dbOwner",
        (SELECT count(*) FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE m.member = r.oid) AS "memberships"
      FROM pg_roles r WHERE r.rolname = current_user`);
    add(`DATABASE_URL usa ${app}`, who.user === app);
    add("rol de aplicación sin superusuario, creación de roles/bases, BYPASSRLS ni replicación", !who.rolsuper && !who.rolcreaterole && !who.rolcreatedb && !who.rolbypassrls && !who.rolreplication);
    add("rol de aplicación sin membresías (no hereda neon_superuser ni otros)", toPlain(who.memberships) === 0);
    add("rol de aplicación no puede crear objetos (esquema ni base)", !who.schemaCreate && !who.dbCreate);
    add("rol de aplicación no es dueño de la base (no puede cambiar el marcador)", who.dbOwner === owner);
    const tables = await a.$queryRawUnsafe(`SELECT tablename AS t, pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = ('public.' || quote_ident(tablename))::regclass)) AS owner,
        has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'SELECT,INSERT,UPDATE,DELETE') AS dml,
        has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'INSERT') OR has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'UPDATE')
          OR has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'DELETE') OR has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'TRUNCATE') AS "anyWrite",
        has_table_privilege(('public.' || quote_ident(tablename))::regclass, 'TRUNCATE,REFERENCES,TRIGGER') AS extra
      FROM pg_tables WHERE schemaname = 'public'`);
    const data = tables.filter(t => t.t !== "_prisma_migrations"), hist = tables.find(t => t.t === "_prisma_migrations");
    add(`todas las tablas pertenecen a ${owner}`, tables.length > 0 && tables.every(t => t.owner === owner));
    add(`rol de aplicación con SELECT/INSERT/UPDATE/DELETE en las ${data.length} tablas de datos, sin TRUNCATE/REFERENCES/TRIGGER`, data.length > 0 && data.every(t => t.dml && !t.extra));
    add("rol de aplicación sin escritura en _prisma_migrations", hist && !hist.anyWrite);
    const [seq] = await a.$queryRawUnsafe(`SELECT count(*) FILTER (WHERE NOT has_sequence_privilege(c.oid, 'USAGE')) AS missing FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'S' AND n.nspname = 'public'`);
    add("secuencias utilizables por el rol de aplicación", toPlain(seq.missing) === 0);
  } catch { add("consultas de verificación completadas", false); }
  finally { await o.$disconnect().catch(() => undefined); await a.$disconnect().catch(() => undefined); }
  return { ok: checks.every(c => c.ok), checks };
}

/** Retira al rol de aplicación todo acceso al historial de migraciones (creado por el propietario al migrar). */
export async function finalizeProvisioned(env, { app = PET_PREVIEW_RUNTIME_ROLE, live = verifyLiveIdentity, connect = client } = {}) {
  const l = await live(env, ["DATABASE_URL", "DIRECT_URL"]);
  if (!l.ok) return l;
  const o = await connect(env.DIRECT_URL);
  try { await o.$executeRawUnsafe(`REVOKE ALL ON TABLE "_prisma_migrations" FROM ${q(app)}`); return { ok: true, failures: [] }; }
  catch { return { ok: false, failures: ["no se pudo retirar el acceso al historial"] }; }
  finally { await o.$disconnect().catch(() => undefined); }
}

async function main(argv) {
  process.env.CHECKPOINT_DISABLE = "1"; // sin telemetría de Prisma
  const a = args(argv);
  const fail = (msgs) => { console.error("[pet-provision] rechazado:"); for (const m of msgs) console.error(`  - ${m}`); return 1; };
  const inspectUrl = async (url) => { const c = await client(url); try { return await inspectDatabase(c); } finally { await c.$disconnect().catch(() => undefined); } };
  if (a.cmd === "recover") {
    if (!a.out || !existsSync(a.out) || !outsideRepos(a.out)) return fail(["--out debe ser un directorio existente fuera de los repositorios"]);
    const src = [join(a.out, `${MIGRATE_FILE}.pending`), join(a.out, MIGRATE_FILE)].find(p => existsSync(p));
    if (!src) return fail(["no hay archivos pendientes"]);
    const st = verifyPreviewConfig(parseEnvFile(readFileSync(src, "utf8")), { mode: "file", migrate: true });
    if (!st.ok) return fail(st.failures);
    const r = await recoverProvision({ out: a.out, inspectOwner: inspectUrl });
    if (!r.ok) return fail(r.failures);
    console.log(r.action === "completado" ? "[pet-provision] recuperado: identidad verificada y archivos completados" : "[pet-provision] base sin cambios: pendientes descartados");
    return 0;
  }
  if (a.cmd === "verify" || a.cmd === "finalize") {
    if (!a.vars) return fail(["Uso: verify|finalize --vars <pet-preview-migrate.vars>"]);
    const r = await verifyEnvFile(a.vars, { migrate: true });
    if (!r.ok) return fail(r.failures);
    if (a.cmd === "finalize") { const f = await finalizeProvisioned(r.env); if (!f.ok) return fail(f.failures); console.log("[pet-provision] historial protegido"); return 0; }
    const v = await verifyProvisioned(r.env);
    for (const c of v.checks) console.log(`${c.ok ? "✔" : "✖"} ${c.name}`);
    return v.ok ? 0 : 1;
  }
  if (!["inspect", "plan", "apply"].includes(a.cmd) || !a.ownerFile || !a.expectHost) return fail(["Uso: inspect|plan|apply --owner-url <archivo> --expect-host <host directo> [--origin …] [--out <dir> --confirm smartnfc_pet_lab]"]);
  let raw;
  try { raw = readFileSync(a.ownerFile, "utf8"); } catch { return fail(["no se pudo leer el archivo del propietario"]); }
  const o = checkOwnerUrl(raw, a.expectHost);
  if (!o.ok) return fail(o.failures);
  if (a.cmd !== "inspect") {
    const origin = checkLabOrigin(a.origin ?? "");
    if (!origin.ok) return fail([`origen: ${origin.reason}`]);
  }
  if (a.cmd === "apply") {
    if (a.confirm !== PET_PREVIEW_DB_NAME) return fail([`falta --confirm ${PET_PREVIEW_DB_NAME}`]);
    if (!a.out || !existsSync(a.out) || !outsideRepos(a.out)) return fail(["--out debe ser un directorio existente fuera de los repositorios"]);
    if (VAR_FILES.some(f => existsSync(join(a.out, f)) || existsSync(join(a.out, `${f}.pending`)))) return fail(["ya existen archivos de variables (finales o pendientes); no se sobrescriben"]);
  }

  const db = await client(o.url);
  try {
    let s;
    try { s = await inspectDatabase(db); } catch { return fail(["no se pudo conectar ni consultar la base (no se modificó nada)"]); }
    const blockers = provisionBlockers(s);
    console.log(`[pet-provision] host directo: ${o.host}`);
    console.log(`  base: ${s.db} · rol: ${s.user} · dueño de la base: ${s.dbOwner} · PostgreSQL ${s.pgMajor}`);
    console.log(`  superusuario: ${s.isSuper ? "sí" : "no"} · puede crear roles: ${s.canCreateRole ? "sí" : "no"} · tablas en public: ${s.publicTables}`);
    console.log(`  ${PET_PREVIEW_RUNTIME_ROLE}: ${s.appRoleExists ? "existe" : "no existe"} · marcador: ${s.marker ? "presente" : "ausente"}`);
    if (s.neonEndpoint || s.neonTimeline) console.log(`  Neon endpoint: ${s.neonEndpoint || "(no informado)"} · timeline: ${s.neonTimeline || "(no informado)"}`);
    console.log(`  host pooled derivado: ${pooledHost(o.host)}`);
    if (blockers.length) return fail(blockers);
    if (a.cmd === "inspect") { console.log("[pet-provision] base apta para aprovisionar (solo lectura; nada modificado)"); return 0; }

    const cfg = generateConfig({ ownerUrl: o.url, directHost: o.host, origin: a.origin });
    if (!cfg.ok) return fail(cfg.failures);
    if (a.cmd === "plan") {
      console.log("[pet-provision] plan (una transacción; no se ejecutó):");
      for (const st of buildPlan({ marker: "<marcador generado>", verifier: null })) console.log(`  ${st};`);
      console.log(`  Variables a escribir: ${Object.keys(cfg.migrateVars).join(", ")}`);
      return 0;
    }

    // Neon: contraseña original solo en CREATE ROLE, por TLS verificado; redactada en cualquier error.
    const ap = await provisionApply({ client: db, out: a.out, texts: [serialize(cfg.vars), serialize(cfg.migrateVars)], redact: [cfg.appPassword, o.url],
      statements: buildPlan({ marker: cfg.marker, plaintext: cfg.appPassword }), inspectAfter: () => inspectUrl(o.url) });
    if (!ap.ok) return fail([`estado: ${ap.state}`, ...ap.failures]);
    const live = await verifyLiveIdentity(cfg.migrateVars, ["DATABASE_URL", "DIRECT_URL"]);
    console.log(`[pet-provision] rol ${PET_PREVIEW_RUNTIME_ROLE} creado, marcador fijado y variables escritas en ${a.out}`);
    console.log(live.ok ? "[pet-provision] identidad en vivo verificada en ambas conexiones" : `[pet-provision] identidad NO verificada: ${live.failures.join("; ")}`);
    return live.ok ? 0 : 1;
  } finally { await db.$disconnect().catch(() => undefined); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main(process.argv.slice(2)));
