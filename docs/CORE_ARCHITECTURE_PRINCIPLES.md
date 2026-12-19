# SmartNFC Core — Principios de arquitectura

Principios permanentes de la línea de producción y trazabilidad física (P1 en adelante). Toda etapa nueva debe respetarlos; una excepción requiere decisión explícita del propietario.

## 1. Independencia total de proveedores

**Decisión del propietario (2026-12-16).** SmartNFC Core no depende de ningún proveedor, imprenta, ubicación geográfica ni operario específico. Reny, Mega Publicidad o cualquier imprenta actual son **proveedores intercambiables** de un proceso estandarizado, no parte del sistema.

### 1.1 Reglas

1. **Modalidad de fabricación libre.** El sistema admite fabricación propia, externalizada o mixta. Un mismo lote puede repartirse entre varios proveedores (por ejemplo, chapitas con uno, tarjetas con otro, programación NFC en casa).
2. **Sin nombres de proveedor en la lógica.** Ninguna regla, autorización, estado, migración o validación depende del nombre de un proveedor. Un proveedor es un **dato**: un registro y un texto, nunca una condición del código.
3. **Paquetes de fabricación estandarizados y exportables.** Lo que recibe un proveedor es un paquete autocontenido y verificable (manifiesto con huella SHA-256, PDF vectorial, CSV público), igual para cualquier proveedor. P2a, P2b y P3c ya siguen este patrón.
4. **Separación estricta entre información pública de fabricación y privada de activación.**
   - Lo **público** (identidad, QR, URL NFC, SKU, número de fabricación y huellas) puede entregarse a cualquier proveedor.
   - Lo **privado** (códigos de activación y material que los contenga, como el PDF de tarjetas) solo se maneja fuera de línea, bajo custodia del propietario o de quien él autorice expresamente. Nunca transita por SmartNFC.
5. **Control de calidad centralizado.** La aprobación (P3b) y la conciliación (P3c) las decide siempre SmartNFC con evidencia registrada. Ningún proveedor certifica por sí mismo una unidad: su trabajo se **recibe** y se **verifica**.
6. **Operario intercambiable.** Las estaciones guían paso a paso a un operario sin experiencia y registran persona, dispositivo, fecha y evidencia. El proceso no depende del conocimiento de una persona concreta.
7. **Ubicación indiferente.** Las estaciones funcionan desde cualquier lugar con HTTPS, un teléfono compatible y una sesión autorizada.

### 1.2 Estado actual (cumplimiento)

| Elemento | Estado |
|---|---|
| Identidad, lote y SKU (P1) | Independientes del proveedor. |
| Orden de fabricación (P2b) | El fabricante es un **texto opcional** en la orden («Ej.: Reny» es solo un ejemplo de la interfaz). |
| Estación de programación y control de calidad (P3b) | Centralizada; registra operario y dispositivo. |
| Conciliación y tarjetas (P3c) | El PDF de tarjetas se genera fuera de línea y sirve para cualquier imprenta; SmartNFC solo recibe el manifiesto público. |
| Migración histórica `20261215120000_core_product_identity` | Su comentario menciona la validación física con Reny. Es solo un comentario: no se modifica una migración aplicada. |

### 1.3 Contemplado a futuro (fuera del alcance actual)

No implementado. Requiere autorización por etapa.

- Registro de proveedores: datos, capacidades y contacto.
- Asignación de órdenes de fabricación (o de partes de un lote) a uno o varios proveedores.
- Recepciones y trazabilidad por proveedor: qué unidades fabricó, recepciones parciales, rechazos y tasas de calidad por proveedor.
- Permisos de operarios externos limitados estrictamente a sus órdenes, sin acceso a otros lotes ni a información privada de activación.
- Control de calidad centralizado con indicadores comparables entre proveedores.
- Paquetes de fabricación estandarizados y versionados para cualquier proveedor.
- Separación de paquetes: público (fabricación) frente a privado (activación), con custodia y entrega trazable del privado.

En P3c no se amplía el alcance ni se crea un portal de proveedores.

## 2. Otros principios ya vigentes (referencia)

- **Núcleo universal aditivo** (P0/P1): las entidades existentes (`PetTag`, `PhysicalNfcCard`, `SolutionTag`) conservan sus identidades y códigos.
- **Separación SKU comercial / lote de fabricación / identidad individual** (P1): un lote puede contener varios SKU, y la numeración permanente no cambia al agrupar por SKU (P2b).
- **Producción ≠ inventario ≠ distribución ≠ asignación ≠ activación**: cada etapa tiene sus propios estados y evidencias.
- **La simulación nunca produce aprobaciones ni conciliaciones reales** (P3b/P3c).
