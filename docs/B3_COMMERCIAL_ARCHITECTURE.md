# Arquitectura comercial extensible · Carrito, pedidos y pagos (B3)

**Estado:** diseño de referencia. No implementado. No habilita compras, membresías ni la venta de Locales.

**Alcance inmediato de B3:** tarjetas de SmartNFC Personas y chapitas de SmartNFC Mascotas, con pago único.

**Etapas posteriores (requieren autorización):**
- Acrílicos de Locales: Mini, Standard, XL y packs.
- Membresías recurrentes de Personas Pro.
- Membresías recurrentes de Local Pro, mensuales y anuales.

**Sin cambios:**
- Las condiciones vigentes de Personas Pro, Local Pro y las licencias existentes.
- Empresas y Soluciones NFC siguen con venta consultiva: canal `quote`, que nunca entra al carrito.

## 1. Principios
1. **Un solo catálogo.** `lib/commercial/catalog.ts` es la única fuente de productos, precios, tramos, disponibilidad y
   canal. El carrito, los pedidos y los pagos leen de ahí; no se crea un catálogo paralelo.
2. **Un solo sistema de pedidos.** Pagos únicos, suscripciones y compras mixtas usan el mismo `Order`. Las
   renovaciones generan cobros sobre la suscripción, no pedidos nuevos.
3. **Un solo camino a las licencias.** Toda activación, extensión o suspensión pasa por la capa de entitlements
   (`CompanyProductLicense` → capabilities → limits). Ningún pago toca capabilities directamente.
4. **Precio desde el servidor y congelado.** Los precios se recalculan desde el catálogo al crear el pedido y se
   guardan como foto en cada línea (precio, tramo y versión del tarifario). Un pedido antiguo nunca se recalcula.
5. **Pagos independientes del proveedor.** Un adaptador por proveedor; los webhooks se deduplican por id de evento y
   todas las transiciones son idempotentes.

## 2. Clasificación de productos (ejes independientes)

| Eje | Valores | Origen hoy |
|---|---|---|
| Naturaleza | `physical` · `digital_service` | `PublicOffer.kind` |
| Cobro | `one_time` · `recurring` (`month` · `year`) | `PriceView.billing` / `charge` (`one_time`, `membership`) |
| Canal | `online` · `quote` | `CatalogEntry.channel` |
| Flujo | `cart` · `request` · `quote` | `CatalogEntry.purchaseFlow` |
| Requisito | ninguno · licencia activa (p. ej. soportes Local → `LOCAL_PRO`) · unidad existente (reposiciones) | `requiresLicense`, `ELIGIBILITY` |
| Efecto al pagar | ninguno · derecho de perfil básico · mascota · licencia | por definir (§5) |

Ubicación de los productos en estos ejes:

| Producto | Naturaleza | Cobro | Requisito | Efecto al pagar | Etapa |
|---|---|---|---|---|---|
| Tarjeta personalizada, reposición | físico | único | reposición: tarjeta existente | derecho de perfil básico (sin Pro) | B3 |
| Chapitas estándar y personalizada, reposición | físico | único | reposición: chapita existente | ficha de mascota | B3 |
| Acrílicos Mini, Standard, XL y packs | físico | único | Local Pro activo, o contratado en el mismo pedido | ninguno (soporte) | posterior |
| Personas Pro (`EMPRESAS_PRO`) | digital | recurrente mensual o anual | cuenta | licencia Pro | posterior |
| Local Pro | digital | recurrente mensual o anual | cuenta y empresa | licencia Local Pro | posterior |
| Empresas, Soluciones NFC | — | cotización | — | gestión manual | nunca por carrito |

Para habilitar un producto en el carrito se cambian dos cosas: su lista de habilitación por línea comercial (hoy
`CART_PRODUCT_IDS`) y su requisito. No hay que escribir código nuevo de precios.

## 3. Modelo de datos propuesto (no implementado; migraciones aditivas cuando se autorice)

- **`Order`**
  - Número público, estado, moneda CLP, totales congelados (neto, IVA, total) y versión del tarifario.
  - Cuenta o empresa compradora, o referencia de invitado, según lo que se decida.
  - Clave de idempotencia de creación.
- **`OrderLine`**
  - `catalogId`, `sku`, naturaleza, tipo de cobro, intervalo, cantidad.
  - Precio unitario congelado, tramo aplicado, base tributaria y estado de cumplimiento (despacho o activación).
- **`Payment`**
  - Pedido, proveedor, referencia del proveedor, monto, estado (`PENDING`, `SUCCEEDED`, `FAILED`, `REFUNDED`) y clave de
    idempotencia.
  - Un pedido puede tener más de un pago si el proveedor no permite mezclar pago único y suscripción.
- **`PaymentEvent`**
  - Registro de webhooks, único por proveedor más id de evento.
  - Se guarda solo lo necesario, sin datos de tarjeta.
- **`Subscription`**
  - Empresa o cuenta, `catalogId`, intervalo, estado (`ACTIVE`, `PAST_DUE`, `CANCELED`, `EXPIRED`).
  - Período actual, `cancelAtPeriodEnd`, referencia del proveedor y vínculo con `CompanyProductLicense`.
- **`Fulfillment`** (despacho)
  - Por pedido o línea física, con dirección de despacho. Solo cuando se autorice recopilar esos datos.

Las licencias siguen en `CompanyProductLicense`. `Subscription` solo lleva el ciclo de cobro y le informa los cambios
a esa licencia.

## 4. Estados y eventos

- **Pedido:**
  - `DRAFT` → `PENDING_PAYMENT` → `PAID` → `FULFILLING` → `FULFILLED`.
  - Salidas laterales: `CANCELLED` (sin pago) y `REFUNDED`.
- **Compra mixta:**
  - Las líneas de pago único y las de suscripción conviven en un solo pedido.
  - Si el proveedor no admite mezclarlas, se generan dos `Payment` bajo el mismo pedido.
  - El pedido pasa a `PAID` solo cuando todos sus pagos se confirman.
- **Renovación:** el webhook del cobro recurrente extiende el período de la suscripción y la vigencia de la licencia,
  sin crear un pedido nuevo.
- **Pago fallido:**
  - La suscripción pasa a `PAST_DUE`, con un período de gracia `[DECIDIR]`.
  - Al vencer la gracia, la licencia queda comercialmente inactiva según las reglas vigentes:
    - **Pro:** se bloquea premium; perfil básico, datos, prospectos y métricas se conservan.
    - **Local:** suspensión comercial; locales, campañas, puntos y códigos se conservan y los destinos públicos
      muestran el estado neutral.
  - Al reactivar, se recupera el acceso a los mismos datos.
- **Cancelación:** `cancelAtPeriodEnd`. El servicio sigue hasta el término del período pagado, sin prorrateo (D13).
- **Activación de licencias:**
  - Hoy es manual desde SUPERADMIN (`licenseActivation: "manual_superadmin"`).
  - Automatizarla con el webhook de pago requiere autorización expresa.
  - Se haría con un único servicio idempotente que crea o extiende la licencia y respeta las suspensiones de seguridad,
    que ningún pago levanta.

## 5. Situación del código B3.1 frente a esta arquitectura

- **Ya alineado:**
  - Carrito con lista cerrada más `purchasability()` sobre el catálogo.
  - Precios solo en el servidor.
  - Las membresías quedan excluidas por `purchaseFlow`.
  - El canal `quote` nunca entra al carrito.
  - Compra efectiva imposible mientras `ONLINE_CHECKOUT_ENABLED` sea false.
- **Implementado en B3.2:**
  - Tramos genéricos desde `volumeTiers` del catálogo (`unitPriceFor`).
  - Tipo de cobro por línea (`chargeOf`).
  - Lista única de productos por línea (`lib/cart/products.ts`), compartida por servidor y navegador.
  - Requisitos centralizados (`requirementsFor` / `evaluateRequirements`): membresía, licencia, titularidad y
    personalización pendiente.
  - Personalización confirmada (`lib/cart/personalization.ts`).
  - Entrega configurable (`content/commerce/delivery.ts`).
  - Datos del comprador invitado (`lib/checkout/buyer.ts`): solo en el navegador, ficticios y sin enviarse.
  - Titularidad de reposiciones con la sesión existente (`lib/cart/ownership*.ts`), solo lectura.
- **Ajustes originalmente previstos (B3.1 → B3.2):**
  1. Generalizar el cálculo por tramos: leer `volumeTiers` del catálogo en lugar del caso especial de `CARD`.
  2. Agregar a cada línea calculada su naturaleza, tipo de cobro e intervalo, para que el resumen distinga «pago único»
     de «cada mes» o «cada año».
  3. Que la API entregue los productos habilitados, para no duplicar la lista en `cart-store.ts`.
  4. Validar requisitos por producto (licencia activa o unidad existente) en un solo punto del servidor.

## 6. Decisiones pendientes

| Decisión | Impacto |
|---|---|
| Proveedor de pagos y su soporte de cobros recurrentes en CLP | Si las compras mixtas usan uno o dos pagos |
| Compra como invitado o con cuenta | Las suscripciones y reposiciones requieren cuenta |
| Documento tributario (boleta o factura) | Campos de `Order` |
| Despacho: costos y datos personales | Habilitar `Fulfillment` y actualizar el aviso de privacidad |
| Período de gracia ante pagos fallidos | Transición `PAST_DUE` → licencia inactiva |
| Activación automática de licencias | Reemplazar la activación manual desde SUPERADMIN |

## 7. SmartNFC Studio · Personalización transversal (APROBADA conceptualmente; no implementada)

Studio es un **configurador visual controlado por plantillas**, no un editor libre. Esta sección solo define la
arquitectura y sus dependencias:
- No hay editor, cargas de archivos ni almacenamiento nuevo.
- El configurador operativo de tarjetas no cambia.
- No se definen dimensiones, materiales ni características físicas.

### 7.1 Separación de conceptos
| Concepto | Qué es | Dónde vive |
|---|---|---|
| **Producto** | SKU, precio, tramos y disponibilidad | Catálogo (`lib/commercial/catalog.ts`), sin cambios |
| **Diseño gráfico** | Plantilla versionada más valores elegidos (familia, colores, textos, logotipo o arte propio) | Studio (nuevo) |
| **Destino digital** | Perfil de tarjeta, ficha de mascota o punto Local al que apunta el NFC/QR | Modelos existentes (`Card`, `Pet`, puntos Local), que no se tocan |

El diseño nunca contiene el destino digital. El QR y las instrucciones NFC son espacios de la plantilla que se
resuelven al fabricar con el código real de la unidad.

### 7.2 Modelo propuesto (migraciones aditivas futuras)
- **`DesignTemplate`**
  - Familia, productos a los que aplica, modalidad (`template`) y estado.
- **`DesignTemplateVersion`**
  - Inmutable una vez publicada: un cambio crea una versión nueva.
  - Contiene el esquema de espacios: textos con largo máximo, logotipo, paleta permitida, tipografías y posiciones
    fijas, cara frente o reverso, y espacio para el QR.
  - Referencia la especificación de impresión del producto `[PENDIENTE]`.
- **`DesignConfig`** (borrador del cliente)
  - Versión de plantilla, valores y referencias a archivos.
  - Modalidad: `template`, `own_artwork` (arte propio) o `assisted` (diseño asistido por SmartNFC).
- **`DesignAsset`** (archivo del cliente)
  - Dueño (cuenta o pedido de invitado), clave privada aleatoria, SHA-256, tipo MIME verificado, tamaño y dimensiones.
  - Estado: `uploaded`, `validated` o `rejected`.
- **`ArtProof`** (aprobación del arte final)
  - Versión de prueba y estado (`pending`, `approved`, `rejected`).
  - Quién aprueba y cuándo, más las observaciones.
- **`ManufacturingFile`**
  - Archivo de fabricación generado, solo de acceso interno.
- **En el pedido (§3):** `OrderLine` agrupa por SKU y tiene hijos **`OrderLineDesign`** (cantidad más la **foto
  congelada** del diseño aprobado: versión de plantilla, valores y huellas de los archivos). Editar después la plantilla
  o el borrador no altera el pedido.

### 7.3 Reglas
- **Varios diseños del mismo SKU en un pedido:** se permiten.
- **Precio:** el tramo por volumen se calcula con la suma de unidades del SKU, sin importar los diseños. Es el
  comportamiento actual de `validateCartInput`, que ya combina por producto.
- **Configuración por grupo:** cada grupo de unidades tiene su propia configuración gráfica.
- **Fabricación:** solo se fabrica con un `ArtProof` aprobado.
  - Plantillas: puede aprobarse al confirmar la vista previa.
  - Arte propio y diseño asistido: requieren revisión. Es una decisión pendiente.
- **Plantillas:** se retira una versión sin romper los pedidos que ya la usan.

### 7.4 Archivos de clientes (cuando se autorice)
- **Almacenamiento:**
  - Se reutiliza Vercel Blob, ya integrado (`lib/local/brand-upload.ts`, `lib/pet/photo-store.ts`, `app/api/blob/upload`),
    con el patrón de adaptador de `photo-store`.
  - **Dependencia:** hoy el Blob se usa con acceso `public`. Los originales de clientes exigen acceso **privado** y
    lecturas firmadas de corta duración. Para eso hace falta autorizar un almacén o modo privado; no se crea ahora.
- **Validación:**
  - Lista de formatos permitidos, verificación del tipo real por su contenido (como en `brand-upload`), límites de
    tamaño y dimensiones, y nombre decidido por el servidor.
  - Los SVG y PDF necesitan saneamiento o conversión a imagen.
  - Análisis antimalware: **dependencia** a decidir.
- **Tamaño:**
  - Archivos de hasta 4 MB: subida procesada por el servidor, con el patrón existente.
  - Artes mayores: subida directa al almacén, con token emitido solo a una sesión válida o a un pedido de invitado.
- **Acceso:**
  - Originales: solo el dueño y SUPERADMIN.
  - Archivos de fabricación: solo uso interno.
  - Todo acceso queda auditado (`AdminAuditLog`).
- **Conservación y privacidad:**
  - Los archivos pueden contener nombres, cargos y logotipos.
  - Requiere actualizar el aviso de privacidad y los términos: derechos sobre el logotipo y plazo de conservación.

### 7.5 Por línea
- **Personas:**
  - Evolución posterior del configurador actual (4 estilos y 6 colores) a al menos 5 familias.
  - Vista previa de frente y reverso, colores corporativos, nombre, cargo, empresa, logotipo, y tipografías y posiciones
    controladas. Más adelante, la carga de un arte terminado.
  - Los textos del diseño son independientes del perfil digital: no lo leen ni lo modifican.
- **Locales** (Mini, Standard, XL y packs):
  - Tres modalidades: plantillas, arte propio y diseño asistido.
  - Espacios para logotipo, colores, llamado a la acción, QR e instrucciones NFC, y futuras plantillas de impresión
    descargables.
  - No se habilitan: siguen sujetos a la licencia Local Pro (§2).
- **Mascotas:** la chapita personalizada se incorpora como una familia de plantillas cuando se confirme qué se
  personaliza (B3.2, pendiente).

### 7.6 Cómo incorporarlo sin reconstruir el carrito
1. **Contenido de una línea:**
   - Hoy `{ id, quantity, options }`.
   - Luego `{ id, groups: [{ quantity, design }] }`.
   - Clave nueva `smartnfc:cart:v2`, que convierte el formato v1 en un solo grupo.
   - `cart-store` mantiene su interfaz pública.
2. **Precio:** `validateCartInput` ya combina por SKU, así que basta sumar las cantidades de los grupos antes de llamar
   a `unitPriceFor`. La API agrega un subtotal por grupo, sin cambiar el total.
3. **Opciones de diseño:** `PERSONALIZATION` pasa a construirse desde `DesignTemplateVersion` (mismo formato de espacios
   y opciones). Hasta entonces sigue con el estilo y el color confirmados.
4. **Requisitos:** `requirementsFor` suma `art_approval_pending` y `design_incomplete`. El resto de los requisitos y las
   razones de bloqueo no cambian.
5. **Resumen:** `OrderSummary` muestra los diseños de cada producto.
6. **Configurador actual:** el de `/personas` sigue operativo. Studio será una ruta nueva que entrega `design` al
   carrito.

### 7.7 Dependencias antes de desarrollar Studio
| Dependencia | Responsable |
|---|---|
| Especificaciones de impresión por producto (tamaño, sangrado, área segura, resolución, modo de color, cara reverso) | Producción |
| Diseño de las 5 o más familias de Personas y de las plantillas Local; licencias de tipografías | Diseño |
| Formatos de archivo de fabricación aceptados por el proveedor | Producción |
| Almacén privado, lecturas firmadas y análisis antimalware | Infraestructura (autorización) |
| Flujo y responsable de aprobación de arte; precio del diseño asistido | Comercial |
| Aviso de privacidad y términos: archivos de clientes y derechos sobre logotipos | Legal |
| Modelos Prisma de §7.2 | Desarrollo, con autorización de migración |

### 7.8 Precisiones de la aprobación conceptual
1. **Transversal:** Studio aplica a cualquier producto físico. Tarjetas, acrílicos Local, chapitas, llaveros
   multicampaña, UV, etiquetas y futuros productos indican en `DesignTemplate` a qué productos se aplican. No se crea un
   modelo por producto.
2. **Independencia:** el producto físico (catálogo), el diseño gráfico (Studio) y el destino digital (modelos
   existentes) siguen separados (§7.1).
3. **Modalidades comerciales:** plantillas, arte propio y diseño profesional asistido por SmartNFC (`DesignConfig.mode`).
   El precio y las condiciones del diseño asistido los define la dirección comercial.
4. **Varios diseños por SKU:** el tramo por volumen se calcula con la suma de unidades del SKU, sin importar los
   diseños (§7.3).
5. **Dos aprobaciones distintas:**
   - **Aprobación comercial del pedido:** el pago y la aceptación de condiciones dejan el pedido en `PAID`.
   - **Aprobación gráfica para fabricación:** un `ArtProof` aprobado por cada grupo de unidades.
   - **Comprar primero y diseñar después:** un grupo puede quedar en `design_pending` (diseño pendiente) después del
     pago, cuando las condiciones comerciales del producto lo permitan. Es una marca configurable por producto, a
     definir por la dirección comercial.
   - **Mientras el diseño esté pendiente:** el pedido no avanza a `FULFILLING` para esa línea.
   - **Estados por grupo:**
     - `design_pending` (diseño pendiente)
     - `design_submitted` (diseño enviado)
     - `proof_pending` (prueba de arte pendiente)
     - `approved` (aprobado)
     - `in_production` (en fabricación)
     - `rejected` (rechazado), que vuelve a `design_submitted` con una nueva versión
6. **Sin arte aprobado y versionado no se fabrica:**
   - `ManufacturingFile` solo se genera desde un `ArtProof` aprobado.
   - Ese archivo registra la versión de la prueba de arte, la versión de la plantilla y las huellas SHA-256 de los
     archivos.
   - Sin eso, el servidor rechaza pasar a `in_production`.
7. **Artes finales vectoriales:**
   - Cada `DesignTemplateVersion` incluye una plantilla vectorial maestra.
   - Referencia una especificación de impresión del producto, con medidas reales, sangrado, área segura, resolución
     mínima de imágenes y modo de color.
   - El arte final se genera combinando la plantilla maestra con los valores del diseño.
   - Las medidas y los materiales los aporta Producción. No se inventan, y hoy no existen en el repositorio.
8. **Originales privados:**
   - Los originales gráficos de clientes nunca van a almacenamiento público.
   - Para habilitar cargas, el almacenamiento debe ser privado, con lecturas firmadas temporales.
   - Antes de usar cualquier opción hay que verificar que el plan vigente ya la incluye.
9. **Sin costos nuevos:** no se contratan servicios ni se crea infraestructura. Si el almacenamiento privado o el
   análisis antimalware requieren costos adicionales, se presentan como decisión antes de implementar.
10. **Configurador de Personas:** el configurador operativo actual no se modifica. Studio será una ruta y un módulo
    nuevos.
11. **Alcance actual:** sin editor ni carga de archivos.
12. **Requisito previo:** la dirección comercial y creativa define las **plantillas maestras** de Studio antes de
    autorizar su implementación. B3.3 sigue pendiente.
