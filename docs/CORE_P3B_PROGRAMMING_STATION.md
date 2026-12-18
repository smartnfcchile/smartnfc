# SmartNFC Core · P3b — Estación de programación y control de calidad NFC

Estado: **implementación y validación LOCAL** (rama `feat/core-p3b-programming-station`, base `b1847e7`).
Sin migración productiva, sin despliegue y sin merge. Piloto inicial: SmartNFC Pet.

## 1. Objetivo y alcance

La estación integra en el Superadmin el procedimiento validado físicamente en P3a:

```
recepción física → sesión → QR físico → lectura previa → autorización persistente → escritura → retiro → relectura independiente → resultado
```

Fuera de alcance: embalaje, distribución, roles nuevos, reasignación de chips, `makeReadOnly` y bloqueo permanente de chips.

## 2. Arquitectura

| Capa | Archivo | Responsabilidad |
|---|---|---|
| Base de datos | `prisma/migrations/20261216090000_core_qc_station_states` | Agrega 5 estados de producción (en una transacción propia, por la regla de `ALTER TYPE … ADD VALUE`). |
| Base de datos | `prisma/migrations/20261216090100_core_qc_station` | Tablas, restricciones y triggers: los invariantes se cumplen aunque la aplicación falle. |
| Reglas puras | `lib/production/station-rules.ts` | Validación de entrada, clasificación de lecturas, decisión de verificación, indicadores, CSV seguro. |
| Servicio | `lib/production/station.ts` | Transacciones, bloqueos `FOR UPDATE`, idempotencia, vencimientos, reproceso y exportación. |
| Acciones | `app/superadmin/produccion/station-actions.ts` | Server actions; cada una exige `requireSuperAdmin` en el servidor. |
| Interfaz | `app/superadmin/produccion/estacion/…` | Estación móvil: cámara (BarcodeDetector) y Web NFC; el cliente captura, el servidor decide. |

El modelo es universal (lote → unidad → intento → eventos). La primera familia implementada es Pet: la URL autorizada es
`manifestOrigin + /pet/{codigo_publico}?s=nfc`, y el QR físico es la misma URL con `?s=qr`.

## 3. Modelo de datos (aditivo)

- `ProductionBatchReception`: referencia, cantidad esperada y recibida, operador, fecha y observaciones. Es inmutable.
  Solo una recepción **completa y conciliada** (recibida = esperada = `unitCount`) lleva el lote a `RECEIVED`. Recibir no equivale a aprobar ni a tener disponibilidad comercial.
- `ProductionStationSession`: lote, operador, método (`WEB_NFC` o `SIMULATED`), dispositivo, vencimiento (8 h por aplicación, máximo 12 h por CHECK) y cierre único.
- `ProductQcAttempt`: un intento por unidad y escaneo. Conserva la identidad congelada (QR, SKU, número, URL esperada), el paso, la secuencia, la autorización de escritura con su vencimiento, el resultado, los motivos y la última respuesta (caché de idempotencia).
- `ProductQcEvent`: eventos sin modificación posterior y con secuencia consecutiva: QR, PRE_READ, WRITE_AUTHORIZED, WRITE_RESULT, REMOVAL, POST_READ y CLOSE.
  Guarda solo UID, cantidad y tipo de registros, la huella SHA-256 del contenido y, si lo hay, el código SmartNFC reconocido. **Nunca guarda el contenido completo de chips ajenos.**
- `ProductQcReprocessGrant`: autorización de reproceso de Superadmin. Lleva tipo, motivo (mínimo 10 caracteres) y vencimiento (máximo 24 h), y es de un solo uso (`grantId` único en el intento).
- `ProductUnit`: agrega `chipUid` (único, con formato validado, nunca reasignado ni liberado), `qcAttemptId` (intento vigente) y `qcUpdatedAt`.

Estados de producción, independientes de la activación comercial: `REGISTERED → PROGRAMMING → PROGRAMMED → QC_APPROVED | QC_REJECTED | QC_REVIEW`.

### Grafo permitido (trigger `ProductUnit_qc_guard`)

| Desde | Hacia |
|---|---|
| REGISTERED | PROGRAMMING, QC_APPROVED (chip ya correcto: solo verificación), QC_REJECTED, QC_REVIEW |
| PROGRAMMING | PROGRAMMED, QC_REVIEW |
| PROGRAMMED | QC_APPROVED, QC_REJECTED, QC_REVIEW |
| QC_REVIEW | PROGRAMMING, QC_APPROVED, QC_REJECTED |
| QC_APPROVED / QC_REJECTED | QC_REVIEW (solo al iniciar un reproceso autorizado) |

**Nunca se vuelve a REGISTERED.** Cada cambio debe referirse al intento **real** (no simulado) **más reciente** de esa misma unidad, y en el paso correspondiente:

- PROGRAMMING exige un intento abierto en WRITE_AUTHORIZED, con `chipUid` igual a `preUid`.
- PROGRAMMED exige un intento abierto en WRITTEN.
- QC_APPROVED exige un intento con resultado APPROVED y `chipUid` igual a `preUid`.

### Aprobación (trigger `ProductQcAttempt_guard`)

`result = APPROVED` solo se acepta si en los eventos **del mismo intento** constan, en este orden:

1. una lectura previa correcta;
2. si hubo autorización de escritura, un WRITE_RESULT correcto entre la lectura previa y el retiro;
3. el retiro;
4. una lectura posterior correcta.

Además, ambas lecturas deben traer UID e iguales entre sí y a `preUid`, la lectura posterior debe tener exactamente un registro `url`, y su SHA-256 debe ser igual al de la URL esperada.

Por eso no se puede aprobar con eventos de otro intento ni a partir de una aprobación histórica, y no existe la aprobación manual.

## 4. Flujo y decisiones

1. **QR.** Solo se acepta la URL QR de una unidad del lote de la sesión. Los QR desconocidos, de otro lote, la URL NFC usada como QR y los textos inválidos quedan registrados como intentos sin unidad con resultado `BLOCKED_PRE_WRITE`.
   Además se exige: la chapita Pet no asignada, el SKU presente y activo, y ningún otro intento abierto sobre la unidad.
   No hay entrada manual de identidades; solo en simulación existe un campo rotulado.
2. **Lectura previa.**
   - Chip vacío → se permite escribir.
   - Chip con la URL esperada y nada más → solo verificación.
   - Identidad SmartNFC distinta, contenido ajeno, UID ya asociado a otra unidad o UID ausente → **bloqueo preventivo registrado**, y la unidad pasa a QC_REVIEW.
   - Hasta 3 errores de lectura; con `AbortError`, el intento termina como cancelado.
3. **Autorización persistente.** En una sola transacción, el servidor:
   - registra WRITE_AUTHORIZED;
   - **reserva el UID** (único en base de datos; si hay una carrera, gana uno y el otro queda bloqueado con `UID_RESERVED_ELSEWHERE`);
   - pasa la unidad a PROGRAMMING, con lo que el trigger de P1 **bloquea el SKU**;
   - entrega la URL que se va a escribir, con una ventana de 90 s.

   La interfaz autoriza y escribe con un solo toque. Si la autorización tarda más de 3,5 s, la activación de usuario que exige Web NFC podría haber vencido, y entonces pide un segundo toque («Escribir ahora»).
4. **Resultado de la escritura.** Éxito → PROGRAMMED. Fallo, cancelación o un reporte que llega tarde → QC_REVIEW. El éxito de la escritura **no aprueba**.
5. **Retiro confirmado** por el operador; es obligatorio antes de verificar.
6. **Relectura independiente.**
   - Exactamente 1 registro `url` idéntico y UID igual → APROBADO.
   - Discrepancia de contenido o de UID → RECHAZADO.
   - UID ausente, o fallo de lectura → EN REVISIÓN (decisión del piloto).

**Recuperación ante interrupciones.**
- Al volver, la sesión se reanuda desde `localStorage`, pero `sessionStateAction` **nunca reanuda una escritura autorizada sin resultado**: la cierra como INTERRUMPIDA y deja la unidad en QC_REVIEW, porque el chip pudo cambiar.
- Si el chip se escribió pero el aviso del resultado no llegó al servidor (corte de red), el teléfono conserva ese resultado en memoria y ofrece «Reenviar resultado», con una advertencia explícita de **no volver a escribir** el chip. Si no es posible reenviarlo, cancelar o recargar deja la unidad en revisión.
- Los demás pasos se reanudan.
- Un intento vencido (10 min), una autorización vencida (90 s) o una sesión vencida o cerrada se cierran como INTERRUMPIDO.

## 5. Concurrencia e idempotencia

- Cada paso bloquea el intento y la unidad (`FOR UPDATE`) y valida sesión, operador, vigencia y secuencia (`seq`).
- **Idempotencia:** cada acción lleva un `requestId`, y el servidor guarda una huella SHA-256 de la operación, la secuencia esperada y los parámetros (`lastRequestSha256`).
  - Si la clave y la huella coinciden (reintento de red o doble toque), se devuelve la respuesta guardada sin ejecutar nada.
  - **La misma clave con otros parámetros se rechaza** («clave de idempotencia reutilizada con parámetros distintos»). Así, por ejemplo, un «falló la escritura» tardío no puede reemplazar a un «éxito» ya registrado.
  - Una clave de un paso ya superado se rechaza como acción antigua, y una clave sobre un intento cerrado ya no reabre nada.
  - El cliente reintenta una vez con el mismo id.
  - Límite: solo se recuerda la última clave de cada intento. Repetir la clave de escaneo de un intento que ya avanzó equivale a un escaneo nuevo: queda sujeto a todas las validaciones, y la regla de un intento abierto por unidad y por sesión lo rechaza mientras el anterior siga abierto.
- Una acción con una secuencia antigua se rechaza («acción antigua o repetida»). La base también exige que `seq` aumente.
  Única excepción del trigger: la caché de idempotencia (`lastResponse`, `lastRequestId`, `lastRequestSha256`). Ningún trigger ni transición la consulta, y aun así la base exige:
  - que la respuesta guardada coincida con el intento en id, `seq`, paso, resultado y simulación; no puede «contar» otro resultado ni anticipar un paso;
  - en un intento cerrado, que la clave y la huella no cambien y que la respuesta se fije **una sola vez** (la del cierre);
  - en un intento abierto, que una clave nueva siempre traiga su huella.
- Índices únicos: un intento real abierto por unidad, un intento abierto por sesión, un UID por unidad y un uso por autorización.
- El servidor no controla el hardware. Ante la duda (sin confirmación, vencimiento o desconexión) el resultado es revisión, nunca un regreso a un estado anterior.

## 6. Reproceso (decisiones del propietario)

- Solo Superadmin puede autorizarlo, con motivo obligatorio, un vencimiento de 1 a 24 h (4 h por defecto) y un solo uso. Se indica con lote y número de fabricación, y queda en `AdminAuditLog`.
- **A · Reverificación** (`REPROCESS_VERIFY`) y **B · Reescritura de una escritura fallida o interrumpida** (`REPROCESS_REWRITE`).
- **C · Chip asociado a otra unidad: siempre bloqueado**, aun con autorización. No existe la reasignación de chips.
- Al empezar un reproceso, la unidad pasa a QC_REVIEW: **la aprobación histórica deja de estar vigente**. Si el reproceso falla, no la recupera.
- Se conservan todos los intentos.

## 7. Simulación

- Solo cuando `VERCEL_ENV` no es `production`. Lo decide el **servidor** (`simulationAllowed()` en `station.ts`), que en producción:
  - rechaza abrir una sesión simulada, también cuando se llama a la server action directamente;
  - rechaza **usar** una sesión simulada que ya existiera, en cada paso a través de `loadSession`;
  - la declara no válida al reanudar.

  La interfaz solo oculta el botón; esa ocultación no es la protección.
- Riesgo documentado: un despliegue de vista previa (`VERCEL_ENV=preview`) que apunte a la base productiva sí permitiría simular. Sus intentos no cambian unidades, pero quedarían registros simulados en esa base. Las vistas previas de la estación deben usar una base desechable.
- Los intentos simulados recorren el flujo completo, pero **no cambian unidades, no reservan UID, no consumen autorizaciones y no cuentan en los indicadores**. El trigger rechaza usar un intento simulado para cambiar el estado de una unidad.
- La interfaz los marca con un cartel y con «(SIMULADO)» en cada resultado. El CSV distingue `SIMULACIÓN` de `HARDWARE REAL`.

## 8. Indicadores

Se calculan solo con intentos reales:
- pendientes, en proceso, programadas sin verificar, aprobadas, en revisión, rechazadas e incidencias preventivas;
- rechazo de calidad, calculado sobre las verificaciones;
- bloqueos preventivos, cancelaciones, interrupciones y reprocesos, por separado;
- tiempo mediano por unidad aprobada y aprobadas por hora de sesión;
- desglose por SKU.

No se presentan estadísticas ficticias como reales.

## 9. Seguridad

- Las decisiones se toman en el servidor y todas las acciones exigen SUPERADMIN.
- Entrada acotada: como máximo 8 registros de 400 caracteres por lectura, UID con formato validado, `requestId` con patrón fijo y nombres de error de una lista blanca.
- No se escriben códigos privados de activación ni datos personales. Solo se escribe la URL pública autorizada, con `overwrite:false` (Web NFC no sobrescribe un chip con contenido) y nunca con `makeReadOnly`.
- **Ni el UID ni Web NFC son autenticación criptográfica**: el UID puede clonarse o falsificarse, y Web NFC no permite verificar firmas del chip. La estación garantiza trazabilidad y coherencia del proceso, no la autenticidad física del chip.
- El CSV exportado neutraliza fórmulas (`=`, `+`, `-`, `@`, tabulación y retorno de carro).

## 10. Migración, compatibilidad y rollback

- Migraciones aditivas. `SET lock_timeout = '5s'`. Las columnas nuevas de `ProductUnit` no tienen valor por defecto.
- No se modificó ninguna migración histórica. La migración `…090100` se ajustó dos veces **antes de cualquier commit**, solo en bases desechables: primero para permitir la caché de idempotencia, y después para restringirla (coherencia con el intento, respuesta fijada al cerrar, columna `lastRequestSha256`). Las bases locales que aplicaron versiones anteriores quedaron obsoletas; se usan bases nuevas (`…_v3_disposable`, `…_demo2_disposable`).
- El rollback (comentado al final de la migración `…090100`) elimina los triggers, las tablas y las columnas nuevas. Los valores agregados a un enum de PostgreSQL no se pueden quitar; quedan sin uso.
- **Orden de integración pendiente** frente a Studio (migraciones `20261205–07`) y Experience (`20261207`). Las de Core (P1 `20261215120000`, P3b `20261216090000/090100`) tienen timestamps posteriores, pero la rama base incluye `20261214090000_dmc_uv_forecast`, que también es posterior a las de Studio y Experience. Si esas ramas se integran después, sus migraciones quedarían "en el pasado" respecto de las ya aplicadas. Debe resolverse antes de cualquier merge.

## 11. Pruebas

- `npm.cmd run test:production:station`: 7 pruebas de reglas puras.
- `npm.cmd run test:production:station:db` (requiere `CORE_TEST_DATABASE_URL` hacia una base local con «disposable» en el nombre): 22 escenarios, entre ellos:
  - claves de idempotencia reutilizadas con otros parámetros (QR, lectura previa, resultado de escritura y relectura), reintentos antiguos y reintentos sobre intentos cerrados;
  - manipulación de la caché por SQL (resultado falso, reescritura tras el cierre, cambio de clave o huella, paso adelantado);
  - simulación en producción: abrir por la server action, usar una sesión simulada existente y reanudarla;
  - chips físicamente distintos: un clon con la URL correcta y el UID de otra unidad, un chip cambiado tras escribir, y un registro adicional;
  - recepción incompleta;
  - flujo completo;
  - bloqueos preventivos registrados y exportables;
  - identidad cruzada (el caso físico de P3a);
  - UID ausente;
  - cortes de red antes y después de escribir;
  - confirmación que nunca llega;
  - reanudación;
  - idempotencia;
  - dos dispositivos sobre la misma unidad;
  - dos unidades con el mismo UID;
  - reproceso de una unidad aprobada y reproceso fallido;
  - caso C;
  - invariantes forzados por SQL (aprobación con eventos de otra operación, aprobación histórica, inmutabilidad);
  - la simulación no aprueba;
  - sesión vencida;
  - permisos.

Las «lecturas NFC» de estas pruebas se construyen en la prueba. **No son hardware.**

### Resultado de la validación final (2026-12-16)

**264 pruebas aprobadas, 0 fallidas, 0 omitidas**, sobre PostgreSQL local desechable:

| Grupo | Resultado |
|---|---|
| P3b (reglas + integración) | 30/30 |
| P2a | 21/21 |
| P1 | 16/16 |
| P2b | 21/21 |
| P3a | 13/13 |
| Pet, unitarias | 11/11 |
| Pet, `pet-preview-provision` y `pet-preview-recovery` | 20/20 |
| Pet, integración | 116/116 |
| Aislamiento de bases e historial de migraciones | 16/16 |

- **Quedan cerradas las cuatro pruebas Pet antes pendientes** (`pet-preview-provision` y `pet-preview-recovery`). Se ejecutaron de verdad sobre un clúster PostgreSQL desechable con autenticación SCRAM, en el puerto 55433, que rechaza contraseñas incorrectas.
- También aprobados: TypeScript, ESLint, `next build` (con una base ficticia que no conecta a nada), escaneo de secretos (0 hallazgos), `git diff --check` y `prisma migrate diff` sin diferencias.

## 12. Pendientes

- Pruebas físicas de la estación integrada con el Redmi 13 y con los chips y materiales definitivos, en un entorno HTTPS que no sea el de producción.
  La estación vive en el Superadmin, así que necesita un despliegue de vista previa con una base desechable: no está autorizado y requiere aprobación.
- Validación física con Reny.
- Retiro del laboratorio temporal en Vercel cuando terminen las pruebas físicas.
- Orden de migraciones frente a Studio y Experience.
- Rol operativo de estación (hoy solo SUPERADMIN, por decisión del propietario).

### Limitaciones vigentes

- **Prueba física integrada pendiente.** Toda la validación usó simulación o lecturas construidas.
- **Validación con Reny pendiente.**
- **Orden de migraciones frente a Studio y Experience**, sin resolver (ver la sección 10).
- **Idempotencia limitada a la última clave por intento** (ver la sección 5).
- **Resuelto en P3b.1: «Reenviar resultado» reutiliza el `requestId` original.** El id se fija una vez por escritura, junto con el resultado físico que el teléfono guarda en memoria. Si el servidor ya procesó el aviso, devuelve la respuesta registrada; si nunca llegó, lo procesa por primera vez. Lo cubre una prueba de integración, y se validó en el navegador interceptando la red.
