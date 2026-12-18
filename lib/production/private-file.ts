// SmartNFC Core · E1.2 — huella del archivo privado de un lote, idéntica en el servidor y en el navegador.
// Se calcula sobre el CONTENIDO normalizado (sin BOM inicial, finales de línea unificados, sin saltos finales) porque
// navegadores y sistemas pueden quitar la BOM o convertir los finales de línea al guardar la descarga; cualquier otro
// cambio (un código, una fila, una columna) cambia la huella. Nunca se guarda ni se envía el contenido: solo la huella.
export function normalizePrivateFileText(text: string) {
  return text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}
