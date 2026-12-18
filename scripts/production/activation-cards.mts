// SmartNFC Core · P3c — generador FUERA DE LÍNEA de tarjetas de activación (equipo del propietario, sin red).
//
//   keygen:   crea una CLAVE DE TARJETAS nueva (256 bits) de LABORATORIO (la de PRODUCCIÓN solo en la ceremonia E1.4). Es SECRETA: custodia fuera de
//             línea (dos copias cifradas). Nunca se sube a SmartNFC, Vercel, correo ni repositorios.
//   generate: con el CSV PRIVADO del lote, su manifiesto de producción aprobado y la clave, produce:
//     · TARJETAS-IMPRENTA-CONFIDENCIAL-<lote>.pdf  → para la imprenta (contiene códigos privados).
//     · TARJETAS-MANIFIESTO-PUBLICO-<lote>.json    → para importar en SmartNFC (solo SHA-256, sin secretos).
//   verify:   recalcula con CSV privado + clave y confirma que cada SHA-256 del manifiesto público corresponde al código
//             privado de la tarjeta de esa misma unidad (auditoría de correspondencia).
//
// Uso:
//   npx tsx scripts/production/activation-cards.mts keygen --purpose LAB --label "<texto>" --out <archivo.json>
//   npx tsx scripts/production/activation-cards.mts generate --key <clave.json> --private <csv> --manifest <manifiesto.json> --out <carpeta>
//        [--serials 1,4,7-9] [--replacement --serial 4 --card-seq 2] [--fictitious]
//   npx tsx scripts/production/activation-cards.mts verify --key <clave.json> --private <csv> --cards <manifiesto-tarjetas.json>
//
// Reglas: una clave LAB solo genera tarjetas FICTICIAS (--fictitious) y una clave PRODUCTION nunca. No imprime secretos
// en consola, no escribe dentro del repositorio y no usa la red.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCardManifest, CARD_DERIVATION_VERSION, parseCardManifest, reconcileSha256, serializeCardManifest, type CardEntry } from "../../lib/production/activation-card";
import { createCardKey, deriveCardCode, parseCardKey, parsePrivateCsv, renderCardsPdf } from "../../lib/production/card-kit";
import { parseManifest } from "../../lib/production/pet-manifest";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const args = process.argv.slice(2); const cmd = args[0];
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = (k: string) => args.includes(`--${k}`);
function die(m: string): never { console.error(`ERROR: ${m}`); process.exit(1); }
const need = (k: string) => opt(k) ?? die(`Falta --${k}.`);
const outsideRepo = (p: string) => { const a = resolve(p); if (a === REPO || a.startsWith(REPO + sep)) die("Los archivos secretos y de salida no pueden estar dentro del repositorio."); return a; };

function parseSerials(spec: string | undefined, max: number) {
  if (!spec) return null;
  const out = new Set<number>();
  for (const part of spec.split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim()); if (!m) die(`Selección inválida: ${part}`);
    const a = Number(m![1]), b = Number(m![2] ?? m![1]);
    for (let s = a; s <= b; s++) { if (s < 1 || s > max) die(`Número fuera del lote: ${s}`); out.add(s); }
  }
  return out;
}

if (cmd === "keygen") {
  const purpose = need("purpose");
  if (purpose !== "LAB" && purpose !== "PRODUCTION") die("--purpose debe ser LAB o PRODUCTION.");
  // E1.4: la clave de PRODUCCIÓN solo se crea en la ceremonia (tools/ceremonia-clave), cifrada en dos respaldos.
  if (purpose === "PRODUCTION") die("La clave de PRODUCCIÓN se crea solo en la ceremonia de la clave (Ceremonia-Clave-Tarjetas-SmartNFC.html), nunca en claro desde la consola.");
  const out = outsideRepo(need("out"));
  if (existsSync(out)) die("El archivo de clave ya existe: no se sobrescribe una clave.");
  const { key, fileText } = createCardKey(purpose, opt("label") ?? "");
  if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, fileText, { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ clave: out, keyId: key.keyId, proposito: key.purpose, aviso: "SECRETA: custodia fuera de línea. Haz dos copias cifradas." }, null, 2));
  process.exit(0);
}

const key = parseCardKey(readFileSync(outsideRepo(need("key")), "utf8"));
const priv = parsePrivateCsv(readFileSync(need("private"), "utf8"));
if (!priv.ok) die(priv.error);
const byCode = new Map(priv.rows.map(r => [r.publicCode, r]));

if (cmd === "generate") {
  const fictitious = flag("fictitious");
  if (key.purpose === "LAB" && !fictitious) die("Una clave de LABORATORIO solo genera tarjetas ficticias (--fictitious).");
  if (key.purpose === "PRODUCTION" && fictitious) die("Una clave de PRODUCCIÓN no genera tarjetas ficticias.");
  const outDir = outsideRepo(need("out"));
  const mp = await parseManifest(readFileSync(need("manifest"), "utf8"));
  if (!mp.ok) die(`Manifiesto de producción inválido: ${mp.errors.map(e => e.message).join("; ")}`);
  const m = mp.value;
  if (priv.rows.some(r => r.ref !== m.batch.ref)) die("El CSV privado pertenece a otro lote.");
  const replacement = flag("replacement");
  const seq = replacement ? Number(need("card-seq")) : 1;
  if (replacement && (!Number.isInteger(seq) || seq < 2)) die("Una reposición usa --card-seq 2 o superior.");
  const selected = replacement ? parseSerials(need("serial"), m.unitCount) : parseSerials(opt("serials"), m.unitCount);
  if (replacement && selected!.size !== 1) die("Una reposición es de exactamente una tarjeta.");
  const units = m.units.filter(u => !selected || selected.has(u.serial));
  const cards: CardEntry[] = []; const print = [];
  for (const u of units) {
    const row = byCode.get(u.publicCode) ?? die(`La unidad ${u.serial} no está en el CSV privado.`);
    const code = deriveCardCode(key, row.activationCode, u.publicCode, seq);
    cards.push({ serial: u.serial, publicCode: u.publicCode, cardSeq: seq, reconcileSha256: await reconcileSha256(code) });
    print.push({ serial: u.serial, serialText: u.label.slice(u.label.lastIndexOf("-") + 1), cardSeq: seq, activationCode: row.activationCode, cardCode: code });
  }
  const manifest = await buildCardManifest({ kind: replacement ? "REPLACEMENT" : "INITIAL", derivation: { version: CARD_DERIVATION_VERSION, keyId: key.keyId, keyPurpose: key.purpose },
    batch: { ref: m.batch.ref }, productionManifestSha256: m.sha256, generatedAt: new Date().toISOString(), cards });
  const check = await parseCardManifest(serializeCardManifest(manifest));
  if (!check.ok) die(`Autoverificación fallida: ${check.errors.join("; ")}`);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const tag = replacement ? `-REPOSICION-${[...selected!][0]}-T${seq}` : "";
  const pdfPath = resolve(outDir, `TARJETAS-IMPRENTA-CONFIDENCIAL-${m.batch.ref}${tag}.pdf`);
  const jsonPath = resolve(outDir, `TARJETAS-MANIFIESTO-PUBLICO-${m.batch.ref}${tag}.json`);
  writeFileSync(pdfPath, await renderCardsPdf({ batchRef: m.batch.ref, fictitious, keyId: key.keyId, keyPurpose: key.purpose, cards: print }));
  writeFileSync(jsonPath, serializeCardManifest(manifest));
  console.log(JSON.stringify({ lote: m.batch.ref, tipo: manifest.kind, tarjetas: cards.length, clave: { keyId: key.keyId, proposito: key.purpose },
    pdfConfidencial: pdfPath, manifiestoPublico: jsonPath, sha256: manifest.sha256 }, null, 2));
} else if (cmd === "verify") {
  const parsed = await parseCardManifest(readFileSync(need("cards"), "utf8"));
  if (!parsed.ok) die(parsed.errors.join("; "));
  if (parsed.value.derivation.keyId !== key.keyId) die(`El manifiesto se generó con otra clave (${parsed.value.derivation.keyId}); esta es ${key.keyId}.`);
  let ok = 0; const bad: number[] = [];
  for (const c of parsed.value.cards) {
    const row = byCode.get(c.publicCode);
    if (row && await reconcileSha256(deriveCardCode(key, row.activationCode, c.publicCode, c.cardSeq)) === c.reconcileSha256) ok++; else bad.push(c.serial);
  }
  console.log(JSON.stringify({ lote: parsed.value.batch.ref, sha256: parsed.value.sha256, keyId: key.keyId, correspondenTarjetas: ok, discrepancias: bad }, null, 2));
  if (bad.length) process.exit(2);
} else die("Comando: keygen | generate | verify");
