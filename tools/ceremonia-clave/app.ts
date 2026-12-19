// SmartNFC Core · E1.4 — interfaz de la CEREMONIA DE LA CLAVE de tarjetas (archivo HTML único, sin conexión).
//
//  · Sin red (CSP connect-src 'none') y sin almacenamiento del navegador.
//  · La clave se genera en memoria y se cifra en DOS respaldos, cada uno con su contraseña generada; sus bytes se borran
//    de inmediato (createKeyCeremony). Las contraseñas se muestran una sola vez y se eliminan al continuar.
//  · La recuperación se verifica leyendo cada respaldo DESDE EL DISCO con la contraseña escrita a mano, y debe ser el
//    mismo archivo creado en esta ceremonia (misma huella). Solo entonces se entrega el registro público.
import { createKeyCeremony, verifyBackup, type KeyCeremony } from "../../lib/production/card-key-custody";
import { KEY_REGISTRATION_FORMAT, KEY_REGISTRATION_VERSION, parseKeyRegistration, serializeKeyRegistration, type KeyRegistration } from "../../lib/production/card-key-registration";

declare const __BUILD_SHA256__: string;
export const CEREMONY_TOOL = "SmartNFC · Ceremonia de la clave de tarjetas";
export const CEREMONY_VERSION = "E1.4-1";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => $<HTMLInputElement>(id);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Estado de la ceremonia: sin la clave (nunca se conserva). */
type State = { keyId: string; purpose: "LAB" | "PRODUCTION"; label: string; createdAt: string; responsible: string; witness: string;
  backups: { number: number; filename: string; fileSha256: string; text: string | null; passphrase: string | null; verifiedAt: string | null; downloaded: boolean }[];
  registration: { text: string; filename: string } | null };
let st: State | null = null;

function netStatus() {
  const el = $("net");
  if (navigator.onLine) { el.className = "net warn"; el.textContent = "Este equipo tiene internet. Para la ceremonia definitiva desconéctalo (modo avión o cable) antes de generar la clave."; }
  else { el.className = "net ok"; el.textContent = "Sin conexión a internet: correcto."; }
}

function download(name: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const msg = (id: string, ok: boolean, text: string) => { const el = $(id); el.className = ok ? "done" : "err"; el.textContent = `${ok ? "✔" : "✖"} ${text}`; };

async function onCreate() {
  $("m1").innerHTML = "";
  const purpose = inp("p-prod").checked ? "PRODUCTION" : "LAB";
  const label = inp("label").value.trim(), responsible = inp("responsible").value.trim(), witness = inp("witness").value.trim();
  const err = (t: string) => { $("m1").innerHTML = `<li class="err">✖ ${esc(t)}</li>`; };
  if (purpose === "PRODUCTION" && !inp("confirm-prod").checked) return err("Confirma que es la ceremonia definitiva (equipo sin internet, responsable y testigo presentes).");
  if (purpose === "PRODUCTION" && navigator.onLine) return err("Para la clave de PRODUCCIÓN desconecta internet antes de generar (modo avión o cable).");
  if (label.length < 3) return err("Escribe el nombre de la clave.");
  if (responsible.length < 3) return err("Escribe el nombre del responsable de la ceremonia.");
  if (purpose === "PRODUCTION" && witness.length < 3) return err("La ceremonia de PRODUCCIÓN requiere un testigo.");
  const btn = $<HTMLButtonElement>("create"); btn.disabled = true; btn.textContent = "Generando y cifrando…";
  let c: KeyCeremony;
  try { c = await createKeyCeremony({ purpose, label }); } catch (e) { btn.disabled = false; btn.textContent = "Generar clave y respaldos cifrados"; return err((e as Error).message); }
  st = { keyId: c.keyId, purpose, label: c.label, createdAt: c.createdAt, responsible, witness, registration: null,
    backups: c.backups.map(b => ({ number: b.number, filename: b.filename, fileSha256: b.fileSha256, text: b.text, passphrase: b.passphrase, verifiedAt: null, downloaded: false })) };
  document.querySelectorAll<HTMLInputElement>("#f1 input").forEach(i => { i.disabled = true; });
  btn.textContent = "Clave generada";
  $("keyid").textContent = c.keyId;
  $("purpose-text").textContent = purpose === "PRODUCTION" ? "PRODUCCIÓN" : "LABORATORIO (práctica)";
  for (const b of st.backups) { $(`pass${b.number}`).textContent = b.passphrase!; $(`name${b.number}`).textContent = b.filename; }
  $("s2").hidden = false; $("s2").scrollIntoView();
}

function onHide() {
  if (!st) return;
  // Las contraseñas y los textos de los respaldos dejan la memoria de la página: la verificación se hace desde el disco.
  for (const b of st.backups) { b.passphrase = null; b.text = null; $(`pass${b.number}`).textContent = "(oculta)"; }
  inp("written").disabled = true; $<HTMLButtonElement>("hide").disabled = true; $<HTMLButtonElement>("d1").disabled = true; $<HTMLButtonElement>("d2").disabled = true;
  $("s3").hidden = false; $("s3").scrollIntoView();
}

async function onVerify(n: 1 | 2) {
  if (!st) return;
  const b = st.backups[n - 1], out = `v${n}-r`;
  const f = inp(`v${n}-file`).files?.[0], pass = inp(`v${n}-pass`).value;
  if (!f) return msg(out, false, `Selecciona el archivo del respaldo ${n}.`);
  if (f.size > 16_384) return msg(out, false, "Archivo demasiado grande: no es un respaldo de clave.");
  const btn = $<HTMLButtonElement>(`v${n}`); btn.disabled = true; btn.textContent = "Verificando…";
  try {
    const info = await verifyBackup(await f.text(), pass);
    if (info.keyId !== st.keyId) throw new Error(`Ese respaldo es de otra clave (${info.keyId}).`);
    if (info.number !== n) throw new Error(`Ese archivo es el respaldo N.º ${info.number}, no el N.º ${n}.`);
    if (info.fileSha256 !== b.fileSha256) throw new Error("El archivo no es el respaldo creado en esta ceremonia (fue modificado o es otra copia).");
    b.verifiedAt = new Date().toISOString();
    inp(`v${n}-pass`).value = ""; inp(`v${n}-pass`).disabled = true; inp(`v${n}-file`).disabled = true;
    msg(out, true, `Respaldo ${n} recuperado: abre la clave ${info.keyId} con la contraseña anotada.`);
    btn.textContent = "Verificado";
  } catch (e) { btn.disabled = false; btn.textContent = `Verificar respaldo ${n}`; inp(`v${n}-pass`).value = ""; return msg(out, false, (e as Error).message); }
  if (st.backups.every(x => x.verifiedAt)) buildRegistration();
}

function buildRegistration() {
  if (!st) return;
  const r: KeyRegistration = { format: KEY_REGISTRATION_FORMAT, version: KEY_REGISTRATION_VERSION, keyId: st.keyId, purpose: st.purpose, label: st.label,
    keyCreatedAt: st.createdAt, backups: st.backups.map(b => ({ number: b.number, fileSha256: b.fileSha256, verifiedAt: b.verifiedAt! })),
    ceremony: { responsible: st.responsible, witness: st.witness, tool: CEREMONY_TOOL, toolVersion: CEREMONY_VERSION, buildSha256: __BUILD_SHA256__ } };
  const text = serializeKeyRegistration(r);
  const check = parseKeyRegistration(text);
  if (!check.ok) { $("reg-text").textContent = `Autoverificación fallida: ${check.error}`; $("s4").hidden = false; return; }
  st.registration = { text, filename: `REGISTRO-PUBLICO-CLAVE-TARJETAS-${st.purpose === "PRODUCTION" ? "PRODUCCION" : "LABORATORIO"}-${st.keyId}.json` };
  $("reg-name").textContent = st.registration.filename;
  $("reg-text").textContent = st.purpose === "PRODUCTION"
    ? "Los dos respaldos están verificados. Sube este archivo a SmartNFC → Producción → Claves de tarjetas de activación → «Autorizar una clave de producción». Contiene solo la huella de la clave y de los respaldos."
    : "Práctica completada: los dos respaldos están verificados. Este registro es de LABORATORIO: SmartNFC solo autoriza claves de producción, así que no se sube.";
  $("s4").hidden = false; $("s4").scrollIntoView();
}

async function onVerifyExisting() {
  const out = $("vx-r"); out.innerHTML = "";
  const f = inp("vx-file").files?.[0], pass = inp("vx-pass").value;
  if (!f) { out.innerHTML = '<p class="err">✖ Selecciona el archivo de respaldo.</p>'; return; }
  try {
    const i = await verifyBackup(await f.text(), pass);
    out.innerHTML = `<p class="done">✔ El respaldo abre la clave correctamente.</p><table>
      <tr><th>Huella de la clave</th><td class="mono">${esc(i.keyId)}</td></tr>
      <tr><th>Propósito</th><td>${i.purpose === "PRODUCTION" ? "PRODUCCIÓN" : "LABORATORIO"}</td></tr>
      <tr><th>Nombre</th><td>${esc(i.label)}</td></tr><tr><th>Creada</th><td>${esc(i.createdAt)}</td></tr>
      <tr><th>Respaldo</th><td>N.º ${i.number} de 2</td></tr><tr><th>Huella del archivo</th><td class="mono small">${esc(i.fileSha256)}</td></tr></table>
      <p class="small">Compara la huella de la clave con la autorizada en SmartNFC y la del archivo con el registro de la ceremonia.</p>`;
  } catch (e) { out.innerHTML = `<p class="err">✖ ${esc((e as Error).message)}</p>`; }
  finally { inp("vx-pass").value = ""; }
}

function syncTask() { const v = inp("t-verify").checked; $("ceremony").hidden = v; $("verify").hidden = !v; }

function init() {
  $("version").textContent = `Versión ${CEREMONY_VERSION} · compilación ${__BUILD_SHA256__.slice(0, 12)}`;
  netStatus(); addEventListener("online", netStatus); addEventListener("offline", netStatus);
  for (const id of ["t-new", "t-verify"]) inp(id).addEventListener("change", syncTask);
  for (const id of ["p-lab", "p-prod"]) inp(id).addEventListener("change", () => { $("prod-box").hidden = !inp("p-prod").checked; });
  $("create").addEventListener("click", () => void onCreate());
  const canHide = () => { $<HTMLButtonElement>("hide").disabled = !(inp("written").checked && !!st?.backups.every(b => b.downloaded)); };
  for (const n of [1, 2] as const) $(`d${n}`).addEventListener("click", () => { const b = st?.backups[n - 1]; if (b?.text) { download(b.filename, b.text); b.downloaded = true; canHide(); } });
  inp("written").addEventListener("change", canHide);
  $("hide").addEventListener("click", onHide);
  $("v1").addEventListener("click", () => void onVerify(1)); $("v2").addEventListener("click", () => void onVerify(2));
  $("d-reg").addEventListener("click", () => { if (st?.registration) download(st.registration.filename, st.registration.text); });
  $("finish").addEventListener("click", () => { st = null; location.reload(); });
  $("vx").addEventListener("click", () => void onVerifyExisting());
  $("vx-clear").addEventListener("click", () => { inp("vx-pass").value = ""; inp("vx-file").value = ""; $("vx-r").innerHTML = ""; });
  addEventListener("beforeunload", e => { if (st && !st.registration) e.preventDefault(); });
  syncTask();
}
init();
