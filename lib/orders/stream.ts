// C3b.2 · Respuestas en flujo continuo para descargas de pedidos (originales y exportaciones). Evita cargar respuestas
// grandes de una vez y permite superar el límite de 4,5 MB de las respuestas no transmitidas en Vercel (a verificar en la
// prueba real autorizada). Solo para rutas ya autorizadas en servidor.
const CHUNK = 256 * 1024;

/** Convierte bytes o texto en un flujo de trozos de 256 KB. */
export function chunkedStream(body: Uint8Array | string): ReadableStream<Uint8Array> {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.subarray(offset, Math.min(offset + CHUNK, bytes.length)));
      offset += CHUNK;
    },
  }, { highWaterMark: 1 });
}

/** Encabezados privados comunes: sin caché compartida, sin interpretación de contenido. */
export const privateDownloadHeaders = (type: string, disposition: string, size?: number): Record<string, string> => ({
  "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'", "Content-Disposition": disposition,
  ...(size !== undefined ? { "Content-Length": String(size) } : {}),
});
