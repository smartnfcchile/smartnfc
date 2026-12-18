// Estilos y textos compartidos por las pantallas de Producción (mismo lenguaje visual del Superadmin).
export const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
export const field = "mt-1 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-950 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white";
export const btn = "inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40";
export const btnPrimary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
export const btnGhost = `${btn} border border-slate-300 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800`;
export const label = "block text-xs font-bold text-slate-600 dark:text-slate-300";
export const stat = "rounded-xl bg-slate-50 p-3 dark:bg-slate-950";
export const statKey = "text-[11px] font-bold uppercase tracking-wider text-slate-500";

/** Estado de activación leído de la solución de origen (PetTag). */
export const SOURCE_STATUS: Record<string, { text: string; cls: string }> = {
  UNASSIGNED: { text: "Sin activar", cls: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  ACTIVE: { text: "Activa", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  SUSPENDED: { text: "Suspendida", cls: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300" },
  REPLACED: { text: "Repuesta", cls: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300" },
  RETIRED: { text: "Retirada", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
};
export const PRODUCTION_STATUS: Record<string, string> = {
  REGISTERED: "Identidad registrada", PROGRAMMING: "En programación", PROGRAMMED: "Programada sin verificar",
  QC_APPROVED: "Aprobada (control de calidad)", QC_REVIEW: "En revisión", QC_REJECTED: "Rechazada (control de calidad)",
  RECONCILED: "Conciliada (chapita, chip y tarjeta)",
};
export const BATCH_STATUS: Record<string, string> = {
  APPROVED: "Manifiesto aprobado", IN_PRODUCTION: "En fabricación", RECEIVED: "Recibido", CLOSED: "Cerrado",
};
export const ORDER_STATUS = {
  ISSUED: { text: "Vigente", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  CANCELLED: { text: "Cancelada", cls: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
} as const;
/** Descarga un archivo generado en el navegador. */
export function saveFile(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const REGISTERED_NOTICE = "Una unidad registrada solo acredita el registro de su identidad digital. No significa que esté fabricada, aprobada, disponible para la venta ni que exista físicamente.";
