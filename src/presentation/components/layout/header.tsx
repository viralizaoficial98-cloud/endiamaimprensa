"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { HiBars3, HiChevronDown, HiOutlineMagnifyingGlass, HiOutlineShieldCheck, HiXMark } from "react-icons/hi2";
import type { SocialLink } from "@/domain/entities";
import { SITE_LOGO_PATH } from "@/lib/site";
import { cn } from "@/lib/utils";
import { SearchModal } from "@/presentation/components/search/search-modal";
import { SocialIcons } from "./social-icons";
import { getPrimaryNavItems, isActiveItem, isActivePath, type NavItem } from "./nav-config";
import { LanguageSwitcher } from "./language-switcher";
import { ThemeToggle } from "./theme-toggle";

export function Header({ socialLinks }: { socialLinks: SocialLink[] }) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const pathname = usePathname();
  const t = useTranslations();
  const locale = useLocale();
  const primaryNavItems = getPrimaryNavItems(t);
  const todayLabel = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "pt-AO", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Luanda",
  }).format(new Date());

  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 40);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const hasDarkHero = pathname === "/" || pathname.startsWith("/noticia/") || pathname.startsWith("/categoria/");
  const solid = scrolled || mobileOpen || !hasDarkHero;

  return (
    <>
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-50 transition-all duration-300",
          solid ? "glass shadow-sm" : "bg-transparent"
        )}
      >
        {/* Camada 1 — barra institucional */}
        <div
          className={cn(
            "hidden items-center justify-between px-5 py-1.5 text-[11px] backdrop-blur-sm transition-colors duration-300 sm:flex lg:px-12",
            solid ? "bg-surface-muted/60 text-foreground/50" : "bg-black/10 text-white/60"
          )}
        >
          <div className="flex items-center gap-4">
            <span className="font-medium uppercase tracking-[0.08em]">ENDIAMA E.P. | PORTAL DE NOTÍCIAS</span>
            <span className="hidden md:inline">{todayLabel}</span>
          </div>
          <div className="flex items-center gap-5">
            <SocialIcons links={socialLinks} tone={solid ? "light" : "dark"} />
            <Link
              href="/admin/login"
              className="group relative inline-flex items-center gap-1.5 py-1 transition-colors hover:text-brand-600 dark:hover:text-brand-400"
            >
              <HiOutlineShieldCheck className="size-3.5" />
              {t("nav.adminArea")}
              <span className="absolute -bottom-0.5 left-0 h-px w-0 bg-current transition-all duration-300 group-hover:w-full" />
            </Link>
          </div>
        </div>

        {/* Camada 2 — navegação principal */}
        <div className="mx-auto flex h-20 max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-12">
          {/* The logo is the way back to the home page (there is no "Início" menu item). */}
          <Link href="/" aria-current={pathname === "/" ? "page" : undefined} className="group relative flex shrink-0 items-center gap-3">
            <div className="relative h-[52px] w-[116px] sm:h-[58px] sm:w-[129px]">
              <Image
                src={SITE_LOGO_PATH}
                alt="ENDIAMA - Empresa Nacional de Diamantes de Angola"
                fill
                priority
                sizes="130px"
                className={cn("object-contain object-left transition-all duration-500", !solid && "brightness-0 invert")}
              />
            </div>
          </Link>

          <nav aria-label={t("nav.menu")} className="hidden items-center gap-5 xl:flex 2xl:gap-7">
            {primaryNavItems.map((item) =>
              item.children ? (
                <NavDropdown key={item.href} item={item} pathname={pathname} solid={solid} />
              ) : (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActivePath(pathname, item.href) ? "page" : undefined}
                  className={cn(navItemClass(solid, isActivePath(pathname, item.href)), "group")}
                >
                  {item.label}
                  <ActiveUnderline active={isActivePath(pathname, item.href)} />
                </Link>
              )
            )}
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              aria-label={t("search.ariaLabel")}
              onClick={() => setSearchOpen(true)}
              className={cn(
                "inline-flex size-9 items-center justify-center rounded-full border transition-colors",
                solid
                  ? "border-border-subtle text-foreground/70 hover:border-brand-500 hover:text-brand-600"
                  : "border-white/30 text-white hover:border-white hover:bg-white/10"
              )}
            >
              <HiOutlineMagnifyingGlass className="size-4" />
            </button>
            <div className={solid ? "" : "[&_button]:border-white/30 [&_button]:text-white [&_button:hover]:border-white"}>
              <ThemeToggle />
            </div>
            <LanguageSwitcher tone={solid ? "auto" : "light"} />
            <button
              type="button"
              aria-label={t("nav.openMenu")}
              onClick={() => setMobileOpen(true)}
              className={cn(
                "inline-flex size-9 items-center justify-center rounded-full border transition-colors xl:hidden",
                solid ? "border-border-subtle text-foreground/70" : "border-white/30 text-white"
              )}
            >
              <HiBars3 className="size-5" />
            </button>
          </div>
        </div>
      </header>

      <MobileMenu open={mobileOpen} onClose={() => setMobileOpen(false)} pathname={pathname} socialLinks={socialLinks} />
      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}

function MobileMenu({
  open,
  onClose,
  pathname,
  socialLinks,
}: {
  open: boolean;
  onClose: () => void;
  pathname: string;
  socialLinks: SocialLink[];
}) {
  const t = useTranslations();
  const primaryNavItems = getPrimaryNavItems(t);
  // Galeria starts expanded when the visitor is already on one of its pages.
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  useEffect(() => {
    if (open) setOpenGroup(primaryNavItems.find((item) => item.children && isActiveItem(pathname, item))?.href ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[60] bg-black/50"
          />
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-y-0 right-0 z-[70] flex w-[85%] max-w-sm flex-col overflow-y-auto bg-surface p-6 shadow-2xl"
          >
            <div className="mb-8 flex items-center justify-between">
              <span className="font-heading text-lg font-medium">{t("nav.menu")}</span>
              <div className="flex items-center gap-3">
                <LanguageSwitcher />
                <button
                  type="button"
                  aria-label={t("nav.closeMenu")}
                  onClick={onClose}
                  className="inline-flex size-9 items-center justify-center rounded-full border border-border-subtle"
                >
                  <HiXMark className="size-5" />
                </button>
              </div>
            </div>
            <nav aria-label={t("nav.menu")} className="flex flex-col gap-1">
              {primaryNavItems.map((item) => {
                if (!item.children) {
                  const active = isActivePath(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onClose}
                      aria-current={active ? "page" : undefined}
                      className={cn(mobileLinkClass, active && "bg-brand-600/5 text-brand-600 dark:text-brand-400")}
                    >
                      {item.label}
                    </Link>
                  );
                }
                const expanded = openGroup === item.href;
                const panelId = `mobile-nav-${item.href.replace(/\W/g, "")}`;
                return (
                  <div key={item.href}>
                    <button
                      type="button"
                      onClick={() => setOpenGroup(expanded ? null : item.href)}
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      className={cn(
                        mobileLinkClass,
                        "flex w-full items-center justify-between text-left",
                        isActiveItem(pathname, item) && "text-brand-600 dark:text-brand-400"
                      )}
                    >
                      {item.label}
                      <HiChevronDown aria-hidden className={cn("size-4 transition-transform duration-300", expanded && "rotate-180")} />
                    </button>
                    <AnimatePresence initial={false}>
                      {expanded ? (
                        <motion.ul
                          id={panelId}
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: "easeOut" }}
                          className="overflow-hidden pl-3"
                        >
                          {item.children.map((child) => {
                            const active = isActivePath(pathname, child.href);
                            return (
                              <li key={child.href} className="py-0.5">
                                <Link
                                  href={child.href}
                                  onClick={onClose}
                                  aria-current={active ? "page" : undefined}
                                  className={cn(
                                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium text-foreground/70 transition-colors hover:bg-brand-600/5 hover:text-brand-600",
                                    active && "bg-brand-600/5 text-brand-600 dark:text-brand-400"
                                  )}
                                >
                                  <span aria-hidden className={cn("size-1.5 rounded-full bg-current opacity-40", active && "opacity-100")} />
                                  {child.label}
                                </Link>
                              </li>
                            );
                          })}
                        </motion.ul>
                      ) : null}
                    </AnimatePresence>
                  </div>
                );
              })}
            </nav>
            <div className="mt-6 flex flex-col gap-4 border-t border-border-subtle pt-6">
              <div className="flex items-center justify-between">
                <SocialIcons links={socialLinks} tone="light" />
                <ThemeToggle />
              </div>
              <Link
                href="/admin/login"
                onClick={onClose}
                className="inline-flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-foreground/70 transition-colors hover:bg-brand-600/5 hover:text-brand-600"
              >
                <HiOutlineShieldCheck className="size-4" />
                {t("nav.adminArea")}
              </Link>
            </div>
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  );
}

const mobileLinkClass =
  "rounded-lg px-3 py-3 text-base font-medium text-foreground/80 transition-colors hover:bg-brand-600/5 hover:text-brand-600";

function navItemClass(solid: boolean, active: boolean) {
  return cn(
    "relative inline-flex items-center gap-1 whitespace-nowrap py-2 text-[15px] font-medium tracking-[-0.005em] transition-colors 2xl:text-base",
    solid
      ? cn("hover:text-brand-600 dark:hover:text-brand-400", active ? "text-brand-600 dark:text-brand-400" : "text-foreground/80")
      : cn("hover:text-white", active ? "text-white" : "text-white/90")
  );
}

function ActiveUnderline({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -bottom-0.5 left-0 h-px w-full origin-left scale-x-0 bg-current transition-transform duration-300 group-hover:scale-x-100",
        active && "scale-x-100"
      )}
    />
  );
}

/**
 * Disclosure-style submenu (WAI-ARIA navigation pattern): opens on mouse hover,
 * on click/tap and from the keyboard (Enter/Space/ArrowDown); closes on Escape,
 * outside click, focus leaving it, mouse leaving it and after a link is chosen.
 */
function NavDropdown({ item, pathname, solid }: { item: NavItem; pathname: string; solid: boolean }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const lastPointer = useRef<string | null>(null);
  const panelId = useId();
  const active = isActiveItem(pathname, item);
  const children = item.children ?? [];

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function focusLink(index: number) {
    const links = rootRef.current?.querySelectorAll<HTMLAnchorElement>("[data-submenu-link]");
    if (!links?.length) return;
    links[(index + links.length) % links.length].focus();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const links = Array.from(rootRef.current?.querySelectorAll<HTMLAnchorElement>("[data-submenu-link]") ?? []);
    const current = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (!open) {
      setOpen(true);
      requestAnimationFrame(() => focusLink(event.key === "ArrowDown" ? 0 : -1));
      return;
    }
    focusLink(current === -1 ? (event.key === "ArrowDown" ? 0 : -1) : current + (event.key === "ArrowDown" ? 1 : -1));
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onPointerEnter={(event) => event.pointerType === "mouse" && setOpen(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setOpen(false)}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={onKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onPointerDown={(event) => {
          lastPointer.current = event.pointerType;
        }}
        onClick={() => {
          // With a mouse the panel is already open from hovering: a click must
          // not toggle it shut. Touch and keyboard (Enter/Space) toggle.
          if (lastPointer.current === "mouse") setOpen(true);
          else setOpen((value) => !value);
          lastPointer.current = null;
        }}
        className={cn(navItemClass(solid, active), "group")}
      >
        {item.label}
        <HiChevronDown aria-hidden className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
        <ActiveUnderline active={active || open} />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            id={panelId}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            // pt-3 keeps the hover area continuous between the button and the panel.
            className="absolute left-1/2 top-full z-10 -translate-x-1/2 pt-3"
          >
            <ul className="glass min-w-[210px] rounded-2xl border border-border-subtle p-2 shadow-2xl">
              {children.map((child) => {
                const childActive = isActivePath(pathname, child.href);
                return (
                  <li key={child.href}>
                    <Link
                      data-submenu-link
                      href={child.href}
                      onClick={() => setOpen(false)}
                      aria-current={childActive ? "page" : undefined}
                      className={cn(
                        "group/sub flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[15px] font-medium text-foreground/80 outline-none transition-all duration-200 hover:bg-brand-600/5 hover:pl-4 hover:text-brand-600 focus-visible:bg-brand-600/5 focus-visible:text-brand-600 dark:hover:text-brand-400",
                        childActive && "bg-brand-600/10 text-brand-600 dark:text-brand-400"
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 rounded-full bg-current opacity-40 transition-opacity group-hover/sub:opacity-100",
                          childActive && "opacity-100"
                        )}
                      />
                      {child.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
