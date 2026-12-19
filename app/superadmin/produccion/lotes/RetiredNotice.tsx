import { isBatchRetired } from "../../../../lib/production/batch-retired";

// E1.9 — aviso en la ficha del lote y en la estación. Las operaciones se rechazan en el servidor; esto solo lo explica.
export default async function RetiredNotice({ batchId }: { batchId: string }) {
  if (!await isBatchRetired(batchId)) return null;
  return <div role="alert" className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-950 dark:bg-red-950 dark:text-red-100">
    <p className="font-black">LOTE RETIRADO — NO USAR</p>
    <p className="mt-1">Sus chapitas y tarjetas no pueden activarse. No se fabrica, recibe, programa, concilia ni embala. Si aparece una pieza o una tarjeta de este lote, apártala y destrúyela. El historial se conserva.</p>
  </div>;
}
