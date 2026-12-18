# SmartNFC Core · P3c — Conciliación de chapita, chip NFC y tarjeta de activación

Estado: implementación y validación **local** (opción B aprobada por el propietario el 2026-12-16).
Sin push, merge, despliegue ni migración productiva. Los lotes comerciales existentes no se tocaron y sus códigos privados no se regeneraron.

## 1. Objetivo

Antes de embalar, la estación confirma que tres elementos físicos corresponden a la **misma** unidad:

1. **QR impreso de la chapita** (identidad pública de la unidad).
2. **Chip NFC** aprobado en P3b: el UID debe ser el mismo y el contenido debe ser la URL autorizada. Solo se lee; nunca se escribe.
3. **QR de conciliación de la tarjeta de activación**: debe ser la tarjeta **vigente** de esa unidad.

Solo cuando los tres coinciden en el mismo intento, la unidad pasa a `RECONCILED` («CONCILIADA»). La base de datos vuelve a exigirlo mediante triggers.

## 2. Tarjeta de activación y QR de conciliación

- Cada tarjeta lleva el número de su chapita, el **código privado** impreso y un QR pequeño de «Control de embalaje».
- El QR contiene `SNFCCARD2:<código de 26 caracteres>`. No es una URL, no contiene el código público ni el privado y **no sirve para activar**. La activación solo acepta código público + código privado (`/activar-chapita`).
- El código de conciliación se deriva **fuera de línea** (derivación **v2**, vigente desde 2026-12-16):
  `base29(HMAC-SHA256(clave = CLAVE DE TARJETAS, mensaje = "smartnfc.card.v2|<código público>|<n.º de tarjeta>|<SHA-256 del código privado normalizado>"))`, unos 126 bits.
- SmartNFC solo guarda `SHA-256("smartnfc.card.v2|" + código)`. Nunca recibe ni guarda el código privado, el de conciliación ni la clave.

### Clave de tarjetas (v2)

**Por qué:** en la v1 la clave del HMAC era el propio código privado (unos 78 bits). Quien viera un QR de tarjeta tenía un «oráculo» para verificar adivinanzas del código privado, y quien conociera un código privado podía fabricar su tarjeta. Con la v2 la seguridad descansa en una clave independiente de 256 bits:

- sin la clave, un QR de tarjeta no permite verificar códigos privados ni fabricar tarjetas válidas, aunque se conozca el código privado (lo comprueba una prueba);
- la correspondencia con el código privado se mantiene por construcción (el SHA-256 del código privado forma parte del mensaje).

**Gestión:**

- `keygen` crea la clave (CSPRNG, 256 bits) en un archivo JSON **secreto**, fuera del repositorio, sin sobrescribir uno existente.
- Cada clave tiene **huella pública** (`keyId`, 16 hex = SHA-256 con dominio, truncado) y **propósito**: `LAB` o `PRODUCTION`. La huella detecta un archivo alterado.
- **Versionada:** cada manifiesto de tarjetas declara `derivation {version: 2, keyId, keyPurpose}`, cubierto por su huella SHA-256. SmartNFC registra esos tres datos en cada importación. Se puede rotar la clave para lotes futuros sin afectar a los anteriores.
- **Custodia fuera de línea:** la clave de producción no se sube a SmartNFC, Vercel, correo ni repositorios. Recomendado: dos copias cifradas en soportes distintos, bajo control del propietario. Perderla impide **reemitir** tarjetas o auditar la correspondencia de ese lote, pero no afecta a las tarjetas ya importadas.
- **Separación LAB / PRODUCTION:** una clave `LAB` solo genera tarjetas **ficticias** (`--fictitious`) y una `PRODUCTION` nunca. El servidor **rechaza** manifiestos de clave `LAB` salvo que el entorno defina `CORE_ALLOW_LAB_CARD_KEYS=1`, que solo se configura en el laboratorio y las pruebas, nunca en producción.
- **v1 retirada:** no hay tarjetas v1 impresas. El servidor rechaza manifiestos v1, la base no acepta tarjetas sin derivación v2, y la estación reconoce un QR `SNFCCARD1:` como formato retirado.

### Correspondencia garantizada (requisito 6)

La correspondencia se fija **por construcción**: el código de conciliación de una tarjeta se calcula con el código privado impreso en esa misma tarjeta. El generador produce en una sola pasada:

- `TARJETAS-IMPRENTA-CONFIDENCIAL-<lote>.pdf`: para la imprenta. Contiene los secretos. Nunca se sube a SmartNFC.
- `TARJETAS-MANIFIESTO-PUBLICO-<lote>.json`: lote, n.º de fabricación, código público, n.º de tarjeta y SHA-256, con huella SHA-256 canónica. Es el único archivo que se importa.

El modo `verify` recalcula todo desde el CSV privado y confirma, tarjeta por tarjeta, que el manifiesto público corresponde a los códigos privados (auditoría sin conexión).

```
npx tsx scripts/production/activation-cards.mts keygen --purpose PRODUCTION --label "<texto>" --out <archivo FUERA del repositorio>
npx tsx scripts/production/activation-cards.mts generate --key <clave> --private <CSV privado> --manifest <manifiesto de producción aprobado> --out <carpeta FUERA del repositorio> [--serials 1-50] [--fictitious]
npx tsx scripts/production/activation-cards.mts generate ... --replacement --serial 8 --card-seq 2
npx tsx scripts/production/activation-cards.mts verify --key <clave> --private <CSV privado> --cards <manifiesto público de tarjetas>
```

**Protecciones del generador**

- Rechaza una carpeta de salida dentro del repositorio.
- No imprime secretos por consola ni usa la red.
- Exige que el CSV privado sea del mismo lote que el manifiesto de producción aprobado.

`lib/production/card-kit.ts` (el único módulo que maneja códigos privados) **no se importa desde la aplicación**; lo verifica una prueba automática.

## 3. Importación (Superadmin)

- **Inicial:** se importa el manifiesto público con la huella SHA-256 aprobada, registrada fuera del archivo. La importación:
  - valida el lote, la huella del manifiesto de producción (P1) y que cada código público corresponda a su unidad;
  - es idempotente: reimportar el mismo archivo no duplica nada;
  - rechaza archivos que parezcan contener códigos privados.
- **Reposición por DAÑO (requisito 7):** manifiesto `REPLACEMENT` con exactamente una tarjeta, n.º de tarjeta = último + 1, motivo obligatorio y **constancia de destrucción** de la tarjeta dañada (casilla obligatoria; testigo opcional). En la misma transacción:
  - la tarjeta anterior queda **ANULADA** con `revokeKind = DAMAGED`, autor, fecha, motivo y constancia de destrucción (quién, cuándo, testigo);
  - se registra la nueva;
  - si la unidad estaba conciliada, vuelve a `QC_APPROVED` y debe conciliarse con la tarjeta nueva.
- **EXTRAVÍO:** no se usa la reposición. El supervisor la reporta como extraviada:
  - la tarjeta queda **ANULADA** con `revokeKind = LOST` (sin constancia de destrucción, porque no existe);
  - la unidad entra en **CUARENTENA**: no se concilia (`CARD_LOST_QUARANTINE`), no recibe tarjeta nueva (lo impide también la base) y la estación indica apartarla y no embalarla;
  - si estaba conciliada, deja de estarlo; un intento abierto de esa unidad se interrumpe;
  - la cuarentena **solo se libera** con constancia de que la tarjeta fue **recuperada y destruida**, una sola vez, con motivo y autor. Nunca se elimina. Después se importa la reposición (sin tarjeta vigente que anular).
  - Si la tarjeta no aparece, la unidad permanece en cuarentena. Mientras tanto, la chapita **no puede activarse** (ver §7, punto 2). Recuperarla y destruirla no prueba que el código no se haya copiado: **ante cualquier sospecha de exposición, no liberar.**

Un índice único parcial impide **dos tarjetas vigentes** por unidad.

## 4. Flujo de la estación (`/superadmin/produccion/estacion/[batchId]/conciliacion`)

1. **Escanear el QR de la chapita.** La unidad debe estar `QC_APPROVED`, tener tarjeta vigente y no estar retenida.
2. **Leer el chip** con Web NFC, solo lectura. Exige:
   - UID = `chipUid` aprobado;
   - exactamente un registro `url` = URL autorizada.
3. **Escanear el QR de la tarjeta**, que debe ser la tarjeta vigente de esa unidad. Si coincide, la unidad queda `RECONCILED`.

| Situación | Resultado | Efecto |
|---|---|---|
| Tarjeta de otra chapita | NO COINCIDE · `CARD_OF_OTHER_UNIT:<n.º>` (u «otro lote») | Unidad **retenida** |
| Tarjeta anulada / desconocida | NO COINCIDE · `CARD_REVOKED` / `CARD_UNKNOWN` | Retenida |
| Chip de otra chapita / desconocido | NO COINCIDE · `CHIP_OF_OTHER_UNIT:<n.º>` / `CHIP_MISMATCH` | Retenida |
| UID ausente / contenido distinto | NO COINCIDE · `UID_MISSING` / `NFC_CONTENT_MISMATCH` | Retenida |
| Se escaneó la chapita, un código privado o un QR ajeno en el paso 3 | Aviso; se puede reintentar (máx. 3) | Sin cambios; el texto no se registra |
| Lectura NFC fallida | Aviso; reintento (máx. 3) | Sin cambios |
| Unidad sin QC / ya conciliada | BLOQUEADO · `NOT_QC_APPROVED` / `ALREADY_RECONCILED` | Sin cambios |

- Una unidad **retenida** solo vuelve a conciliarse con una **autorización de Superadmin**: motivo, vencimiento de hasta 24 h y un solo uso.
- Cada intento registra operador, sesión, dispositivo, fechas, eventos, discrepancias y autorización (requisito 5).
- Un intento abierto que vence se cierra como INTERRUMPIDO sin retener la unidad.
- La estación de programación (P3b) trata una unidad conciliada como «YA APROBADA».

**Simulación:** solo fuera de producción (`VERCEL_ENV !== "production"`, validado en el servidor). Recorre el flujo, pero **nunca** cambia unidades, no retiene ni consume autorizaciones.

## 5. Modelo de datos

**Migraciones aditivas**

- `20261217090000_core_reconciliation_states`: agrega `RECONCILED`.
- `20261217090100_core_reconciliation`, que crea:
  - `ProductActivationCardImport`: inmutable;
  - `ProductActivationCard`: una vigente por unidad; numeración correlativa; solo ACTIVE→REVOKED; nunca se borra;
  - `ProductReconcileGrant`: inmutable; solo para unidades aprobadas no conciliadas;
  - `ProductReconcileAttempt`: identidad inmutable; secuencia de a uno; cerrado inmutable; RECONCILED exige la evidencia QR + NFC_READ (UID = chip de la unidad) + CARD (tarjeta vigente de esa unidad);
  - `ProductReconcileEvent`: solo se agregan;
  - columna `ProductUnit.reconcileAttemptId`;
  - `CREATE OR REPLACE` de `product_unit_qc_guard`, que agrega las transiciones QC_APPROVED↔RECONCILED sin alterar las reglas de P3b, y recrea su trigger incluyendo `reconcileAttemptId`.

- `20261217090200_core_card_v2_loss` (aditiva: 2 tipos, 7 columnas opcionales, 1 tabla):
  - `ProductActivationCardImport`: `derivationVersion`, `keyId`, `keyPurpose` (CHECK: todo nulo o v2 completa);
  - `ProductActivationCard`: `revokeKind` (DAMAGED/LOST), `destructionConfirmedAt`, `destructionConfirmedByUserId`, `destructionWitness`; CHECK `NOT VALID` (exige el motivo en toda fila nueva o modificada; no hay tarjetas reales anteriores);
  - `ProductCardQuarantine`: una abierta por unidad (índice parcial), liberación única, sin DELETE;
  - `CREATE OR REPLACE` de `product_activation_card_guard`: solo tarjetas con derivación v2, nada para unidades en cuarentena, anulación con motivo obligatorio.

**Rollback:** solo en bases desechables. Está en la cabecera de cada migración.

**Orden de integración pendiente frente a Studio y Experience:** igual que en P1–P3b, estas migraciones deben aplicarse después de las de P3b. Verificar el orden de timestamps contra `main` antes de cualquier merge.

## 6. Validación local (2026-12-16)

**Pruebas**

| Suite | Resultado |
|---|---|
| Unitarias P3c (`production-reconcile.test.ts`) | 6/6 |
| Integración P3c (`production-reconcile-integration.test.ts`, PostgreSQL desechable 127.0.0.1) | 14 subpruebas + principal, sin fallos |
| Regresión producción P1, P2a, P2b, P3a y P3b + laboratorio NFC | 126/126 |
| Regresión Pet | 143/147 |

Las 4 fallas de Pet son las pruebas de aprovisionamiento del Preview que exigen inicio de sesión **SCRAM**. El clúster local 55432 usa `trust`; en P3b pasaron con el clúster SCRAM (55433). No están relacionadas con P3c.

**Cobertura de la integración**

- Tarjetas cruzadas, de otro lote, desconocidas y anuladas.
- Chips cruzados, sin UID y con otro contenido.
- Retención y autorización de un solo uso.
- Reposición sin duplicados.
- Idempotencia, incluida la respuesta perdida.
- Concurrencia entre dos dispositivos.
- Invariantes SQL.
- Simulación.
- Vencimiento.
- Permisos.
- Ausencia de códigos privados y de conciliación en la base, la auditoría y el CSV.
- Chapitas Pet intactas.

**Demo con 10 unidades ficticias** (lote `PET-COM-20261216-QFKHAS`, base `smartnfc_core_p3c_demo_disposable`). Control de calidad y conciliación **guionados con lecturas construidas, no hardware**:

- 9 conciliadas, 1 sin control de calidad.
- 4 discrepancias deliberadas, todas detectadas:
  - tarjeta 3 en chapita 2;
  - tarjeta 5 en chapita 4;
  - chip 7 en chapita 6;
  - tarjeta 8 anulada tras la reposición.
- 0 secretos en el CSV.

**Verificación independiente del PDF:** pdf.js + jsQR a 600 ppp decodificaron 10/10 QR de conciliación coincidentes con el manifiesto público, posición por posición.

**Mediciones del kit fuera de línea**

| Tarjetas | PDF | Páginas | Tamaño del PDF | Validación del manifiesto |
|---|---|---|---|---|
| 100 | 2,2 s | 10 | 191 KiB | 6 ms |
| 500 | 3,2 s | 50 | 950 KiB | 9 ms |
| 1.000 | 6,7 s | 100 | 1,9 MiB | 11 ms |

### Bloqueo de activación en cuarentena (opción A, 2026-12-16)

| Suite | Resultado |
|---|---|
| P3c (unitarias + integración, con activación en cuarentena, espera determinista y 5 carreras) | 25/25 |
| Producción + laboratorio NFC (base nueva) | 130/130 |
| Pet + carrera de reinicio de contraseña, clúster desechable SCRAM | 152/152, 0 omitidas |

### Correcciones del 2026-12-16 (derivación v2, daño y extravío)

| Suite | Resultado |
|---|---|
| Unitarias P3c | 8/8 |
| Integración P3c (16 subpruebas + principal) | sin fallos |
| Producción P1–P3c + laboratorio NFC (base nueva 127.0.0.1) | 129/129 |
| Pet + carrera de reinicio de contraseña, clúster desechable **SCRAM** (55433), con las 3 migraciones de P3c | 152/152, 0 omitidas |

Las cuatro pruebas Pet que antes solo pasaban con SCRAM quedan resueltas dentro de esa ejecución.

> Las 152 son 147 de Pet y 5 de `password-reset-race.test.ts`. No falta ninguna prueba Pet en etapas posteriores (conciliado en E1.8).

## 7. Limitaciones y riesgos

1. **Prueba física pendiente:** cámara + Web NFC en el Redmi 13 con tarjetas impresas reales. No se afirma que el hardware fue probado.
2. **Tarjeta EXTRAVIADA y activación (opción A, aprobada e implementada el 2026-12-16):** mientras la cuarentena esté abierta, la chapita **no puede activarse** por ninguna vía: activación, registro con activación ni reposición de chapita. La comprobación previa también la rechaza. El usuario recibe el **mismo mensaje neutral** que con un código inválido («Código de chapita inválido.»), sin mención de cuarentena ni producción, y el intento cuenta como fallido igual que cualquier código erróneo.
   - **Simultaneidad:** la activación toma un bloqueo compartido sobre la unidad Core antes de consultar la cuarentena, y el reporte de extravío bloquea esa fila en exclusiva. Si el reporte va primero, la activación espera y luego se rechaza. Si la activación va primero, el reporte espera y deja constancia en la auditoría (`tagAlreadyActivated`) de que la chapita ya estaba activada y su código privado ya consumido. Las pruebas cubren un caso determinista (la activación espera al reporte en curso) y 5 carreras reales. Quitar el bloqueo hace fallar la prueba.
   - **Activaciones legítimas:** las chapitas sin cuarentena, o sin unidad Core, se activan igual que antes (152/152 pruebas Pet).
   - **Encontrar y destruir la tarjeta no garantiza que su código no se haya fotografiado o copiado mientras estuvo extraviada.** Liberar la cuarentena vuelve a habilitar ese mismo código privado. **Ante cualquier sospecha de exposición, mantener la cuarentena.** Para recuperar la unidad sin ese riesgo existen dos caminos: retirarla (`RETIRED`) o, en el futuro, rotar su código privado con una política aprobada. Liberar es decisión del supervisor y queda auditada con su motivo.
   La reposición por **daño** exige constancia de destrucción, de modo que la tarjeta antigua no sigue circulando.
3. Quien tenga la tarjeta física puede leer el código privado impreso, igual que hoy. El QR de conciliación ya no aporta información sobre ese código (v2).
4. Una unidad conciliada no puede reprocesarse en P3b sin una reposición previa de la tarjeta (u otro flujo futuro de «desconciliar»).
5. La idempotencia conserva solo la última clave por intento, igual que P3b.
6. Validación con Reny e imprenta: tamaño de tarjeta (85,6 × 54 mm), legibilidad del QR de 16 mm y tolerancia de corte.
7. Lote comercial real: generar sus tarjetas requiere el CSV privado en el equipo del propietario. No se ha hecho y no corresponde a esta etapa.

## 7b. P3c.1 — Hallazgo físico y corrección de lecturas NFC (2026-12-17)

**Hallazgo** (prueba física en el Redmi 13, lote ficticio de laboratorio, unidad 0005; horas de Chile):

| Momento | Paso | UID | Contenido | Resultado |
|---|---|---|---|---|
| 11:42:57 | Programación, verificación | `53:d6:7e:80:b6:00:01` | URL de la 0005 | APROBADO |
| 11:44:22 | Conciliación 1 | mismo UID | URL de la 0005 | chip correcto |
| 11:44:42 | Conciliación 1 | — | tarjeta de la 0006 | discrepancia correcta (tarjeta cruzada) |
| 11:47:34 | Conciliación 2 (con autorización) | mismo UID | **no se reconoció ninguna URL** | discrepancia `NFC_CONTENT_MISMATCH`, unidad retenida |

- **Mismo chip, sin escrituras:** las tres lecturas tienen el mismo UID y el sistema no volvió a escribir en el chip. Una lectura independiente con NFC Tools confirmó después que el chip está **intacto**: mismo UID, la URL correcta de la 0005, NFC Forum Type 2, 54/137 bytes.
- **Conclusión:** la segunda lectura llegó **vacía o incompleta**. Lo más probable es que el chip se moviera o se retirara durante la lectura NDEF, apenas 8 segundos después de escanear el QR.
- **El defecto:** P3c trataba una lectura vacía del chip correcto como una discrepancia definitiva y retenía la unidad.
- **Falta de evidencia:** los eventos de conciliación no guardaban la cantidad ni el tipo de registros ni la huella del contenido, así que no se podía distinguir el caso.

**Corrección P3c.1:**

| Lectura | Clasificación | Efecto |
|---|---|---|
| Error técnico (sin lectura) | `READ_ERROR` | Reintento en el **mismo intento y con la misma autorización**. Tras 3 lecturas fallidas en total: BLOQUEADA, sin retención (igual que antes) |
| UID correcto, **0 registros** | `EMPTY_READ` | Reintento («mantén el chip quieto»), dentro del mismo límite de 3 lecturas fallidas, que suma errores y lecturas vacías. Si la **última** de las 3 es vacía: **discrepancia** `NFC_EMPTY_REPEATED` con retención, porque el contenido pudo borrarse. Si la última es un error técnico: BLOQUEADA, sin agregar retención |
| UID ausente | `UID_MISSING` | Discrepancia inmediata (regla de P3b: sin UID no hay identidad) |
| UID de otro chip | `CHIP_OF_OTHER_UNIT` / `CHIP_MISMATCH` | Discrepancia inmediata, aunque el chip venga vacío |
| UID correcto con la URL de **otra chapita** | `NFC_CONTENT_OTHER_IDENTITY` | Discrepancia inmediata |
| UID correcto con otro contenido (ajeno, `?s=qr`, varios registros, no URL) | `NFC_CONTENT_MISMATCH` | Discrepancia inmediata |
| UID correcto y **exactamente** un registro URL igual a la URL autorizada | `APPROVED_CHIP` | Continúa a la tarjeta. Nunca se aprueba sin la identidad completa |

- **Evidencia:** cada lectura guarda el UID, la cantidad de registros NDEF, el tipo del primero, la huella SHA-256 de su contenido (la URL pública de la chapita) y su clasificación. Nunca se guarda un código privado; un chip no lo contiene.
- **Migración aditiva** `20261217090300_core_reconcile_read_evidence`: 3 columnas opcionales y un CHECK. Los eventos anteriores quedan intactos, con NULL.
- **Pruebas:** reproducción exacta de la secuencia de la 0005 (tarjeta cruzada → autorización → lectura vacía → reintento en el mismo intento → CONCILIADA, autorización consumida una sola vez); combinaciones de error y lectura vacía; 7 discrepancias reales con bloqueo inmediato.
- **Cambio de expectativa en una prueba anterior:** la URL de otra chapita ahora se clasifica como `NFC_CONTENT_OTHER_IDENTITY` en vez de `NFC_CONTENT_MISMATCH`. Es la distinción pedida; sigue siendo una discrepancia inmediata.

**Mensajes con fallos combinados:** el cierre lo decide la última lectura y el mensaje no afirma más de lo observado. Por ejemplo, error + error + vacía no dice «tres lecturas vacías». Un bloqueo técnico no agrega retención, pero tampoco levanta una retención anterior: la unidad necesita otra autorización. Cubierto por pruebas de regresión.

**Recuperación física de la unidad 0005 (17-12-2026, 12:37, Redmi 13): CONCILIADA.** Contrastada con la base del laboratorio en modo solo lectura:
- **Autorización:** a las 12:36:29 se escaneó la chapita antes de autorizar y el sistema lo bloqueó correctamente (`NEEDS_RECONCILE_GRANT`, sin consumir nada). La autorización se creó a las 12:37:13 y la consumió **una sola vez** el intento de las 12:37:30.
- **Lectura NFC (12:37:39):** una sola lectura, sin reintentos técnicos. UID `53:d6:7e:80:b6:00:01`, igual al aprobado en la programación. 1 registro NDEF de tipo `url`. Huella SHA-256 idéntica a la de la URL autorizada y a la del control de calidad (`e35fdf46…`).
- **Tarjeta:** la tarjeta 1 de la propia 0005, a las 12:37:55. Resultado RECONCILED; la retención quedó levantada.
- **Sin reprogramación:** el chip no se volvió a escribir.
- **Historial intacto:** las dos discrepancias anteriores y la primera autorización se conservan sin cambios, y el control de calidad y las chapitas Pet no se modificaron.

**Recuperación de la unidad 0005:** los registros y el estado actuales se conservan. La unidad sigue retenida y se recupera por el flujo normal: una nueva autorización del supervisor y la conciliación con su chip y su propia tarjeta (T1 de la 0005).

## 8. Pruebas físicas pendientes

- Imprimir el PDF ficticio al 100 % y leer los 10 QR de tarjeta con la cámara del Redmi 13.
- Conciliar en hardware real:
  - correcto;
  - tarjeta cruzada;
  - chip cruzado;
  - tarjeta anulada.
- Medir el tiempo por unidad.
- Comprobar que el QR de la tarjeta, leído con la cámara nativa del teléfono, no abre nada ni permite activar.
- Reposición por daño (con constancia de destrucción) y extravío con cuarentena, en hardware real.
