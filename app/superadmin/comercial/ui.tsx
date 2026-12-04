// B2.3 · Piezas visuales de Comercial (servidor). Mantienen el estilo general de SUPERADMIN.
import { STATUS_LABELS, type RequestStatus } from "../../../lib/commercial-requests/rules";
import { STATUS_TONE } from "../../../lib/commercial-requests/presentation";

export const StatusBadge = ({ status }: { status: RequestStatus }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_TONE[status]}`}>{STATUS_LABELS[status]}</span>
);
export const Folio = ({ folio, large = false }: { folio: string; large?: boolean }) => (
  <span className={`inline-block select-all rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono font-bold tracking-wide whitespace-nowrap ${large ? "text-xl" : "text-xs"}`}>{folio}</span>
);
export const FictitiousBadge = () => (
  <span className="inline-block whitespace-nowrap rounded-full border border-dashed border-amber-500 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">Dato ficticio · demostración</span>
);
