import type { MetadataRoute } from "next";
import { ORGANIZATION_LEGAL_NAME, SITE_NAME, SITE_SYMBOL_PATH } from "@/lib/site";

/** Web app manifest — app icons use the institutional symbol of the ENDIAMA logo. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SITE_NAME} — ${ORGANIZATION_LEGAL_NAME}`,
    short_name: "ENDIAMA",
    start_url: "/",
    display: "browser",
    background_color: "#ffffff",
    theme_color: "#16874c",
    icons: [
      { src: "/icon.png", sizes: "192x192", type: "image/png" },
      { src: SITE_SYMBOL_PATH, sizes: "512x512", type: "image/png" },
    ],
  };
}
