import "./helpers/test-database";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { generateCards, type GenerationMode } from "../../lib/production/card-generation";
import { createKeyCeremony, generatePassphrase, loadCardKey, normalizePassphrase, PBKDF2_ITERATIONS, readBackupHeader, verifyBackup } from "../../lib/production/card-key-custody";
import { KEY_REGISTRATION_FORMAT, parseKeyRegistration, serializeKeyRegistration, type KeyRegistration } from "../../lib/production/card-key-registration";
import { createCardKey } from "../../lib/production/card-kit";
import { manifestFromSerials, PET_CODE_ALPHABET, serializeManifest } from "../../lib/production/pet-manifest";
import { normalizePrivateFileText } from "../../lib/production/private-file";

// SmartNFC Core · E1.4 — custodia de la clave de tarjetas: generación, DOS respaldos cifrados (AES-256-GCM + PBKDF2),
// recuperación verificada, registro público sin secretos, uso desde el generador y herramienta de ceremonia compilada.
// Solo claves FICTICIAS en memoria; nunca se escribe una clave en disco.

const toCsv = (header: string[], rows: string[][], notice: string[]) => // mismo formato que lib/pet/inventory.ts (toCsv)
  "\uFEFF" + [...notice.map(n => `# ${n}`), header.join(","), ...rows.map(r => r.join(","))].join("\r\n") + "\r\n";
const rnd = (n: number) => Array.from({ length: n }, () => PET_CODE_ALPHABET[Math.floor(Math.random() * PET_CODE_ALPHABET.length)]).join("");
const INITIAL: GenerationMode = { kind: "INITIAL", firstGenerationConfirmed: true };
async function lot(n = 5) {
  const ref = `PET-COM-20261219-${rnd(6)}`, label = "Lote ficticio E1.4";
  const units = Array.from({ length: n }, () => ({ publicCode: rnd(27), activationCode: rnd(16) }));
  const manifest = await manifestFromSerials({ ref, label, units: units.map((u, i) => ({ serial: i + 1, publicCode: u.publicCode })) });
  const privateCsvText = toCsv(["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"], units.map(u => [ref, label, u.publicCode, u.activationCode, "COMMERCIAL"]), ["CONFIDENCIAL"]);
  return { units, manifestText: serializeManifest(manifest), privateCsvText, privateSha: createHash("sha256").update(normalizePrivateFileText(privateCsvText), "utf8").digest("hex") };
}
// Variantes alteradas de archivos JSON (estructura libre a propósito, solo en pruebas).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const flip = (s: string) => s.slice(0, -2) + (s.at(-2) === "A" ? "B" : "A") + s.at(-1);

test("contraseñas generadas: 24 caracteres sin ambigüedades en 6 grupos, distintas cada vez, sin sesgo grosero", () => {
  const seen = new Set<string>(); const freq = new Map<string, number>();
  for (let i = 0; i < 400; i++) {
    const p = generatePassphrase();
    assert.match(p, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){5}$/);
    const n = normalizePassphrase(p); assert.equal(n.length, 24); assert.ok([...n].every(c => PET_CODE_ALPHABET.includes(c)));
    seen.add(n); for (const c of n) freq.set(c, (freq.get(c) ?? 0) + 1);
  }
  assert.equal(seen.size, 400);
  assert.equal(freq.size, PET_CODE_ALPHABET.length); // todos los caracteres aparecen
  const expected = 400 * 24 / PET_CODE_ALPHABET.length;
  for (const v of freq.values()) assert.ok(v > expected * 0.6 && v < expected * 1.4, `frecuencia ${v} vs ${expected}`);
  assert.equal(normalizePassphrase(" abcd-efgh ijkl "), "ABCDEFGHIJKL");
});

test("ceremonia: dos respaldos cifrados distintos de la MISMA clave; cada uno abre solo con su contraseña", async () => {
  const c = await createKeyCeremony({ purpose: "LAB", label: "Práctica E1.4" });
  assert.match(c.keyId, /^[0-9a-f]{16}$/);
  const [b1, b2] = c.backups;
  assert.notEqual(b1.passphrase, b2.passphrase); assert.notEqual(b1.fileSha256, b2.fileSha256);
  const h1 = readBackupHeader(b1.text), h2 = readBackupHeader(b2.text);
  assert.deepEqual([h1.backup.number, h2.backup.number], [1, 2]);
  assert.equal(h1.kdf.iterations, PBKDF2_ITERATIONS); assert.ok(PBKDF2_ITERATIONS >= 600_000);
  assert.notEqual(h1.kdf.salt, h2.kdf.salt); assert.notEqual(h1.cipher.iv, h2.cipher.iv); assert.notEqual(h1.ciphertext, h2.ciphertext);
  // Ningún archivo contiene la clave en claro (no hay cadenas hexadecimales de 64) ni la contraseña.
  for (const b of c.backups) {
    assert.ok(!/[0-9a-f]{64}/i.test(b.text)); assert.ok(!b.text.includes(b1.passphrase) && !b.text.includes(b2.passphrase));
    assert.ok(!b.text.includes(normalizePassphrase(b1.passphrase)) && !b.text.includes(normalizePassphrase(b2.passphrase)));
    assert.match(b.filename, new RegExp(`^RESPALDO-${b.number}-DE-2-CLAVE-TARJETAS-LABORATORIO-${c.keyId}\\.json$`));
  }
  const v1 = await verifyBackup(b1.text, b1.passphrase), v2 = await verifyBackup(b2.text, b2.passphrase.toLowerCase().replace(/-/g, " "));
  assert.deepEqual([v1.keyId, v1.number, v1.fileSha256], [c.keyId, 1, b1.fileSha256]);
  assert.deepEqual([v2.keyId, v2.number, v2.fileSha256], [c.keyId, 2, b2.fileSha256]);
  // La contraseña de un respaldo no abre el otro; una letra mal anotada tampoco.
  await assert.rejects(verifyBackup(b1.text, b2.passphrase), /no corresponde a este respaldo|alterado/);
  await assert.rejects(verifyBackup(b1.text, flip(b1.passphrase)), /no corresponde/);
  await assert.rejects(verifyBackup(b1.text, ""), /24 caracteres/);
  await assert.rejects(verifyBackup(b1.text, "ABCD-EFGH"), /24 caracteres/);
});

test("respaldo alterado: metadatos autenticados, cifrado íntegro, parámetros débiles y formato ajeno se rechazan", async () => {
  const c = await createKeyCeremony({ purpose: "LAB", label: "Práctica E1.4" });
  const { text, passphrase } = c.backups[0]; const o = JSON.parse(text);
  const variant = (fn: (x: Json) => void) => { const x = JSON.parse(text); fn(x); return JSON.stringify(x); };
  await assert.rejects(verifyBackup(variant(x => { x.label = "Otro nombre"; }), passphrase), /alterado/);
  await assert.rejects(verifyBackup(variant(x => { x.purpose = "PRODUCTION"; }), passphrase), /alterado/);
  await assert.rejects(verifyBackup(variant(x => { x.keyId = "0123456789abcdef"; }), passphrase), /alterado/);
  await assert.rejects(verifyBackup(variant(x => { x.backup.number = 2; }), passphrase), /alterado/);
  await assert.rejects(verifyBackup(variant(x => { x.ciphertext = (x.ciphertext[0] === "A" ? "B" : "A") + x.ciphertext.slice(1); }), passphrase), /alterado/);
  await assert.rejects(verifyBackup(variant(x => { x.kdf.iterations = 1000; }), passphrase), /no admitidos/);
  await assert.rejects(verifyBackup(variant(x => { x.cipher.name = "AES-CBC"; }), passphrase), /no admitidos/);
  await assert.rejects(verifyBackup(variant(x => { x.format = "otro"; }), passphrase), /no es un respaldo/);
  await assert.rejects(verifyBackup("no es json", passphrase), /no es un respaldo/);
  assert.equal(o.format, "smartnfc.activation-card-key-backup");
});

test("generador con respaldo cifrado: ambos respaldos dan las mismas tarjetas; contraseña obligatoria; PRODUCCIÓN en claro rechazada", async () => {
  const f = await lot(5); const now = new Date("2026-12-19T12:00:00Z");
  const c = await createKeyCeremony({ purpose: "PRODUCTION", label: "FICTICIA de prueba E1.4 (solo memoria)" });
  const base = { privateCsvText: f.privateCsvText, manifestText: f.manifestText, confirmedPrivateFileSha256: f.privateSha, mode: INITIAL, now };
  const g1 = await generateCards({ ...base, keyText: c.backups[0].text, keyPassphrase: c.backups[0].passphrase });
  const g2 = await generateCards({ ...base, keyText: c.backups[1].text, keyPassphrase: c.backups[1].passphrase });
  assert.equal(g1.cardManifest.text, g2.cardManifest.text, "las dos copias son la misma clave");
  assert.deepEqual(g1.printCards.map(p => p.cardCode), g2.printCards.map(p => p.cardCode));
  assert.equal(g1.cardManifest.value.derivation.keyId, c.keyId); assert.equal(g1.cardManifest.value.derivation.keyPurpose, "PRODUCTION");
  assert.equal(g1.summary.fictitious, false);
  const ev = JSON.parse(g1.evidence.text); assert.equal(ev.clave.origen, "respaldo cifrado N.º 1"); assert.equal(ev.herramienta.version, "E1.4-1");
  for (const pub of [g1.cardManifest.text, g1.evidence.text]) for (const b of c.backups) assert.ok(!normalizePassphrase(pub).includes(normalizePassphrase(b.passphrase)));
  // Sin contraseña, o con la del otro respaldo: no se genera.
  await assert.rejects(generateCards({ ...base, keyText: c.backups[0].text }), /escribe su contraseña/);
  await assert.rejects(generateCards({ ...base, keyText: c.backups[0].text, keyPassphrase: c.backups[1].passphrase }), /no corresponde/);
  // Clave de PRODUCCIÓN en claro (formato antiguo): rechazada. Clave de LABORATORIO en claro: sigue sirviendo para práctica.
  const plainProd = createCardKey("PRODUCTION", "solo memoria");
  await assert.rejects(loadCardKey(plainProd.fileText), /solo se usa desde uno de sus respaldos cifrados/);
  await assert.rejects(generateCards({ ...base, keyText: plainProd.fileText }), /respaldos cifrados/);
  const lab = await loadCardKey(createCardKey("LAB", "práctica").fileText);
  assert.equal(lab.purpose, "LAB"); assert.equal(lab.fromBackup, null);
});

test("registro público: solo datos públicos; exige dos respaldos distintos verificados; rechaza material secreto", async () => {
  const c = await createKeyCeremony({ purpose: "LAB", label: "Práctica E1.4" });
  const reg: KeyRegistration = { format: KEY_REGISTRATION_FORMAT, version: 1, keyId: c.keyId, purpose: "PRODUCTION", label: "Tarjetas ficticias", keyCreatedAt: c.createdAt,
    backups: c.backups.map(b => ({ number: b.number, fileSha256: b.fileSha256, verifiedAt: new Date().toISOString() })),
    ceremony: { responsible: "Responsable ficticio", witness: "Testigo ficticio", tool: "Ceremonia", toolVersion: "E1.4-1", buildSha256: "a".repeat(64) } };
  const text = serializeKeyRegistration(reg);
  const p = parseKeyRegistration(text); assert.ok(p.ok, p.ok ? "" : p.error);
  for (const b of c.backups) { assert.ok(!text.includes(b.passphrase)); assert.ok(!text.includes(readBackupHeader(b.text).ciphertext)); }
  const bad = (fn: (x: Json) => void, re: RegExp) => { const x = JSON.parse(text); fn(x); const r = parseKeyRegistration(JSON.stringify(x)); assert.equal(r.ok, false); if (!r.ok) assert.match(r.error, re); };
  bad(x => { x.backups = x.backups.slice(0, 1); }, /2 respaldos/);
  bad(x => { x.backups[1].fileSha256 = x.backups[0].fileSha256; }, /mismo archivo/);
  bad(x => { x.backups[1].number = 1; }, /N\.º 1 y el N\.º 2/);
  bad(x => { x.key = "0".repeat(64); }, /material secreto/);
  bad(x => { x.ciphertext = "abc"; }, /material secreto/);
  bad(x => { x.nota = "f".repeat(64); }, /no reconocidos/);
  bad(x => { x.keyId = "XYZ"; }, /keyId/);
  bad(x => { x.ceremony.responsible = ""; }, /responsable/);
  bad(x => { x.format = "otro"; }, /formato/);
  // Un respaldo NO es un registro: si alguien lo sube por error, se rechaza sin procesarlo.
  const r = parseKeyRegistration(c.backups[0].text); assert.equal(r.ok, false); if (!r.ok) assert.match(r.error, /material secreto/);
});

test("herramienta de ceremonia compilada: HTML único, sin red ni almacenamiento, CSP restrictiva, reproducible", async () => {
  const b = await import(pathToFileURL(join(__dirname, "..", "..", "tools", "generador-tarjetas", "build.mjs")).href) as { compile: (t?: string) => Promise<{ html: string; buildSha256: string; htmlSha256: string }> };
  const { html, buildSha256, htmlSha256 } = await b.compile("ceremonia");
  assert.equal((await b.compile("ceremonia")).htmlSha256, htmlSha256, "compilación reproducible");
  for (const d of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "worker-src 'none'", "frame-src 'none'"]) assert.ok(html.includes(d), d);
  assert.ok(!/<(script|link|img|iframe)[^>]+(src|href)=["']?https?:/i.test(html));
  for (const api of ["localStorage", "sessionStorage", "indexedDB", "document.cookie", "sendBeacon", "XMLHttpRequest", "WebSocket", "serviceWorker", "fetch(", "importScripts", "caches.open"])
    assert.ok(!html.includes(api), `no usa ${api}`);
  assert.equal((html.match(/<script/g) ?? []).length, 1);
  assert.ok(html.includes(buildSha256)); assert.ok(html.includes("PBKDF2") && html.includes("AES-GCM"));
  assert.ok(html.includes("MANUAL DE LA CEREMONIA"));
  // El generador compilado también acepta respaldos (campo de contraseña) y sigue sin red ni almacenamiento.
  const g = await b.compile();
  assert.ok(g.html.includes('id="f-keypass"')); assert.ok(!g.html.includes("localStorage") && !g.html.includes("fetch("));
});
