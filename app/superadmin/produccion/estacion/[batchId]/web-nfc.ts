// SmartNFC Core · P3b — adaptadores NFC del navegador para la estación.
// REAL: Web NFC (Chrome para Android, contexto seguro). SIMULACIÓN: chips ficticios en memoria, solo en sesiones SIMULATED.
// Ninguno decide nada: devuelven lecturas crudas que el servidor clasifica. Nunca se usa makeReadOnly().
export type ClientRecord = { recordType: string; data: string };
export type ClientReading = { ok: true; uid: string; records: ClientRecord[] } | { ok: false; errorName: string };
export type WriteOutcome = { ok: true } | { ok: false; errorName: string };

export interface NfcAdapter {
  readonly kind: "REAL" | "SIMULATED";
  available(): boolean;
  readOnce(signal: AbortSignal, timeoutMs: number): Promise<ClientReading>;
  writeUrl(url: string, signal: AbortSignal): Promise<WriteOutcome>;
}

type NdefRecordLike = { recordType: string; encoding?: string; data?: DataView };
type ReadingEventLike = Event & { serialNumber?: string; message?: { records: NdefRecordLike[] } };
type NdefReaderLike = EventTarget & {
  scan(o?: { signal?: AbortSignal }): Promise<void>;
  write(m: { records: { recordType: string; data: string }[] }, o?: { overwrite?: boolean; signal?: AbortSignal }): Promise<void>;
};
type NdefCtor = new () => NdefReaderLike;

function decode(records: NdefRecordLike[]): ClientRecord[] {
  return records.slice(0, 8).map(r => {
    let data = "";
    try {
      if (r.data && ["url", "absolute-url", "text"].includes(r.recordType))
        data = new TextDecoder(r.recordType === "text" ? (r.encoding || "utf-8") : "utf-8").decode(r.data);
    } catch { data = ""; }
    return { recordType: String(r.recordType).slice(0, 32), data: data.slice(0, 400) };
  });
}
const errName = (e: unknown) => (e instanceof Error || (e && typeof e === "object" && "name" in e) ? String((e as { name: string }).name) : "Error");

export function realAdapter(): NfcAdapter {
  const Ctor = (globalThis as unknown as { NDEFReader?: NdefCtor }).NDEFReader;
  return {
    kind: "REAL",
    available: () => typeof Ctor === "function" && window.isSecureContext,
    readOnce(signal, timeoutMs) {
      return new Promise(resolve => {
        if (!Ctor) return resolve({ ok: false, errorName: "NotSupportedError" });
        const ctrl = new AbortController();
        let done = false;
        const finish = (r: ClientReading) => { if (done) return; done = true; clearTimeout(t); ctrl.abort(); resolve(r); };
        const t = setTimeout(() => finish({ ok: false, errorName: "TimeoutError" }), timeoutMs);
        signal.addEventListener("abort", () => finish({ ok: false, errorName: "AbortError" }));
        const reader = new Ctor();
        reader.addEventListener("reading", ev => {
          const e = ev as ReadingEventLike;
          finish({ ok: true, uid: e.serialNumber ?? "", records: decode([...(e.message?.records ?? [])]) });
        });
        reader.addEventListener("readingerror", () => finish({ ok: false, errorName: "ReadError" }));
        reader.scan({ signal: ctrl.signal }).catch(e => finish({ ok: false, errorName: errName(e) }));
      });
    },
    async writeUrl(url, signal) {
      if (!Ctor) return { ok: false, errorName: "NotSupportedError" };
      try {
        // overwrite:false — el chip debe estar vacío (la lectura previa ya lo comprobó en el servidor).
        await new Ctor().write({ records: [{ recordType: "url", data: url }] }, { overwrite: false, signal });
        return { ok: true };
      } catch (e) { return { ok: false, errorName: errName(e) }; }
    },
  };
}

// ─── SIMULACIÓN ──────────────────────────────────────────────────────────────────────────────────────────
export type SimChip = { id: string; label: string; uid: string; records: ClientRecord[]; unreadable?: boolean };
export type SimControls = { chipId: string; noUid: boolean; failWrite: boolean; corruptAfterWrite: boolean };

export function simChips(): SimChip[] {
  return [
    { id: "blankA", label: "Chip A virgen", uid: "04:5a:00:00:00:00:a1", records: [] },
    { id: "blankB", label: "Chip B virgen", uid: "04:5b:00:00:00:00:b2", records: [] },
    { id: "foreign", label: "Chip con contenido ajeno", uid: "04:5c:00:00:00:00:c3", records: [{ recordType: "url", data: "https://example.com/otro" }] },
    { id: "otherId", label: "Chip con otra identidad SmartNFC", uid: "04:5d:00:00:00:00:d4", records: [{ recordType: "url", data: "https://www.smartnfc.cl/pet/SIMOTRAIDENTIDAD0000000000?s=nfc" }] },
    { id: "unreadable", label: "Chip ilegible", uid: "", records: [], unreadable: true },
  ];
}

/** Adaptador simulado: lee/escribe el chip seleccionado en el panel de simulación tras una breve espera. */
export function simAdapter(chips: SimChip[], controls: () => SimControls): NfcAdapter {
  const wait = (signal: AbortSignal) => new Promise<boolean>(res => { const t = setTimeout(() => res(true), 350); signal.addEventListener("abort", () => { clearTimeout(t); res(false); }); });
  const chip = () => chips.find(c => c.id === controls().chipId)!;
  return {
    kind: "SIMULATED",
    available: () => true,
    async readOnce(signal) {
      if (!(await wait(signal))) return { ok: false, errorName: "AbortError" };
      const c = chip();
      if (c.unreadable) return { ok: false, errorName: "ReadError" };
      return { ok: true, uid: controls().noUid ? "" : c.uid, records: c.records.map(r => ({ ...r })) };
    },
    async writeUrl(url, signal) {
      if (!(await wait(signal))) return { ok: false, errorName: "AbortError" };
      const c = chip();
      if (c.unreadable || controls().failWrite) return { ok: false, errorName: "NetworkError" };
      if (c.records.length) return { ok: false, errorName: "NotAllowedError" };
      c.records = [{ recordType: "url", data: controls().corruptAfterWrite ? url.replace(/\?s=nfc$/, "?s=nfx") : url }];
      return { ok: true };
    },
  };
}
