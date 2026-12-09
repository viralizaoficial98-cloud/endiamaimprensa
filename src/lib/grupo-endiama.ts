import type { Partner } from "@/domain/entities";

/**
 * Catálogo institucional do Grupo ENDIAMA para a secção «Empresas Subsidiárias
 * e Participadas» da homepage.
 *
 * - Os logótipos são os ficheiros oficiais fornecidos pela ENDIAMA, apenas
 *   normalizados (margens transparentes, WebP/SVG) em public/images/subsidiarias/.
 * - `website` só é preenchido quando o endereço oficial está confirmado. Sem
 *   endereço confirmado o cartão mostra só o logótipo e o nome, sem ligação.
 * - A gestão corrente faz-se no painel (/admin/partners, tabela `partners`).
 *   Este catálogo serve de fonte inicial (backend/scripts/sync-grupo-endiama-partners.ts)
 *   e de reserva enquanto a tabela não tiver nenhuma entidade com logótipo.
 */

export interface GroupEntity {
  slug: string;
  name: string;
  logo: string;
  website?: string;
}

const DIR = "/images/subsidiarias";

/** Empresa-mãe — apresentada à parte, nunca como subsidiária de si própria. */
export const GRUPO_ENDIAMA_PARENT: GroupEntity = {
  slug: "endiama",
  name: "ENDIAMA E.P.",
  logo: `${DIR}/endiama.webp`,
  website: "https://www.endiama.co.ao/",
};

export const GRUPO_ENDIAMA_ENTITIES: readonly GroupEntity[] = [
  { slug: "endiama-mining", name: "ENDIAMA Mining", logo: `${DIR}/endiama-mining.webp` },
  { slug: "endiama-lapidacao", name: "ENDIAMA Lapidação", logo: `${DIR}/endiama-lapidacao.svg` },
  { slug: "enditrade", name: "ENDITRADE", logo: `${DIR}/enditrade.webp` },
  { slug: "alfa5", name: "ALFA 5, S.A.", logo: `${DIR}/alfa5.webp` },
  { slug: "clinica-sagrada-esperanca", name: "Clínica Sagrada Esperança", logo: `${DIR}/clinica-sagrada-esperanca.webp` },
  { slug: "hotel-diamante", name: "Hotel Diamante", logo: `${DIR}/hotel-diamante.webp` },
  {
    slug: "grupo-desportivo-sagrada-esperanca",
    name: "Grupo Desportivo Sagrada Esperança",
    logo: `${DIR}/grupo-desportivo-sagrada-esperanca.webp`,
  },
  { slug: "endiagro", name: "ENDIAGRO", logo: `${DIR}/endiagro.webp` },
  { slug: "refinaria-ouro-angola", name: "Refinaria de Ouro de Angola — ROA", logo: `${DIR}/refinaria-ouro-angola.svg` },
  { slug: "cefope", name: "CEFOPE", logo: `${DIR}/cefope.svg` },
  { slug: "geoangol", name: "GEOANGOL", logo: `${DIR}/geoangol.svg` },
];

export interface ShowcaseItem {
  id: string;
  name: string;
  logoUrl: string;
  /** Só URLs http(s) absolutos; null = cartão sem ligação. */
  website: string | null;
  isParent: boolean;
}

/** Aceita apenas http(s) absoluto — nunca javascript:, data:, "#" ou caminhos relativos. */
export function safeExternalUrl(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const PARENT_NAMES = new Set(["endiama", "endiama e.p.", "endiama ep", "endiama, e.p.", "empresa nacional de diamantes de angola"]);

function normalize(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isParentEntityName(name: string) {
  const n = normalize(name);
  return PARENT_NAMES.has(n) || n.startsWith("empresa nacional de diamantes de angola");
}

/** Logótipo institucional da própria ENDIAMA reaproveitado noutra entidade
 * (dados de demonstração antigos) — nunca deve representar outra empresa. */
function isParentLogo(logoUrl: string) {
  return /logotipo_endiama|\/subsidiarias\/endiama\.webp/i.test(logoUrl);
}

/**
 * Lista apresentada no carrossel: empresa-mãe primeiro, seguida das entidades
 * activas da tabela `partners` que têm logótipo próprio (registos sem logótipo,
 * ex. os antigos marcadores de iniciais, ou com o logótipo da ENDIAMA
 * reaproveitado, ficam fora da vitrine mas não são apagados).
 * Sem nenhuma entidade utilizável na base de dados, usa o catálogo oficial.
 */
export function buildGroupShowcase(partners: Partner[]): ShowcaseItem[] {
  const fromDb = [...partners]
    .sort((a, b) => a.order - b.order)
    .filter((p) => Boolean(p.logoUrl) && !isParentLogo(p.logoUrl) && !isParentEntityName(p.name))
    .map<ShowcaseItem>((p) => ({
      id: p.id,
      name: p.name,
      logoUrl: p.logoUrl,
      website: safeExternalUrl(p.url),
      isParent: false,
    }));

  const entities =
    fromDb.length > 0
      ? fromDb
      : GRUPO_ENDIAMA_ENTITIES.map<ShowcaseItem>((e) => ({
          id: e.slug,
          name: e.name,
          logoUrl: e.logo,
          website: safeExternalUrl(e.website),
          isParent: false,
        }));

  const parent: ShowcaseItem = {
    id: GRUPO_ENDIAMA_PARENT.slug,
    name: GRUPO_ENDIAMA_PARENT.name,
    logoUrl: GRUPO_ENDIAMA_PARENT.logo,
    website: safeExternalUrl(GRUPO_ENDIAMA_PARENT.website),
    isParent: true,
  };

  return [parent, ...entities];
}
