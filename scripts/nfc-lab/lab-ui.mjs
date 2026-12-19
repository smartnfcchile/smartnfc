// SmartNFC Core · P3a — interfaz del laboratorio NFC (adaptador Web NFC real y adaptador de SIMULACIÓN separado).
import { LAB_IDENTITIES, LAB_MARK, resolveIdentity, normalizeReading, classifyPreRead, evaluate, classifyError, logToCsv, interruptedEntry } from "./lab-core.mjs";

const $ = id => document.getElementById(id);
const SIM = new URLSearchParams(location.search).get("sim") === "1";
const ENV = SIM ? "SIMULACIÓN" : "HARDWARE REAL";
const KEY = SIM ? "nfcLab.sim" : "nfcLab.real";
const TIMEOUT_MS = 30000;

// ---------- Adaptador de SIMULACIÓN (solo con ?sim=1) ----------
const sim = SIM ? createSim() : null;
function createSim() {
  const chips = {
    blankA: { serial: "04:a1:00:00:00:00:01", records: [] },
    blankB: { serial: "04:b2:00:00:00:00:02", records: [] },
    foreign: { serial: "04:c3:00:00:00:00:03", records: [{ recordType: "url", data: "https://example.com/otro-contenido" }] },
    lab2: { serial: "04:d4:00:00:00:00:04", records: [{ recordType: "url", data: LAB_IDENTITIES[1].nfcUrl }] },
    sameExpected: { serial: "04:e5:00:00:00:00:05", records: [] },
    unreadable: { serial: "", records: [], unreadable: true },
  };
  const state = { readers: new Set(), pendingWrite: null, chips };
  const err = (name, msg) => Object.assign(new Error(msg), { name });
  const guard = () => {
    if ($("simUnsupported").checked) throw err("NotSupportedError", "simulado: sin adaptador NFC");
    if ($("simDeny").checked) throw err("NotAllowedError", "simulado: permiso denegado");
    if ($("simDisabled").checked) throw err("NotReadableError", "simulado: NFC desactivado");
  };
  const current = () => {
    const k = $("simChip").value, c = chips[k];
    if (k === "sameExpected" && cur.identity && !c.records.length) c.records = [{ recordType: "url", data: cur.identity.nfcUrl }];
    return c;
  };
  class SimNDEFReader extends EventTarget {
    async scan({ signal } = {}) {
      guard();
      state.readers.add(this);
      signal?.addEventListener("abort", () => state.readers.delete(this));
    }
    write(message, { overwrite = true, signal } = {}) {
      return new Promise((resolve, reject) => {
        try { guard(); } catch (e) { return reject(e); }
        state.pendingWrite = { message, overwrite, resolve, reject };
        signal?.addEventListener("abort", () => { if (state.pendingWrite?.resolve === resolve) { state.pendingWrite = null; reject(err("AbortError", "abortado")); } });
      });
    }
  }
  function tap() {
    const c = current();
    if (state.pendingWrite) {
      const w = state.pendingWrite; state.pendingWrite = null;
      if (c.unreadable) return w.reject(err("NetworkError", "simulado: chip ilegible"));
      if ($("simFailWrite").checked) return w.reject(err("NetworkError", "simulado: transferencia fallida"));
      if (!w.overwrite && c.records.length) return w.reject(err("NotAllowedError", "simulado: el chip ya tiene registros y overwrite=false"));
      c.records = w.message.records.map(r => ({ recordType: r.recordType, data: r.data }));
      if ($("simCorrupt").checked) c.records = [{ recordType: "url", data: "https://www.smartnfc.cl/pet/LABP3A000000000000000000009?s=nfc" }];
      return w.resolve();
    }
    for (const r of [...state.readers]) {
      if (c.unreadable) { r.dispatchEvent(new Event("readingerror")); continue; }
      const ev = new Event("reading");
      ev.serialNumber = $("simNoUid").checked ? "" : c.serial;
      ev.message = { records: c.records.map(x => ({ recordType: x.recordType, data: x.data, simulated: true })) };
      r.dispatchEvent(ev);
    }
  }
  return { Reader: SimNDEFReader, tap, state };
}

const Reader = SIM ? sim.Reader : globalThis.NDEFReader;

// ---------- Decodificación de registros reales ----------
function decodeRecords(records) {
  return [...(records ?? [])].map(r => {
    if (r.simulated) return { recordType: r.recordType, data: r.data };
    let data = "";
    try {
      if (r.data && ["url", "absolute-url", "text"].includes(r.recordType))
        data = new TextDecoder(r.recordType === "text" ? (r.encoding || "utf-8") : "utf-8").decode(r.data);
    } catch { data = ""; }
    return { recordType: r.recordType, mediaType: r.mediaType ?? "", data };
  });
}

// ---------- Estado de la unidad en curso ----------
let cur = fresh();
function fresh() { return { id: null, identity: null, source: null, pre: null, preClass: null, mode: null, write: null, removalConfirmedAt: null, post: null, ctrl: null }; }
const saveProgress = step => localStorage.setItem(`${KEY}.inProgress`, JSON.stringify({
  id: cur.id, step, label: cur.identity?.label, publicCode: cur.identity?.publicCode, source: cur.source, mode: cur.mode,
  preState: cur.preClass?.state, preSerial: cur.pre?.reading?.serial, writeStatus: cur.write ? (cur.write.ok ? "ok" : "fallida") : (step === "escritura" ? "en curso" : ""),
  writtenUrl: cur.mode === "WRITE" ? cur.identity?.nfcUrl : "" }));
const clearProgress = () => localStorage.removeItem(`${KEY}.inProgress`);
const loadLog = () => { try { return JSON.parse(localStorage.getItem(`${KEY}.log`) ?? "[]"); } catch { return []; } };
const saveLog = l => localStorage.setItem(`${KEY}.log`, JSON.stringify(l));
const now = () => new Date().toISOString();

function addLog(entry) { const l = loadLog(); l.push(entry); saveLog(l); renderLog(); }
function renderLog() {
  $("logEnv").textContent = ENV;
  $("logBody").innerHTML = "";
  for (const e of loadLog().slice().reverse()) {
    const tr = document.createElement("tr");
    for (const v of [e.at.replace("T", " ").slice(0, 19), e.label ?? "—", e.source ?? "—", e.result, [...(e.reasons ?? []), ...(e.notes ?? [])].join(" · ")]) {
      const td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
    }
    $("logBody").appendChild(tr);
  }
}
function kv(el, pairs) {
  el.innerHTML = "";
  for (const [k, v] of pairs) { const a = document.createElement("div"); a.textContent = k; const b = document.createElement("div"); b.className = "mono"; b.textContent = v; el.append(a, b); }
}
function status(el, text, cls = "") { el.textContent = text; el.className = `status ${cls}`; }
function setButtons() {
  const has = !!cur.identity, busy = !!cur.ctrl;
  $("btnPre").disabled = !has || busy || !!cur.pre;
  const canWrite = cur.preClass && (cur.preClass.state === "BLANK" || (cur.preClass.state === "OTHER" && $("authOverwrite").checked));
  $("btnWrite").disabled = busy || !canWrite || !!cur.mode;
  $("btnVerifyOnly").disabled = busy || cur.preClass?.state !== "SAME" || !!cur.mode;
  $("btnRemoved").disabled = busy || !cur.mode || (cur.mode === "WRITE" && !cur.write?.ok) || !!cur.removalConfirmedAt;
  $("btnPost").disabled = busy || !cur.removalConfirmedAt || !!cur.post;
  $("btnCancel").disabled = !busy;
  $("btnCam").disabled = busy; $("btnManual").disabled = busy;
}

// ---------- Diagnóstico ----------
async function diagnose() {
  const perm = await (async () => { try { return (await navigator.permissions.query({ name: "nfc" })).state; } catch { return "no consultable"; } })();
  kv($("diagKv"), [
    ["Modo", ENV],
    ["Contexto seguro", String(window.isSecureContext)],
    ["Origen", location.origin],
    ["Web NFC (NDEFReader)", SIM ? "simulado" : ("NDEFReader" in window ? "disponible" : "NO disponible")],
    ["Permiso NFC", SIM ? "simulado" : perm],
    ["Cámara + BarcodeDetector", "BarcodeDetector" in window ? "disponible" : "NO disponible (usar entrada manual)"],
    ["Navegador", navigator.userAgent],
  ]);
  if (!SIM && !("NDEFReader" in window)) status($("idStatus"), "Web NFC no está disponible en este navegador. Requiere Chrome para Android 89+ en contexto seguro (HTTPS o localhost). En iPhone y en computadores no existe: usar la alternativa manual con una app NFC (ver instrucciones).", "bad");
}

// ---------- Identidad ----------
function setIdentity(res) {
  if (cur.ctrl) return;
  if (!res.ok) { status($("idStatus"), `RECHAZADO: ${res.message}`, "bad"); return; }
  cur = fresh();
  cur.id = `${res.identity.label}-${Date.now()}`; cur.identity = res.identity; cur.source = res.source;
  kv($("identityKv"), [["Unidad", res.identity.label], ["Código público", res.identity.publicCode], ["URL NFC a escribir", res.identity.nfcUrl], ["Origen", res.source === "QR" ? "QR escaneado" : "ENTRADA MANUAL (diagnóstico)"]]);
  const prior = loadLog().some(e => e.publicCode === res.identity.publicCode && e.result === "APROBADO");
  status($("idStatus"), prior ? "Atención: esta unidad ya fue aprobada antes en este registro. Continuar solo como reprocesamiento controlado." : "Identidad cargada. Lee el chip.", prior ? "warn" : "ok");
  for (const id of ["preKv", "postKv"]) $(id).innerHTML = "";
  status($("preStatus"), "—"); status($("writeStatus"), "Una escritura exitosa NO aprueba la unidad: falta la verificación independiente."); status($("postStatus"), "—");
  $("result").className = "result hidden"; $("authWrap").classList.add("hidden"); $("authOverwrite").checked = false;
  saveProgress("identidad");
  setButtons();
}
let stream = null;
async function startCamera() {
  if (!("BarcodeDetector" in window)) { status($("idStatus"), "Escaneo con cámara no disponible en este navegador: usa la entrada manual (solo diagnóstico).", "warn"); return; }
  try {
    const det = new BarcodeDetector({ formats: ["qr_code"] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const v = $("video"); v.srcObject = stream; v.classList.remove("hidden"); $("btnCamStop").classList.remove("hidden"); await v.play();
    status($("idStatus"), "Apunta la cámara al QR de UNA unidad…");
    const loop = async () => {
      if (!stream) return;
      try { const codes = await det.detect(v); if (codes.length) { const raw = codes[0].rawValue; stopCamera(); setIdentity(resolveIdentity(raw)); return; } } catch {}
      setTimeout(loop, 250);
    };
    loop();
  } catch (e) { stopCamera(); status($("idStatus"), `Cámara no disponible: ${e.name}. Usa la entrada manual (solo diagnóstico).`, "bad"); }
}
function stopCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; $("video").classList.add("hidden"); $("btnCamStop").classList.add("hidden"); }

// ---------- Operaciones NFC ----------
function readOnce() {
  return new Promise((resolve, reject) => {
    const ctrl = new AbortController(); cur.ctrl = ctrl; setButtons();
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(t); ctrl.abort(); cur.ctrl = null; setButtons(); fn(v); };
    const t = setTimeout(() => finish(reject, Object.assign(new Error("tiempo agotado"), { name: "TimeoutError" })), TIMEOUT_MS);
    ctrl.signal.addEventListener("abort", () => finish(reject, Object.assign(new Error("cancelada"), { name: "AbortError" })));
    let reader;
    try { reader = new Reader(); } catch (e) { return finish(reject, e); }
    reader.addEventListener("reading", ev => finish(resolve, { ok: true, at: Date.now(), reading: normalizeReading({ serialNumber: ev.serialNumber, records: decodeRecords(ev.message?.records) }) }));
    reader.addEventListener("readingerror", () => finish(reject, Object.assign(new Error("chip ilegible"), { name: "ReadError" })));
    reader.scan({ signal: ctrl.signal }).catch(e => finish(reject, e));
  });
}
function noReader() { return !Reader ? Object.assign(new Error("sin Web NFC"), { name: "NotSupportedError" }) : null; }

async function doPre() {
  const nr = noReader(); if (nr) return fail("preStatus", "lectura previa", nr);
  status($("preStatus"), "Acerca el chip a la parte trasera del teléfono…");
  saveProgress("lectura previa");
  try {
    const r = await readOnce();
    cur.pre = r; cur.preClass = classifyPreRead(r.reading, cur.identity);
    kv($("preKv"), [["UID (complementario)", r.reading.serial || "no disponible"], ["Registros", r.reading.records.length ? r.reading.records.map(x => `${x.recordType}: ${x.data || x.mediaType}`).join("\n") : "(ninguno)"]]);
    status($("preStatus"), cur.preClass.message, cur.preClass.state === "OTHER" ? "warn" : "ok");
    $("authWrap").classList.toggle("hidden", cur.preClass.state !== "OTHER");
    saveProgress("contenido previo leído");
  } catch (e) { fail("preStatus", "lectura previa", e); }
  setButtons();
}
async function doWrite() {
  const nr = noReader(); if (nr) return fail("writeStatus", "escritura", nr);
  cur.mode = "WRITE";
  const overwrite = cur.preClass.state === "OTHER" && $("authOverwrite").checked;
  status($("writeStatus"), "Acerca el MISMO chip para escribir…");
  saveProgress("escritura");
  const ctrl = new AbortController(); cur.ctrl = ctrl; setButtons();
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; ctrl.abort(); }, TIMEOUT_MS);
  try {
    // Nunca se usa makeReadOnly(): el chip queda reescribible. overwrite=false salvo autorización expresa.
    await new Reader().write({ records: [{ recordType: "url", data: cur.identity.nfcUrl }] }, { overwrite, signal: ctrl.signal });
    cur.write = { ok: true, at: Date.now() };
    status($("writeStatus"), "La escritura informó éxito. Esto NO aprueba la unidad. Retira el chip y verifica.", "warn");
  } catch (e0) {
    const e = timedOut ? Object.assign(new Error("tiempo agotado"), { name: "TimeoutError" }) : e0;
    cur.write = { ok: false, at: Date.now(), error: classifyError(e).text };
    clearTimeout(t); cur.ctrl = null;
    fail("writeStatus", "escritura", e);
  } finally { clearTimeout(t); cur.ctrl = null; setButtons(); }
}
function doVerifyOnly() { cur.mode = "VERIFY"; status($("writeStatus"), "Sin escritura: el chip ya tenía la URL esperada. Retira el chip y verifica.", "warn"); saveProgress("solo verificación"); setButtons(); }
function doRemoved() { cur.removalConfirmedAt = Date.now(); status($("postStatus"), "Ahora vuelve a acercar el chip para la lectura de verificación."); saveProgress("retiro confirmado"); setButtons(); }
async function doPost() {
  const nr = noReader(); if (nr) return fail("postStatus", "verificación", nr);
  status($("postStatus"), "Acerca el chip para la lectura de verificación…");
  saveProgress("verificación");
  try {
    cur.post = await readOnce();
    kv($("postKv"), [["UID (complementario)", cur.post.reading.serial || "no disponible"], ["Registros leídos", cur.post.reading.records.map(x => `${x.recordType}: ${x.data || x.mediaType}`).join("\n") || "(ninguno)"]]);
  } catch (e) {
    if (e?.name === "AbortError") return fail("postStatus", "verificación", e);
    cur.post = { ok: false, at: Date.now(), error: classifyError(e).text };
  }
  conclude();
}
function conclude(extraResult) {
  const prior = loadLog().some(e => e.publicCode === cur.identity?.publicCode && e.result === "APROBADO");
  const ev = extraResult ?? evaluate({ identity: cur.identity, source: cur.source, mode: cur.mode, pre: cur.pre ? { ...cur.pre, classification: cur.preClass?.state } : null, write: cur.write, removalConfirmedAt: cur.removalConfirmedAt, post: cur.post, previouslyApproved: prior });
  const rec = cur.post?.ok ? cur.post.reading.records.find(r => r.recordType !== "empty") : null;
  addLog({ id: cur.id, at: now(), environment: ENV, label: cur.identity?.label, publicCode: cur.identity?.publicCode, source: cur.source, mode: cur.mode ?? "",
    preState: cur.preClass?.state ?? "", preSerial: cur.pre?.reading?.serial ?? "", writeStatus: cur.write ? (cur.write.ok ? "informó éxito" : `fallida: ${cur.write.error}`) : (cur.mode === "VERIFY" ? "sin escritura" : ""),
    writtenUrl: cur.mode === "WRITE" ? cur.identity?.nfcUrl : "", postSerial: cur.post?.reading?.serial ?? "", readUrl: rec?.data ?? "",
    result: ev.result, reasons: ev.reasons, notes: ev.notes });
  const r = $("result"); r.textContent = `${ev.result}${SIM ? " (SIMULADO)" : ""}`; r.className = `result ${ev.result === "SOLO DIAGNÓSTICO" ? "DIAG" : ev.result}`;
  status($("postStatus"), [...ev.reasons, ...ev.notes].join("\n") || "Sin observaciones.", ev.result === "APROBADO" ? "ok" : ev.result === "SOLO DIAGNÓSTICO" ? "warn" : "bad");
  clearProgress();
  cur.mode = cur.mode ?? "FIN"; cur.removalConfirmedAt = cur.removalConfirmedAt ?? 1; cur.post = cur.post ?? { ok: false };
  setButtons();
}
function fail(statusId, step, e) {
  const c = classifyError(e);
  status($(statusId), `Error en ${step}: ${c.text}`, "bad");
  const notes = cur.source === "QR" ? [] : ["Identidad ingresada manualmente: no hay evidencia de lectura del QR físico."];
  if (step === "escritura") notes.push("El chip puede haber quedado en estado desconocido: antes de reintentar, repetir la lectura previa.");
  conclude({ result: c.code === "CANCELLED" ? "CANCELADO" : "RECHAZADO", reasons: [`${step}: ${c.text}`], notes });
}
function cancel() { cur.ctrl?.abort(); }

// ---------- Exportación ----------
function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => now().replace(/[-:]/g, "").slice(0, 15);
const tag = SIM ? "SIMULACION" : "HARDWARE-REAL";

// ---------- Inicio ----------
$("modeBanner").textContent = SIM ? "MODO SIMULACIÓN — ningún resultado de esta página proviene de hardware real." : "MODO HARDWARE REAL — Web NFC del teléfono.";
$("modeBanner").className = `banner ${SIM ? "sim" : "real"}`;
if (SIM) $("simPanel").classList.remove("hidden");
const pending = localStorage.getItem(`${KEY}.inProgress`);
if (pending) {
  try { const e = interruptedEntry(JSON.parse(pending), now(), ENV); addLog(e); $("interrupted").textContent = `${e.label ?? "Unidad"}: ${e.reasons[0]}`; $("interrupted").classList.remove("hidden"); } catch {}
  clearProgress();
}
$("btnCam").onclick = startCamera; $("btnCamStop").onclick = stopCamera;
$("btnManual").onclick = () => setIdentity(resolveIdentity($("manual").value, { manual: true }));
$("btnPre").onclick = doPre; $("btnWrite").onclick = doWrite; $("btnVerifyOnly").onclick = doVerifyOnly;
$("btnRemoved").onclick = doRemoved; $("btnPost").onclick = doPost; $("btnCancel").onclick = cancel;
$("authOverwrite").onchange = setButtons;
// «Siguiente unidad» sin resultado: si ya se intentó escribir, el progreso se conserva y se registrará como INTERRUMPIDO.
$("btnNext").onclick = () => { if (cur.ctrl) return; if (!cur.write && cur.mode !== "WRITE") clearProgress(); location.reload(); };
$("btnPerm").onclick = diagnose;
$("btnCsv").onclick = () => download(`laboratorio-nfc-p3a-${tag}-${stamp()}.csv`, logToCsv(loadLog(), ENV), "text/csv;charset=utf-8");
$("btnJson").onclick = () => download(`laboratorio-nfc-p3a-${tag}-${stamp()}.json`, JSON.stringify({ mark: LAB_MARK, environment: ENV, exportedAt: now(), entries: loadLog() }, null, 2), "application/json");
$("btnClear").onclick = () => { saveLog([]); renderLog(); };
if (SIM) { $("btnSimTap").onclick = () => sim.tap(); $("btnSimQr").onclick = () => setIdentity(resolveIdentity($("simQr").value)); }
window.__nfcLab = { sim, env: ENV };
diagnose(); renderLog(); setButtons();
