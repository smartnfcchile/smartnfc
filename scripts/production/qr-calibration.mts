// SmartNFC Core · E1.5 — genera la hoja de calibración de QR de 10 a 15 mm (códigos ficticios, sin red ni base de datos).
// Uso: npx tsx scripts/production/qr-calibration.mts <archivo.pdf FUERA del repositorio>
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCalibrationPdf } from "../../lib/production/qr-calibration";

const repo = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const out = process.argv[2] && resolve(process.argv[2]);
if (!out || !out.toLowerCase().endsWith(".pdf") || out.toLowerCase().startsWith((repo + sep).toLowerCase())) {
  console.error("ERROR: indica un archivo .pdf fuera del repositorio."); process.exit(1);
}
const bytes = await renderCalibrationPdf();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, bytes);
console.log(`${out}\nSHA-256 ${createHash("sha256").update(bytes).digest("hex")}`);
