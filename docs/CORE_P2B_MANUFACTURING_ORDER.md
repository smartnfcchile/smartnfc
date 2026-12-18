# SmartNFC Core — P2b: orden de fabricación por SKU

> **Actualizado por E1.7:** las órdenes ahora se guardan y reservan sus unidades. Las secciones 5 y 6 (sin persistencia, registro externo) y la emisión con SKU referenciales quedan reemplazadas por `docs/CORE_E1_7_PRODUCTION_ORDERS.md`. El formato de la orden y sus archivos no cambia.

Estado: implementado y validado en local (rama `feat/core-p2b-manufacturing-order`, base P1 `6667f7a`).
**No aprobado para producción.** Sin migraciones, sin tablas nuevas y sin dependencias nuevas.

P2b permite entregar al fabricante una orden **clara, reproducible y verificable**: un único PDF con una portada-resumen
y las planchas de QR vectoriales agrupadas por modelo (SKU), más el JSON congelado de la orden y el CSV público de
producción. Reutiliza P1 (`ProductSku`, `ProductionBatch`, `ProductUnit`) y P2a (manifiesto y generador vectorial).

## 1. Arquitectura

| Pieza | Archivo | Responsabilidad |
|---|---|---|
| Instantánea del lote | `lib/production/identity.ts` → `getOrderSnapshot` | Solo lectura: número permanente, código público, SKU asignado, estado de producción, estado de activación leído de `PetTag`, fichas de SKU, y verificación de que el manifiesto regenerado coincide con la huella aprobada. Sin códigos privados ni datos personales. |
| Acción de servidor | `app/superadmin/produccion/identity-actions.ts` → `orderSnapshotAction` | Exige SUPERADMIN (`requireSuperAdmin`) y valida el identificador. |
| Orden (módulo puro) | `lib/production/manufacturing-order.ts` | Elegibilidad, emisión de la orden congelada, huella, serialización, verificación, contraste con la base y CSV. Funciona en navegador y Node. |
| PDF (módulo puro) | `lib/production/order-pdf.ts` | Portada-resumen + planchas por SKU con el generador P2a. |
| Generador P2a | `lib/production/qr-sheet.ts` | Se separaron la distribución (`computeUnitsLayout`) y el dibujo (`drawQrPages`) para reutilizarlos. **El PDF de P2a sigue siendo idéntico byte a byte** (verificado en 4 configuraciones). |
| Interfaz | `app/superadmin/produccion/lotes/[batchId]/orden/` | Botón «Generar orden de fabricación» en el detalle del lote; flujo de 9 pasos y contraste de órdenes aprobadas. |

Todo se genera en el navegador: el servidor solo entrega la instantánea. Nada se guarda en la base.

## 2. Flujo de emisión

1. **Seleccionar unidades:** todo el lote, o números y rangos no correlativos (`1-19, 21, 41-60`), con un filtro opcional por uno o varios SKU. Desde la tabla del detalle del lote, las unidades marcadas llegan como selección inicial.
2. **Revisar elegibilidad.** Solo entran las unidades `UNASSIGNED` en origen, `REGISTERED` en producción y con un SKU activo de la misma familia. Cada exclusión muestra su motivo y sus números:
   - retirada, activada (ACTIVE o SUSPENDED) o reemplazada en origen;
   - estado de producción incompatible;
   - sin SKU, SKU deshabilitado o SKU de otra familia.

   Los números repetidos se consideran una sola vez y se informan. Los números o SKU inexistentes bloquean la emisión: **un filtro con SKU desconocidos nunca equivale a «todos»**, y el alcance queda vacío.
3. **Revisar la distribución por SKU:** cantidad, números, dimensiones y especificación (referencial o confirmada).
4. **Configurar el tamaño del QR por SKU**, en mm del símbolo **sin** la zona de silencio. El valor por defecto (20 mm) es una propuesta, no un mínimo validado. Si el QR con su zona de silencio no cabe en la pieza (por su diagonal, si es redonda), se muestra un aviso. No contempla perforaciones ni tolerancias: ver `CORE_E1_5_FABRICATION_CATALOG.md`.
5. **Configurar la plancha:** A4, A3 o personalizada; orientación, separación, margen, zona de silencio y tamaño del número. Se ingresan también el fabricante (opcional), la revisión y las observaciones.
6. **Previsualizar:** unidades, modelos y páginas.
7. **Generar la orden congelada.** Antes de emitir se vuelve a leer la base; si el lote cambió desde que se abrió la página, no se emite y se actualiza la vista.
8. **Descargar** el PDF completo, el PDF de un modelo, el JSON de la orden y el CSV de producción.

Identificador: `OF-{referencia del lote}-{fecha UTC compacta}-R{revisión}`, por ejemplo `OF-PET-COM-20261215-B5WKYY-20261215T203000Z-R1`.

## 3. Contenido de la orden

- **JSON** (`smartnfc.manufacturing-order` v1):
  - identificador, revisión, fecha de emisión, marca de demostración, fabricante y observaciones;
  - del lote: referencia, identificación, cantidad, **huella del manifiesto original**, versión y dominio;
  - configuración de impresión;
  - por SKU: código, nombre, dimensiones, material, chip, estado de especificación, tamaño de QR, cantidad y números;
  - por unidad: número permanente, etiqueta, código público, SKU y URL QR/NFC;
  - **huella SHA-256 de la orden**, calculada sobre un texto canónico, independiente de la del manifiesto.
- **PDF:**
  - portada con todo lo anterior, la tabla por SKU, los totales, las observaciones, ambas huellas y las instrucciones de impresión al 100 %;
  - material y chip sin validar aparecen como «pendiente de validación», nunca como definitivos;
  - luego una sección de planchas por SKU, cuyo encabezado identifica lote, orden, SKU, modelo, dimensiones, cantidad, tamaño de QR y números de la página;
  - QR vectoriales en negro 100 % K, con zona de silencio blanca, número permanente bajo cada QR y barra de control de 50 mm;
  - fuera de producción, cada página lleva **«DEMO — NO FABRICAR»**.
- **CSV:** UTF-8 con BOM y CRLF, en el mismo orden que las planchas. Columnas: `orden,lote,numero_fabricacion,etiqueta,sku,modelo,codigo_publico,url_qr,url_nfc`.

Ninguno de los tres contiene códigos privados de activación ni datos personales.

## 4. Verificación de integridad

- **Numeración:** nunca se recalcula. Cada unidad conserva el número y el código del manifiesto aprobado; agrupar por SKU solo cambia el orden de las planchas.
- **Reproducibilidad:**
  - el mismo JSON reproduce exactamente el mismo PDF, JSON y CSV (byte a byte);
  - la misma instantánea, configuración y fecha producen la misma huella;
  - una revisión o fecha distinta produce otra orden con la misma numeración.
- **Verificación de una orden recuperada** (`parseOrder`):
  - estructura, versión y dominio;
  - lote esperado: rechaza órdenes de otro lote;
  - revisión (1–99), fecha válida (sin lanzar excepciones) e identificador coherente;
  - configuración de impresión válida y QR que caben en la página;
  - etiquetas, URL, números y códigos sin duplicados;
  - agrupación, cantidades y números declarados por SKU;
  - huella interna y **huella aprobada externa obligatoria** en la interfaz: recalcular la huella interna no basta.
- **Contraste con la base** (`compareOrderWithSnapshot`). La orden **nunca se actualiza**; si algo cambió se informa:
  - **errores**, que impiden reutilizarla y obligan a emitir una nueva revisión: SKU reasignado, unidad retirada, activada o con su SKU deshabilitado, identidad distinta, manifiesto distinto u orden de otro entorno;
  - **cambios físicos** del SKU (dimensiones, material, chip): advertencia destacada; la interfaz exige marcar una revisión explícita antes de habilitar las descargas;
  - **cambios descriptivos** (nombre, estado de especificación): se informan.
- **CSV seguro frente a fórmulas:** el único campo editable del CSV es el nombre del modelo. Si empieza (tras espacios) por `=`, `+`, `-` o `@` (también en ancho completo), por tabulación o por retorno, se le antepone un apóstrofo, y se eliminan los caracteres de control. Los identificadores y URL, ya validados, se escriben sin alterar.

## 5. Limitaciones conocidas

- **Las órdenes no se persisten ni reservan unidades.** La huella protege la integridad de una orden, pero **no impide emitir dos órdenes distintas para las mismas unidades** ni enviar una orden desactualizada. Resolverlo requiere persistencia y una máquina de estados, previstas para una etapa posterior con migración aprobada; P2b no crea tablas.
- La emisión no queda en `AdminAuditLog`; solo constan los cambios de SKU de P1.
- La orden indica qué fabricar: **no** registra fabricación, control de calidad, stock ni entregas (P3 y P4).
- Los tamaños de QR por modelo son propuestas hasta las pruebas físicas.
- Helvetica no va incrustada: Illustrator y CorelDRAW la sustituirán. Los QR son trazados y no dependen de la fuente.
- Solo la familia PET está soportada.
- En el encabezado de cada plancha, la lista «Números en esta página» se abrevia con «…» si no cabe; el número completo está bajo cada QR y en la portada.
- El decodificador de las pruebas (`pdf-qr.ts`) no aplica corrección Reed-Solomon: valida la geometría exacta, no la tolerancia a daños. La lectura con daño o mala impresión se valida con teléfonos reales.

## 6. Procedimiento externo temporal de control de órdenes

Mientras no exista persistencia, el propietario lleva un **registro externo** (planilla bajo su control) con una fila por orden:

| Campo | Ejemplo |
|---|---|
| Identificador de la orden | `OF-PET-COM-…-R1` |
| Huella SHA-256 de la orden | 64 caracteres |
| Huella del manifiesto | 64 caracteres |
| Lote · unidades · SKU y cantidades | `PET-COM-… · 100 · PET-STD-PM 20 …` |
| Fecha de emisión · fecha de envío al fabricante · destinatario | |
| Estado | emitida / enviada / reemplazada por R2 / anulada |

Reglas:
1. Antes de emitir, revisar el registro: si alguna unidad ya figura en una orden **enviada** y vigente, no emitir otra para esas unidades sin anular primero la anterior con el fabricante.
2. Enviar al fabricante **solo** órdenes registradas, con su huella comunicada por un canal distinto del archivo.
3. Para reenviar, usar «Reutilizar o contrastar una orden aprobada» con la huella registrada. Si el contraste informa errores, emitir una revisión nueva y marcar la anterior como reemplazada.
4. Guardar el JSON de cada orden enviada junto al registro; es la fuente para reproducir exactamente el PDF.

## 7. Procedimiento de entrega a Reny

1. Emitir la orden (sin la marca DEMO, es decir, en producción) y registrarla (sección 6).
2. Contrastarla una vez más con la huella registrada justo antes del envío.
3. Enviar el **PDF completo** (portada + planchas). Opcionalmente, los PDF por modelo y el CSV.
4. Pedir a Reny que confirme:
   - impresión al 100 %, verificada con la barra de 50 mm;
   - importación en Illustrator o CorelDRAW con los QR como trazados en negro 100 % K y la zona de silencio intacta;
   - las cantidades por modelo de la portada.
5. **No** enviar nunca el archivo privado de activación ni el manifiesto completo, salvo que se decida explícitamente.

## 8. Pruebas físicas pendientes

- Tamaño mínimo de QR por SKU (chapitas de 25, 27 y 30 mm), sobre el material y proceso final, con varios Android e iPhone. Con módulos menores de 0,35 mm la lectura empeora.
- Importación real en Illustrator y CorelDRAW, y medición de la barra de 50 mm.
- Lectura NFC sobre el material final, en especial si es metálico.

## 9. Pruebas automatizadas

- `npm.cmd run test:production:order`: módulos puros, 13 pruebas.
  - 100 unidades con 8 SKU intercalados, 500 y 1.000;
  - PDF por SKU y de unidades seleccionadas;
  - exclusiones, filtros desconocidos, duplicados;
  - huella reproducible y reutilización byte a byte;
  - órdenes alteradas y recuperadas inválidas;
  - contraste (SKU, retiro, activación, cambios físicos y descriptivos);
  - CSV frente a fórmulas;
  - configuraciones inválidas.

  Cada QR del PDF se **decodifica con un decodificador independiente** (`scripts/tests/helpers/pdf-qr.ts`, sin la librería que codifica) y se comparan su posición, tamaño físico, zona de silencio y número.
- `npm.cmd run test:production:order:db`: 8 pruebas con `CORE_TEST_DATABASE_URL`, cuyo nombre debe incluir `disposable` y apuntar a loopback.
  - la instantánea es de solo lectura y sin datos privados;
  - la orden coincide con la base;
  - exclusiones reales;
  - corrección de SKU tras la emisión;
  - cambio físico de SKU;
  - permisos SUPERADMIN;
  - 500 y 1.000 unidades.

Mediciones locales (Node, sin navegador):

| Unidades | Orden | PDF | Páginas | PDF (KB) | JSON (KB) | CSV (KB) |
|---|---|---|---|---|---|---|
| 100 | 33 ms | 127 ms | 9 | 144 | 28 | 30 |
| 500 | 163 ms | 590 ms | 15 | 647 | 134 | 148 |
| 1.000 | 811 ms | 3,3 s | 24 | 1.276 | 266 | 295 |

La instantánea desde la base tarda 8–10 ms con 500 unidades y 15–47 ms con 1.000.

**Verificación externa** (fuera del repositorio, sin dependencias nuevas): pdf.js rasteriza a 600 dpi y jsQR decodifica
cada QR de la demo de 100 unidades (PDF completo y los 8 PDF por SKU): 100/100, mismo contenido y mismo orden que la orden.

**Regresión Pet:** 132 de 136 pruebas de integración aprobadas. Las 4 fallas son las ya documentadas en P1
(`pet-preview-provision` y `pet-preview-recovery`): exigen un PostgreSQL desechable con autenticación por contraseña
(SCRAM) y el servidor local usa `trust`. Quedan pendientes hasta preparar ese entorno; no se relacionan con P2b.

## 10. Pendientes vigentes

1. **Cuatro pruebas de integración Pet** (`pet-preview-provision`, `pet-preview-recovery`): requieren un PostgreSQL desechable con autenticación por contraseña (SCRAM). No están aprobadas; se ejecutarán cuando exista ese entorno.
2. **Orden de integración de migraciones:** P2b no agrega migraciones, pero hereda la de P1 (`20261215120000`), con fecha posterior a las de Studio (`20261205–10`) y Experience (`20261207`). La integración debe ser P2a → P1 → P2b, revisando el orden frente a esas ramas antes de cualquier merge (ver `docs/CORE_P1_PRODUCT_IDENTITY.md`, sección 8).
3. **Validación física con Reny** (sección 8).
4. **Persistencia y reserva:** las órdenes no se guardan ni reservan unidades (sección 5). Mientras tanto rige el **control externo temporal** de la sección 6.
