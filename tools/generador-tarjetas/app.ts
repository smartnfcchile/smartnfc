// SmartNFC Core · E1.3 — interfaz del GENERADOR GRÁFICO de tarjetas de activación (archivo HTML único, sin conexión).
//
// Reglas de esta interfaz:
//  · No usa la red: la página declara Content-Security-Policy con connect-src 'none' (y el resto en 'none').
//  · No guarda nada en el navegador: sin localStorage, sessionStorage, IndexedDB, cookies ni caché. Los archivos se leen
//    solo en memoria al pulsar «Comprobar» y se entregan como descargas que el usuario guarda donde decida.
//  · La clave se carga como CryptoKey no exportable; «Terminar y borrar» recarga la página y descarta todo.
import { generateCards, inspectInputs, TOOL_VERSION, type GenerationMode, type GenerationResult } from "../../lib/production/card-generation";

declare const __BUILD_SHA256__: string;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Inputs = { keyText: string; privateCsvText: string; manifestText: string; mode: GenerationMode; confirmedPrivateFileSha256: string; keyPassphrase: string };
/** Lo comprobado: los textos de los archivos Y el modo, tal como se validaron. Solo esto se puede generar. */
let loaded: Inputs | null = null;
/** Cada cambio de archivos u opciones incrementa la época: una comprobación en curso de una época anterior se descarta. */
let epoch = 0;
let generated: GenerationResult | null = null;

function netStatus() {
  const el = $("net");
  if (navigator.onLine) { el.className = "net warn"; el.textContent = "Este equipo tiene internet. La herramienta no lo usa (está bloqueado), pero se recomienda desconectarlo antes de cargar la clave."; }
  else { el.className = "net ok"; el.textContent = "Sin conexión a internet: correcto."; }
}

function mode(): GenerationMode {
  if (($("m-initial") as HTMLInputElement).checked) return { kind: "INITIAL", firstGenerationConfirmed: ($("confirm-first") as HTMLInputElement).checked };
  const reason = ($("r-lost") as HTMLInputElement).checked ? "LOST" : "DAMAGED";
  return { kind: "REPLACEMENT", serial: Number(($("serial") as HTMLInputElement).value), cardSeq: Number(($("cardseq") as HTMLInputElement).value), reason,
    damagedDestroyed: ($("confirm-destroyed") as HTMLInputElement).checked, quarantineReleased: ($("confirm-released") as HTMLInputElement).checked };
}

function syncMode() {
  const repl = ($("m-repl") as HTMLInputElement).checked;
  $("repl-box").hidden = !repl; $("first-box").hidden = repl;
  const lost = ($("r-lost") as HTMLInputElement).checked;
  $("destroyed-box").hidden = lost; $("released-box").hidden = !lost;
  invalidate();
}

function invalidate() {
  if (generated) return; // tras generar, solo «Terminar y borrar»
  epoch++; loaded = null;
  $("checks").innerHTML = ""; ($("generate") as HTMLButtonElement).disabled = true; $("summary").innerHTML = "";
}

async function readFile(id: string) {
  const f = ($(id) as HTMLInputElement).files?.[0];
  if (!f) return null;
  if (f.size > 4 * 1024 * 1024) throw new Error(`El archivo ${f.name} es demasiado grande.`);
  return f.text();
}

function showErrors(errors: string[], checks: { text: string }[]) {
  $("checks").innerHTML = checks.map(c => `<li class="ok">✔ ${esc(c.text)}</li>`).join("") + errors.map(e => `<li class="bad">✖ ${esc(e)}</li>`).join("");
}

async function onCheck() {
  invalidate();
  const my = epoch, m = mode(), confirmedPrivateFileSha256 = ($("f-sha") as HTMLInputElement).value, keyPassphrase = ($("f-keypass") as HTMLInputElement).value;
  const stale = () => my !== epoch; // algo cambió durante la comprobación: el resultado ya no vale
  try {
    const [privateCsvText, manifestText, keyText] = await Promise.all([readFile("f-private"), readFile("f-manifest"), readFile("f-key")]);
    if (stale()) return;
    const missing = [!privateCsvText && "el archivo privado del lote", !manifestText && "el manifiesto de fabricación", !keyText && "la clave de tarjetas"].filter(Boolean);
    if (missing.length) return showErrors([`Falta seleccionar ${missing.join(", ")}.`], []);
    const ins = await inspectInputs({ keyText: keyText!, privateCsvText: privateCsvText!, manifestText: manifestText!, mode: m, confirmedPrivateFileSha256, keyPassphrase });
    if (stale()) return;
    if (!ins.ok) return showErrors(ins.errors, ins.checks);
    loaded = { keyText: keyText!, privateCsvText: privateCsvText!, manifestText: manifestText!, mode: m, confirmedPrivateFileSha256, keyPassphrase };
    showErrors([], ins.checks);
    const s = ins.summary;
    $("summary").innerHTML = `<table>
      <tr><th>Lote</th><td class="mono">${esc(s.ref)}</td></tr>
      <tr><th>Identificación</th><td>${esc(s.label)}</td></tr>
      <tr><th>Unidades del lote</th><td>${s.unitCount} (numeración ${s.numbering})</td></tr>
      <tr><th>Se generarán</th><td><b>${s.cards} tarjeta(s)</b> · chapitas ${esc(s.serials)} · ${s.kind === "INITIAL" ? "generación inicial (tarjeta N.º 1)" : "reposición"}</td></tr>
      <tr><th>Clave</th><td class="mono">${esc(s.keyId)} · ${s.keyPurpose === "LAB" ? "LABORATORIO (tarjetas FICTICIAS)" : "PRODUCCIÓN"}</td></tr>
      <tr><th>Huella del manifiesto</th><td class="mono small">${esc(s.productionManifestSha256)}</td></tr>
      <tr><th>Huella del archivo privado</th><td class="mono small">${esc(s.privateFileSha256)}</td></tr></table>`;
    ($("generate") as HTMLButtonElement).disabled = false;
  } catch (e) { if (!stale()) showErrors([(e as Error).message || "No se pudieron leer los archivos."], []); }
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function onGenerate() {
  if (!loaded || generated) return;
  const input = loaded, my = epoch;
  const btn = $("generate") as HTMLButtonElement; btn.disabled = true; btn.textContent = "Generando…";
  try {
    const result = await generateCards({ ...input, buildSha256: __BUILD_SHA256__ });
    if (my !== epoch) { btn.textContent = "Generar tarjetas"; return; } // cambió algo mientras se generaba: se descarta
    generated = result;
    loaded = null; // los textos ya no se necesitan
    for (const id of ["f-private", "f-manifest", "f-key", "f-keypass"]) ($(id) as HTMLInputElement).value = "";
    document.querySelectorAll<HTMLInputElement>("fieldset input").forEach(i => { i.disabled = true; });
    $("check").setAttribute("disabled", "");
    const g = generated;
    $("outputs").hidden = false;
    $("o-pdf-name").textContent = g.pdf.filename;
    $("o-man-name").textContent = g.cardManifest.filename;
    $("o-man-sha").textContent = g.cardManifest.sha256;
    $("o-ev-name").textContent = g.evidence.filename;
    $("o-count").textContent = String(g.summary.cards);
    btn.textContent = "Tarjetas generadas";
    $("outputs").scrollIntoView({ behavior: "smooth" });
  } catch (e) { btn.textContent = "Generar tarjetas"; showErrors([(e as Error).message], []); }
}

function init() {
  $("version").textContent = `Versión ${TOOL_VERSION} · compilación ${__BUILD_SHA256__.slice(0, 12)}`;
  netStatus(); addEventListener("online", netStatus); addEventListener("offline", netStatus);
  for (const id of ["m-initial", "m-repl", "r-damaged", "r-lost"]) $(id).addEventListener("change", syncMode);
  for (const id of ["f-private", "f-sha", "f-manifest", "f-key", "f-keypass", "serial", "cardseq", "confirm-first", "confirm-destroyed", "confirm-released"]) for (const ev of ["input", "change"]) $(id).addEventListener(ev, invalidate);
  $("check").addEventListener("click", () => void onCheck());
  $("generate").addEventListener("click", () => void onGenerate());
  $("d-pdf").addEventListener("click", () => generated && download(generated.pdf.filename, generated.pdf.bytes as BlobPart, "application/pdf"));
  $("d-man").addEventListener("click", () => generated && download(generated.cardManifest.filename, generated.cardManifest.text, "application/json"));
  $("d-ev").addEventListener("click", () => generated && download(generated.evidence.filename, generated.evidence.text, "application/json"));
  $("finish").addEventListener("click", () => { generated = null; loaded = null; location.reload(); });
  addEventListener("beforeunload", e => { if (generated) { e.preventDefault(); } });
  syncMode();
}
init();
