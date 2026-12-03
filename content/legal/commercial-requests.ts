// B2 · Textos y versión del consentimiento para REGISTRAR una solicitud comercial en SmartNFC.
// Borrador funcional sujeto a revisión legal: el aviso de privacidad publicado (content/legal/privacy.ts) todavía
// declara que las páginas no guardan respuestas. El registro solo se habilita después de actualizar ese aviso.
//
// Dos interruptores, ambos apagados por defecto (B2.1):
//  - COMMERCIAL_REQUESTS_ENABLED (solo servidor, se lee en cada request): autoriza a la API a GUARDAR. Es la única
//    fuente de verdad: con él apagado la API responde 404 aunque la interfaz esté visible.
//  - NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED (se incrusta en el JavaScript del navegador al compilar): solo muestra el
//    panel. Si la interfaz está visible y la API apagada, el panel informa que no se registró y ofrece WhatsApp.
export const COMMERCIAL_CONSENT_VERSION = "registro-comercial-borrador-2026-12-03";
export const COMMERCIAL_CONSENT_LABEL =
  "Acepto que SmartNFC SpA guarde mi nombre, mis datos de contacto y el resumen de esta solicitud solo para gestionarla y responderme. Más información en el";
export const COMMERCIAL_DATA_NOTE = "Pedimos solo los datos necesarios para responder. No incluyas datos sensibles.";
/** Interfaz: muestra el panel de registro. No autoriza nada por sí mismo. */
export const commercialRequestsEnabled = () => process.env.NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED === "1";
/** Servidor: única autorización para guardar solicitudes. Independiente de la interfaz. */
export const commercialRequestsApiEnabled = () => process.env.COMMERCIAL_REQUESTS_ENABLED === "1";
