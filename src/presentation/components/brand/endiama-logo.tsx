import Image from "next/image";
import { SITE_LOGO_PATH, SITE_LOGO_SIZE, SITE_SYMBOL_PATH } from "@/lib/site";
import { cn } from "@/lib/utils";

/**
 * The official ENDIAMA E.P. logo. Every place in the portal that shows the
 * institutional identity renders THIS component, so the logo lives in one file
 * (SITE_LOGO_PATH) and one set of rules:
 *  - never recoloured (no invert/brightness filters), never stretched or
 *    cropped: only the height is set, the width follows the real aspect ratio;
 *  - on dark or brand-coloured backgrounds it sits on a white plate
 *    (surface="dark"), so the institutional green keeps its contrast;
 *  - served through next/image, which sends a 2×/3× source to high-density
 *    screens (sizes = the CSS width of each size).
 */
const SIZES = {
  // Header: ~20 % larger than the previous 52/58 px logo.
  header: { className: "h-[62px] sm:h-[70px]", sizes: "(min-width: 640px) 155px, 137px" },
  menu: { className: "h-12", sizes: "106px" },
  footer: { className: "h-16", sizes: "141px" },
  sidebar: { className: "h-11", sizes: "97px" },
  auth: { className: "h-16", sizes: "141px" },
  page: { className: "h-14", sizes: "124px" },
  loading: { className: "h-12", sizes: "106px" },
} as const;

export type EndiamaLogoSize = keyof typeof SIZES;

interface EndiamaLogoProps {
  size?: EndiamaLogoSize;
  /** Background the logo is placed on. "dark" adds a white plate to keep contrast. */
  surface?: "light" | "dark";
  priority?: boolean;
  className?: string;
  alt?: string;
}

export function EndiamaLogo({
  size = "page",
  surface = "light",
  priority = false,
  className,
  alt = "ENDIAMA - Empresa Nacional de Diamantes de Angola, E.P.",
}: EndiamaLogoProps) {
  const { className: sizeClass, sizes } = SIZES[size];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center transition-[background-color,box-shadow,padding] duration-500",
        surface === "dark" && "rounded-xl bg-white px-3 py-2 shadow-sm",
        className
      )}
    >
      <Image
        src={SITE_LOGO_PATH}
        width={SITE_LOGO_SIZE.width}
        height={SITE_LOGO_SIZE.height}
        alt={alt}
        sizes={sizes}
        priority={priority}
        className={cn("block w-auto max-w-none select-none", sizeClass)}
        draggable={false}
      />
    </span>
  );
}

/** The institutional symbol (the "ED" oval) — for round avatars and other places too small for the full logo. */
export function EndiamaSymbol({ className, alt = "ENDIAMA" }: { className?: string; alt?: string }) {
  return (
    <Image
      src={SITE_SYMBOL_PATH}
      width={512}
      height={512}
      alt={alt}
      sizes="64px"
      className={cn("block h-full w-full object-contain", className)}
      draggable={false}
    />
  );
}
