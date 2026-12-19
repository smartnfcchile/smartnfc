# SmartNFC Core — E1.8: paquete estándar de fabricación para proveedores

Estado: **implementado en `feat/core-p3b-programming-station`, no fusionado ni desplegado.** Sin migraciones. Continúa E1.7 (`CORE_E1_7_PRODUCTION_ORDERS.md`).

## 1. Qué recibe el proveedor

Un ZIP por orden vigente, `<orden>-paquete.zip`, con una carpeta que lleva el nombre de la orden:

| Archivo | Contenido |
|---|---|
| `INSTRUCCIONES.txt` | Qué trae el paquete, cómo comprobarlo, reglas de impresión del QR y de unidades. |
| `orden.pdf` | Portada: modelos, cantidades, especificaciones y huellas. Sin QR. |
| `planchas/<SKU>.pdf` | Planchas vectoriales del modelo, a escala 1:1. Cada archivo empieza con su propia portada. |
| `unidades.csv` | Una fila por pieza. Mismo formato que el CSV de la orden. |
| `especificaciones.csv` | Medidas, material, chip, tamaño de QR, zona de silencio y páginas por modelo. |
| `MANIFIESTO.json` | Orden, revisión, proveedor, cantidades por SKU, y tamaño y SHA-256 de cada uno de los demás archivos. |

El paquete sale **solo de la instantánea guardada** de la orden, cuya huella se verifica en cada descarga. No lee el catálogo ni el lote actual. Si la orden toma parte del lote, solo aparecen sus unidades. La misma orden produce siempre los mismos bytes con la misma versión del generador.

**El manifiesto protege contra daños y mezclas de archivos, no contra una sustitución completa del ZIP:** quien cambie el ZIP puede rehacer el manifiesto. Por eso la pantalla muestra el SHA-256 del ZIP, que debe comunicarse al proveedor por otro medio.

## 2. Entrega

`releaseOrderPackage` (`lib/production/orders.ts`) arma el ZIP en el servidor y lo devuelve únicamente después de guardar, en una transacción con la orden bloqueada:

- la entrega al proveedor de E1.7 (`PRODUCTION_ORDER_HANDOFF`, una sola vez);
- cada descarga, con el SHA-256 y el tamaño del archivo (`PRODUCTION_ORDER_PACKAGE`).

Si el registro falla no hay archivo. Si se pierde la conexión después, la entrega queda registrada aunque el archivo no haya llegado: es el lado conservador, y el paquete puede volver a descargarse.

## 3. Órdenes canceladas

No entregan paquete, planchas ni CSV. Si la cancelación ocurre mientras se arma el ZIP, el servidor lo rechaza al registrar. Conservan su historial, el JSON original (bytes intactos) y un resumen PDF marcado `ORDEN CANCELADA — NO FABRICAR`, sin ningún QR. **Cambio respecto de E1.7,** que entregaba planchas y CSV marcados.

Un archivo descargado antes de cancelar no puede retirarse: hay que avisar al proveedor. Las unidades siguen retenidas según E1.7.

## 4. Descargas antiguas

| Vía | Antes | Ahora |
|---|---|---|
| Planchas P2a (`/superadmin/produccion/fabricacion`) | PDF de todo el lote sin orden | No genera planchas. Valida el CSV y crea el manifiesto para registrar lotes históricos. |
| «CSV público» de Mascotas, lote comercial registrado | CSV con direcciones QR y NFC | Consulta interna sin direcciones, rotulada y auditada. |
| «CSV público», lote comercial histórico **sin registrar** | CSV con direcciones | Mismo formato, porque es lo que permite registrarlo. Rotulado `USO INTERNO - NO FABRICAR` y auditado. |
| QR PNG de una chapita comercial | PNG limpio | PNG con la franja `MUESTRA INTERNA — NO FABRICAR`. |
| Manifiesto en la ficha del lote | JSON sin registro | Se conserva: lo necesita el generador offline de tarjetas. Nombre `-USO-INTERNO` y auditoría. |
| Lotes LAB | Sin cambios | Sin cambios. |

**Límite:** esto cierra las descargas listas para fabricar; no es una barrera criptográfica. Las direcciones son públicas por naturaleza: un SUPERADMIN todavía puede obtenerlas del manifiesto, del CSV de un lote sin registrar o del JSON de una orden, y generar QR con otra herramienta. Esos usos quedan rotulados y, en los dos primeros, auditados.

## 5. Datos que nunca incluye

Códigos privados, sus huellas, claves, pepper, huella del archivo privado, identificadores internos, usuarios ni correos. Además de la revisión al emitir, los textos libres y las fichas de la orden se vuelven a comprobar contra los códigos privados existentes en cada descarga.

## 6. Pruebas

`npm run test:production:package` (PostgreSQL desechable). Lote ficticio de 100 unidades con una orden parcial de 20: QR leídos con un decodificador independiente, ZIP abierto con Python, ausencia de las otras 80 unidades, entrega única, fallo al registrar, orden alterada, cancelación antes y durante la descarga, zonas horarias, búsqueda de los 100 códigos privados y sus huellas, descargas antiguas y una orden de 1.000 unidades (1,3 MB).

### Pet: 147 o 152

No se perdió ninguna prueba. Las etapas anteriores sumaban **147 de Pet** (136 de integración y 11 unitarias) **más 5** de `password-reset-race.test.ts` (`npm run test:auth:reset`), que no es una suite Pet pero usa la misma base. E1.7 informó solo las 147. En E1.8 se ejecutaron las tres: 152. El número de pruebas `pet-*.test.ts` no varió entre P1 y E1.8.

El clúster SCRAM desechable debe crearse con `--lc-messages=C`: una prueba compara el mensaje de error de PostgreSQL en inglés.

## 7. Pendientes

1. Los SKU siguen en `REFERENCE`: ninguna orden comercial real puede emitirse hasta confirmarlos con muestras físicas.
2. Las instrucciones son generales. Faltan tolerancias, perforaciones y acabados, que dependen de esas muestras.
3. El tope de respuesta del servidor es 4,5 MB; se rechaza sobre 4 MB antes de registrar la entrega. Los lotes del asistente llegan a 1.000 unidades, muy por debajo.
