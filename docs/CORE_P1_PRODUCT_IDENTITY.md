# SmartNFC Core — P1: identidad universal, catálogo y numeración permanente

Estado: **implementado y validado en local en `feat/core-p1-product-identity`.** Sin merge, sin migración productiva, sin despliegue.

Principio: **un producto físico, una identidad digital permanente y un historial trazable.** Capa aditiva: `PetTag` conserva
sus códigos públicos y privados, enlaces, estados, derechos y reglas. P1 solo numera y clasifica identidades existentes.

## 1. Modelo

| Tabla | Rol | Claves |
|---|---|---|
| `ProductSku` | Catálogo maestro de modelos físicos (sin precios) | `sku` único y permanente; `line` |
| `ProductionBatch` | Lote de fabricación registrado desde el manifiesto aprobado | `ref` único; `petTagBatchId` único; `manifestSha256` único; `(id, line)` único |
| `ProductUnit` | Identidad individual: lote + número + identidad de origen | `(batchId, serial)` único; `petTagId` único; FK `(batchId, line)` |

Enums: `ProductLine` (PET), `ProductSpecStatus` (REFERENCE, CONFIRMED), `ProductionBatchStatus` (APPROVED, IN_PRODUCTION,
RECEIVED, CLOSED; solo avanza), `ProductUnitProductionStatus` (REGISTERED; P3 agregará programación y control de calidad).

Fuera de P1: precios, costos, proveedores, stock, entregas, asignaciones, QC. El estado de activación **no** se duplica:
se lee de `PetTag`. `commercialOfferId` existe y permanece nulo (decisión del propietario: SKU físico ≠ oferta comercial).

**Una `ProductUnit` REGISTERED solo acredita el registro de una identidad digital**: no que esté fabricada, aprobada,
disponible ni que exista físicamente. Unidades ACTIVE o RETIRED importadas son registro histórico, nunca stock nuevo.

## 2. Invariantes en la base (`20261215120000_core_product_identity`)

| Invariante | Mecanismo |
|---|---|
| SKU, referencia, número por lote, una unidad por identidad | Índices únicos |
| Formatos y cantidades positivas | CHECK (`sku`, `ref`, SHA-256, `serial ≥ 1`, cantidades > 0, dimensiones > 0) |
| Exactamente una identidad de origen; familia ↔ origen | CHECK `num_nonnulls(petTagId) = 1`, `line = PET ⇒ petTagId` |
| Familia unidad = familia lote | FK compuesta `(batchId, line)` → `ProductionBatch(id, line)` |
| Familia unidad = familia SKU; SKU deshabilitado no asignable | Trigger `product_unit_guard` |
| Unidad pertenece al lote Pet de origen; número ≤ `unitCount` | Trigger `product_unit_guard` (lee la chapita `FOR SHARE`) |
| Lote completo al confirmar (N unidades = N chapitas del lote) | Constraint trigger diferido `production_batch_complete` |
| Numeración, identidad y datos del manifiesto inmutables | Triggers `product_unit_guard`, `production_batch_guard` |
| Sin eliminación de lotes, unidades ni SKU | Triggers (BEFORE DELETE) + FK `RESTRICT` |
| SKU: código y familia permanentes | Trigger `product_sku_guard` |
| SKU corregible solo antes del control de calidad | Trigger (`productionStatus = REGISTERED`) |
| Pertenencia al lote congelada tras registrar | Trigger nuevo `pet_tag_guard_production_membership` en `PetTag` |

El trigger de `PetTag` se dispara **solo** al insertar una chapita con lote o al cambiar `batchId` (`UPDATE OF "batchId"`
con `WHEN` distinto). Ningún flujo actual cambia `batchId`; activación, suspensión, reposición, retiro, enfriamiento y
eliminación de cuenta no lo disparan. `pet_tag_guard_transition()` no se modifica.

Datos congelados en `ProductionBatch` para regenerar el manifiesto exacto: `ref`, `label`, `manifestVersion`,
`manifestNumbering`, `manifestOrigin`, más `serial` ↔ `petTagId` (código público inmutable en `PetTag`).

## 3. Importación del manifiesto (`lib/production/identity.ts`)

1. Huella aprobada **obligatoria** (registro externo del propietario). La huella interna del archivo no basta.
2. `parseManifest` de P2a: estructura, reglas Pet, numeración 1…N, duplicados, URL, huella interna y aprobada.
3. Lote Pet comercial cuya referencia calculada coincide exactamente.
4. Transacción: `PetTagBatch FOR UPDATE` → idempotencia (misma huella: sin cambios; otra huella: rechazo) → verificación
   exacta contra `PetTag` (inexistentes, de otro lote, faltantes, adicionales, etiqueta, cantidad) → lote + unidades con
   el número del manifiesto → auditoría `PRODUCTION_BATCH_IMPORT` (referencia, huella, cantidad, estados de origen).
5. Concurrencia: el bloqueo del lote serializa importaciones; el trigger de `PetTag` espera ese bloqueo antes de comprobar
   altas o traslados; cada unidad bloquea su chapita `FOR SHARE`; la verificación diferida exige el lote completo.
   Una carrera residual la decide la restricción única y la segunda importación queda idempotente.

La huella aprobada queda en el registro externo del propietario, en `ProductionBatch.manifestSha256` y en `AdminAuditLog`.

## 4. Pantallas (Superadmin → Producción)

- **Fabricación por lotes** (P2a, solo navegador).
- **Lotes registrados**: registrar lote (manifiesto + huella aprobada) y listado.
- **Detalle de lote**: referencia, huella, cantidad, distribución por SKU, estado de fabricación, unidades con número,
  código público, SKU, estado de producción y activación (origen); asignación de SKU individual, por selección o rango
  con vista previa obligatoria (seleccionadas, anterior, nuevo, afectadas, sin SKU, distribución); regeneración del
  manifiesto; historial auditado.
- **Catálogo de productos físicos**: alta, edición controlada (auditada campo a campo), habilitar/deshabilitar.

## 5. Migración y recuperación

- Aditiva; `lock_timeout = 5s` (falla sin cambios en vez de encolarse detrás de una transacción larga). `CREATE TRIGGER`
  y las FK entrantes toman SHARE ROW EXCLUSIVE sobre `PetTag`/`PetTagBatch` durante la DDL (bloquea escrituras, no
  lecturas). Ejecutar en ventana de bajo tráfico; reintentar si vence el `lock_timeout`.
- Probada: base vacía; base con el esquema de `main` + datos Pet previos (PetTag y PetTagBatch idénticos byte a byte);
  sin deriva Prisma ↔ base; 8 SKU; rollback destructivo y reaplicación (solo en base desechable).
- **Recuperación con datos reales:** el rollback destructivo (comentario de la migración) queda **prohibido** una vez
  registrado cualquier lote real. Ante un defecto: (1) migración correctiva aditiva (nunca editar la histórica);
  (2) si un trigger bloquea una operación legítima, reemplazar solo esa función con `CREATE OR REPLACE` en una migración
  nueva; (3) respaldo previo (snapshot/branch de Neon) antes de aplicar; (4) los datos de trazabilidad se conservan
  siempre: no se borran lotes ni unidades, y el manifiesto aprobado + su huella externa permiten verificar la base.

## 6. Pruebas

`CORE_TEST_DATABASE_URL=<loopback …disposable…> npm run test:production:identity` (16). Verifica también la conexión
efectiva (`current_database`, `inet_server_addr`). Incluye 100/500/1.000 unidades, concurrencia, fallo a mitad de
transacción, inmutabilidad por SQL directo, flujos Pet sobre chapitas registradas, SKU y permisos.

## 7. Pendiente para etapas posteriores

- P3: estados de programación/QC; bloqueo del SKU tras QC; registro de UID. P4: stock, destinatarios, movimientos.
- Nuevas familias (UV, Personas, Locales, Soluciones, Experience): valor de `ProductLine`, columna de origen en
  `ProductUnit` y ampliación del CHECK `ProductUnit_one_source` (migración aditiva).
- La coherencia familia SKU ↔ unidad (trigger) se ejercita con una segunda familia; hoy solo existe PET.

## 8. Estado y pendientes al cierre de P1 (2026-12-15)

P1 está respaldado en un commit local. **No está aprobado para producción**: falta merge, migración productiva y
despliegue, que requieren autorización expresa.

| Pendiente | Detalle |
|---|---|
| 4 pruebas de integración Pet | `pet-preview-provision` y `recovery` fallan igual con y sin P1 en el PostgreSQL local con autenticación `trust` (acepta cualquier contraseña). Validarlas en un PostgreSQL desechable con autenticación por contraseña. |
| Orden de migraciones | `20261215120000` es posterior a las de Studio (`20261205–20261210`) y Experience (`20261207…`). Resolver el orden de fusión antes del merge y los conflictos textuales en `schema.prisma`. |
| Coherencia entre familias | El trigger SKU ↔ unidad solo se podrá ejercitar al incorporar una segunda familia. Revisarlo en esa migración. |
| Validación física con Reny | Tamaño mínimo de QR por SKU, importación en Illustrator y CorelDRAW, lectura NFC sobre el material final. |
| Protección del SKU tras QC | En P3, el SKU debe quedar fijo cuando la unidad supere el control de calidad. |
| Revisión del propietario | Demostración local con el lote ficticio `PET-COM-20261215-B5WKYY` (fuera del repositorio). |

## 9. Hoja de ruta: P2b — Orden de fabricación por modelo (no implementado)

Mejora acotada sobre P1 y P2a, pendiente de autorización:

- Exportación PDF vectorial agrupada por SKU, con el modelo comercial identificado en cada plancha.
- Cantidades por SKU y resumen de la orden de fabricación.
- Numeración permanente conservada; se admite seleccionar unidades no correlativas.
- Detección de unidades sin SKU.
- Exclusión de unidades retiradas o no elegibles para fabricación.
- Exclusión absoluta de códigos privados de activación.
