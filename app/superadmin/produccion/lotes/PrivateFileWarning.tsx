import Link from "next/link";
import { getBatchCreation } from "../../../../lib/production/new-batch";

// E1.2 — aviso en la ficha y en la orden de un lote creado con el asistente cuya entrega del archivo privado no está
// confirmada: no se debe fabricar hasta verificar el archivo (el asistente lo comprueba por su huella, sin enviarlo).
export default async function PrivateFileWarning({ batchId }: { batchId: string }) {
  const c = await getBatchCreation(batchId);
  if (c?.delivered && c.privateFileSha256) return <PrivateFileFingerprint file={c.privateFilename} sha={c.privateFileSha256} />;
  if (!c || c.delivered) return null;
  return <div role="alert" className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
    <p className="font-black">No fabricar todavía: falta confirmar el archivo privado de este lote</p>
    <p className="mt-1">El archivo <b className="break-all font-mono">{c.privateFilename}</b> se entregó una sola vez al crear el lote y su recepción no está confirmada.
      Sin él no se pueden generar las tarjetas de activación. Verifícalo en{" "}
      <Link href="/superadmin/produccion/lotes/nuevo" className="font-bold underline">Nuevo lote → Lotes creados recientemente</Link>.
      Si no aparece en ningún equipo ni respaldo, no envíes este lote al fabricante: retíralo en «Retirar el lote», al final de esta página, y crea otro. Los códigos no se pueden volver a generar. Si alguien ajeno pudo verlo, retira el lote aunque el archivo aparezca.</p>
  </div>;
}

// E1.3 — huella del archivo privado original (confirmado): se copia en el generador de tarjetas sin conexión, que rechaza
// un archivo con códigos modificados. Es una huella SHA-256, no un código: no permite activar ni reconstruir códigos.
function PrivateFileFingerprint({ file, sha }: { file: string; sha: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-800 dark:bg-slate-900">
    <p className="font-black text-slate-950 dark:text-white">Huella del archivo privado (para el generador de tarjetas)</p>
    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Archivo privado confirmado: <span className="break-all font-mono">{file}</span>. Copia esta huella en el generador de tarjetas sin conexión: si el archivo fue modificado, el generador lo rechaza.</p>
    <p className="mt-2 select-all break-all rounded-lg bg-slate-100 p-2 font-mono text-xs text-slate-950 dark:bg-slate-950 dark:text-white" data-testid="private-file-sha">{sha}</p>
  </div>;
}
