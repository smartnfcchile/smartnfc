import { PET_PRIVACY_VERSION, PET_TERMS_VERSION } from "../../lib/pet/signup";
import { PRIVACY_CONTROLLER as C } from "../../content/legal/privacy";

// Condiciones de uso y política de privacidad de SmartNFC Pet aprobadas por el propietario (versión 1.0).
// Cualquier cambio de texto exige una versión nueva en lib/pet/legal-versions.ts: la aceptación de cada tutor
// queda registrada con la versión vigente (PetLegalAcceptance).
type Block = string | readonly string[];
type Section = { title: string; body: readonly Block[] };
// Mismos datos del responsable y canales que la política de privacidad general de SmartNFC.
const CONTROLLER = `${C.legalName}, RUT ${C.rut}, con domicilio en ${C.address}`;
const CHANNELS = `el correo ${C.email}, WhatsApp ${C.whatsappDisplay} o el domicilio ${C.address}`;

const DOCS: Record<"terms" | "privacy", { title: string; version: string; sections: readonly Section[] }> = {
  terms: { title: "Condiciones de uso — SmartNFC Pet", version: PET_TERMS_VERSION, sections: [
    { title: "1. Identificación del servicio", body: [
      `SmartNFC Pet es un servicio desarrollado y administrado por ${CONTROLLER}, destinado a facilitar la identificación de mascotas y el contacto con sus tutores mediante dispositivos NFC y códigos QR.`,
    ] },
    { title: "2. Funcionamiento", body: [
      "La chapita permite acceder a una ficha digital administrada por el tutor de la mascota. El servicio requiere un dispositivo compatible y conexión a Internet para visualizar la información.",
      "SmartNFC Pet no constituye un sistema de rastreo GPS ni garantiza la localización o recuperación de animales extraviados.",
      "El servicio complementa los mecanismos de identificación animal y no sustituye las obligaciones legales de tenencia responsable y registro de mascotas.",
    ] },
    { title: "3. Cuenta del tutor", body: [
      "El usuario deberá proporcionar información veraz, mantener sus datos actualizados y proteger sus credenciales y códigos privados de activación.",
      "El tutor deberá contar con autorización para publicar los datos de contacto de terceras personas.",
    ] },
    { title: "4. Activación y administración", body: [
      "Cada chapita cuenta con un identificador público y un código privado de activación.",
      "El tutor podrá administrar la información de su mascota, actualizar fotografías y contactos, activar alertas de extravío y suspender la chapita.",
    ] },
    { title: "5. Información pública", body: [
      "Al activar una chapita, el tutor comprende que los datos seleccionados para integrar la ficha pública podrán ser consultados por cualquier persona que acceda a su enlace NFC o QR.",
    ] },
    { title: "6. Condiciones del servicio digital", body: [
      "Las funcionalidades esenciales de identificación y contacto no requieren una mensualidad obligatoria.",
      "SmartNFC podrá incorporar servicios adicionales opcionales, cuyas condiciones serán informadas antes de su contratación.",
    ] },
    { title: "7. Garantía y reposición", body: [
      "La chapita física estará sujeta a la garantía legal y demás derechos establecidos en la legislación chilena de protección al consumidor.",
      "Cuando corresponda, el consumidor podrá ejercer su derecho a reparación, cambio o devolución dentro del plazo legal de seis meses.",
      "La pérdida o daño accidental podrá dar lugar a una reposición bajo las condiciones comerciales vigentes, sin perjuicio de los derechos legales del consumidor.",
    ] },
    { title: "8. Disponibilidad", body: [
      "SmartNFC adoptará medidas razonables para mantener la disponibilidad, seguridad y funcionamiento de la plataforma. Podrán existir interrupciones por mantenimiento, problemas de conectividad o circunstancias externas.",
      "Estas condiciones no limitan las responsabilidades ni los derechos establecidos por la legislación aplicable.",
    ] },
    { title: "9. Cierre de cuenta", body: [
      "El tutor podrá cerrar su cuenta desde su panel cuando esta solo tenga SmartNFC Pet; en otro caso, podrá solicitarlo por los canales de contacto. El cierre elimina sus datos personales en los términos de la Política de privacidad, sujeto a las obligaciones legales de conservación que resulten aplicables.",
    ] },
    { title: "10. Legislación aplicable", body: [
      "El servicio se rige por la legislación de la República de Chile.",
      `Las consultas, solicitudes y reclamos podrán realizarse mediante ${CHANNELS}.`,
    ] },
  ] },
  privacy: { title: "Política de privacidad — SmartNFC Pet", version: PET_PRIVACY_VERSION, sections: [
    { title: "1. Responsable del tratamiento", body: [
      `${CONTROLLER}, es responsable del tratamiento de los datos personales asociados al servicio SmartNFC Pet.`,
    ] },
    { title: "2. Información recopilada", body: [
      "Para prestar el servicio, SmartNFC podrá tratar:",
      [
        "Nombre y correo electrónico del titular de la cuenta.",
        "Credenciales de acceso protegidas mediante mecanismos de seguridad.",
        "Datos de contacto autorizados por el tutor.",
        "Fotografías y características de las mascotas.",
        "Información de activación y estado de las chapitas.",
        "Registros de lectura de la chapita: fecha y medio (NFC o QR), sin la ubicación ni los datos de quien la lee.",
        "Registros técnicos de seguridad, con la dirección IP transformada de forma irreversible.",
        "Registro de aceptación de estas condiciones: fecha y versiones aceptadas.",
      ],
    ] },
    { title: "3. Finalidad del tratamiento", body: [
      "La información será utilizada para administrar cuentas, identificar mascotas, facilitar el contacto con sus tutores, gestionar alertas de extravío, prestar soporte y proteger la seguridad de la plataforma.",
    ] },
    { title: "4. Información de acceso público", body: [
      "Los datos incorporados por el tutor a la ficha pública estarán disponibles para cualquier persona que acceda al enlace asociado a la chapita.",
      "Las fotografías publicadas podrán ser consultadas mediante enlaces públicos.",
      "SmartNFC recomienda no incluir domicilios particulares, documentos de identidad u otra información innecesaria para la recuperación de la mascota.",
    ] },
    { title: "5. Información de acceso restringido", body: [
      "Las credenciales, códigos privados de activación y datos administrativos de la cuenta no forman parte de la ficha pública.",
    ] },
    { title: "6. Proveedores tecnológicos", body: [
      "SmartNFC utiliza proveedores de infraestructura tecnológica, almacenamiento, bases de datos y correo electrónico para prestar el servicio. Estos proveedores podrán procesar información fuera de Chile, bajo las condiciones y medidas de protección aplicables.",
    ] },
    { title: "7. Seguridad", body: [
      "SmartNFC implementará medidas técnicas y organizativas razonables para prevenir accesos no autorizados, pérdidas y modificaciones indebidas de información.",
      "Las fotografías serán procesadas para reducir su tamaño y eliminar metadatos, incluidos los de ubicación GPS.",
    ] },
    { title: "8. Conservación de datos", body: [
      "Los datos de la cuenta, las mascotas, los contactos, las fotografías y las lecturas de la chapita se conservan mientras la cuenta esté activa. Actualmente no tienen un plazo de eliminación automática.",
      "Al eliminar o reemplazar una fotografía, el archivo se borra y deja de estar disponible en su enlace público en un plazo de hasta un minuto.",
      "Al cerrar la cuenta se eliminan las mascotas, los contactos, las fotografías, las lecturas y las solicitudes de registro; las chapitas quedan retiradas de forma permanente, y el usuario y la cuenta se anonimizan, sin nombre, correo ni contraseña.",
      "Después del cierre se conserva el registro de aceptación (identificadores internos, versiones aceptadas y fecha), sin nombre, correo ni datos de la mascota, con el único fin de acreditar el consentimiento otorgado. Este registro no tiene un plazo de eliminación automática.",
      "Los registros técnicos de seguridad se eliminan periódicamente una vez transcurridas 24 horas. Las solicitudes de registro que no se confirman vencen a los 30 minutos y no crean una cuenta; sus datos no se eliminan automáticamente al vencer.",
      "Los datos podrán conservarse por más tiempo cuando lo exija una obligación legal. SmartNFC no podrá garantizar la eliminación de copias previamente realizadas por terceros.",
    ] },
    { title: "9. Derechos de los usuarios", body: [
      `Los titulares podrán solicitar acceso, rectificación y eliminación de sus datos, así como ejercer los demás derechos que les correspondan conforme a la legislación aplicable, mediante ${CHANNELS}.`,
    ] },
    { title: "10. Comunicaciones", body: [
      "El correo electrónico podrá utilizarse para confirmar cuentas, gestionar accesos, enviar comunicaciones operativas y prestar soporte.",
      "Las comunicaciones promocionales estarán sujetas a las autorizaciones y condiciones legales correspondientes.",
    ] },
    { title: "11. Contacto", body: [
      `Las solicitudes relativas a privacidad y protección de datos podrán presentarse mediante ${CHANNELS}.`,
    ] },
  ] },
};

export default function LegalDraft({ doc }: { doc: keyof typeof DOCS }) {
  const d = DOCS[doc];
  return <main className="min-h-screen bg-[#f6f3ee] px-4 pb-12 pt-6 text-[#1c1917]">
    <article className="mx-auto max-w-2xl rounded-3xl bg-white p-6 shadow-sm">
      <h1 className="text-2xl font-extrabold">{d.title}</h1>
      <p className="mt-1 text-xs text-stone-500">Versión {d.version}</p>
      {d.sections.map(s => <section key={s.title} className="mt-5">
        <h2 className="text-base font-bold">{s.title}</h2>
        {s.body.map((b, i) => typeof b === "string"
          ? <p key={i} className="mt-2 text-sm leading-relaxed text-stone-700">{b}</p>
          : <ul key={i} className="mt-2 list-disc space-y-1 pl-5 text-sm text-stone-700">{b.map(li => <li key={li}>{li}</li>)}</ul>)}
      </section>)}
    </article>
  </main>;
}
