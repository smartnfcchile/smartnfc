# SmartNFC Experience — E3.0 Diseño técnico: individualización y analítica

Estado: **aprobado con precisiones (2026-12-07)**, base `bf238d0`. Ver §13 (decisiones vinculantes). Implementación por fases: E3.1 → E3.4, E4 panel, E5 validación, E6 publicación.

## 1. Lo que ya existe y por qué no se reutiliza directamente

| Mecanismo | Patrón útil | Por qué no sirve tal cual |
|---|---|---|
| `Event` + `/api/public/events` (perfiles) | Evento por apertura desde el cliente | Ligado a `Card`/empresa; mezclaría métricas internas con las del perfil de Ariel. |
| `LocalVisit` / `LocalActionClick` | Visita con id propio; clic único `@@unique([visitId, actionId])` | Multiempresa con FKs `Restrict` a `Company`/`LocalCampaign`; exigiría crear una empresa ficticia "SmartNFC" y contaminaría reportes Local. |
| `SolutionBatch` / `SolutionTag` | Lotes y etiquetas físicas con token | Ligado a proyecto/empresa de cliente y a `SolutionRecord`. |
| `PetTagBatch` / `PetScan` / `PetScanDaily` | Lote + evento crudo + agregado diario; lectura disparada en el cliente tras mostrar la página (excluye precargas y bots sin JS) | Ligado a `Pet`/empresa. **Se replica el patrón**, no las tablas. |
| `PublicRateLimit` + `hashIp` | Límite por IP con hash secreto, ventana fija, columna `action` de texto | **Se reutiliza** con una acción nueva `EXPERIENCE_EVENT` (solo cambia el tipo TS, sin migración). |
| Retención de `CommercialRequest` | Política explícita de expiración | Se replica la idea con purga perezosa (sin cron). |

Conclusión: tablas propias, pequeñas y **no multiempresa** (es analítica interna de marketing de SmartNFC), reutilizando patrones y el limitador existente.

## 2. URLs e identificador

- `/experiencia/001` … `/experiencia/060`: ruta `app/experiencia/[code]/page.tsx`, código `^(00[1-9]|0[1-9]\d|[1-9]\d{2}|[1-9]\d{3})$` (001…999 y 1000…9999; excluye 000 y ceros iniciales adicionales) (lotes futuros 061…9999). Las rutas estáticas `perfil`, `sakura`, `uv`, `hipolito` tienen prioridad sobre el segmento dinámico.
- **Una sola landing**: el componente actual de `/experiencia` se extrae y recibe `k`. `generateStaticParams` + ISR: la página **no consulta la base al renderizar** (rápida y sin costo por visita).
- `canonical` siempre `/experiencia`; `noindex`.
- Código inexistente o inactivo: se muestra la landing general (nunca 404, nunca mensajes administrativos) y el evento se registra como general.
- Recorrido: los enlaces a experiencias ya conservan `?k=` (E2). El botón de retorno pasará a `/experiencia/NNN` en vez de `/experiencia?k=NNN`.
- Compartir: sin cambios, siempre `https://www.smartnfc.cl/experiencia`.
- Códigos **permanentes y nunca reutilizados** (están grabados en NFC/QR).

## 3. Modelo de datos (migración nueva y aditiva)

```prisma
enum ExperienceKeychainStatus { ACTIVE INACTIVE LOST }
enum ExperienceCommercialStatus { AVAILABLE DELIVERED }
enum ExperienceEventType { LANDING_OPEN EXPERIENCE_OPEN WHATSAPP_CLICK SOCIAL_CLICK SHARE }

model ExperienceBatch {
  id              String   @id @default(cuid())
  name            String                     // "Experience 60"
  firstCode       Int                        // 1
  quantity        Int                        // 60
  createdByUserId String?
  createdAt       DateTime @default(now())
  keychains       ExperienceKeychain[]
}

model ExperienceKeychain {
  id               String   @id @default(cuid())
  code             String   @unique                 // "001": identificador público permanente, nunca reutilizado
  batchId          String
  batch            ExperienceBatch @relation(fields: [batchId], references: [id], onDelete: Restrict)
  status           ExperienceKeychainStatus @default(ACTIVE)            // operativo: ACTIVE | INACTIVE | LOST
  commercialStatus ExperienceCommercialStatus @default(AVAILABLE)      // comercial: AVAILABLE | DELIVERED
  // Datos comerciales PRIVADOS: solo Superadmin. Nunca se leen en rutas públicas ni en el API de eventos.
  company          String?
  industry         String?                          // rubro
  city             String?
  contactName      String?                          // opcional
  contactRole      String?                          // opcional (cargo)
  deliveredAt      DateTime?
  notes            String?                          // observaciones comerciales
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  @@index([batchId])
}

model ExperienceEvent {                      // crudo, retención limitada
  id         String   @id @default(cuid())
  keychainId String?                         // null = acceso general
  visitId    String                          // UUID aleatorio por pestaña (sessionStorage), no persistente
  type       ExperienceEventType
  target     String   @default("")           // perfil|local|uv|pet|hero|contact|instagram|facebook|tiktok|native|copy
  createdAt  DateTime @default(now())
  @@unique([visitId, type, target])          // deduplicación
  @@index([keychainId, createdAt])
  @@index([createdAt])
}

model ExperienceDaily {                      // agregado permanente
  day          DateTime @db.Date
  keychainCode String                        // "general" o "001"
  type         ExperienceEventType
  target       String   @default("")
  count        Int      @default(0)
  @@id([day, keychainCode, type, target])
}
```

Sin FK de `ExperienceEvent` a `ExperienceKeychain` con borrado en cascada: los llaveros no se borran (se desactivan).

## 4. Registro de eventos

- `POST /api/experience/events` (Node), cuerpo `{ v, type, target, k? }`, respuesta `204`. Envío con `navigator.sendBeacon` (fallback `fetch keepalive`).
- Validación estricta: enums cerrados, `target` de lista blanca por tipo, `v` UUID, `k` con el mismo formato canónico; `Origin` del propio sitio; cuerpo ≤ 1 KB.
- Resolución `code → keychainId` con caché en memoria de 60 s (tabla diminuta).
- Inserción con `skipDuplicates`; **solo si se insertó** se incrementa `ExperienceDaily` en la misma transacción.

| Evento | Disparo |
|---|---|
| `LANDING_OPEN` | Landing visible (general o `/NNN`) |
| `EXPERIENCE_OPEN` | Cada experiencia visible (`perfil`, `local`, `uv`, `pet`), con `k` si viene |
| `WHATSAPP_CLICK` | `hero` / `contact` |
| `SOCIAL_CLICK` | `instagram` / `facebook` / `tiktok` |
| `SHARE` | `native` (Web Share resuelto) / `copy` (copiado exitoso) |

Las demos siguen **sin** registrar en los motores Local, Pet, UV ni en el perfil de Ariel (salvo la visita normal que ya registra su página).

## 5. Deduplicación, precarga y bots

- **Precarga de Next.js**: nada se registra en el render del servidor ni en `proxy.ts`; solo en el cliente cuando `document.visibilityState === "visible"` y no `prerendering` (patrón de `PublicPetClient`). Los `<Link>` prefetch no ejecutan efectos.
- **Deduplicación**: `@@unique([visitId, type, target])` → una apertura por pestaña y destino; recargas y Strict Mode no duplican.
- **Bots**: la mayoría no ejecuta JS (previsualizaciones de WhatsApp, Facebook, buscadores) → no generan eventos. Además, filtro por `User-Agent` en el API (bot|crawler|spider|preview|headless) que descarta sin guardar el UA.
- **Abuso**: códigos secuenciales son adivinables; se acota con `PublicRateLimit` (`EXPERIENCE_EVENT`, p. ej. 60 eventos / 10 min por IP con hash) y la deduplicación. Los números deben leerse como indicadores comerciales, no como auditoría.

## 6. Privacidad

No se guardan IP, User-Agent, geolocalización, huellas del dispositivo ni identificadores persistentes. `visitId` vive solo en `sessionStorage` de la pestaña. El hash de IP existe solo en la ventana del limitador (patrón ya vigente). Revisar `/privacidad` para mencionar métricas agregadas de la campaña.

## 7. Retención (sin planificador)

- `ExperienceEvent`: 90 días. Purga perezosa: al abrir el reporte de Superadmin (como máximo una vez al día) se borran filas antiguas en bloques acotados.
- `ExperienceDaily`: permanente (filas diminutas).
- Sin cron: evita el límite de Vercel Hobby y despertares extra de Neon.

## 8. Superadmin y lotes (E4)

- `/superadmin/experience`: totales por día, por llavero y general; experiencias más visitadas; clics comerciales, redes y compartidos; exportación CSV.
- Gestión: estado por llavero (`ACTIVE/INACTIVE/LOST`), `label` comercial, **crear lote** (siguiente número disponible, N códigos, transacción con `code` único → idempotente ante doble envío).
- Autorización en servidor con el control Superadmin existente; ocultar enlaces no es autorización.
- Lote inicial 001–060: se crea con la propia acción de Superadmin después de la migración (sin scripts contra producción).

## 9. Estimación de consumo (supuesto prudente)

Supuesto: 60 llaveros + tráfico general ≈ 1.000 sesiones/mes × ~4 eventos = **~4.000 eventos/mes**.

| Recurso | Estimación | Comentario |
|---|---|---|
| Vercel Functions | ~4.000 invocaciones/mes, < 50 ms CPU | Insignificante frente al plan. Landing estática (ISR): 0 funciones por apertura. |
| Neon escrituras | ~12.000/mes (evento + diario + limitador) | Transacciones de una fila. |
| Neon almacenamiento | < 5 MB crudos (90 días) + < 1 MB/año agregados | Despreciable. |
| Neon cómputo | Principal costo potencial: cada evento aislado puede despertar la base (~5 min). | Si la base ya tiene tráfico continuo, adicional ≈ 0. |
| Proveedores nuevos | Ninguno | Sin servicios de pago. |

Ajuste sugerido aparte: `/experiencia/uv` hoy es `force-dynamic` (1 lectura de `DmcUvSnapshot` por visita); con `revalidate = 300` se reduce a ≤ 12 lecturas/hora.

## 10. Riesgos

1. Migración productiva necesaria (2 enums, 4 tablas): requiere workflow aprobado como los `neon-production-*.yml` (E5).
2. Inflado de métricas por enumeración de códigos (mitigado, no eliminado).
3. Bloqueadores de contenido pueden impedir `sendBeacon` → subconteo.
4. Pestañas distintas = sesiones distintas (no hay "visitante único" por diseño de privacidad).
5. Next.js 16: verificar en `node_modules/next/dist/docs/` `generateStaticParams`, `params` como Promise e ISR antes de programar.
6. `PublicRateLimit` crece con una fila por IP y ventana; ya existe limpieza de ventanas vencidas (`lib/rateLimit.ts`, y `lib/pet/maintenance.ts`), que cubrirá también la acción nueva.

## 11. Plan de implementación (cada fase con pruebas y aprobación)

| Fase | Alcance | Base de datos |
|---|---|---|
| **E3.1** | `/experiencia/[code]`, landing compartida, canonical, retorno a `/experiencia/NNN`, pruebas | No |
| **E3.2** | Modelos Prisma + migración nueva; pruebas en PostgreSQL desechable | Solo local desechable |
| **E3.3** | API de eventos, rastreador cliente, deduplicación, filtros de bots/precarga, límite; pruebas unitarias e integración | Local desechable |
| **E3.4** | Retención (90 días) y privacidad | Local desechable |
| **E4** | Panel Superadmin completo: reporte, gestión comercial y operativa, lotes, CSV | Local desechable |
| **E5** | Validación integral; migración productiva aprobada; lote 001–060; pendientes UV/perfil | Producción, con aprobación |
| **E6** | Publicación autorizada | Producción, con aprobación |

## 12. Decisiones (resueltas el 2026-12-07)

1. Retención de eventos crudos: **90 días**; agregados históricos permanentes.
2. Gestión comercial por llavero: empresa, rubro, ciudad, contacto y cargo (opcionales), fecha de entrega, observaciones, estado comercial (disponible/entregado) y operativo (activo/inactivo/perdido). **Privados, solo Superadmin.**
3. Llavero inactivo, perdido o inexistente: landing general **sin atribución**; nunca datos comerciales en páginas públicas.
4. Superadmin completo diseñado aquí; se implementa en **E4**.

## 13. Precisiones vinculantes

**Estado operativo sin redespliegue.** Las páginas `/experiencia/NNN` pueden pregenerarse: la página solo valida el *formato* del código. El **estado** (`ACTIVE/INACTIVE/LOST`) se valida en el servidor al registrar cada evento; un llavero desactivado deja de atribuirse de inmediato (el evento cuenta como general), sin despliegue. La landing pública es idéntica en todos los casos y nunca muestra datos del llavero.

**Rutas.** Segmento `[code]` con con el mismo formato canónico; los segmentos estáticos `perfil`, `sakura`, `uv`, `hipolito` tienen prioridad en Next.js y no son numéricos, por lo que no hay conflicto. Formato inválido (p. ej. `000`, `12`, `abc`, `0999`) → redirección 307 a `/experiencia` (landing general, sin atribución). Código con formato válido pero inexistente o inactivo → misma landing; el evento se registra como general (E3.3).

**Semántica de métricas (se mostrará así en el panel).**
- `LANDING_OPEN` = *apertura de página*, no escaneo NFC (también la generan QR, enlaces y recargas tras expirar la sesión).
- `WHATSAPP_CLICK` = *clic hacia WhatsApp*, no conversación iniciada.
- `SHARE` = *intento de compartir* (Web Share resuelto o enlace copiado), no página efectivamente compartida.
- Se reportan **sesiones**, nunca "visitantes únicos".

**Sesión con caducidad.** `visitId` aleatorio en `sessionStorage` con marca de última actividad; si pasan **30 minutos sin actividad**, se genera uno nuevo. Así una pestaña abierta varios días registra nuevas aperturas legítimas, y las recargas inmediatas no duplican.

**Precarga.** Ningún registro en render del servidor, `proxy.ts` ni prefetch de `<Link>`; solo en el cliente con la página visible y no en `prerendering`.

**Atomicidad.** En una sola transacción: `INSERT … ON CONFLICT (visitId, type, target) DO NOTHING RETURNING id`; solo si devolvió fila, `INSERT … ON CONFLICT (day, keychainCode, type, target) DO UPDATE SET count = count + 1`. Sin lecturas previas ni carreras.

**Abuso de códigos secuenciales.** `PublicRateLimit` (`EXPERIENCE_EVENT`, hash de IP con secreto) por IP y además un tope por llavero y día en los agregados para alertar valores anómalos en el panel; deduplicación por sesión. Las cifras son indicadores comerciales, no auditoría.

**Privacidad.** Sin IP en claro, User-Agent, geolocalización, huellas ni identificadores persistentes. El limitador existente borra sus ventanas vencidas (`lib/rateLimit.ts`); su retención efectiva es de horas, no días.

**Resiliencia.** La analítica es de mejor esfuerzo: `sendBeacon`/`fetch keepalive` sin esperar respuesta, errores silenciados, el API responde 204 incluso ante fallos internos o límite alcanzado. La landing nunca depende de la base ni del API.

**Retención.** La purga de eventos crudos (> 90 días) es oportunista: se ejecuta al abrir el panel, como máximo una vez al día, **después** de responder (`after()` de Next.js) y en bloques acotados, sin bloquear el reporte. Los totales viven en `ExperienceDaily`, que se actualiza al registrar y nunca se recalcula desde los crudos: borrar crudos no afecta los históricos. **Depende del uso del panel**: si nadie lo abre, los crudos se conservan más tiempo hasta la siguiente apertura.

**Costos.** Cero suscripciones y proveedores nuevos. La caché UV de 5 minutos se evaluará después, respetando la vigencia de las lecturas (`NO ACTUALIZADO` > 30 min) y sin modificar el motor UV.
