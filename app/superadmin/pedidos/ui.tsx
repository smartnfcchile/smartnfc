// C3a · Piezas visuales de SUPERADMIN › Pedidos.
const TONES = {
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200",
  red: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200",
  slate: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
} as const;
export const Chip = ({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap ${TONES[tone]}`}>{children}</span>
);
