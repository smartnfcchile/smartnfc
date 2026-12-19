// SmartNFC Core · P3a — servidor estático del laboratorio NFC. Sin dependencias, sin base de datos, sin credenciales.
// Escucha SOLO en 127.0.0.1: el teléfono Android accede por el reenvío de puertos USB de Chrome (chrome://inspect),
// de modo que en el teléfono la página es http://localhost:<puerto> (contexto seguro) y nada queda expuesto en la red.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.NFC_LAB_PORT ?? 3213);
const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/index.html": ["index.html", "text/html; charset=utf-8"], "/lab-core.mjs": ["lab-core.mjs", "text/javascript; charset=utf-8"], "/lab-ui.mjs": ["lab-ui.mjs", "text/javascript; charset=utf-8"] };
const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob: mediastream:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
};

export function createLabServer() {
  return createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const f = req.method === "GET" ? FILES[path] : undefined;
    if (!f) { res.writeHead(path === "/favicon.ico" ? 204 : 404, HEADERS).end(); return; }
    res.writeHead(200, { ...HEADERS, "Content-Type": f[1] }).end(await readFile(join(DIR, f[0])));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  createLabServer().listen(PORT, "127.0.0.1", () => {
    console.log(`Laboratorio NFC P3a en http://localhost:${PORT}  (simulación: http://localhost:${PORT}/?sim=1)`);
    console.log("Solo loopback. En el teléfono: chrome://inspect → Port forwarding → " + `${PORT} → localhost:${PORT}`);
  });
}
