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
};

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
  const s = slug || NAME_TO_SLUG[category] || "";
  if (s && categoryOverride) {
    const url = categoryOverride(s);
    if (url) return url;
  }
  if (slug && BY_SLUG[slug]) return BY_SLUG[slug]!;
  return BY_NAME[category] ?? heroPros;
}

export { heroCity, heroPros, shield3d, phone3d, kubi, kubiPoster, kyvaLogo };
