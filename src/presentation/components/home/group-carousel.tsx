"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { HiChevronLeft, HiChevronRight, HiOutlineArrowTopRightOnSquare, HiPause, HiPlay } from "react-icons/hi2";
import type { ShowcaseItem } from "@/lib/grupo-endiama";
import { cn } from "@/lib/utils";

const AUTOPLAY_MS = 4000;
/** Após navegação manual (setas, deslize, teclado) a rotação automática espera isto antes de retomar. */
const RESUME_AFTER_MS = 8000;

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function GroupCarousel({ items, label }: { items: ShowcaseItem[]; label: string }) {
  const trackRef = useRef<HTMLUListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  const [overflowing, setOverflowing] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [inView, setInView] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const cooldownUntil = useRef(0);

  const step = useCallback(() => {
    const track = trackRef.current;
    const first = track?.firstElementChild as HTMLElement | null;
    if (!track || !first) return 0;
    const gap = parseFloat(getComputedStyle(track).columnGap || "0") || 0;
    return first.getBoundingClientRect().width + gap;
  }, []);

  const scrollByCards = useCallback(
    (direction: 1 | -1) => {
      const track = trackRef.current;
      if (!track) return;
      const behavior: ScrollBehavior = reducedMotion ? "auto" : "smooth";
      const max = track.scrollWidth - track.clientWidth;
      const tolerance = 4;
      if (direction === 1 && track.scrollLeft >= max - tolerance) {
        track.scrollTo({ left: 0, behavior });
      } else if (direction === -1 && track.scrollLeft <= tolerance) {
        track.scrollTo({ left: max, behavior });
      } else {
        track.scrollBy({ left: direction * step(), behavior });
      }
    },
    [reducedMotion, step]
  );

  const markManual = useCallback(() => {
    cooldownUntil.current = Date.now() + RESUME_AFTER_MS;
  }, []);

  const go = useCallback(
    (direction: 1 | -1) => {
      markManual();
      scrollByCards(direction);
    },
    [markManual, scrollByCards]
  );

  // Sem excesso horizontal (ex.: ecrã muito largo) não há setas nem rotação.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const check = () => setOverflowing(track.scrollWidth - track.clientWidth > 4);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(track);
    return () => ro.disconnect();
  }, [items.length]);

  // Só roda quando a secção está visível no ecrã.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.35 });
    io.observe(root);
    return () => io.disconnect();
  }, []);

  const autoplay = overflowing && inView && !reducedMotion && !userPaused && !hovered && !focused;

  useEffect(() => {
    if (!autoplay) return;
    const id = window.setInterval(() => {
      if (document.hidden || Date.now() < cooldownUntil.current) return;
      scrollByCards(1);
    }, AUTOPLAY_MS);
    return () => window.clearInterval(id);
  }, [autoplay, scrollByCards]);

  const showAutoplayToggle = overflowing && !reducedMotion;

  return (
    <div
      ref={rootRef}
      role="region"
      aria-roledescription="carrossel"
      aria-label={label}
      className="relative"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          go(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      <ul
        ref={trackRef}
        // Deslize nativo (touch/trackpad) com snap; qualquer gesto adia a rotação automática.
        onTouchStart={markManual}
        onWheel={(e) => Math.abs(e.deltaX) > Math.abs(e.deltaY) && markManual()}
        className={cn(
          "scrollbar-hide -mx-1 flex snap-x snap-mandatory gap-4 sm:gap-5 overflow-x-auto overscroll-x-contain px-1 py-4",
          reducedMotion ? "scroll-auto" : "scroll-smooth"
        )}
      >
        {items.map((item, index) => (
          <li
            key={item.id}
            role="group"
            aria-roledescription="diapositivo"
            aria-label={`${index + 1} de ${items.length}: ${item.name}`}
            className="flex shrink-0 basis-full snap-start min-[360px]:basis-[calc((100%-1rem)/2)] sm:basis-[calc((100%-1.25rem)/2)] md:basis-[calc((100%-2.5rem)/3)] lg:basis-[calc((100%-5rem)/5)]"
          >
            <GroupCard item={item} />
          </li>
        ))}
      </ul>

      {overflowing ? (
        <>
          <ArrowButton direction={-1} variant="side" onClick={() => go(-1)} />
          <ArrowButton direction={1} variant="side" onClick={() => go(1)} />
        </>
      ) : null}

      {overflowing ? (
        // Em ecrãs pequenos as setas ficam por baixo, para não taparem os logótipos.
        <div className="mt-4 flex items-center justify-center gap-3">
          <ArrowButton direction={-1} variant="inline" onClick={() => go(-1)} />
          {showAutoplayToggle ? (
            <button
              type="button"
              onClick={() => setUserPaused((v) => !v)}
              aria-pressed={userPaused}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 dark:border-white/10 dark:bg-white/5 dark:text-neutral-300"
            >
              {userPaused ? <HiPlay className="size-3.5" aria-hidden /> : <HiPause className="size-3.5" aria-hidden />}
              {userPaused ? "Retomar rotação automática" : "Pausar rotação automática"}
            </button>
          ) : null}
          <ArrowButton direction={1} variant="inline" onClick={() => go(1)} />
        </div>
      ) : null}
    </div>
  );
}

function ArrowButton({ direction, variant, onClick }: { direction: 1 | -1; variant: "side" | "inline"; onClick: () => void }) {
  const Icon = direction === 1 ? HiChevronRight : HiChevronLeft;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={direction === 1 ? "Empresas seguintes" : "Empresas anteriores"}
      className={cn(
        "z-10 size-10 items-center justify-center rounded-full border border-neutral-200 bg-white/95 text-neutral-700 shadow-md backdrop-blur transition hover:border-brand-500 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
        variant === "side"
          ? cn("absolute top-[calc(50%-2rem)] hidden -translate-y-1/2 lg:flex", direction === 1 ? "-right-4 xl:-right-6" : "-left-4 xl:-left-6")
          : "flex lg:hidden"
      )}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  );
}

function GroupCard({ item }: { item: ShowcaseItem }) {
  const isSvg = item.logoUrl.toLowerCase().split("?")[0].endsWith(".svg");
  const body = (
    <>
      <div className="relative h-20 w-full min-[360px]:h-24 sm:h-28">
        <Image
          src={item.logoUrl}
          alt={`Logótipo ${item.name}`}
          fill
          // Larguras reais do cartão em cada ponto de quebra (5 / 3 / 2 / 1 por linha).
          sizes="(min-width: 1440px) 230px, (min-width: 1024px) 18vw, (min-width: 768px) 30vw, (min-width: 360px) 45vw, 90vw"
          unoptimized={isSvg}
          draggable={false}
          className="select-none object-contain transition-transform duration-300 ease-out motion-safe:group-hover/card:scale-[1.04]"
        />
      </div>
      <div className="mt-5 flex min-h-[2.75rem] flex-col items-center justify-start gap-1.5">
        <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-neutral-800 sm:text-sm">{item.name}</p>
        {item.isParent ? (
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-700 ring-1 ring-brand-600/15">
            Empresa-mãe
          </span>
        ) : null}
      </div>
    </>
  );

  const cardClass = cn(
    "group/card relative flex w-full flex-col items-center rounded-2xl border border-neutral-200/80 bg-white px-3 pb-4 pt-5 text-center sm:px-5 sm:pb-5 sm:pt-6",
    "transition-[transform,box-shadow,border-color] duration-300 ease-out",
    "hover:border-brand-500/35 hover:shadow-[0_18px_40px_-20px_rgba(16,64,40,0.35)] motion-safe:hover:-translate-y-1",
    item.isParent && "border-brand-600/25"
  );

  if (item.website) {
    return (
      <a
        href={item.website}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(cardClass, "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600")}
      >
        {body}
        <HiOutlineArrowTopRightOnSquare
          aria-hidden
          className="absolute right-3 top-3 size-4 text-neutral-300 transition-colors group-hover/card:text-brand-600"
        />
        <span className="sr-only"> — website oficial (abre numa nova aba)</span>
      </a>
    );
  }

  return <div className={cardClass}>{body}</div>;
}
