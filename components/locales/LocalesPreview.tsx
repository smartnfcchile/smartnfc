"use client";

// Vista previa progresiva: la página que abriría el punto, dibujada con el mismo componente que usa
// la landing pública real (LocalLandingView), con datos de ejemplo y acciones no navegables.
import LocalLandingView from "../local/public/LocalLandingView";
import { brandInitials, readableTextColor, BRAND_DEFAULT_PRIMARY, BRAND_DEFAULT_SECONDARY, type ResolvedLocalBrand } from "../../lib/local/brand";
import type { PublicAction } from "../../lib/local/public-actions";
import type { LocalesProposal, ProposalAction, Rubro } from "../../lib/locales/proposal";
import styles from "./locales.module.css";

const EXAMPLE_NAME: Record<Rubro, string> = {
  cafe: "Tu cafetería", bar: "Tu bar", gym: "Tu gimnasio", beauty: "Tu salón", clinic: "Tu consulta",
  store: "Tu tienda", lodging: "Tu alojamiento", other: "Tu negocio",
};
const CONTACT_TYPES = new Set(["LOCATION", "PHONE"]);

/**
 * C1.1 · Restaurante ficticio de la vista previa inicial (antes de elegir rubro y acciones): nombre, logo y portada de
 * ejemplo. La portada es la escena ilustrativa existente; el logo es un dibujo propio sin marcas reales.
 */
const EXAMPLE_RESTAURANT = {
  name: "Restaurante Sakura",
  cover: "/images/locales/escena-sakura-mesas.webp",
  logo: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#08183a"/><g fill="#f7b6c8" transform="translate(32 30)">' + [0, 72, 144, 216, 288].map(r => `<ellipse rx="7" ry="12" cy="-11" transform="rotate(${r})"/>`).join("") + '</g><circle cx="32" cy="30" r="5" fill="#19d3e8"/><text x="32" y="58" font-family="sans-serif" font-size="8" font-weight="700" fill="#fff" text-anchor="middle">SAKURA</text></svg>'),
};
const EXAMPLE_ACTIONS: ProposalAction[] = [
  { type: "MENU", label: "Ver la carta", objective: "menu" },
  { type: "GOOGLE_REVIEW", label: "Déjanos tu reseña en Google", objective: "reviews" },
  { type: "PROMOTION", label: "Promoción de la semana", objective: "promo" },
  { type: "INSTAGRAM", label: "Síguenos en Instagram", objective: "social" },
  { type: "WHATSAPP", label: "Reservar por WhatsApp", objective: "whatsapp" },
  { type: "LOCATION", label: "Cómo llegar", objective: "contact" },
];
/** Vista inicial: sin rubro ni acciones elegidas, se muestra el restaurante de ejemplo completo. */
const withExample = (p: LocalesProposal): LocalesProposal => (p.actions.length || p.rubro ? p : { ...p, actions: EXAMPLE_ACTIONS });

export function exampleBrand(proposal: LocalesProposal): ResolvedLocalBrand {
  const initial = !proposal.rubro;
  const displayName = proposal.rubro ? EXAMPLE_NAME[proposal.rubro] : EXAMPLE_RESTAURANT.name;
  return {
    displayName, shortDescription: initial ? "Cocina de autor junto al lago · ejemplo ficticio" : "Así verán tus clientes tu página al acercar el teléfono.",
    logoUrl: initial ? EXAMPLE_RESTAURANT.logo : null, coverImageUrl: initial ? EXAMPLE_RESTAURANT.cover : null, primaryColor: BRAND_DEFAULT_PRIMARY, secondaryColor: BRAND_DEFAULT_SECONDARY,
    onPrimary: readableTextColor(BRAND_DEFAULT_PRIMARY), address: null, phone: null, websiteUrl: null, mapsUrl: null,
    initials: brandInitials(displayName.replace(/^Tu\s+/, "")),
    sources: { displayName: "default", logoUrl: "default", coverImageUrl: "default", primaryColor: "default", secondaryColor: "default", address: "default" },
  };
}

/**
 * Acciones de ejemplo, sin href (no navegables); ubicación y teléfono van en contacto.
 * `primaryIndex`: acción que se destaca como principal (sugerencia por ubicación en F3). Por defecto, la primera que no es de contacto.
 */
export function exampleActions(proposal: LocalesProposal, primaryIndex?: number): PublicAction[] {
  const isContact = (i: number) => CONTACT_TYPES.has(proposal.actions[i].type);
  const primary = primaryIndex !== undefined && primaryIndex >= 0 && !isContact(primaryIndex)
    ? primaryIndex
    : proposal.actions.findIndex((_, i) => !isContact(i));
  return proposal.actions.map((action, i) => {
    const group = isContact(i) ? "contact" : i === primary ? "primary" : "secondary";
    // La principal se dibuja primero; el resto conserva el orden elegido.
    const order = i === primary ? -1 : i;
    return { key: `${action.type}-${i}`, type: action.type, label: action.label, order, enabled: true, external: false, group };
  });
}

export function PhoneFrame({ proposal, compact = false, primaryIndex }: { proposal: LocalesProposal; compact?: boolean; primaryIndex?: number }) {
  return (
    <div className={`${styles.phone}${compact ? ` ${styles.phoneCompact}` : ""}`} aria-hidden="true">
      <div className={styles.phoneScreen}>
        <LocalLandingView brand={exampleBrand(proposal)} actions={exampleActions(withExample(proposal), primaryIndex)} framed
          emptyHint={withExample(proposal).actions.length ? undefined : "Elige qué quieres lograr y aquí aparecerán las acciones de tu punto."} />
      </div>
    </div>
  );
}

export default function LocalesPreview({ proposal }: { proposal: LocalesProposal }) {
  const summary = [
    proposal.actions.length ? `${proposal.actions.length} ${proposal.actions.length === 1 ? "acción" : "acciones"}` : null,
    proposal.totalPoints ? `${proposal.totalPoints} ${proposal.totalPoints === 1 ? "punto" : "puntos"}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div className={styles.preview}>
      <div className={styles.previewHead}>
        <span className={styles.badge}>Vista previa · ejemplo</span>
        {summary && <span className={styles.previewSummary}>{summary}</span>}
      </div>
      {/* Texto equivalente para lectores de pantalla: el teléfono es decorativo. */}
      <p className={styles.srOnly}>
        {proposal.actions.length ? `La página del punto mostraría: ${proposal.actions.map(a => a.label).join(", ")}.` : "Aún no hay acciones elegidas."}
      </p>
      <PhoneFrame proposal={proposal} compact />
      {proposal.points.length > 0 && (
        <ul className={styles.chips} aria-label="Lugares elegidos para los puntos">
          {proposal.points.map(p => <li key={p.location}>{p.label}{p.quantity > 1 ? ` × ${p.quantity}` : ""}</li>)}
        </ul>
      )}
    </div>
  );
}
