# SmartNFC Core · E1.3 — Generador gráfico de tarjetas de activación (sin conexión)

## Objetivo

Que el propietario (y quien él autorice) genere las tarjetas de activación de un lote comercial **sin Claude, terminal,
PowerShell ni internet**: un único archivo HTML que se abre con doble clic en Edge o Chrome (Windows).

## Protocolo: P3c v2 sin cambios

- Derivación v2: `base29(HMAC-SHA256(clave de tarjetas, "smartnfc.card.v2|<público>|<n.º tarjeta>|<SHA-256 del privado>"))`.
- `lib/production/card-protocol.ts` implementa la **misma** derivación con WebCrypto (navegador y Node). La prueba
  `production-card-generator.test.ts` la fija con vectores calculados con `card-kit.ts` antes de E1.3 y la compara con la
  implementación de consola en 300 vectores aleatorios. Una mutación de la derivación hace fallar esas pruebas.
- Manifiesto público de tarjetas, QR `SNFCCARD2:` y PDF de tarjetas: los mismos módulos de P3c (`activation-card.ts`,
  `card-pdf.ts`, este último extraído sin cambios de `card-kit.ts`). El generador de consola sigue funcionando igual.

## Entradas y validaciones

| Archivo | Validación |
|---|---|
| Archivo privado del lote (E1.2) | Encabezado, forma de códigos, mismo lote e identificación, tipo comercial, sin códigos públicos ni privados repetidos, exactamente una fila por unidad del manifiesto. |
| Huella del archivo privado | Copiada de la ficha del lote (visible solo tras confirmar la recepción en E1.2). El manifiesto de fabricación no contiene huellas de códigos privados, así que un código alterado con forma válida solo se detecta comparando la huella SHA-256 (misma normalización que E1.2). Sin huella o con huella distinta: rechazo. |
| Manifiesto de fabricación (P2a) | `parseManifest`: huella SHA-256, numeración 1…N, dominio, sin códigos privados. |
| Clave de tarjetas | Formato, huella `keyId` (detecta alteración), propósito LAB / PRODUCTION. La clave se importa como `CryptoKey` no exportable y sus bytes se borran. |

Cualquier cambio de archivo, huella u opción invalida la comprobación anterior (también si ocurre mientras se comprueba
o se genera) y obliga a comprobar de nuevo; se genera exactamente lo que se comprobó.

Modo **inicial** (tarjeta N.º 1 de todo el lote; exige confirmar que es la primera generación) o **reposición**
(una chapita, tarjeta N.º ≥ 2, motivo dañada —con destrucción— o extraviada —con cuarentena liberada—). SmartNFC sigue
siendo la autoridad: al importar rechaza una inicial repetida, un número de tarjeta que no es el siguiente, y una
reposición con la cuarentena abierta. Nunca quedan dos tarjetas vigentes.

## Salidas (separación estricta)

- **PRIVADO** `TARJETAS-IMPRENTA-CONFIDENCIAL-<lote>.pdf`: código privado + QR de control de embalaje (`SNFCCARD2:`, no
  sirve para activar ni contiene códigos). Solo propietario e imprenta de tarjetas; nunca al fabricante de chapitas.
- **PÚBLICO** `TARJETAS-MANIFIESTO-PUBLICO-<lote>.json`: manifiesto P3c v2 (solo SHA-256) para importar en la conciliación.
- **PÚBLICO** `EVIDENCIA-GENERACION-TARJETAS-<lote>.json`: lote, cantidades, `keyId` y propósito, huellas del manifiesto
  de fabricación, del archivo privado (normalizado), del manifiesto de tarjetas y del PDF, comprobaciones superadas y
  versión/compilación de la herramienta. Antes de entregar, la herramienta verifica que ningún archivo público contiene
  un código privado, un código de conciliación ni la clave (si ocurriera, no entrega nada).

## Sin red ni almacenamiento

- CSP en la página: `default-src 'none'`, `connect-src 'none'`, `form-action 'none'`, etc. Ningún recurso externo.
- Sin `localStorage`, `sessionStorage`, IndexedDB, cookies, caché ni service workers (verificado en el código compilado
  y en el navegador). Los archivos se leen en memoria y salen como descargas; «Terminar y borrar» recarga la página.

## Compilación

```
node tools/generador-tarjetas/build.mjs --out <carpeta fuera del repositorio>
```

Genera `Generador-Tarjetas-SmartNFC.html` (≈ 0,5 MB, con pdf-lib, qrcode y el protocolo incluidos) e
`INSTRUCCIONES-Generador-Tarjetas.txt`. Reproducible: imprime la huella SHA-256 del HTML. Usa esbuild de `node_modules`
(dependencia existente de tsx); no agrega dependencias.

## Pruebas

- `scripts/tests/production-card-generator.test.ts` (sin base): protocolo, archivo de clave, generación de 100 tarjetas,
  equivalencia con la consola, PDF, evidencia sin secretos, validaciones, reposiciones, clave de producción en memoria,
  herramienta compilada (CSP, sin APIs de red ni almacenamiento, reproducible).
- `scripts/tests/production-card-generator-integration.test.ts` (PostgreSQL desechable): lote real del asistente E1.2 →
  tarjetas de la herramienta → importación → conciliación P3c; reposición por daño y por extravío; sin tarjetas vigentes
  duplicadas; sin secretos en base ni auditoría.
- Aislamiento: la aplicación nunca importa `card-kit`, `card-protocol` ni `card-generation`.

## PDF

A4 (210 × 297 mm), 2 × 5 tarjetas de 85,6 × 54 mm con su contorno de corte. QR de 16 mm (25 módulos de 0,64 mm) con
zona de silencio de 4 módulos libre de texto. Cada texto se verifica al dibujarlo (dentro de la tarjeta y fuera de la
zona de silencio; si no, el PDF no se genera). El código privado usa 12 pt y se reduce, hasta un mínimo de 9 pt, si sus
caracteres son anchos.

## Límites conocidos

- La herramienta no conoce el estado de SmartNFC: el número de la tarjeta de reposición lo indica el operador (anterior
  + 1). Si se equivoca, SmartNFC rechaza la importación indicando el número correcto.
- La derivación es determinista: generar dos veces el mismo lote produce las mismas tarjetas. Reimprimir no crea tarjetas
  nuevas, pero sí copias físicas: las hojas defectuosas se destruyen (instrucciones).
- Otra clave válida (distinta de la del propietario) genera tarjetas con otra huella `keyId`, visible en la herramienta,
  en el PDF y en la evidencia. Desde E1.4 SmartNFC solo importa manifiestos de claves de producción AUTORIZADAS y la
  clave de producción se usa solo desde un respaldo cifrado.
- La lectura de los QR impresos no se comprobó con un lector en esta etapa (sin dependencias nuevas): queda para la
  prueba de impresión física. La geometría (módulo, zona de silencio) se verifica automáticamente.
- No hay claves definitivas de producción: la ceremonia de claves y respaldos corresponde a E1.4.

## Pendiente antes de publicar Core (decisión del propietario, 17-12-2026)

**No se reemiten códigos privados** de un lote cuyo archivo privado original se perdió. Procedimiento: auditar,
retirar de forma segura el lote afectado y crear otro con identidades nuevas, conservando la trazabilidad.

**Resuelto en E1.9:** el retiro de un lote Core está en su ficha («Retirar el lote»).
