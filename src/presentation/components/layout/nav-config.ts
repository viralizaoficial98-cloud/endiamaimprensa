import type { useTranslations } from "next-intl";

export interface NavLink {
  label: string;
  href: string;
}

/** A top-level menu entry: either a plain link or a group with sub-links. */
export interface NavItem extends NavLink {
  children?: NavLink[];
}

type Translate = ReturnType<typeof useTranslations>;

/** Main menu, in display order. "Início" is reached through the logo and the
 * category pages through the footer, article badges and the sitemaps — both
 * were removed from this menu only; their routes are untouched. Labels come
 * from the active-locale dictionary; hrefs stay untranslated since routes are
 * not locale-prefixed. */
export function getPrimaryNavItems(t: Translate): NavItem[] {
  return [
    { label: t("nav.news"), href: "/noticias" },
    { label: t("nav.interviews"), href: "/entrevistas" },
    { label: t("nav.events"), href: "/eventos" },
    { label: t("nav.documents"), href: "/documentos" },
    {
      label: t("nav.gallery"),
      href: "/galeria",
      children: [
        { label: t("nav.photos"), href: "/galeria" },
        { label: t("nav.videos"), href: "/videos" },
        { label: t("nav.audios"), href: "/audios" },
      ],
    },
    { label: t("nav.clipping"), href: "/clipping" },
    { label: t("nav.historicalArchive"), href: "/arquivo-historico" },
    { label: t("nav.contact"), href: "/contacto" },
  ];
}

/** True when `pathname` is `href` itself or one of its sub-pages. */
export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** A group is active when any of its sub-links is. */
export function isActiveItem(pathname: string, item: NavItem): boolean {
  return item.children ? item.children.some((child) => isActivePath(pathname, child.href)) : isActivePath(pathname, item.href);
}
