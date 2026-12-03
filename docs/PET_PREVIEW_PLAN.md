# SmartNFC Pet — Plan de Preview independiente (etapa 9.1)

Estado: A y B implementados (9.2). C: proyecto Neon creado (9.3); aprovisionamiento preparado y probado en local, **pendiente de autorización**. D a G sin ejecutar. Cada paso marcado con 🔐 requiere autorización
explícita antes de realizarse. NO GO para producción y Preview hasta completar la fase de validación.

## 0. Estado de partida (verificado el 2026-11-30)

- Rama `feat/pet-v1-lab`, árbol limpio. Está 13 commits por delante de `a72711e` (merge del PR #48, `uv21`). `origin` no se consultó, porque está prohibido tocar GitHub.
- No hay migraciones en el build (`prisma generate && next build`). Los workflows de Neon de producción son manuales (`workflow_dispatch`) y el resto solo corre en PR hacia `main`, así que un push no ejecuta migraciones.
- Migraciones de la rama que aún no están en `main`:
  - `20261129200000_pet_v1`
  - `20261130120000_pet_batch_kind`
  - `20261130120100_pet_claim_cooldown`
  - `20261130130000_pet_signup_request`
  - `20261201090000_pet_signup_confirm_password`

  La base del Preview se crea desde cero con las **35 migraciones** del repositorio (34 + `20261202090000_pet_preview_storage`, agregada en 9.2).
- **Riesgo detectado:** `vercel.json` solo desactiva los despliegues automáticos de `uv2` y `uv21`. Hoy, un push de `feat/pet-v1-lab` generaría un Preview automático en el proyecto principal, con sus variables de Preview compartidas. Ver §6.

## 1. Arquitectura propuesta

| Pieza | Decisión |
|---|---|
| Vercel | **Proyecto nuevo e independiente** `smartnfc-pet-lab`, conectado al mismo repositorio, **solo con despliegues Preview** de `feat/pet-v1-lab`. No comparte variables con el proyecto comercial. |
| Base | Proyecto Neon exclusivo `smartnfc-pet-laboratorio`; nunca una rama del proyecto productivo. |
| Fotos | Adaptador `DbPhotoStore` en la propia base Pet (§4). No hay servicio nuevo ni Blob. |
| Correo | Buzón simulado persistente en la base Pet, visible solo para Superadmin (§5). Sin Resend. |
| Dominio | Alias de rama estable `*.vercel.app` del proyecto Pet, o un subdominio de laboratorio 🔐 (§6). |

## 2. Neon `smartnfc-pet-laboratorio` 🔐

1. 🔐 Crear el proyecto en la cuenta actual:
   - región `aws-sa-east-1` (São Paulo), si está disponible;
   - PostgreSQL de la **misma versión mayor que producción** (verificarla antes, en modo de solo lectura).
2. Base `smartnfc_pet_lab` con dos roles:
   - `pet_lab_owner`, para migraciones; su URL nunca va a Vercel;
   - `pet_lab_app`, para la ejecución (DML sobre el esquema `public`, sin DDL).
3. Marcador de aislamiento, ejecutado como owner:
   `ALTER DATABASE smartnfc_pet_lab SET smartnfc.pet_env = '<marcador aleatorio de 32+ caracteres>';`
4. 🔐 Aplicar migraciones desde el equipo local con `DIRECT_URL` (owner, host sin `-pooler`):
   - primero ejecutar `scripts/pet/assert-pet-db.ts`, que valida host, base y marcador;
   - luego `prisma migrate deploy`.

   Nunca desde CI ni desde el build.
5. 🔐 Semilla mínima con `scripts/pet/seed-lab.ts` (`PET_SEED_DATABASE_URL`): un Superadmin de laboratorio y lotes **LAB**. La contraseña la define la persona operadora, fuera del chat.
6. Sin datos reales: solo correos `*.test` y nombres y teléfonos ficticios.

Costo: el plan Free de Neon debería bastar (una base pequeña, con suspensión automática). Si se exige pasar a un plan de pago, se detiene y se pide autorización. Hay que verificar en la consola el cupo de proyectos del plan.

## 3. Variables del proyecto Vercel `smartnfc-pet-lab` (solo entorno Preview)

Todas son **nuevas y exclusivas**. Ningún secreto se reutiliza del laboratorio local ni de producción.

| Variable | Valor | Notas |
|---|---|---|
| `DATABASE_URL` | URL **pooled** de Neon con el rol `pet_lab_app` | Única URL de ejecución |
| `DIRECT_URL` | **No se carga en Vercel** | La usa solo la persona operadora local para migrar; el esquema no declara `directUrl` |
| `PET_ENABLED` | `1` | |
| `PET_DB_EXPECTED_HOST` | host exacto de `DATABASE_URL` (pooler) | `petAvailable` exige la coincidencia en Preview |
| `PET_DB_EXPECTED_NAME` | `smartnfc_pet_lab` | |
| `PET_DB_MARKER` | el marcador del §2.3 | |
| `NEXTAUTH_SECRET` | secreto nuevo de 32+ bytes | |
| `NEXTAUTH_URL` | URL estable del Preview (§6) | Explícita; no depender de `VERCEL_URL` |
| `NEXT_PUBLIC_APP_URL` | igual a `NEXTAUTH_URL` | Enlaces de correo; debe existir **antes** del build |
| `PET_ACTIVATION_PEPPER` | pepper nuevo de 32+ bytes | Los códigos LAB del Preview solo valen ahí |
| `IP_HASH_SECRET` | secreto nuevo de 32+ bytes | |
| `PET_LAB_SIGNUP` | `1` | `petSignupEnabled` ya lo bloquea en producción |
| `EMAIL_DELIVERY` | `preview-outbox` (nuevo, §5) | |
| `PET_PHOTO_STORE` | `db` (nuevo, §4) | `PET_PHOTO_DIR` no se define (Vercel no tiene disco persistente) |
| `PET_LAB_TAG_ORIGIN` | URL estable del Preview (§7) | Solo lotes LAB; *.vercel.app; igual a `NEXT_PUBLIC_APP_URL` |
| `PET_PHOTO_QUOTA_MB` | opcional, 1–400 (por defecto 200) | Cupo total de fotos en la base |
| `EMAIL_FROM` | opcional | No se usa con el buzón simulado |

**Prohibidas en este proyecto** (la verificación previa al despliegue debe fallar si alguna existe):
- `RESEND_API_KEY`, `BLOB_READ_WRITE_TOKEN`, `BLOB_STORE_ID`;
- `PET_CONTACT_LINKS`, `PET_TRUST_PROXY_HEADERS`;
- `EMAIL_LAB_OUTBOX_FILE`, `PET_PHOTO_DIR`;
- cualquier credencial de proveedores (UV, pagos, etc.) y cualquier URL de Neon productiva.

Los contactos quedan en simulación de forma automática: `contactLinksLive` exige `VERCEL_ENV=production`, y eso nunca ocurre en este proyecto.

## 4. Fotos persistentes: `DbPhotoStore` (por implementar)

- Implementa la misma interfaz `PetPhotoStore`. Se guarda en una tabla nueva `PetPhotoObject`, con clave de 32 hex, `bytea`, tamaño y fecha, mediante una migración aditiva.
- Las fotos ya llegan como WebP de hasta 260 KB y sin metadatos. Con 0,5 GB caben unas 1.500.
- Se activa solo si `PET_PHOTO_STORE=db`, `VERCEL_ENV=preview` y la identidad de la base está verificada. En producción se niega a funcionar.
- Ventajas:
  - aislamiento total (la misma base Pet);
  - la eliminación de cuenta borra filas en la misma transacción;
  - el mantenimiento ya recorre `list()` y `delete()`.
- Para producción hará falta un adaptador de Blob **privado** con su propio store, en una etapa aparte 🔐.
- Alternativa descartada: un store Blob separado para el laboratorio. Implica un servicio externo adicional con costos de uso, y la base resuelve el problema sin nada nuevo.

## 5. Correo simulado en Preview (por implementar)

- Agregar `EMAIL_DELIVERY=preview-outbox` en `lib/email/send-email.ts`. Debe evaluarse **antes** que Resend y solo se activa si:
  - `VERCEL_ENV=preview`;
  - la identidad de la base Pet está verificada;
  - `RESEND_API_KEY` no existe.

  Si falla cualquier condición, el envío se rechaza sin caer a Resend.
- Tabla `LabOutboxMessage` (migración aditiva) con destinatario, asunto, HTML y vencimiento a 60 min. El mantenimiento la purga.
- Solo se aceptan destinatarios `*.test`.
- Lectura **solo para Superadmin** en `/superadmin/pet/buzon`, sin caché y con `noindex`. Nunca hay una ruta pública, y los tokens no se registran en logs.
- Pruebas: con `RESEND_API_KEY` presente o la identidad fallida, no se guarda ni se envía nada; un usuario sin Superadmin recibe 404.

## 6. Despliegue sin variables compartidas 🔐

1. **Antes de cualquier push** se hace un commit local en `vercel.json`, que solo afecta a la rama que lo contiene, con `"git": { "deploymentEnabled": { "uv2": false, "uv21": false, "feat/pet-*": false } }`. Así el proyecto comercial no despliega ramas Pet aunque reciba el push.
2. 🔐 En el proyecto nuevo `smartnfc-pet-lab`:
   - *Production Branch* = una rama inexistente (p. ej. `pet-lab-production-disabled`), para que nada sea `VERCEL_ENV=production`;
   - *Ignored Build Step* que solo construye `feat/pet-v1-lab`;
   - variables solo en Preview.

   Problema por resolver: la configuración del punto 1 también aplicaría al proyecto nuevo. Por eso conviene que el proyecto Pet despliegue con `vercel deploy` manual (CLI, sin Git), o bien usar un `ignoreCommand` que distinga el proyecto por `VERCEL_PROJECT_ID`. **Recomendado: despliegue manual con la CLI** desde un árbol limpio, sin integración Git en el proyecto Pet.
3. **Protección de despliegue:**
   - con Vercel Authentication activa, un teléfono que lee la chapita llega al login de Vercel;
   - las opciones son desactivarla **solo** en el proyecto Pet (público, datos ficticios, `noindex`) o usar enlaces compartibles. Estos últimos se descartan porque el token de bypass quedaría grabado en la chapita.
   - Recomendado: desactivarla en el proyecto Pet 🔐.
4. **URL estable:**
   - Recomendado: el alias del proyecto Pet (`smartnfc-pet-lab-…vercel.app`), sin cambios de DNS.
   - Alternativa: un subdominio `pet-lab.smartnfc.cl` 🔐, que toca la zona DNS comercial.
5. Exposición: el despliegue es la aplicación SmartNFC completa sobre una base de laboratorio. Las funciones de otros productos fallan cerradas al no tener credenciales; hay que revisarlo en la validación.

## 7. Chapitas LAB con URL del Preview (por implementar)

- Hoy `tagUrl()` usa siempre `https://www.smartnfc.cl` (`PET_COMMERCIAL_ORIGIN`), y eso **no cambia** para los lotes comerciales.
- Cambio propuesto: los lotes `kind = LAB` usan `PET_LAB_TAG_ORIGIN` solo si:
  - `VERCEL_ENV !== "production"`;
  - el origen es `https://`;
  - el host no es `smartnfc.cl` ni `www.smartnfc.cl`.

  Si falla alguna condición, la exportación LAB se niega a generarse. El PDF o CSV mantiene la leyenda «LABORATORIO - NO VÁLIDO PARA COMERCIALIZACIÓN».
- URL grabada: `https://<origen-lab>/pet/<CÓDIGO>?s=nfc` (QR: `?s=qr`), de unos 95 bytes con el alias `vercel.app`. Cabe en NTAG213 (144 bytes) con el prefijo NDEF `https://`.
- Procedimiento:
  1. Superadmin del Preview genera un lote LAB de 5 a 10 unidades.
  2. Descarga confidencial (ya implementada).
  3. Se graban con NFC Tools (registro URI) y **se bloquean contra escritura solo después** de validarlas.
  4. Se rotulan como LAB.
  5. Al terminar se retiran desde Superadmin; las chapitas físicas quedan inutilizables.

## 8. Cerrar sesiones tras recuperar la contraseña (evaluación, sin implementar)

- Las sesiones son JWT de 8 h y no se guardan en la base. `proxy.ts` valida el token sin consultar la base. Hay 32 archivos que usan `getCurrentUserContext` (lee al usuario en cada solicitud) y 9 que usan `getServerSession` directamente.
- Propuesta:
  - campo `User.credentialsVersion Int @default(0)` (migración aditiva sobre la tabla general `User`);
  - el JWT guarda la versión al iniciar sesión;
  - `getCurrentUserContext` la compara;
  - la versión se incrementa al restablecer o cambiar la contraseña, al eliminar la cuenta y al suspender.
- Compatibilidad: un JWT sin versión equivale a 0, así que no hay cierre masivo al desplegar.
- Alcance:
  - afecta a **todos** los productos (Personas, Empresas, Locales, UV, Pet y Superadmin);
  - hay que auditar los 9 usos directos de `getServerSession`, más `proxy.ts`, que seguiría dejando pasar hasta que la página valide;
  - exige pruebas de regresión de autenticación general.
- Costo: una consulta por solicitud que en la mayoría de los casos ya se hace. Se recomienda como etapa propia 🔐, antes de producción.

## 9. `PetLegalAcceptance` y anonimización

- Hoy, al eliminar una cuenta, la constancia conserva `userId` y `companyId`. La fila de usuario anonimizada mantiene el mismo `id`, así que ambos siguen siendo **vinculables**: son datos personales seudonimizados, no anónimos.
- **Hallazgo adicional:** la auditoría general guarda el correo en `metadata`:
  - `PASSWORD_RESET_*` en `app/superadmin/actions.ts:805` y `:860`;
  - invitaciones y activación, en las líneas 196, 340, 544 y 708 del mismo archivo.

  Tras eliminar una cuenta Pet, esos correos permanecen.
- Propuesta, pendiente de definición legal:
  1. Fijar un **plazo de conservación** para la constancia (p. ej., el de prescripción de acciones aplicable). Lo decide asesoría legal; no se inventa aquí.
  2. Agregar `retainUntil` a la constancia: al eliminar la cuenta se fija ese valor, y el mantenimiento borra las filas vencidas. Durante el plazo, el acceso queda limitado a Superadmin.
  3. En `deletePetAccount`, **redactar** las entradas de auditoría con `entityId = userId` que contengan el correo, reemplazándolo por `[eliminado]`. Es un cambio local de Pet; no modifica la autenticación general.
  4. Como alternativa general, dejar de guardar el correo en la auditoría (cambio de autenticación general 🔐).
  5. Reflejar el plazo en la política de privacidad provisional.

## 10. Matriz de validación física

Dispositivos mínimos:
- Android 10 o superior con Chrome (lectura NFC en segundo plano);
- iPhone XS o posterior con iOS 17 o superior (lectura NFC en segundo plano);
- iPhone 7/8/X con el lector NFC del Centro de control;
- un dispositivo de cada sistema sin NFC, solo para QR.

| # | Caso | Android | iPhone | Resultado esperado |
|---|---|---|---|---|
| 1 | Lectura NFC con la pantalla desbloqueada | ☐ | ☐ | Abre `/pet/<código>?s=nfc` en el navegador predeterminado |
| 2 | Lectura NFC con la pantalla bloqueada o el navegador cerrado | ☐ | ☐ | Notificación o apertura según el sistema; sin login de Vercel |
| 3 | QR con la cámara nativa | ☐ | ☐ | Abre `?s=qr`; la lectura queda registrada con su origen |
| 4 | QR abierto desde WhatsApp o Instagram (navegador interno) | ☐ | ☐ | La ficha se muestra correctamente |
| 5 | Chapita sin activar | ☐ | ☐ | Flujo de activación; los códigos nunca van en la URL |
| 6 | Registro en el teléfono + enlace del buzón simulado | ☐ | ☐ | Vista previa, contraseña definida y cuenta creada |
| 7 | «No fui yo» | ☐ | ☐ | Solicitud anulada; la chapita sigue disponible |
| 8 | Foto con la cámara y desde la galería | ☐ | ☐ | WebP vertical y sin GPS. **En iPhone, verificar que HEIC se entregue como JPEG** (no probado en un dispositivo real) |
| 9 | Modo extravío + botones de contacto | ☐ | ☐ | Aviso de simulación; **no se abre** WhatsApp ni el marcador |
| 10 | Suspender o reactivar la ficha | ☐ | ☐ | Estado neutral o ficha recuperada con el mismo código |
| 11 | Recuperar contraseña desde el teléfono | ☐ | ☐ | Un solo uso; enlace del buzón simulado |
| 12 | Eliminar la cuenta | ☐ | ☐ | Ficha inactiva, foto 404 y sesión cerrada |
| 13 | Red lenta (3G) y modo oscuro | ☐ | ☐ | Diseño aprobado sin cortes |
| 14 | Chapita retirada | ☐ | ☐ | «Chapita sin ficha activa» |

La evidencia de cada caso es una captura y la hora. Se marca aprobado o fallido. No se afirma que el NFC funciona si solo se probó la ruta pública.

## 11. Orden de ejecución y puntos de autorización

| Paso | Acción | 🔐 |
|---|---|---|
| A | Implementar en laboratorio §4, §5, §7 y la verificación de variables prohibidas, con pruebas locales | Aprobación de la etapa |
| B | Commit local de `vercel.json` (§6.1) | Aprobación de la etapa |
| C | Crear Neon, roles, marcador, migraciones y semilla (§2) | 🔐 |
| D | Crear el proyecto Vercel, variables y protección (§3, §6) | 🔐 |
| E | Primer despliegue con la CLI y verificación de identidad (`petAvailable`) | 🔐 |
| F | Grabar chapitas LAB y ejecutar la matriz (§7, §10) | 🔐 |
| G | §8 y §9 como etapas propias | 🔐 |

**Costos potenciales:**
- Neon: Free; si no alcanza, un plan de pago 🔐.
- Vercel: uso del equipo actual; puede requerir un plan Pro si la cuenta es Hobby.
- Chapitas NTAG213 físicas.

Sin servicios nuevos contratados.

**Riesgos principales:**
1. Un push antes del §6.1 crea un Preview automático con variables compartidas.
2. Las variables prohibidas presentes por error. Se mitiga con la verificación y con `petAvailable`.
3. Exposición pública de la aplicación completa sobre una base de laboratorio.
4. El alias de URL cambia si se renombra la rama o el proyecto, lo que invalida las chapitas grabadas.
5. Retención de datos vinculables (§9).

## 12. Implementado en la etapa 9.2 (pasos A y B)

- **B:** `vercel.json` excluye `feat/pet-v1-lab` por nombre exacto (`git.deploymentEnabled`, según la documentación oficial de Vercel). Se conservan las exclusiones `uv2` y `uv21` y el `ignoreCommand`. Es un commit independiente.
- **A1, fotos en la base:**
  - `DbPhotoStore` en `lib/pet/photo-store.ts`, tabla `PetPhotoObject`;
  - se activa con `PET_PHOTO_STORE=db`, solo con `VERCEL_ENV=preview` y `PET_ENABLED=1`. En producción o en local devuelve `null`;
  - antes de cada operación exige la identidad de la base verificada en vivo (`lib/pet/preview-lab.ts`, caché positiva de 5 min);
  - hasta 300 KB por objeto y un cupo total `PET_PHOTO_QUOTA_MB`, serializado con un bloqueo consultivo, de modo que las cargas concurrentes no lo superan;
  - mantiene la optimización WebP, la autorización por propietario, la eliminación de cuenta y la limpieza de huérfanos.
- **A2, buzón simulado:**
  - `EMAIL_DELIVERY=preview-outbox` (`lib/email/preview-outbox.ts`, tabla `LabOutboxMessage`). Se evalúa antes que Resend y **nunca** cae a él;
  - exige Preview, base verificada y ausencia de `RESEND_API_KEY`, y solo acepta destinatarios `*.test`. Los mensajes vencen a los 60 minutos;
  - cada entrega y el mantenimiento eliminan los vencidos;
  - lectura en `/superadmin/mascotas/buzon`, solo SUPERADMIN, en un iframe sin scripts, sin caché ni indexación. Las acciones validan SUPERADMIN y nunca devuelven contenido.
- **A3, chapitas LAB:**
  - `tagOrigin()` en `lib/pet/inventory.ts`: los lotes comerciales usan siempre `https://www.smartnfc.cl`;
  - los lotes LAB usan `PET_LAB_TAG_ORIGIN`, que debe ser https, *.vercel.app, igual a `NEXT_PUBLIC_APP_URL` y nunca smartnfc.cl ni sus subdominios;
  - en Vercel sin origen LAB, la exportación LAB se rechaza; en producción, siempre;
  - el CSV y el PNG mantienen la leyenda LAB. El CSV indica los bytes NDEF y «no bloquear los chips contra escritura»;
  - la exportación se rechaza si una URL no cabe en NTAG213 (144 bytes).
- **A4, verificador previo al despliegue:**
  - el núcleo, sin dependencias, está en `lib/pet/preview-config.mjs`; el script es `scripts/pet/verify-preview-env.mjs`;
  - `--vars <archivo> [--check-db] [--migrate]`: lista blanca estricta de variables y verificación en vivo de base y marcador. Se usa `--vars` porque `--env-file` es una opción del propio Node;
  - `--build` corre en `prebuild`. Solo actúa en Vercel con `PET_ENABLED=1`: allí falla en producción y ante cualquier configuración incompleta o insegura;
  - nunca imprime valores.
- **Migración:** `scripts/pet/migrate-preview.mjs --vars <archivo> [--dry-run]` exige la configuración completa (incluida `DIRECT_URL` con `pet_lab_owner`) y la identidad en vivo de ambas URL **antes** de ejecutar `prisma migrate deploy`, únicamente contra `DIRECT_URL`.

### Procedimiento actualizado para C a E (requiere autorización)

1. Crear localmente, fuera del repositorio, `pet-preview.vars` (variables §3) y `pet-preview-migrate.vars` (las mismas + `DIRECT_URL`).
2. `node scripts/pet/verify-preview-env.mjs --vars pet-preview.vars` → debe decir «configuración verificada».
3. Tras crear Neon y fijar el marcador: `node scripts/pet/migrate-preview.mjs --vars pet-preview-migrate.vars --dry-run` y luego sin `--dry-run`.
4. `node scripts/pet/verify-preview-env.mjs --vars pet-preview.vars --check-db`.
5. Cargar en el proyecto Vercel Pet exactamente las variables del archivo verificado (sin `DIRECT_URL`). El `prebuild` vuelve a verificarlas en el build.

## 13. Etapa 9.3: base Neon independiente (paso C)

Proyecto creado por el responsable. Identificadores no sensibles:

| Dato | Valor |
|---|---|
| Proyecto | `smartnfc-pet-laboratorio` |
| ID del proyecto | `twilight-salad-61862045` |
| Rama | `main`, `br-bold-bird-bcqt8sca` |
| PostgreSQL / región / plan | 17 / aws-us-east-1 / Free |
| Host directo | `ep-sweet-night-bc5vbw3l.c-16.us-east-1.aws.neon.tech` |
| Host pooled (derivado) | `ep-sweet-night-bc5vbw3l-pooler.c-16.us-east-1.aws.neon.tech` |
| Base / propietario | `smartnfc_pet_lab` / `pet_lab_owner` |

### Marcador de identidad en Neon

`ALTER DATABASE … SET smartnfc.pet_env` exige superusuario. Así se comprobó en PostgreSQL local con un propietario sin superusuario (error 42501), y en Neon no existe un superusuario disponible.

El marcador se lee con `PET_MARKER_SQL` (`lib/pet/preview-config.mjs`):
1. el parámetro `smartnfc.pet_env`, si existe (laboratorio local, sin cambios);
2. si no, el **comentario de la base** (`COMMENT ON DATABASE`).

Solo el dueño de la base puede fijar cualquiera de los dos. El rol de aplicación los lee, pero no puede cambiarlos (está probado). Usan este marcador la guarda `checkPetDatabaseIdentity`, el verificador y el aprovisionamiento.

### Scripts (probados en PostgreSQL local con el modelo de Neon: propietario sin superusuario)

- **`scripts/pet/provision-preview.mjs`**
  - `inspect` es de solo lectura.
  - `plan` muestra el SQL sin contraseñas.
  - `apply` hace todo en una transacción y revalida la identidad dentro de ella. Si algo falla, no se aplica ni se escribe nada. Concretamente:
    - crea `pet_lab_app` con `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, con un verificador SCRAM generado localmente (la contraseña en claro nunca llega al servidor);
    - quita a `PUBLIC` el `CONNECT` a la base y el `CREATE` en `public`;
    - da al rol de aplicación `USAGE` en el esquema y DML por privilegios predeterminados del propietario;
    - fija el marcador como comentario de la base.
  - `apply` también escribe `pet-preview.vars` y `pet-preview-migrate.vars` (la segunda con `DIRECT_URL`), con secretos nuevos y `PET_PHOTO_QUOTA_MB=20`. Ambas pasan el verificador del Preview. Luego verifica la identidad en vivo.
  - `finalize` quita al rol de aplicación todo acceso a `_prisma_migrations`.
  - `verify` es de solo lectura y comprueba:
    - la identidad en vivo de ambas conexiones, sin caché;
    - el historial completo de las 35 migraciones (comparado directorio por directorio con el repositorio);
    - los atributos y membresías del rol;
    - que no pueda crear objetos ni sea dueño de la base;
    - DML en todas las tablas, sin `TRUNCATE`, `REFERENCES` ni `TRIGGER`;
    - que no pueda escribir en el historial y que pueda usar las secuencias.
- **`scripts/pet/seed-preview.ts`**: semilla ficticia (1 SUPERADMIN, 2 tutores, 3 mascotas y 1 lote LAB con 9 chapitas). Se ejecuta **una sola vez** (`aec6497`):
  - toma un bloqueo consultivo de transacción, compatible con el pooler;
  - comprueba que no haya datos preexistentes ni ejecuciones previas;
  - registra `PET_PREVIEW_SEED_STARTED`/`COMPLETED` en `AdminAuditLog`.

  Se rechaza ante datos, una semilla parcial o una ya completada. Nunca borra ni reintenta.
  - Antes de cargar Prisma verifica el archivo de variables y la identidad en vivo.
  - Usa el rol de aplicación y el pepper del Preview.
  - Se niega si hay usuarios fuera de `*.test`.
  - Escribe las credenciales solo en un archivo nuevo fuera de los repositorios.
- **`scripts/pet/seed-data.ts`**: los datos ficticios, compartidos con `seed-lab.ts`. La guarda de `seed-lab.ts` (solo loopback desechable) no cambia.

### Procedimiento (cada paso con escritura requiere autorización)

Directorio protegido: `C:Users
ewpg16-portablepet-preview` (`$D`). En el procedimiento: `H=ep-sweet-night-bc5vbw3l.c-16.us-east-1.aws.neon.tech` y `O=https://smartnfc-pet-lab-preview.vercel.app`.

0. **Responsable:** guardar la cadena directa del propietario en `$Downer.url` sin pasar por el portapapeles (ver el informe de la etapa).
1. **Solo lectura:** `node scripts/pet/provision-preview.mjs inspect --owner-url $D/owner.url --expect-host $H`.
2. **Solo lectura:** `… plan --owner-url … --expect-host $H --origin $O`.
3. **Escritura (autorizar):** `… apply --owner-url … --expect-host $H --origin $O --out $D --confirm smartnfc_pet_lab`.
4. **Solo lectura:** `node scripts/pet/verify-preview-env.mjs --vars $D/pet-preview-migrate.vars --migrate --check-db`.
5. `node scripts/pet/migrate-preview.mjs --vars $D/pet-preview-migrate.vars --dry-run`; luego, **con autorización**, sin `--dry-run`.
6. **Escritura (autorizar):** `node scripts/pet/provision-preview.mjs finalize --vars $D/pet-preview-migrate.vars`.
7. **Solo lectura:**
   - `… verify --vars $D/pet-preview-migrate.vars`;
   - drift con `prisma migrate diff --from-migrations prisma/migrations --to-url <DIRECT_URL> --shadow-database-url <sombra local desechable> --exit-code`, sin imprimir URL.
8. **Escritura (autorizar):** `npx tsx scripts/pet/seed-preview.ts --vars $D/pet-preview.vars --accounts-out $D/pet-preview-accounts.txt`.

**Costo previsto:** $0 en el plan Free de Neon. Base pequeña con fotos limitadas a 20 MB; el cómputo se suspende sin uso.

### Avance de la ejecución (etapa 9.3)

**Corrección del conteo de migraciones.** El repositorio tiene **35** migraciones, no 36. Entre la etapa 9.2 y la 9.3 se contaron las entradas de `prisma/migrations`, y eso incluía `migration_lock.toml`. El conjunto real no cambió: 35 directorios con `migration.sql` desde `3ebf65f`, los mismos que se probaron en local.

Estado del Preview, en orden:

1. **`apply` completado** (`de92e26`):
   - `pet_lab_app` sin privilegios administrativos ni membresías;
   - marcador en el comentario persistente de la base;
   - TLS con certificado verificado;
   - archivos de variables protegidos.
2. **Comprobaciones previas a migrar (solo lectura):** el verificador con `--check-db --migrate` y `migrate-preview --dry-run` pasan. `prisma migrate status` contra la conexión directa muestra 35 pendientes, idénticas en conjunto y orden al repositorio.
3. **Migraciones (`aec6497`):** las 35 se aplicaron con `migrate-preview` solo por `DIRECT_URL` (`pet_lab_owner`). Antes se revalidaron la identidad en vivo y el conjunto exacto. `migrate status` queda al día.
4. **`finalize`:** `pet_lab_app` queda sin privilegios sobre `_prisma_migrations`.
5. **`verify`:**
   - 35 migraciones completas;
   - todas las tablas de `pet_lab_owner`;
   - SELECT/INSERT/UPDATE/DELETE en las 56 tablas de datos, sin TRUNCATE/REFERENCES/TRIGGER;
   - sin crear objetos ni membresías;
   - secuencias utilizables.
6. **Drift**, con una sombra local nueva y desechable (`pet_shadow93_disposable_*`, eliminada al terminar):
   - migraciones contra Neon: sin diferencias;
   - Neon contra `schema.prisma`: sin diferencias.
7. **`seed-preview`**, una ejecución con el rol de aplicación por el pooler. Las credenciales quedan solo en `pet-preview-accounts.txt`, fuera del repositorio y con ACL protegida.
8. **Verificación posterior**, con el entorno exacto del Preview y las funciones reales de la aplicación:
   - guarda Pet: identidad verificada por el marcador persistente;
   - 1 SUPERADMIN y 2 tutores en cuentas personales separadas; 3 usuarios y 3 empresas, todos `*.test`;
   - mascotas Luna, Rocco y Simón;
   - 9 chapitas en 1 lote LAB (3 activas y 6 disponibles) y 3 derechos de perfil;
   - aislamiento: cada tutor ve solo sus mascotas y no accede a la ajena;
   - `pet_lab_app` sin acceso al historial, sin crear objetos ni tablas, sin atributos ni membresías administrativas;
   - buzón simulado: `.test` se guarda con 60 min de vigencia y otro dominio se rechaza; sin Resend;
   - `DbPhotoStore`: escritura, lectura y borrado con cupo de 20 MB (20971520 bytes);
   - contactos ficticios;
   - sin variables de Resend, Blob ni de una integración Neon–Vercel.

   Los datos de prueba del buzón y de las fotos se eliminaron. Tablas con filas: `AdminAuditLog`=2, `Company`=3, `Pet`=3, `PetContact`=3, `PetProfileRight`=3, `PetScan`=25, `PetScanDaily`=12, `PetTag`=9, `PetTagBatch`=1 y `User`=3. Costo: $0, plan Free.

**Estado:** la etapa 9.3 está completa. La base del Preview está lista, pero el Preview no está desplegado ni conectado con Vercel (etapa 9.4, sin autorizar).

### Incidencias en observación

- **`pet-preview-lab`, fallo transitorio (2026-11-30):**
  - una ejecución aislada falló 2 de 13 pruebas, justo después de `pet-preview-provision`;
  - no se reprodujo en tres ejecuciones posteriores (la suite sola, la misma secuencia e integración completa 136/136);
  - no se conservó la salida detallada.
  - Sospecha, sin confirmar: dependencia temporal en la caché de identidad (5 min) o en el vencimiento del buzón.
  - **Acción:** si se repite, guardar la salida completa y aislar la prueba afectada. No bloquea, pero no debe ignorarse.

## 14. Etapa 9.4 A: diagnóstico de Vercel (sin escrituras externas)

### Hallazgos (2026-11-30, `a5e8b47`)

**Acceso.** No hay acceso autenticado a Vercel:
- la CLI 66.6.0 está instalada, pero sin sesión (`whoami`: *Logged out*);
- la extensión de Chrome no está conectada.

No se inició sesión, porque `vercel login` crea un token. Sin ese acceso, Claude no pudo verificar cuenta, equipo, plan, cuotas, consumo, proyectos Pet duplicados ni si el nombre `smartnfc-pet-lab` está libre en el equipo (ver "Verificación manual").

**Dominios.** `smartnfc-pet-lab-preview.vercel.app` y `smartnfc-pet-lab.vercel.app` responden `404 DEPLOYMENT_NOT_FOUND`: sin asignar. Eso indica disponibilidad probable, no reserva.

**Variables (15).** `pet-preview.vars` pasa el verificador sin red.
- **Secretas (5):** `DATABASE_URL` (pooler, `pet_lab_app`, TLS estricto), `NEXTAUTH_SECRET`, `PET_ACTIVATION_PEPPER`, `IP_HASH_SECRET` y `PET_DB_MARKER`. Los tres secretos y el marcador se generaron al azar en 9.3; no se reutilizan de producción.
- **Configuración (10):** `PET_ENABLED`, `PET_DB_EXPECTED_HOST`, `PET_DB_EXPECTED_NAME`, `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL`, `PET_LAB_TAG_ORIGIN`, `PET_LAB_SIGNUP`, `EMAIL_DELIVERY`, `PET_PHOTO_STORE` y `PET_PHOTO_QUOTA_MB`.
- **Ausentes:** `DIRECT_URL`, `RESEND_*`, `BLOB_*`, `POSTGRES_*`, `NEON_*`, `CRON_SECRET` y `EMAIL_FROM`.

**Build.**
- `prebuild` bloquea `VERCEL_ENV=production` y exige la configuración Pet completa.
- `verify-soluciones-preview` solo actúa en ramas concretas.
- El `ignoreCommand` heredado no omite builds sin `VERCEL_GIT_COMMIT_REF`: los dos `skip-vercel` salen con 1 y el comando devuelve 1.

**Rutas compartidas (no Pet).** Hay 26 handlers y 70 páginas. `proxy.ts` no tiene una guarda específica del Preview Pet. El aislamiento depende de tres cosas:
1. el despliegue solo tiene credenciales del laboratorio, así que ninguna ruta puede llegar a producción;
2. las variables excluidas hacen fallar cerrado:
   - el cron sin `CRON_SECRET` responde 401;
   - Blob sin token falla;
   - `report-transport` sin `RESEND_API_KEY` no envía;
   - `sendEmail` usa el buzón simulado (solo `.test`);
3. la base no tiene datos comerciales: `/c`, `/club`, `/l` y `/s` no encuentran registros, y `api.met.no` solo se alcanza desde `/s/[token]` válido.

No existe autoregistro comercial: los usuarios se crean desde paneles autenticados. El registro Pet exige códigos privados.

**Riesgo residual.** Con la protección de Vercel desactivada, la aplicación comercial completa queda pública, sobre datos ficticios.

**Protección y NFC/QR.** Según la documentación de Vercel, la protección estándar exige iniciar sesión en Vercel en todo despliegue Preview, incluidos los alias `*.vercel.app`, y eso bloquea a los teléfonos. Con costo $0:
- solo sirve desactivar Vercel Authentication **en este proyecto**;
- el bypass por URL no sirve: expone un secreto en la chapita y excede la capacidad de NTAG213;
- la protección con contraseña es de pago.

**Almacenamiento.**
- Se sube un `git archive` del commit aprobado: 640 archivos, 26,9 MB. No incluye `.git`, `.env`, `.next` (1,2 GB local) ni `node_modules`.
- El build es remoto en Vercel, sin crecimiento local. El disco C: tiene 194 GB libres.
- En Vercel, cada redespliegue conserva el anterior; hay que eliminar los obsoletos.
- No hay `.env*` en el worktree.

### Verificación manual previa a 9.4 B (responsable humano)
1. Equipo correcto de SmartNFC.
2. Plan: el Hobby es solo para uso personal no comercial, así que conviene confirmar su viabilidad.
3. Consumo actual de funciones, CPU activa, transferencia y builds.
4. Que no existan proyectos con "pet" en el nombre y que `smartnfc-pet-lab` esté libre.
5. Iniciar sesión en la CLI (`vercel login`) con el equipo correcto, si se autoriza a Claude a operar.

### Plan 9.4 B (cada bloque requiere autorización)
1. **Exportación limpia:**
   - `git archive <commit aprobado>`, extraído en `C:\Users\new\pg16-portable\pet-preview-deploy\<sha>\`, fuera de los repositorios;
   - sin `.git`, para que no haya detección de repositorio ni conexión Git;
   - comprobar que no hay `.env*` y que el número de archivos coincide.
2. **Proyecto:**
   - `vercel project add smartnfc-pet-lab --scope <equipo>` y `vercel link --project smartnfc-pet-lab` desde la exportación;
   - verificar: sin repositorio Git, sin integraciones (ni Neon ni otras), sin Blob ni Global Config, sin variables compartidas y Node 24;
   - Deployment Protection según la decisión tomada.
3. **Variables:**
   - las 15 se cargan solo en **Preview**, como *sensitive* las 5 secretas;
   - el valor entra por stdin desde un proceso que lee `pet-preview.vars`: nunca en argumentos, consola ni archivos temporales;
   - `vercel env ls` debe mostrar exactamente 15 nombres en Preview y ninguno en Production ni en Development.
4. **Despliegue:**
   - `vercel deploy` sin `--prod`: build remoto con `prebuild` como guarda;
   - después, `vercel alias set <url> smartnfc-pet-lab-preview.vercel.app`.
5. **Validación:**
   - `X-Robots-Tag` en el alias;
   - identidad Pet en vivo;
   - acceso con cuentas ficticias;
   - buzón simulado y foto dentro del cupo;
   - rutas comerciales sin datos;
   - cron 401 y Blob cerrado;
   - registros de funciones sin secretos;
   - en un teléfono sin sesión de Vercel: QR y NFC (con chapita física; se informará qué se probó realmente).
6. **Reversión escalonada:**
   1. contención inmediata: `vercel alias rm` o reactivar Vercel Authentication;
   2. `vercel remove <despliegue>`;
   3. `vercel env rm` de las 15;
   4. `vercel project rm smartnfc-pet-lab` (irreversible; confirmar);
   5. revocar el token de la CLI.

   Neon solo se toca con autorización aparte (por ejemplo, para rotar `pet_lab_app` si hubiera exposición). Producción no se toca en ningún paso.

### Decisiones pendientes
1. Desactivar Vercel Authentication solo en `smartnfc-pet-lab`. Es necesario para leer NFC/QR desde teléfonos sin sesión, y deja pública toda la aplicación del laboratorio.
2. Antes de la exposición pública, una guarda opcional en `proxy.ts`: con `PET_ENABLED=1` y `VERCEL_ENV=preview`, responder 404 en las rutas comerciales públicas y en sus API (`/c`, `/club`, `/l`, `/s`, `/api/track`, `/api/leads`, `/api/local`, `/api/soluciones`, `/api/blob`, `/api/cron`). Es un cambio de código: requiere autorización y pruebas.

## 15. Etapa 9.4 A.1: aislamiento integral de rutas del Preview Pet

La guarda vive en `lib/pet/lab-guard.ts` y se aplica primero en `proxy.ts`. Es una capa previa: **no sustituye** la autorización de páginas, acciones de servidor ni API.

### Modos
- **`off`:** fuera de Vercel, o en Vercel sin señales del laboratorio Pet. SmartNFC funciona igual que antes.
- **`lab`:** Vercel Preview con la configuración Pet validada por `verifyPreviewConfig`, en modo `runtime` (comprobaciones generales y listas prohibidas). Solo responde la lista explícita de rutas; el resto, 404.
- **`deny`:** hay señales del laboratorio, pero la configuración es incompleta o contradictoria. Todo responde 404, incluido Pet.

  Ejemplos: Production o Development de Vercel, `DIRECT_URL`, Resend, Blob, otra base, un origen comercial, `PET_ENABLED` distinto de 1 o una variable de laboratorio aislada.

Las señales son: `PET_ENABLED=1`, `EMAIL_DELIVERY=preview-outbox`, `PET_PHOTO_STORE=db`, `PET_LAB_TAG_ORIGIN`, `PET_LAB_SIGNUP`, `PET_DB_MARKER` y `PET_DB_EXPECTED_*`.

### Rutas permitidas en `lab`
| Uso | Rutas |
|---|---|
| Ficha pública | `/pet/<código>` (12–27 caracteres alfanuméricos) |
| Registro, confirmación y activación | `/activar-chapita`, con `confirmar`, `condiciones` y `privacidad` |
| Panel del tutor | `/dashboard/mascotas` |
| Superadmin Pet y buzón | `/superadmin/mascotas` y `/superadmin/mascotas/buzon` |
| Acceso y recuperación | `/login`, `/olvide-mi-contrasena` y `/restablecer-contrasena` |
| NextAuth (solo credenciales) | `/api/auth/{csrf,session,providers,signin[/credentials],callback/credentials,signout,error,_log}` |
| Sesión del panel | `/api/panel-session` |
| API Pet | `/api/pet/photo`, `/api/pet/photo/<32hex>.webp` y `/api/pet/scan` |
| Estáticos | `/images/pet/*.webp`, `/brand/smartnfc-icon.png`, `/icon.png` y `/_next/static` |
| Optimizador | `/_next/image`, solo para esos mismos estáticos (se normaliza `url`; se rechazan dominios externos y `..`) |

**Redirecciones:**
- `/` → `/login`;
- `/superadmin` → `/superadmin/mascotas`;
- `/dashboard` → según la sesión: SUPERADMIN a `/superadmin/mascotas`, otra sesión a `/dashboard/mascotas` y sin sesión a `/login`. Nunca se muestra el inicio comercial.

**Indexación:**
- `/robots.txt` responde `Disallow: /`;
- toda respuesta lleva `X-Robots-Tag: noindex, nofollow, noarchive`, y los bloqueos y redirecciones además `no-store`.

**Bloqueado:** el resto, incluidas las rutas comerciales de Personas, Empresas, Local, UV y Soluciones, `/c`, `/club`, `/l`, `/p`, `/q`, `/s`, `/t` y `/blog`, sus API (tracking, leads, eventos, cron, Blob, QR y PDF), `/sitemap.xml`, `/demo`, `/privacidad` y `/activar-cuenta`. Vale para cualquier método, para RSC y para acciones de servidor.

**`matcher`.** Pasa de las rutas del panel a todas las solicitudes salvo `/_next/static`. La vinculación de sesión del panel solo se ejecuta en las rutas del `matcher` anterior (`PANEL_PATHS`), así que no cambia nada funcional fuera del laboratorio. **Antes de integrar a producción** hay que decidir si se acepta una invocación del proxy por solicitud o si se vuelve al `matcher` anterior fuera del laboratorio.

### Pruebas (local, sin Neon)
- **`pet-lab-guard.test.ts` (6), dentro de `test:pet`:**
  - modos con 13 variantes contradictorias;
  - inventario completo de `app/` (96 rutas, cada una clasificada);
  - variantes dinámicas y del optimizador;
  - el `proxy` real en `lab`, `deny` y `off`, con y sin sesión, RSC, acciones, cron con token y API directas;
  - el `matcher` ampliado no aplica la vinculación de sesión fuera de `PANEL_PATHS`.
- **Regresión:** `test:panel-session` 9/9 y `test:pet` 15/15.
- **Autorización de la aplicación (sin sesión y entre tutores):** integración, acciones del panel, privacidad de fotos, ficha pública y Superadmin, 53/53 con PostgreSQL local desechable.
- **HTTP contra el build de producción (`next start`), 19/19:**
  - `off`: SmartNFC normal (robots, indexación y estáticos sin cambios; un fetch RSC público no exige sesión de panel);
  - `lab`: 25 rutas y API comerciales con 404 y noindex; robots, redirecciones, `/login` (documento y RSC), CSRF, `_next/static`, estáticos e imagen Pet;
  - `deny`: todo 404.

  En `lab` se usó un host Neon ficticio y solo rutas que no consultan la base: **no se contactó Neon**. Las rutas Pet con datos se validarán en 9.4 B contra la base del laboratorio.

## 16. Etapa 9.4 B: Preview operativo (2026-11-30)

### Despliegue
- **Equipo:** `smartnfcchiles-projects`, plan Pro activo. Crédito incluido USD 20; consumo del periodo USD 2,19 efectivo y USD 0 facturado.
- **Proyecto:** `smartnfc-pet-lab`, preset Next.js, Node 24.x, sin Git ni integraciones.
- **Variables:** las 15, solo en Preview y 5 de ellas *sensitive*. Sin `DIRECT_URL`.
- **Origen:** copia limpia `git archive cd2e999`.
- **Despliegue Preview:** `smartnfc-pet-l81qn5f5v-smartnfcchiles-projects.vercel.app`, alias `https://smartnfc-pet-lab-preview.vercel.app`. El `prebuild` validó la configuración Pet en Vercel.
- **Incidente controlado:** el primer `vercel deploy` sin destino explícito se creó como **producción** del proyecto Pet. El build falló cerrado por falta de `NEXTAUTH_SECRET`, porque las variables son solo de Preview, y el dominio de producción no se asignó. Ese despliegue en error quedó en el proyecto; borrarlo requiere confirmación. **Usar siempre `--environment preview`.**
- **Notas de la CLI 66.6:**
  - `vercel link` crea un `.env.local` con un token OIDC; se eliminó de la copia;
  - `vercel api --input` solo acepta objetos;
  - en Git Bash hay que usar `MSYS_NO_PATHCONV=1`.

### Validación
Primero con la protección de Vercel activa, mediante el token OIDC de desarrollo:
- 14 rutas y API comerciales con 404 y noindex; robots `Disallow: /`;
- ficha pública NFC de las 3 mascotas; un código inexistente muestra el estado neutral;
- páginas de activación;
- login de las 3 cuentas ficticias;
- panel de la tutora A (Simón y Luna) y del tutor B (Rocco), aislados;
- Superadmin Pet y buzón; un tutor no accede;
- subida de foto a PostgreSQL servida por la ficha, después restaurada y eliminada.

Luego se **desactivó la protección solo en `smartnfc-pet-lab`**; los demás proyectos siguen protegidos. Sin sesión de Vercel, la ficha y el login responden 200 y las rutas comerciales 404.

**Pendiente manual:** prueba física NFC/QR en un teléfono y una activación completa con una chapita sin activar.
