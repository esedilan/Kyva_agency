// KYVA live site editor — client side of the super admin's real-time
// content overrides (see `site_content` in the server schema and the
// editor actions in actions.ts).
//
// The CEO edits the public site from /ddadmin WITHOUT touching code:
// change a text (ES + EN), replace an image, or hide a whole home
// section. Overrides are fetched once by App (`getSiteContent`) into
// this module-level map — the same pattern i18n uses for the current
// language — and every public surface reads through the helpers
// below, falling back to its ORIGINAL content when no override
// exists. App bumps a version counter on every fetch so the tree
// re-renders with the new content the moment it lands; open tabs
// also refetch on an interval, so a change reaches every visitor
// live, with no deploy and no reload.

import { getLang } from "./i18n";
import {
  heroPros,
  kubi,
  phone3d,
  shield3d,
  categoryImage,
  setCategoryImageResolver,
} from "./catimg";

export interface CmsItem {
  key: string;
  kind: string;
  value: string;
  valueEn: string;
  imageUrl: string;
}

let overrides: Record<string, CmsItem> = {};

/** Replaces the whole override map (called by App on every fetch). */
export function setCmsOverrides(items: CmsItem[]) {
  const next: Record<string, CmsItem> = {};
  for (const it of items) next[it.key] = it;
  overrides = next;
}

/** Edited text for the current language, or the fallback (original). */
export function cmsText(key: string, fallback: string): string {
  const it = overrides[key];
  if (!it || it.kind !== "text") return fallback;
  const v = getLang() === "en" ? it.valueEn || it.value : it.value || it.valueEn;
  return v !== "" ? v : fallback;
}

/** Edited image URL, or the fallback (original bundled asset). */
export function cmsImage(key: string, fallback: string): string {
  const it = overrides[key];
  if (!it || it.kind !== "image" || !it.imageUrl) return fallback;
  return it.imageUrl;
}

/** Raw image-override URL for a key ("" when the CEO changed nothing). */
export function cmsImageOverride(key: string): string {
  const it = overrides[key];
  return it && it.kind === "image" ? it.imageUrl : "";
}

/** True when the CEO hid this home section from /ddadmin. */
export function cmsHidden(key: string): boolean {
  const it = overrides[key];
  return !!it && it.kind === "block" && it.value === "hidden";
}

// Category covers resolve through catimg's categoryImage(), which is
// a plain function (not a component): it asks this resolver for the
// CEO's replacement before falling back to the bundled cover.
setCategoryImageResolver((slug) => cmsImageOverride(`img.cat.${slug}`));

// ---------- The editable registry (labels + original values) ----------
// Mirrors SITE_TEXT_KEYS / SITE_IMAGE_KEYS / SITE_BLOCK_KEYS on the
// server. `defEs` / `defEn` are the site's ORIGINAL texts (the same
// strings the i18n dictionaries and the Plans hero ship today), shown
// in the editor so the CEO always knows what "Restaurar original"
// brings back.

export interface TextSlot {
  key: string;
  label: string;
  where: string;
  defEs: string;
  defEn: string;
  long?: boolean;
}

export interface ImageSlot {
  key: string;
  label: string;
  where: string;
  defSrc: string;
}

export interface BlockSlot {
  key: string;
  label: string;
  where: string;
}

export const TEXT_SLOTS: TextSlot[] = [
  { key: "home.hero.supply", label: "Titular del inicio · palabra 1", where: "Inicio · titular gigante", defEs: "LA OFERTA", defEn: "SUPPLY" },
  { key: "home.hero.meets", label: "Titular del inicio · línea central", where: "Inicio · titular gigante", defEs: "encuentra su", defEn: "meets its" },
  { key: "home.hero.demand", label: "Titular del inicio · palabra 2", where: "Inicio · titular gigante", defEs: "DEMANDA", defEn: "DEMAND" },
  { key: "home.hero.subtitle", label: "Subtítulo del inicio", where: "Inicio · bajo el titular", defEs: "Conecta con profesionales, encuentra servicios y haz realidad tus proyectos en un solo lugar.", defEn: "Connect with professionals, find services and make your projects happen in one place.", long: true },
  { key: "home.hero.kubiCta", label: "Botón AI MATCH del inicio", where: "Inicio · pastilla sobre el titular", defEs: "Probar AI MATCH", defEn: "Try AI MATCH" },
  { key: "home.connect.title", label: "Título «Así conecta KYVA»", where: "Inicio · sección de conexión", defEs: "Así conecta KYVA", defEn: "How KYVA connects you" },
  { key: "home.connect.sub", label: "Texto «Así conecta KYVA»", where: "Inicio · sección de conexión", defEs: "Una necesidad real y un profesional real, unidos por KYVA AGENCY: la plataforma acerca la demanda con la oferta, verifica la cédula profesional y deja cada paso registrado.", defEn: "A real need and a real professional, brought together by KYVA AGENCY: the platform matches demand with supply, verifies the professional license and keeps every step on record.", long: true },
  { key: "home.available.title", label: "Título «Disponibles hoy»", where: "Inicio · riel de profesionales", defEs: "Disponibles hoy", defEn: "Available today" },
  { key: "home.bycategory.title", label: "Título «Explora por categoría»", where: "Inicio · mosaico de categorías", defEs: "Explora por categoría", defEn: "Explore by category" },
  { key: "home.popular.title", label: "Título «Servicios más solicitados»", where: "Inicio · riel de servicios", defEs: "Servicios más solicitados", defEn: "Most requested services" },
  { key: "home.trust.title", label: "Título del universo de confianza", where: "Inicio · panel KYVA VERIFIED × KYVA PAY", defEs: "Confianza que se puede comprobar", defEn: "Trust you can verify" },
  { key: "home.faq.title", label: "Título de preguntas frecuentes", where: "Inicio · FAQ", defEs: "Preguntas frecuentes", defEn: "Frequently asked questions" },
  { key: "home.support.title", label: "Título de la sección de apoyo", where: "Inicio · patrocinios y donaciones", defEs: "¿Quieres impulsar KYVA?", defEn: "Want to back KYVA?" },
  { key: "home.cta.title", label: "Título del llamado final", where: "Inicio · cierre con KUBI", defEs: "Tu próxima contratación empieza aquí", defEn: "Your next hire starts here" },
  { key: "home.cta.body", label: "Texto del llamado final", where: "Inicio · cierre con KUBI", defEs: "Crea tu cuenta gratis, publica tu primera solicitud o activa tu perfil profesional hoy.", defEn: "Create your free account, post your first request or activate your professional profile today.", long: true },
  { key: "footer.tagline", label: "Eslogan del pie de página", where: "Pie de página · todas las pantallas", defEs: "El lugar donde la oferta encuentra su demanda. Conecta. Encuentra. Crece.", defEn: "Where supply meets demand. Connect. Find. Grow.", long: true },
  { key: "plans.hero.line1", label: "Planes · titular línea 1", where: "Planes · titular del escenario", defEs: "Tres planes.", defEn: "Three plans." },
  { key: "plans.hero.line2", label: "Planes · titular línea 2", where: "Planes · titular del escenario", defEs: "un solo", defEn: "one" },
  { key: "plans.hero.line3", label: "Planes · titular línea 3", where: "Planes · titular del escenario", defEs: "Ecosistema", defEn: "ecosystem" },
  { key: "plans.hero.sub", label: "Planes · subtítulo", where: "Planes · bajo el titular", defEs: "Tres membresías para contratar y para ofrecer servicios: chat privado KYVA CONNECT, propuestas sin créditos, pagos con KYVA PAY y reputación verificable, desde el primer día. Las empresas usan KYVA BUSINESS y hacen ambas cosas con una sola membresía.", defEn: "Three memberships for hiring and for offering services: private KYVA CONNECT chat, proposals with no credits, KYVA PAY payments and verifiable reputation, from day one. Companies use KYVA BUSINESS and do both with a single membership.", long: true },
  { key: "support.title", label: "Patrocinios · título", where: "Página de Patrocinios", defEs: "Patrocina, colabora o dona — con total transparencia", defEn: "Sponsor, collaborate or donate — fully transparent" },
  { key: "support.subtitle", label: "Patrocinios · subtítulo", where: "Página de Patrocinios", defEs: "KYVA crece con su comunidad. Si tu empresa quiere presencia en la plataforma, si quieres colaborar con nosotros o si simplemente quieres apoyar con una donación voluntaria, aquí está todo claro desde el principio: qué ofreces, qué recibes y a dónde va cada peso.", defEn: "KYVA grows with its community. If your company wants a presence on the platform, if you want to collaborate with us, or if you simply want to help with a voluntary donation, everything is clear from the start: what you give, what you get, and where every peso goes.", long: true },
];

export const CATEGORY_SLOTS: Array<{ slug: string; name: string }> = [
  { slug: "legal", name: "Legal" },
  { slug: "salud-psicologia", name: "Salud y psicología" },
  { slug: "diseno", name: "Diseño" },
  { slug: "tecnologia", name: "Tecnología" },
  { slug: "hogar-construccion", name: "Hogar y construcción" },
  { slug: "oficios", name: "Oficios técnicos" },
  { slug: "finanzas", name: "Finanzas y contabilidad" },
  { slug: "marketing", name: "Marketing" },
  { slug: "fotografia-video", name: "Fotografía y video" },
  { slug: "educacion", name: "Educación" },
  { slug: "eventos", name: "Eventos" },
  { slug: "limpieza", name: "Limpieza" },
  { slug: "transporte", name: "Transporte" },
  { slug: "consultoria", name: "Consultoría" },
  { slug: "belleza", name: "Belleza y bienestar" },
];

export const IMAGE_SLOTS: ImageSlot[] = [
  { key: "img.hero.photo", label: "Foto del titular", where: "Inicio · pastilla de foto dentro del titular", defSrc: heroPros },
  { key: "img.trust.shield", label: "Render del escudo 3D", where: "Inicio · panel KYVA VERIFIED", defSrc: shield3d },
  { key: "img.trust.phone", label: "Render del teléfono 3D", where: "Inicio · franja «todo el ecosistema»", defSrc: phone3d },
  { key: "img.kubi", label: "KUBI, la mascota", where: "Todo el sitio · mascota oficial", defSrc: kubi },
  ...CATEGORY_SLOTS.map((c) => ({
    key: `img.cat.${c.slug}`,
    label: `Portada · ${c.name}`,
    where: "Categorías · inicio, explorar y tarjetas",
    defSrc: categoryImage(c.name, c.slug),
  })),
];

export const BLOCK_SLOTS: BlockSlot[] = [
  { key: "block.home.photostrip", label: "Tira de fotos de categorías", where: "Inicio · bajo el buscador" },
  { key: "block.home.connects", label: "Sección «Así conecta KYVA»", where: "Inicio · demanda y oferta en vivo" },
  { key: "block.home.catslider", label: "Carrusel circular de categorías", where: "Inicio · círculos con foto" },
  { key: "block.home.marquee", label: "Cinta de actividad en vivo", where: "Inicio · solicitudes recientes en movimiento" },
  { key: "block.home.available", label: "Riel «Disponibles hoy»", where: "Inicio · profesionales disponibles" },
  { key: "block.home.mosaic", label: "Mosaico «Explora por categoría»", where: "Inicio · tarjetas grandes de categorías" },
  { key: "block.home.services", label: "Riel «Servicios más solicitados»", where: "Inicio · servicios populares" },
  { key: "block.home.requests", label: "Sección de solicitudes en vivo", where: "Inicio · solicitudes recientes" },
  { key: "block.home.how", label: "Sección «Cómo funciona»", where: "Inicio · pasos 01–04" },
  { key: "block.home.rules", label: "Sección de reglas claras", where: "Inicio · reglas de la plataforma" },
  { key: "block.home.aimatch", label: "Sección KYVA AI MATCH", where: "Inicio · panel con KUBI" },
  { key: "block.home.advantages", label: "Sección de ventajas", where: "Inicio · clientes y profesionales" },
  { key: "block.home.trust", label: "Universo de confianza", where: "Inicio · panel KYVA VERIFIED × KYVA PAY" },
  { key: "block.home.faq", label: "Preguntas frecuentes", where: "Inicio · FAQ" },
  { key: "block.home.support", label: "Sección de apoyo y patrocinios", where: "Inicio · donaciones y aliados" },
  { key: "block.home.cta", label: "Llamado final con KUBI", where: "Inicio · cierre de la página" },
];
