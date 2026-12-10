// Category cover imagery: bright editorial scenes generated for KYVA
// (workspaces and settings per category — never a portrait standing in
// for a named professional; profiles keep their monogram avatars).

import legal from "./assets/cat-legal.webp";
import salud from "./assets/cat-salud.webp";
import diseno from "./assets/cat-diseno.webp";
import tecnologia from "./assets/cat-tecnologia.webp";
import hogar from "./assets/cat-hogar.webp";
import oficios from "./assets/cat-oficios.webp";
import finanzas from "./assets/cat-finanzas.webp";
import marketing from "./assets/cat-marketing.webp";
import fotografia from "./assets/cat-fotografia.webp";
import educacion from "./assets/cat-educacion.webp";
import eventos from "./assets/cat-eventos.webp";
import limpieza from "./assets/cat-limpieza.webp";
import transporte from "./assets/cat-transporte.webp";
import consultoria from "./assets/cat-consultoria.webp";
import belleza from "./assets/cat-belleza.webp";
import heroCity from "./assets/hero-city.webp";
import heroPros from "./assets/hero.webp";
import shield3d from "./assets/kyva-shield-3d.webp";
import phone3d from "./assets/kyva-phone-3d.webp";
// KUBI, the official KYVA mascot, and the official brand poster — both
// images were created and provided by the brand owner (Dilan).
import kubi from "./assets/kubi.webp";
import kubiPoster from "./assets/kubi-poster.webp";
// The official KYVA AGENCY logo (K mark + wordmark on deep navy),
// provided by the brand owner. The hero seal crops to the K mark.
import kyvaLogo from "./assets/kyva-logo.jpg";

const BY_SLUG: Record<string, string> = {
  legal,
  "salud-psicologia": salud,
  diseno,
  tecnologia,
  "hogar-construccion": hogar,
  oficios,
  finanzas,
  marketing,
  "fotografia-video": fotografia,
  educacion,
  eventos,
  limpieza,
  transporte,
  consultoria,
  belleza,
  ingenieria: hogar,
  "bienes-raices": heroCity,
  "idiomas-traduccion": educacion,
  "escritura-contenido": marketing,
  "deportes-fitness": salud,
  "musica-entretenimiento": eventos,
  "gaming-streaming": tecnologia,
  automotriz: oficios,
  "jardineria-exteriores": hogar,
  "cuidado-personas": salud,
  gastronomia: eventos,
  "moda-confeccion": diseno,
  "arte-artesanias": diseno,
  "recursos-humanos": consultoria,
  mascotas: salud,
  seguridad: tecnologia,
  "agricultura-campo": hogar,
};

// The three taxonomy branches without their own cover reuse the
// closest existing editorial scene (same rule as the other branches
// above) — never the dark hero fallback, which reads as a black
// rectangle on a card.
const BY_NAME: Record<string, string> = {
  Legal: legal,
  "Salud y psicología": salud,
  Diseño: diseno,
  Tecnología: tecnologia,
  "Hogar y construcción": hogar,
  "Oficios técnicos": oficios,
  "Finanzas y contabilidad": finanzas,
  Marketing: marketing,
  "Fotografía y video": fotografia,
  Educación: educacion,
  Eventos: eventos,
  Limpieza: limpieza,
  Transporte: transporte,
  Consultoría: consultoria,
  "Belleza y bienestar": belleza,
  Mascotas: salud,
  Seguridad: tecnologia,
  "Agricultura y campo": hogar,
  // Taxonomy expansion (2026-12-08): the new branches reuse the
  // closest existing editorial scene until they get their own
  // cover — never a portrait, always a workspace/setting.
  Ingeniería: hogar,
  "Bienes raíces": heroCity,
  "Idiomas y traducción": educacion,
  "Escritura y contenido": marketing,
  "Deportes y fitness": salud,
  "Música y entretenimiento": eventos,
  "Gaming y streaming": tecnologia,
  Automotriz: oficios,
  "Jardinería y exteriores": hogar,
  "Cuidado de personas": salud,
  Gastronomía: eventos,
  "Moda y confección": diseno,
  "Arte y artesanías": diseno,
  "Recursos humanos": consultoria,
};

// Live-editor image overrides: the super admin can replace any
// category cover from /ddadmin. cms.ts registers its resolver here
// (registration instead of an import, so this module never imports
// cms.ts back — cms.ts imports the defaults from this file).
let categoryOverride: ((slug: string) => string) | null = null;
export function setCategoryImageResolver(fn: ((slug: string) => string) | null) {
  categoryOverride = fn;
}

const NAME_TO_SLUG: Record<string, string> = {
  Legal: "legal",
  "Salud y psicología": "salud-psicologia",
  Diseño: "diseno",
  Tecnología: "tecnologia",
  "Hogar y construcción": "hogar-construccion",
  "Oficios técnicos": "oficios",
  "Finanzas y contabilidad": "finanzas",
  Marketing: "marketing",
  "Fotografía y video": "fotografia-video",
  Educación: "educacion",
  Eventos: "eventos",
  Limpieza: "limpieza",
  Transporte: "transporte",
  Consultoría: "consultoria",
  "Belleza y bienestar": "belleza",
  Ingeniería: "ingenieria",
  "Bienes raíces": "bienes-raices",
  Mascotas: "mascotas",
  "Deportes y fitness": "deportes-fitness",
  "Música y entretenimiento": "musica-entretenimiento",
  "Idiomas y traducción": "idiomas-traduccion",
  "Escritura y contenido": "escritura-contenido",
  Gastronomía: "gastronomia",
  "Cuidado de personas": "cuidado-personas",
  Automotriz: "automotriz",
  "Jardinería y exteriores": "jardineria-exteriores",
  Seguridad: "seguridad",
  "Moda y confección": "moda-confeccion",
  "Arte y artesanías": "arte-artesanias",
  "Recursos humanos": "recursos-humanos",
  "Agricultura y campo": "agricultura-campo",
  "Gaming y streaming": "gaming-streaming",
};

export function categoryImage(category: string, slug?: string): string {
  const cleanSlug = (slug ?? "").trim().toLowerCase();
  const s = cleanSlug || NAME_TO_SLUG[category] || NAME_TO_SLUG[category.trim()] || "";
  if (s && categoryOverride) {
    const url = categoryOverride(s);
    if (url) return url;
  }
  if (cleanSlug && BY_SLUG[cleanSlug]) return assetUrl(BY_SLUG[cleanSlug]!);
  // Category names arrive from the database exactly as stored, but a
  // profile created before a taxonomy rename (or with a stray space /
  // different case) must still resolve to its bright scene: match
  // case-insensitively on the trimmed name before falling back.
  const byName = BY_NAME[category] ?? byNameInsensitive(category);
  // FALLBACK IS NEVER THE DARK HERO (2026-12-09, ronda 2): hero.webp
  // is a near-black image (mean brightness ~60/255) that loads fine —
  // so no onError ever fires and no monogram ever appears — and reads
  // on a card as a solid black rectangle. Any name that matches
  // nothing resolves to a bright generic workspace scene instead, so
  // a card cover can never be black because of a lookup miss.
  return assetUrl(byName ?? consultoria);
}

// Case-insensitive BY_NAME lookup on the trimmed name.
function byNameInsensitive(category: string): string | undefined {
  const needle = category.trim().toLowerCase();
  if (!needle) return undefined;
  for (const [name, url] of Object.entries(BY_NAME)) {
    if (name.toLowerCase() === needle) return url;
  }
  return undefined;
}

// Bundled covers ship as document-relative URLs ("./assets/...").
// The app navigates with history routing, so on any non-root route
// (/explorar, /planes, ...) the browser would resolve those against
// the route — "/explorar/assets/..." — and the image 404s (the SPA
// rewrite answers with index.html). That is why the professional
// cards rendered as black rectangles on Explorar while the same
// images loaded fine on the home route: the <img> broke and the
// card's image area has no background of its own. Resolving against
// the bundle's own URL makes the cover absolute, so it loads on
// every route, in the Vercel deployment and in the artifact shell
// alike. CMS/blob overrides are already absolute and pass through
// untouched above.
//
// NOTE the base: the emitted values are relative to the build output
// ROOT (the app's base), while import.meta.url points at the JS
// bundle inside <base>/assets/. Resolving "./assets/x" against the
// bundle itself would double the segment (<base>/assets/assets/x),
// so paths with a directory resolve against the bundle's PARENT dir
// (the app base — correct at the domain root and under a subpath);
// a bare filename resolves against the bundle's own dir.
function assetUrl(rel: string): string {
  try {
    const clean = rel.replace(/^\.\//, "");
    const base = clean.includes("/") ? new URL("..", import.meta.url) : import.meta.url;
    return new URL(clean, base).href;
  } catch {
    return rel;
  }
}

export { heroCity, heroPros, shield3d, phone3d, kubi, kubiPoster, kyvaLogo };
