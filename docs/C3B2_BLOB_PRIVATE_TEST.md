# C3b.2 · Prueba real controlada de Vercel Blob privado (preparada, NO ejecutada)

Requiere autorización explícita del propietario para push y despliegue de Preview. Solo datos y archivos ficticios.
Credenciales: las crea y carga el propietario en los paneles. Nunca se imprimen en consola, código, Git ni chat.

## Reglas fijas
- Existe **un único almacén privado**: `smartnfc-orders`. No se crean almacenes de prueba.
- **Preview** usa exclusivamente el prefijo `preview/orders/`. **Producción** usa exclusivamente `orders/`.
- La **limpieza general de huérfanos está prohibida desde Preview** (además, el código la bloquea fuera de producción).
- **Ninguna operación de limpieza o eliminación sobre `orders/` se ejecuta desde Preview.**
- El almacén `smartnfc-orders` **no se elimina** al terminar las pruebas.

## 1. Neon: proyecto de pruebas independiente (panel de Neon)
1. **New Project** (plan gratuito), nombre `smartnfc-preview-tests`. No es una rama del proyecto productivo y no se
   importa ni copia ningún dato.
2. Región cercana al proyecto de Vercel. PostgreSQL de la misma versión mayor que producción.
3. Base `smartnfc_preview`, rol propio (no reutilizar el rol ni la contraseña de producción).
4. Copiar dos cadenas: **pooled** (para `DATABASE_URL`) y **direct** (para `DIRECT_URL`), con `sslmode=require`.
5. **No** conectar este proyecto mediante la integración Neon ↔ Vercel: se carga a mano solo en Preview (la
   integración crea variables en varios entornos y ramas de base automáticas).
6. Las migraciones se aplican a esta base solo con aprobación posterior (`prisma migrate deploy` apuntando a ella).

## 2. Vercel Blob: almacén único `smartnfc-orders` (panel de Vercel → Storage)
1. Crear el almacén `smartnfc-orders` con acceso **Private**.
2. Si el panel ofrece conectarlo al proyecto y crear `BLOB_READ_WRITE_TOKEN` / `BLOB_STORE_ID`: **no** usar esos nombres
   (pertenecen al almacén público existente). Copiar el *Store ID* y el *Read-Write Token* y cargarlos como `ORDER_BLOB_*`.
3. Prefijos: Preview `preview/orders/`, producción `orders/`. El código rechaza cualquier ruta fuera del prefijo del
   entorno y Preview no puede usar `orders/`.

## 3. Variables del proyecto en Vercel (Settings → Environment Variables)
Alcance de todas: **Preview** + rama **`feat/c2a-studio-publico`** (las de rama prevalecen sobre las generales de Preview).
Marcar como **Sensitive** las indicadas.

| Variable | Valor | Sensible |
|---|---|---|
| `DATABASE_URL` | cadena pooled de `smartnfc-preview-tests` | sí |
| `DIRECT_URL` | cadena direct de `smartnfc-preview-tests` | sí |
| `ORDERS_ENABLED` | `1` | no |
| `NEXT_PUBLIC_CART_ENABLED` | `1` | no |
| `ORDER_ASSETS_BACKEND` | `blob` | no |
| `ORDER_ASSETS_PREFIX` | `preview/orders/` | no |
| `ORDER_BLOB_STORE_ID` | Store ID de `smartnfc-orders` | sí |
| `ORDER_BLOB_READ_WRITE_TOKEN` | Read-Write Token de `smartnfc-orders` | sí |
| `ORDER_LINK_SECRET` | aleatorio propio (≥ 32 caracteres) | sí |
| `NEXTAUTH_SECRET` | aleatorio propio, distinto del de producción | sí |
| `IP_HASH_SECRET`, `CRON_SECRET`, `PET_ACTIVATION_PEPPER` | aleatorios propios | sí |
| `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL` | URL estable del Preview de la rama | no |
| `RESEND_API_KEY` | `disabled` | no |
| `BLOB_READ_WRITE_TOKEN`, `BLOB_STORE_ID` | `disabled` (el Preview no escribe en el almacén público) | no |
| `SMARTNFC_PRODUCTION_EMAIL`, `LOCAL_REPORT_SUPPORT_EMAIL` | vacío | no |
| `LOCAL_REPORT_EMAIL_MODE` | modo laboratorio | no |

No definir en Preview: `COMMERCIAL_RETENTION_EXECUTE_ENABLED`, `SMARTNFC_MET_UV_ENABLED`, `EMAIL_LAB_OUTBOX_FILE`.

### Revisar antes del despliegue (herencias)
- Que **ninguna** variable de la integración Neon de producción (`DATABASE_URL`, `DIRECT_URL`, `POSTGRES_*`, `PG*`,
  `DATABASE_URL_UNPOOLED`, `NEON_*`) quede con alcance Preview sin ser sobrescrita por la de la rama. Si la integración
  las crea para todos los entornos, quitar el entorno Preview de esas variables.
- **OIDC de Vercel**: el adaptador de pedidos usa siempre el token explícito `ORDER_BLOB_READ_WRITE_TOKEN` (tiene
  prioridad sobre OIDC y `BLOB_*`); no se usa el permiso automático del proyecto para pedidos.
- **Deployment Protection**: Vercel Authentication activa en Preview.
- Ningún dominio de producción asignado a la rama; el Preview no se promueve a producción.
- **Spend Management**: notificación con monto bajo (objetivo de la prueba < USD 1), **sin** pausa automática.

## 4. Verificaciones de la prueba
1. Subida directa: PNG con transparencia y foto JPG grande (~10 MB, original conservado), bajo `preview/orders/`.
2. Permiso de subida con ruta (incluida una de `orders/`), tipo o peso alterados: rechazado.
3. `/complete`: descarga, validación con sharp y huella SHA-256; archivo compartido entre líneas guardado una vez.
4. Privacidad: sin sesión `/api/superadmin/orders/assets/<id>` responde 403; el objeto no tiene URL pública.
5. Archivos grandes: descarga de un original > 4,5 MB y exportación PDF/SVG grandes por streaming, íntegros.
6. Configuración inválida (credenciales del almacén público o prefijo de producción en Preview): ya verificada por
   simulación; el Preview **no** se reconfigura con `orders/` para probarla.
7. Limpieza: solo la purga de los pedidos ficticios creados por el propio Preview, que elimina únicamente sus archivos
   bajo `preview/orders/`. Al terminar, `preview/orders/` vacío y `orders/` sin cambios.
8. Consumo en el panel del almacén (operaciones, almacenamiento, transferencia).

## 5. Cierre
- Eliminar solo los objetos de `preview/orders/` (sin costo), mediante la purga de los pedidos ficticios del Preview.
- Retirar o deshabilitar las variables de la rama.
- **No eliminar** el almacén `smartnfc-orders`: queda para producción (`orders/`), que se conecta solo en el despliegue
  definitivo autorizado.
