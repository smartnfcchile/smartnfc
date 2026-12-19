# SmartNFC Core · E1.7 — Órdenes de fabricación persistentes

**Estado:** implementado y validado en local, solo con datos ficticios y PostgreSQL desechable. Sin push, merge ni producción.

Reutiliza el módulo P2b (`manufacturing-order.ts`, `order-pdf.ts`): la orden, su huella y sus archivos no cambian de formato. E1.7 agrega guardarla, reservar sus unidades, consultarla y cancelarla. No incluye catálogo de proveedores ni P4.

## 1. Piezas

| Pieza | Contenido |
|---|---|
| `lib/production/orders.ts` | Emisión, consulta y cancelación (servidor) |
| `lib/production/order-rules.ts` | Bloqueos comerciales, revisión del operador y archivos públicos (navegador y servidor) |
| `app/superadmin/produccion/order-actions.ts` | Acciones; cada una revalida SUPERADMIN |
| `/superadmin/produccion/lotes/[lote]/orden` | Preparar y emitir |
| `/superadmin/produccion/ordenes` y `/[orden]` | Historial, descargas, cancelación y auditoría |
| `lib/pet/private-text.ts`, `lib/production/private-text.ts` | Rechazo de códigos privados en textos libres |
| `20261220090000_core_production_orders` | Migración aditiva: dos tablas, un tipo y sus triggers |
| `20261220100000_core_production_order_handoff` | Migración aditiva: entrega al proveedor y verificación física |

## 2. Datos guardados

- **`ProductionOrder`**: identificador (`OF-<lote>-<fecha>-R<revisión>`), fecha, lote, proveedor (texto libre), revisión, total, huella y `orderText`.
- **`orderText`** es la instantánea: el JSON exacto de la orden con fichas de SKU, tamaños de QR, configuración de plancha, cantidades y unidades. Los archivos se regeneran siempre desde ahí, nunca desde el catálogo actual. Antes de entregarlos se verifica su huella.
- **`ProductionOrderUnit`**: una fila por unidad, con su número y SKU. `committedUnitId` es único: vale la unidad mientras está comprometida o retenida, y nulo al liberarla.
- **`handedOffAt`**: fecha de la primera descarga de archivos (sección 5).
- **`ProductionOrderPhysicalCheck`**: cada verificación física: números, cómo se verificó, quién y cuándo. Inmutable.

## 3. Emisión

Todo ocurre en una transacción. Si algo falla, no queda nada.

1. Clave de solicitud (UUID): repetir la misma solicitud devuelve la misma orden; usar la clave con otros datos se rechaza.
2. Bloqueo del lote y lectura del estado real.
3. Bloqueos comerciales (sección 4).
4. Comparación con lo que el operador revisó. Si cambió una unidad, un SKU o una ficha, se pide revisar de nuevo.
5. Orden, unidades y auditoría.

Si se pierde la conexión, la pantalla pregunta por la clave antes de afirmar nada.

### Orden de bloqueo

`clave → ProductionBatch → PetTag → ProductUnit → ProductSku`

Es el mismo sentido que usan la activación de un cliente (PetTag → ProductUnit), la asignación de SKU (ProductUnit → ProductSku), la recepción y la conciliación (ProductionBatch → ProductUnit). **No debe alterarse**: invertirlo puede producir interbloqueos.

Dos órdenes del mismo lote en el mismo segundo tendrían el mismo identificador; la segunda espera al segundo siguiente. Esa espera ocurre antes de bloquear chapitas, para no frenar activaciones.

## 4. Qué impide emitir

| Bloqueo | Regla |
|---|---|
| SKU sin confirmar | También si está confirmado pero le faltan medidas, material o chip |
| Archivo privado sin verificar | Incluye los **lotes importados**: no existe una huella con la cual verificarlos. **Decisión del propietario (18-12-2026): siguen bloqueados** mientras no acrediten el flujo completo |
| QR que no cabe | Diagonal del QR con su zona de silencio frente al diámetro |
| Unidades comprometidas o retenidas | En otra orden vigente, o en una cancelada cuyas piezas no se han verificado; se informa cuál |
| Lote ya recibido completo | Sus piezas existen |

Las reglas son las mismas fuera de producción; allí la orden además se marca «DEMO — NO FABRICAR».

**El cálculo del QR es solo geométrico.** No contempla perforaciones, borde, textos ni tolerancias definitivas, porque requieren muestras físicas. Que una orden pueda emitirse no prueba que el QR se lea en la pieza.

Los ocho SKU comerciales siguen en `REFERENCE`: hoy **ninguno admite una orden**, y así debe ser hasta contar con las muestras.

## 5. Entrega, cancelación y verificación física

**Entrega.** La primera descarga de archivos de una orden vigente la deja como entregada al proveedor, con fecha y autor. Si no se puede registrar, no hay descarga. Es un criterio conservador: el sistema no sabe si el archivo se envió, así que supone que sí.

**Cancelación.** Exige motivo (10 a 500 caracteres), escribir la referencia y una confirmación. No se permite si alguna unidad ya se programó o activó, ni si se registró una recepción del lote después de emitir.

| Situación | Qué pasa con las unidades |
|---|---|
| Nunca se descargó | Se liberan de inmediato |
| Ya se había descargado | **Quedan retenidas**: no admiten otra orden, un reemplazo ni un cambio de SKU |

Si los archivos se descargan mientras alguien cancela, la cancelación se rechaza y pide revisar de nuevo.

**Verificación física.** Es lo único que libera unidades retenidas. El operador indica, número por número, las piezas que **no existen** (nunca se fabricaron o se destruyeron) y cómo lo comprobó. Puede ser parcial; las que sí existen siguen retenidas. Se rechaza completa si algún número fue programado o activado, o si el lote se recibió completo. El sistema registra quién lo afirma; **no puede comprobar por sí mismo la situación física**.

**Historial.** La orden cancelada conserva sus especificaciones, unidades, archivos y auditoría, aunque sus unidades pasen después a otra orden. Su PDF y su CSV dicen «ORDEN CANCELADA — NO FABRICAR» y los archivos llevan el prefijo `CANCELADA-`. El JSON conserva sus bytes originales. Cancelar no puede deshacerse; repetirlo no cambia nada.

**Reemplazo.** Es la revisión siguiente (`R2`), enlazada con la anterior, y solo incluye unidades liberadas.

## 6. Lo que impide la base, aunque falle la aplicación

- Modificar o borrar una orden emitida, o volverla vigente después de cancelada.
- Dejar una orden con menos o más unidades que las declaradas.
- Poner una unidad en dos órdenes vigentes.
- Liberar unidades sin cancelar, o unidades de una orden entregada sin una verificación física.
- Modificar o borrar una verificación física.
- Cambiar el SKU de una unidad comprometida.
- Guardar como orden el archivo privado de un lote.

## 7. Separación de los códigos privados

Todo texto libre que llega a una orden, a un archivo público o a la auditoría pasa por dos barreras:

1. **Forma:** 16 símbolos del alfabeto, seguidos o agrupados de a 4, con o sin números.
2. **Coincidencia exacta:** cada tramo de 16 símbolos, sin importar cómo esté separado, se compara por su HMAC con los códigos vigentes. Detecta cualquier código real, también de otro lote o solo con letras.

Campos cubiertos:

- proveedor, observaciones, motivo y verificación de la orden;
- nombre y observaciones del lote;
- ficha del SKU, con sus atributos;
- notas de recepción y dispositivo de la estación;
- motivos de reproceso, reposición, extravío, cuarentena y reintento;
- registro y revocación de claves;
- motivos de retiro, desbloqueo y reemisión de Pet.

Al emitir se revisan otra vez el nombre del lote y las fichas, por si se guardaron antes de esta regla. El mensaje de error no repite el texto.

Límites: no detecta un código repartido entre dos campos ni uno ya usado o anulado escrito con separadores irregulares (este último ya no activa nada). Tampoco revisa registros de auditoría anteriores a E1.7.

## 8. Pruebas

`npm.cmd run test:production:orders` con `CORE_TEST_DATABASE_URL` en una base `*disposable*` local. Cubre permisos, bloqueos, idempotencia, carreras, cortes, inmutabilidad, entrega, cancelación, verificación física, reemplazo, códigos privados, 1.000 unidades y una carga mixta simultánea.

**Los reintentos no ocultan errores.** El servidor no reintenta emisiones ni cancelaciones. En la carga mixta, la prueba imita a un operador que vuelve a revisar, y solo tolera rechazos de negocio conocidos, por tipo y mensaje. Cualquier otro error la hace fallar. Además se lee el contador de interbloqueos de PostgreSQL al principio y al final, con un interbloqueo provocado a propósito para comprobar que el contador funciona.

## 9. Cambios respecto de P2b

- Ya no se puede descargar una orden sin emitirla ni emitir con SKU referenciales.
- El proveedor es obligatorio y la revisión la asigna el servidor.
- «Contrastar un archivo de orden» solo verifica; no descarga.

## 10. Pendientes

1. ~~Las planchas de QR de P2a y los CSV públicos se descargan sin una orden.~~ Resuelto en E1.8: ver `CORE_E1_8_SUPPLIER_PACKAGE.md`. Además, una orden cancelada ya no entrega planchas ni CSV marcados: solo el resumen PDF sin QR y el JSON.
2. La estación y la recepción no exigen que exista una orden.
3. Definir el tamaño de QR por SKU con las muestras físicas (E1.5).
4. Un cambio futuro del generador de PDF podría variar el aspecto de una copia histórica, no sus datos. El JSON es la referencia.
5. La migración requiere aprobación antes de aplicarse en producción. Es aditiva: solo agrega a `ProductUnit` un trigger que actúa al cambiar el SKU de una unidad comprometida.
