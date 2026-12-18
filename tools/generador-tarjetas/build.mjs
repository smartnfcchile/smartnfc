// SmartNFC Core · E1.3/E1.4 — compila las herramientas sin conexión, cada una en UN archivo HTML autocontenido (sin red):
//   · Generador de tarjetas (E1.3): «Generador-Tarjetas-SmartNFC.html» (pdf-lib, qrcode y el protocolo P3c v2 incluidos).
//   · Ceremonia de la clave (E1.4): «Ceremonia-Clave-Tarjetas-SmartNFC.html».
//
//   node tools/generador-tarjetas/build.mjs --out <carpeta fuera del repositorio>
//
// Escribe ambos HTML y sus instrucciones (.txt). La compilación es reproducible: imprime la huella SHA-256 de cada HTML.
// Usa esbuild, ya presente en node_modules (dependencia de tsx); no agrega dependencias ni usa la red.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
export const HTML_NAME = "Generador-Tarjetas-SmartNFC.html";
export const TXT_NAME = "INSTRUCCIONES-Generador-Tarjetas.txt";
export const TOOLS = {
  generador: { dir: HERE, html: HTML_NAME, txt: TXT_NAME },
  ceremonia: { dir: resolve(HERE, "..", "ceremonia-clave"), html: "Ceremonia-Clave-Tarjetas-SmartNFC.html", txt: "MANUAL-Ceremonia-Clave-Tarjetas.txt" },
};
const PLACEHOLDER = "__BUILD_SHA256_PENDIENTE__";

const sha = s => createHash("sha256").update(s).digest("hex");
const escHtml = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const put = (tpl, marker, value) => { const parts = tpl.split(marker); if (parts.length !== 2) throw new Error(`Marcador ${marker} inválido.`); return parts.join(value); };

/** Compila una herramienta («generador» por omisión) y devuelve { html, instructions, buildSha256, htmlSha256 } sin escribir nada. */
export async function compile(tool = "generador") {
  const T = TOOLS[tool]; if (!T) throw new Error(`Herramienta desconocida: ${tool}`);
  const r = await build({
    entryPoints: [resolve(T.dir, "app.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: "es2020",
    minify: true, legalComments: "none", charset: "utf8", logLevel: "silent",
    define: { __BUILD_SHA256__: JSON.stringify(PLACEHOLDER), "process.env.NODE_ENV": '"production"' },
  });
  let js = r.outputFiles[0].text;
  const buildSha256 = sha(js); // huella del código (con el marcador): identifica la compilación en la evidencia
  if (!js.includes(PLACEHOLDER)) throw new Error("Falta el marcador de compilación.");
  js = js.split(PLACEHOLDER).join(buildSha256).replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
  const instructions = readFileSync(resolve(T.dir, "INSTRUCCIONES.md"), "utf8").replace(/\r\n/g, "\n");
  let html = readFileSync(resolve(T.dir, "page.html"), "utf8").replace(/\r\n/g, "\n");
  html = put(html, "/*__INSTRUCCIONES__*/", escHtml(instructions.trim()));
  html = put(html, "/*__APP__*/", js);
  return { html, instructions, buildSha256, htmlSha256: sha(html) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const out = i > 0 ? process.argv[i + 1] : undefined;
  if (!out) { console.error("Uso: node tools/generador-tarjetas/build.mjs --out <carpeta fuera del repositorio>"); process.exit(1); }
  const dir = resolve(out);
  if (dir === REPO || dir.startsWith(REPO + sep)) { console.error("La carpeta de salida debe estar fuera del repositorio."); process.exit(1); }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const built = [];
  for (const [tool, T] of Object.entries(TOOLS)) {
    const { html, instructions, buildSha256, htmlSha256 } = await compile(tool);
    writeFileSync(resolve(dir, T.html), html);
    writeFileSync(resolve(dir, T.txt), instructions.replace(/\n/g, "\r\n"));
    built.push({ html: resolve(dir, T.html), bytes: Buffer.byteLength(html), htmlSha256, buildSha256 });
  }
  console.log(JSON.stringify(built, null, 2));
}
