# SmartNFC Pet · Procedimiento de migración, despliegue y reversión

Estado: **integración productiva preparada en la rama `feat/pet-v1` (PR), no ejecutada**. Pet llega desactivado (`PET_ENABLED` sin definir). No se ha aplicado ninguna migración productiva ni se ha desplegado.

## Publicación productiva (rama `feat/pet-v1`)

Diferencias con el laboratorio (`feat/pet-v1-lab`, que se conserva intacta):

- El `proxy.ts` y su matcher son los de `main`. La guarda de rutas del Preview (`lib/pet/lab-guard.ts`) no se integra.
- El `prebuild` es el de `main`. La verificación del Preview Pet haría fallar el build de producción con `PET_ENABLED=1`.
- La experiencia comercial no muestra fotos de prueba, créditos, insignias ni textos de laboratorio. La acción de fotos de prueba se rechaza en producción.
- Registro de tutores en producción: requiere `PET_SIGNUP=1` **y** textos legales aprobados, es decir, versiones sin el prefijo `lab-` en `lib/pet/legal-versions.ts`. Los textos aprobados (condiciones de uso y política de privacidad, versión 1.0) están en `app/activar-chapita/LegalDraft.tsx`; sin `PET_SIGNUP=1` el registro sigue cerrado.

- Fotos en producción (`BlobPhotoStore`), con la misma arquitectura que Personas, Locales y campañas:
  - se guardan en el Blob existente con acceso `public` y el `BLOB_READ_WRITE_TOKEN` explícito, igual que `lib/local/brand-upload.ts` y `lib/soluciones/campaign-image.ts`;
  - el nombre lo decide el servidor: `pet/photos/<clave aleatoria de 128 bits>.webp`, sin datos del tutor;
  - la URL devuelta se valida con `getAuthorizedBlobHosts`, el mismo control de Personas, y con la ruta exacta;
  - el tutor sube hasta 2 MB y la imagen se convierte a WebP con sharp: se corrige la orientación y se quitan los metadatos, incluido el GPS;
  - solo el tutor dueño puede escribir, reemplazar o quitar una foto. Lo exigen la sesión, la cuenta y el propietario dentro de la transacción;
  - al reemplazar o quitar una foto, o al eliminar la cuenta, se borra el archivo del Blob;
  - la caché es de 60 s, así que una foto retirada deja de servirse en ese plazo. Personas y Locales no borran sus imágenes y no cambian;
  - el mantenimiento solo enumera el prefijo `pet/photos/`;
  - se activan solo con `PET_PHOTO_STORE=blob`, `VERCEL_ENV=production` y `PET_ENABLED=1`. Sin esas condiciones, la carga queda oculta.

**Pendiente de aprobación o verificación:**

1. Textos legales definitivos: incorporados como versión 1.0. Cualquier cambio posterior exige una versión nueva en `lib/pet/legal-versions.ts`.
2. Tras habilitar Pet, subir, reemplazar y quitar una foto de prueba. Comprobar que la URL anterior deja de responder en menos de un minuto.
3. Precio, garantía, reposición y retención de datos.
4. Huérfanos de fotos: `scripts/pet/maintenance.ts` no está programado en producción. Se ejecuta manualmente con aprobación.

**Variables de producción** (Pet y el registro siguen desactivados hasta la aprobación final):

- Para habilitar Pet: `PET_ENABLED=1`, `PET_ACTIVATION_PEPPER` (secreto nuevo de 32 caracteres o más que **nunca debe cambiar** una vez generados lotes), `PET_CONTACT_LINKS=1` y `PET_PHOTO_STORE=blob`, que reutiliza el `BLOB_READ_WRITE_TOKEN` existente.
- Tras aprobar los textos legales: `PET_SIGNUP=1`.
- Nunca en producción: `PET_LAB_*`, `PET_DB_*`, `PET_PHOTO_DIR`, `EMAIL_DELIVERY`, `PET_TRUST_PROXY_HEADERS`, ni `PET_PHOTO_STORE=db`.

**Migraciones (procedimiento habitual, workflow `.github/workflows/neon-production-pet-v1.yml`):**

- Está fijado al commit `3863c11` con los checksums de las 6 migraciones.
- `diagnose` es de solo lectura. Exige que producción y la rama de recuperación tengan las mismas 29 migraciones aplicadas y exactamente las 6 de Pet pendientes.
- `migrate` ejecuta `prisma migrate deploy` con `lock_timeout` de 5 s y `statement_timeout` de 30 s. Después verifica 35 registros, 11 tablas, `Company.accountKind` y 7 triggers.
- Requiere el entorno de GitHub `neon-production-pet-v1` con revisor, los secretos `DIRECT_URL` y `RECOVERY_DIRECT_URL`, y la variable `RECOVERY_HOST`.
- Riesgo de bloqueo: `User_id_companyId_key` crea un índice único sobre `User`, que siempre es válido porque `id` ya es clave primaria. Es breve y está acotado por `lock_timeout`.

**Procedimiento (cada paso requiere aprobación):**

1. Crear una rama de recuperación en Neon y configurar el entorno `neon-production-pet-v1`.
2. Hacer el merge del PR de la rama `ops/pet-v1-migration` en `main` **antes que cualquier otro cambio**. Su omisión en Vercel exige que el primer padre del merge sea `a72711e`. Ejecutar `diagnose` y después `migrate`.
3. Hacer el merge del PR de Pet. Producción se despliega con Pet apagado. Verificar Empresas, Local, UV, Superadmin, el inicio de sesión y la recuperación de contraseña.
4. Definir las variables de habilitación y volver a desplegar. En `/superadmin/mascotas`, generar un lote `COMMERCIAL` pequeño y grabar una chapita con **Copiar enlace NFC**.
5. Probar de punta a punta: activación, foto, ficha, extravío y QR.

**Reversión:**

- Si falla Pet: quitar `PET_ENABLED` y volver a desplegar. Datos y fotos se conservan.
- Si fallan solo las fotos: quitar `PET_PHOTO_STORE`.
- Si falla el código: usar Instant Rollback de Vercel al despliegue anterior, que es compatible con la base migrada.
- El esquema no se revierte. Si `migrate` falla a mitad del proceso, restaurar desde la rama de recuperación tras analizarlo.

## Principios

- Las migraciones Pet son **exclusivamente aditivas**: `20261129200000_pet_v1`, `20261130120000_pet_batch_kind`, `20261130120100_pet_claim_cooldown` y `20261130130000_pet_signup_request` (tabla nueva).
  - No contienen DROP, RENAME, ALTER COLUMN TYPE ni SET NOT NULL sobre datos existentes.
  - El único cambio en una tabla existente es la columna `Company.accountKind`, que es nullable.
  - Los triggers nuevos sobre `Company` solo se disparan con `UPDATE OF "accountKind"`.
- **Orden obligatorio: primero la migración y después el código.** El cliente Prisma generado lee todas las columnas de `Company`. Por eso el código nuevo falla contra una base sin `Company.accountKind`, aunque `PET_ENABLED` esté apagado (verificado en el laboratorio).
- **El código anterior funciona sobre la base migrada.** Esto lo verificó el cliente Prisma de `main` (a72711e), que creó, leyó, editó y borró empresas, usuarios y licencias sobre la base con las migraciones Pet aplicadas. Gracias a eso la reversión de código no requiere revertir la base.
- `PET_ENABLED` queda apagado por defecto. Con el interruptor apagado:
  - el resolver de entitlements no consulta tablas Pet;
  - páginas, API y acciones de Pet responden 404 o «no disponible»;
  - los demás productos no cambian. Se verificó con la suite de entitlements existente: 34/34 sobre una base anterior a Pet que luego se actualizó con las migraciones.

## Despliegue futuro (requiere aprobación explícita en cada paso)

1. **Respaldo:** crear un punto de restauración o rama de Neon de la base de destino antes de migrar.
2. **Verificación de la base (Preview independiente):**
   - Configurar `PET_DB_EXPECTED_HOST`, `PET_DB_EXPECTED_NAME` y `PET_DB_MARKER`.
   - Ejecutar en la base de destino: `ALTER DATABASE <base> SET smartnfc.pet_env = '<marcador>'`.
   - Correr `npx tsx scripts/pet/assert-pet-db.ts`, que debe terminar con código 0.
3. **Migración:** `npx prisma migrate deploy` sobre la base verificada. Son operaciones de metadatos o de tablas nuevas; en PostgreSQL 11+ no reescriben tablas existentes.
4. **Despliegue del código** con `PET_ENABLED` sin definir. Validar que Empresas, Local, UV y Superadmin operan igual.
5. **Habilitación:**
   - Definir `PET_ENABLED=1` solo en el entorno aprobado.
   - En Preview, Pet además exige la verificación de identidad de la base (`lib/pet/db-guard.ts`), y sin ella queda deshabilitado (falla cerrada).
6. **Inventario comercial:** los lotes `COMMERCIAL` (`PET-COM-…`) solo se generan con `VERCEL_ENV=production`. Las chapitas LAB (`PET-LAB-…`) y las chapitas sin lote nunca se activan en producción.

## Reversión

| Situación | Acción | Datos |
|---|---|---|
| Falla funcional de Pet | Quitar `PET_ENABLED` (o dejarlo en un valor distinto de `1`) y volver a desplegar | Se conservan |
| Falla del código nuevo | Volver a desplegar la versión anterior. Es compatible con la base migrada | Se conservan |
| Revertir el esquema | **No se recomienda.** Requiere una migración nueva y revisada. No se modifican migraciones históricas | Riesgo de pérdida: evaluar primero el respaldo |

## Preview con base independiente (pendiente)

- No se crearon proyectos Neon ni se modificó Vercel.
- `vercel.json` no excluye `feat/pet-v1-lab`: **un push dispararía un Preview con las variables actuales de Preview**. Antes de cualquier push hay que excluir la rama o configurar el entorno independiente y verificarlo con el paso 2.

## Seguridad de activación (C3, etapa 8.4)

- **El código privado correcto siempre se acepta.** El contador global de fallos de la chapita ya no bloquea:
  - al llegar a 10 fallos inicia un periodo de intentos anómalos acotado (15 → 30 → 60 min);
  - durante ese periodo endurece los límites por solicitante;
  - registra `PET_TAG_ANOMALY` en la auditoría como máximo una vez cada 24 h por chapita.
- **Límites por solicitante** (`lib/pet/attempts.ts`). Todas las vías que verifican códigos (asistente, registro y panel: activar y reponer) pasan por ellos:
  - `PET_ACTIVATION`: 10 intentos cada 10 min por IP y, con sesión, por cuenta;
  - `PET_ACTIVATION_TAG`: 5 fallos cada 30 min por IP y chapita;
  - `PET_ACTIVATION_TAG_STRICT`: 1 fallo cada 10 min por IP y chapita mientras dura el periodo anómalo.
- **IP del solicitante** (`clientIp`):
  - en Vercel se toma de `x-vercel-forwarded-for` o `x-real-ip`, que fija la plataforma;
  - fuera de Vercel, `x-forwarded-for` solo se usa con `PET_TRUST_PROXY_HEADERS=1` (proxy propio de confianza, nunca en producción);
  - en cualquier otro caso todas las solicitudes comparten la clave `local`, que es más estricta.
- **Riesgo residual por IP compartida** (NAT de operador móvil, redes corporativas o Wi-Fi pública):
  - un atacante detrás de la misma IP que el comprador puede agotar el cupo `PET_ACTIVATION` de esa IP o el cupo por IP y chapita;
  - el bloqueo es temporal (10 a 30 min) y afecta solo a esa IP, sin consecuencias para la chapita ni para otros compradores;
  - con sesión iniciada, el límite por cuenta se suma al límite por IP, nunca lo reemplaza;
  - **mitigación pendiente**: limitar también por identificador de navegador o sesión, y dar a soporte el desbloqueo por IP.
- **Fuerza bruta:**
  - el código privado tiene unas 2^77,7 combinaciones;
  - 10.000 IPs al máximo permitido prueban unos 2^20,5 códigos al día, con una probabilidad de acierto cercana a 2^-57.

## Registro de tutores con verificación de correo (etapa 8.4)

- **Disponible solo en el laboratorio** (`PET_LAB_SIGNUP=1`, nunca con `VERCEL_ENV=production`). El registro comercial real **no está habilitado**.
- **Flujo:**
  - la solicitud verifica los códigos con los límites por solicitante;
  - guarda `PetSignupRequest` sin reservar la chapita (solo el HMAC del código, la contraseña en bcrypt y el token en SHA-256; el token vence a los 30 min);
  - envía un enlace con el token en el fragmento (`#t=`), así que no llega al servidor ni a los registros.
- **Confirmación:** consume el token de forma atómica (un solo uso) y crea la cuenta PERSONAL más la activación en una sola transacción. Si otro comprador activó la chapita antes, la confirmación falla sin crear la cuenta.
- **Respuesta neutral:** el mensaje es el mismo aunque el correo ya tenga cuenta, en cuyo caso solo se envía un aviso al buzón. Hay límite por buzón (`PET_SIGNUP_EMAIL`) y por IP para solicitar (`PET_SIGNUP`) y para confirmar (`PET_SIGNUP_VERIFY`).
- **Aceptación de condiciones y privacidad:**
  - se registra la versión aceptada (`PET_TERMS_VERSION` y `PET_PRIVACY_VERSION`) junto con la auditoría `PET_SIGNUP_COMPLETED`;
  - los textos actuales son **provisionales de laboratorio**: antes de habilitar el registro comercial hay que reemplazarlos por textos aprobados con una versión nueva.
- **Correo:** `sendEmail` usa el buzón simulado cuando `EMAIL_DELIVERY=lab-outbox` y no se ejecuta en Vercel (`lib/email/lab-outbox.ts`). En ese modo no se envían correos reales.
- **Mantenimiento:** `scripts/pet/maintenance.ts --apply` también purga las solicitudes vencidas hace más de 24 h.

## Fotografías, contactos y eliminación de cuenta (etapa 8.5)

- **Fotos** (`lib/pet/photo-image.ts`, `photo-store.ts`, `photos.ts`):
  - formatos: JPG, PNG, WebP o AVIF de hasta 2 MB;
  - validaciones: contenido real con sharp, mínimo 200 px, máximo 40 MP, proporción hasta 4:1 y sin animaciones;
  - salida: WebP de hasta 1200 px, con la orientación EXIF aplicada y **sin metadatos** (EXIF, GPS, XMP, IPTC e ICC; verificado en la salida).
  - **HEIC/HEVC no se admite:** sharp no lo decodifica y no se agregan dependencias. En iPhone, el selector (`accept` sin HEIC) entrega JPG; un archivo HEIC recibe un mensaje claro.
  - **Almacenamiento mediante adaptador:**
    - laboratorio: local y aislado en `PET_PHOTO_DIR` (ruta absoluta fuera del repositorio), con claves aleatorias de 128 bits;
    - producción: el Blob público existente, con el mismo estándar que Personas y Locales (ver «Publicación productiva»).
  - **Lectura en el laboratorio** en `/api/pet/photo/<clave>`: pública solo si la mascota tiene ficha activa; si no, solo para su cuenta. En cualquier otro caso responde 404. En producción la foto se sirve desde su URL pública del Blob.
  - **Carga** en `POST /api/pet/photo`, con sesión, propietario verificado y 20 cargas cada 10 min por cuenta. Al cambiar o quitar una foto se borra el archivo anterior; el mantenimiento retira los archivos huérfanos.
- **Contactos** (`lib/pet/contact-links.ts`):
  - teléfonos en E.164;
  - los enlaces `https://wa.me/…?text=` y `tel:` solo se generan para contactos públicos, con consentimiento vigente y para el canal autorizado;
  - si la mascota está extraviada, el mensaje de WhatsApp es otro;
  - **la simulación es obligatoria** salvo con `VERCEL_ENV=production` y `PET_CONTACT_LINKS=1`;
  - el panel advierte que los teléfonos públicos quedan accesibles para cualquier persona.
- **Eliminación de cuenta** (`lib/pet/account-deletion.ts`): exige la contraseña actual (5 intentos cada 30 min) y escribir `ELIMINAR`. Solo admite cuentas PERSONAL sin otros usuarios, tarjetas ni licencias. En una sola transacción:
  - borra mascotas, contactos, lecturas, agregados y derechos;
  - deja las chapitas `RETIRED`, que nunca se reasignan;
  - borra solicitudes de registro y tokens;
  - anonimiza y desactiva el usuario y la cuenta. Con eso se cortan las sesiones abiertas y el correo queda libre;
  - registra la auditoría `PET_ACCOUNT_DELETED` sin datos personales.

  Después borra los archivos de fotos. `verifyPetAccountDeletion` comprueba el resultado, y un segundo intento no tiene efectos.

## Recuperación de contraseña general (etapa 8.6, R1)

- `completePasswordResetAction` consume el token con `updateMany` condicionado (`usedAt` nulo y vigente) dentro de la misma transacción que cambia la contraseña. Si `count` no es 1, devuelve el error neutral de siempre. En consumo concurrente solo una solicitud tiene éxito (`test:auth:reset`).
- Al usar un enlace se invalidan los demás enlaces pendientes del mismo usuario.
- Pendiente de evaluación, sin aplicar:
  - **cerrar sesiones anteriores** al cambiar la contraseña. Las sesiones JWT de NextAuth no se guardan en la base; habría que agregar una versión de credenciales en el usuario y comprobarla en cada solicitud. Es un cambio de autenticación general con migración.
  - **token en el fragmento** (`#t=`). Requiere leer el token en el cliente y aceptar también `?token=` para los enlaces ya emitidos (60 min), hasta que venzan.

## Registro seguro SmartNFC Pet (etapa 8.6, R2)

- **Solicitud** (`requestSignup`): nombre, correo, mascota y códigos, **sin contraseña**. No se crea cuenta ni se reserva la chapita, y la respuesta sigue siendo neutral.
- **Confirmación** (`/activar-chapita/confirmar#t=…`):
  - abrir el enlace no consume nada: `inspectSignup` muestra el correo, la chapita (código público), la mascota y el nombre indicado;
  - el destinatario define su contraseña, acepta las condiciones y pulsa el botón;
  - `confirmTutorSignup` consume el token **en la misma transacción** que crea la cuenta PERSONAL, activa la chapita y registra la aceptación.
- **«No fui yo»** (`rejectSignup`): anula la solicitud y todas las demás del mismo correo, sin crear cuenta ni tocar la chapita. Se audita como `PET_SIGNUP_REJECTED`, sin el correo.
- **Cuentas existentes:** nunca se vinculan; si el correo ya tiene cuenta, el registro falla sin modificarla.
- **Migración aditiva** `20261201090000_pet_signup_confirm_password`:
  - `passwordHash` pasa a ser opcional y queda nulo, incluidos los hashes de solicitudes anteriores;
  - se agrega `rejectedAt`;
  - se crea `PetLegalAcceptance`, con usuario, cuenta, versiones, fecha y origen. Se conserva aunque se purguen las solicitudes y aunque se elimine la cuenta.

  Las solicitudes pendientes de antes de la migración se completan solo con la contraseña del destinatario.
