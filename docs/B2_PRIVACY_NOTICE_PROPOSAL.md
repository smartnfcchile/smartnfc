# Propuesta de actualización del aviso de privacidad · Registro comercial (B2.2 · ajustado en B2.3)

**Estado:** BORRADOR NO PUBLICADO. No reemplaza al aviso vigente (`content/legal/privacy.ts`, versión
`v1-2026-10-19`). Incorpora la política interna aprobada por la dirección comercial en B2.2, **sujeta a revisión
jurídica** antes de su publicación.

Convenciones: `[PENDIENTE JURÍDICO: …]` y `[PENDIENTE INFRAESTRUCTURA: …]` marcan lo que este borrador no decide ni
verifica. No se inventaron plazos legales, proveedores, regiones de alojamiento ni condiciones técnicas. Los datos de
contacto del responsable son los del aviso vigente.

## 1. Decisiones aprobadas (B2.2)

| Tema | Decisión |
|---|---|
| Solicitudes sin contratación | Se conservan **seis meses calendario desde la última gestión comercial efectiva y justificada**; luego se anonimizan |
| Conversaciones de WhatsApp | Se mantiene lo vigente: hasta seis meses desde el último contacto si no hay contratación |
| Solicitudes convertidas en venta | Se conservan los datos necesarios según las obligaciones legales, tributarias y contractuales aplicables |
| Derechos de los titulares | Se atienden en el plazo legal aplicable, sin compromisos adicionales |
| Comunicaciones promocionales | Requieren un consentimiento independiente, voluntario y revocable. Pedir una cotización no autoriza publicidad. No hay campañas en esta etapa |

## 2. Apartados vigentes que requieren cambio

| Apartado vigente | Problema con el registro comercial | Propuesta |
|---|---|---|
| `PRIVACY_PAGE_VS_WHATSAPP`: «Esta página no guarda tus respuestas» | Con el registro habilitado, la página sí envía y guarda la solicitud | Texto según el canal (ver § 3.3) |
| 2. A qué se aplica | No menciona Mascotas, Soluciones NFC ni el registro en SmartNFC | § 3.2 |
| 3. Lo que ocurre en la página | Dice que las respuestas no se envían a servidores de SmartNFC | Separar configurar (no se guarda) de registrar (se guarda si lo decides) |
| 4. Datos que recibimos | Solo describe los datos de WhatsApp | § 3.4 |
| 5. Para qué los usamos | «No incorporamos tus datos automáticamente a sistemas de gestión de clientes»: deja de ser cierto | § 3.5 y § 3.6 |
| 6. Base del tratamiento | Solo habla de la casilla antes de preparar el mensaje | § 3.7 |
| 7. Conservación | El plazo está definido solo para WhatsApp | § 3.8 |
| 8. Proveedores | No menciona una base de datos; afirma que los registros de Vercel no contienen respuestas | § 3.9 |
| 9. Derechos | Ubica la solicitud solo por número de teléfono | § 3.10 |
| 11. Cambios | Solo el mensaje indica la versión | § 3.11 |

## 3. Texto propuesto

### 3.2 A qué se aplica este aviso
A las solicitudes comerciales que preparas en las páginas de SmartNFC Personas, SmartNFC Mascotas, SmartNFC Locales,
SmartNFC Empresas y Soluciones NFC, ya sea que las registres en SmartNFC, las envíes por WhatsApp o ambas cosas.

El uso del panel de SmartNFC y de los perfiles digitales de clientes se rige por sus propias condiciones.

### 3.3 Lo que ocurre en la página
Mientras configuras tu solicitud, tus respuestas existen solo en tu navegador: no se guardan en cookies ni en el
almacenamiento del navegador, y se pierden al recargar o cerrar la página.

Al final puedes elegir:

- **Registrar tu solicitud en SmartNFC.** Solo si completas el formulario, marcas la casilla de aceptación y presionas
  «Registrar solicitud», enviamos y guardamos la solicitud. Cuando queda registrada te mostramos un folio. Si la
  conexión se interrumpe, es posible que la solicitud se haya guardado aunque no alcances a ver el folio: puedes
  volver a intentarlo sin riesgo de duplicarla (si ya estaba guardada, recibirás el mismo folio) o escribirnos para
  confirmarlo.
- **Continuar por WhatsApp.** Nunca se abre automáticamente: lo abres tú y revisas el mensaje antes de enviarlo.

### 3.4 Datos que tratamos
Si registras tu solicitud:

- Nombre.
- Empresa u organización, cuando la solicitud corresponde a un negocio, empresa, proyecto o distribución.
- Correo electrónico o teléfono (al menos uno) y, si la indicas, tu ciudad o región.
- El resumen de tu solicitud: línea, producto o solución, cantidades y respuestas del cotizador.
- La página desde la que la enviaste, la fecha y hora, y la versión de este aviso que aceptaste.

Para prevenir abusos y envíos automatizados, registramos de forma temporal un **identificador seudonimizado mediante
HMAC** de la dirección IP desde la que se envía la solicitud. No guardamos la dirección IP en texto legible.
`[PENDIENTE INFRAESTRUCTURA: plazo exacto de conservación de estos registros técnicos; hoy se eliminan al vencer cada
ventana de control, sin un plazo máximo formalizado]`

Si escribes por WhatsApp, recibimos además lo indicado en el aviso vigente (número, nombre y foto de perfil según tu
configuración, y el contenido del mensaje).

### 3.5 Para qué usamos tus datos (gestión comercial)
- Responder tu solicitud, preparar una cotización o coordinar una demostración.
- Hacer seguimiento interno: asignarla a una persona del equipo de SmartNFC, registrar su estado (por ejemplo
  «En revisión» o «Cotización enviada»), anotar observaciones internas y registrar las gestiones realizadas contigo.
- Si decides contratar, gestionar esa contratación.
- Prevenir abusos y envíos duplicados del formulario.

Las solicitudes se guardan en un registro comercial interno de SmartNFC, al que accede solo el equipo autorizado de
SmartNFC. Es independiente de los datos que administran las empresas clientes en sus propias cuentas.

Registrar una solicitud no es una compra, una contratación ni una activación de servicios.

### 3.6 Gestión comercial y comunicaciones promocionales
La gestión comercial de tu solicitud y el envío de publicidad son tratamientos distintos.

Aceptar este aviso para recibir una cotización **no** nos autoriza a enviarte publicidad, boletines ni campañas, y no
agregamos tus datos a listas de difusión. Si en el futuro te ofrecemos comunicaciones promocionales, te pediremos un
consentimiento independiente, voluntario y que podrás retirar en cualquier momento. No aceptarlo no afecta la atención
de tu solicitud.

### 3.7 Base del tratamiento y registro del consentimiento
Tu solicitud y tu aceptación expresa de este aviso, que marcas antes de registrarla o de preparar el mensaje. La
casilla nunca viene marcada. Junto con la solicitud guardamos la versión del aviso que aceptaste y la fecha y hora de
la aceptación, como constancia.
`[PENDIENTE JURÍDICO: confirmar la base de licitud aplicable y su redacción]`

### 3.8 Por cuánto tiempo conservamos tus datos y cómo se eliminan
- **Solicitudes que no terminan en contratación:** seis meses calendario desde la última gestión comercial efectiva
  y justificada (por ejemplo, un contacto contigo o el envío de una cotización), que nuestro equipo registra con su
  justificación. Revisar internamente una solicitud, asignarla, archivarla o cambiar su estado no amplía, por sí solo,
  ese plazo. Al vencer, eliminamos tus datos personales de la solicitud (nombre,
  organización, correo, teléfono, ubicación, respuestas del cotizador y observaciones internas) y conservamos solo
  información estadística sin tus datos de contacto, como la línea, el producto, el estado y las fechas.
  `[PENDIENTE: revisión del riesgo de reidentificación antes de calificarla como anónima]`
- **Archivar una solicitud no elimina tus datos:** las solicitudes archivadas siguen la misma regla.
- **Solicitudes convertidas en venta:** conservamos los datos necesarios conforme a las obligaciones legales,
  tributarias y contractuales aplicables. `[PENDIENTE JURÍDICO: plazos aplicables]`
- **Excepciones:** podemos conservar una solicitud por más tiempo solo cuando exista una obligación legal o una
  controversia que lo justifique, y mientras se mantenga esa causa.
- **WhatsApp:** hasta seis meses desde el último contacto si no hay contratación (política vigente).

La eliminación se aplica al registro comercial de SmartNFC. No se extiende automáticamente a copias de respaldo,
registros técnicos de proveedores ni conversaciones de WhatsApp, que siguen sus propios ciclos.
`[PENDIENTE INFRAESTRUCTURA: ciclo de respaldos de la base de datos y de los registros del proveedor de alojamiento;
redactar este párrafo con esos plazos verificados]`

### 3.9 Proveedores externos y transferencias internacionales
- WhatsApp (Meta Platforms): se mantiene el texto vigente.
- Vercel: aloja las páginas y procesa el envío del registro.
  `[PENDIENTE INFRAESTRUCTURA: reemplazar «Esos registros no contienen tus respuestas» por una redacción verificada con
  la configuración real de registros]`
- `[PENDIENTE INFRAESTRUCTURA: proveedor de base de datos donde se guarda el registro comercial, y país o región]`
- Estos proveedores pueden tratar datos fuera de Chile. `[PENDIENTE JURÍDICO: redacción sobre transferencias
  internacionales]`

### 3.10 Tus derechos
Puedes pedir acceso, rectificación, supresión u oposición respecto de tus datos, y los demás derechos que reconozca la
ley aplicable, escribiendo a contacto@smartnfc.cl o por el WhatsApp comercial +56 9 3010 6251. Para ubicar tu
solicitud, indica su folio o el correo o teléfono que usaste. Responderemos dentro del plazo que establezca la ley
aplicable.

### 3.11 Cambios a este aviso
Publicaremos en esta página cualquier cambio, con su fecha y número de versión. Cada solicitud registrada guarda la
versión del aviso aceptada, y cada mensaje de WhatsApp la indica en su pie.

## 4. Estado técnico (B2.2, no publicado)

Implementado en esta entrega, con la publicación y la ejecución deshabilitadas:

- Registro de la última gestión comercial (`lastCommercialActivityAt`). Lo amplía solo la acción «Registrar gestión
  comercial», que exige una justificación (B2.3). No lo amplían `updatedAt`, ver la ficha, asignar, escribir
  observaciones ni ningún cambio de estado por sí solo.
- Excepciones de conservación con motivo, que se pueden aplicar y levantar, con historial y auditoría.
- La rutina de anonimización tiene dos modos: «Simulación de conservación», que es de solo lectura, y EJECUCIÓN, que exige
  `COMMERCIAL_RETENTION_EXECUTE_ENABLED=1`, escribir «ANONIMIZAR» y un SUPERADMIN activo. Hay una pantalla en
  SUPERADMIN › Comercial › Conservación y un script, `scripts/commercial-retention.ts`. No hay tareas programadas.
- La anonimización afecta:
  - **Se eliminan o reemplazan:** nombre, organización, correo, teléfono, ubicación, respuestas, responsable,
    observaciones y comentarios del historial, el folio, la clave de idempotencia y la huella de deduplicación.
  - **Se quita de la auditoría previa:** el folio y el responsable.
  - **Se conservan:** la línea, el tipo, el producto, la cantidad, el origen, el estado y las fechas.
  - **Se registra:** cada ejecución en `AdminAuditLog`, sin datos personales.

## 5. Pendientes antes de publicar

1. Revisión jurídica de este texto, incluida la base de licitud, las transferencias internacionales y los plazos para
   ventas.
2. Datos de infraestructura verificados: proveedor y región de la base de datos, registros de Vercel, ciclo de
   respaldos y plazo de los registros técnicos con IP seudonimizada.
3. Publicar como **v2** y alinear `COMMERCIAL_CONSENT_VERSION` (hoy `registro-comercial-borrador-2026-12-03`) y el
   texto de la casilla.
4. Ajustar `PRIVACY_PAGE_VS_WHATSAPP` para el caso con registro habilitado.
5. **Revisión del riesgo de reidentificación** de los registros anonimizados: hoy se conservan línea, tipo, producto,
   cantidad, origen, estado y fechas exactas. Evaluar si su combinación permite reidentificar a una persona y si conviene
   reducir la precisión (por ejemplo, fechas por mes) antes de afirmar que son «estadísticas que no te identifican».
   `[PENDIENTE: revisión del riesgo de reidentificación]`
6. Decidir quién ejecuta la rutina y con qué frecuencia. Cualquier automatización requiere autorización expresa.
7. Recién entonces, y con autorización expresa, habilitar `COMMERCIAL_REQUESTS_ENABLED=1` y
   `NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED=1` en producción.
