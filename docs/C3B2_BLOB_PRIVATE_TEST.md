# C3b.2 · Prueba real controlada de Vercel Blob privado (preparada, NO ejecutada)

Requiere autorización explícita del propietario. Solo datos y archivos ficticios.

## Condiciones
- Almacén nuevo e independiente **`smartnfc-orders-test`**, acceso **privado**, conectado solo al entorno **Preview**.
- Preview aislado: `DATABASE_URL` de una base desechable (nunca Neon productiva), `ORDERS_ENABLED=1`, datos ficticios.
- Presupuesto objetivo: consumo adicional < USD 1. Spend Management solo con **notificación** (sin pausa automática de producción).
- Credenciales: las crea el propietario en el panel de Vercel. Nunca se imprimen en consola, código, Git ni chat.

## Variables (solo Preview, marcadas como sensibles)
| Variable | Valor |
|---|---|
| `ORDER_ASSETS_BACKEND` | `blob` |
| `ORDER_BLOB_STORE_ID` | id del almacén `smartnfc-orders-test` |
| `ORDER_BLOB_READ_WRITE_TOKEN` | token de lectura/escritura de **ese** almacén |
| `ORDER_LINK_SECRET` | secreto aleatorio propio del Preview |

El adaptador falla cerrado si faltan, si el token no corresponde al almacén o si coinciden con el almacén público
(`BLOB_READ_WRITE_TOKEN` / `BLOB_STORE_ID`), que nunca se usa como respaldo.

## Verificaciones
1. Subida directa: PNG con transparencia y foto JPG grande (~10 MB, original conservado).
2. Permiso de subida con ruta, tipo o peso alterados: rechazado.
3. `/complete`: descarga, validación con sharp y huella SHA-256; archivo compartido entre líneas guardado una vez.
4. Privacidad: sin sesión `/api/superadmin/orders/assets/<id>` responde 403; el objeto no tiene URL pública.
5. Archivos grandes: descarga de un original > 4,5 MB y exportación PDF/SVG grandes por streaming, íntegros (huella).
6. Credenciales inválidas o del almacén público: el pedido no se registra como recibido y el servicio responde no disponible.
7. Limpieza: purga explícita de pedidos ficticios y huérfanos; `list("orders/")` vacío al terminar.
8. Consumo: revisar el uso del almacén en el panel (operaciones, almacenamiento, transferencia).

## Cierre
Eliminar los objetos (sin costo) y el almacén de prueba, o dejarlo vacío y desconectado. Retirar las variables del Preview.
