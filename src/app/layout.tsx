import type { Metadata } from "next";
import { Sora } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { ThemeProvider } from "@/presentation/providers/theme-provider";
import { DEFAULT_OG_IMAGE, ORGANIZATION_NAME, SITE_LOCALE, SITE_NAME, SITE_URL } from "@/lib/site";
import { cn } from "@/lib/utils";
import "./globals.css";

/**
 * Sora (variable font, weights 100–800) is the portal's single typeface, for
 * body text and headings alike. next/font self-hosts it from the build output,
 * so visitors never contact Google, and its size-adjusted fallback avoids
 * layout shift while it loads. The "latin" subset covers every Portuguese
 * character. Both CSS variables are kept so existing classes (font-sans,
 * font-heading) keep working unchanged.
 */
const heading = Sora({
  variable: "--font-heading",
  subsets: ["latin"],
  display: "swap",
});

const body = Sora({
  variable: "--font-body",
  subsets: ["latin"],
  display: "swap",
});

const googleVerification = process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim();
const bingVerification = process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION?.trim();

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "ENDIAMA Notícias — Sala de Imprensa da ENDIAMA E.P.",
    template: `%s — ${SITE_NAME}`,
  },
  description:
    "Portal de notícias oficial da ENDIAMA E.P. — Empresa Nacional de Diamantes de Angola. Cobertura do sector mineiro, mercado diamantífero, sustentabilidade e responsabilidade social.",
  applicationName: SITE_NAME,
  keywords: [
    "ENDIAMA",
    "diamantes",
    "Angola",
    "mineração",
    "SODIAM",
    "sector mineiro angolano",
    "notícias",
  ],
  authors: [{ name: ORGANIZATION_NAME }],
  publisher: ORGANIZATION_NAME,
  openGraph: {
    type: "website",
    locale: SITE_LOCALE,
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "ENDIAMA Notícias — Sala de Imprensa da ENDIAMA E.P.",
    description:
      "Portal de notícias oficial da ENDIAMA E.P. — cobertura do sector mineiro e diamantífero angolano.",
    images: [{ url: DEFAULT_OG_IMAGE.url, width: DEFAULT_OG_IMAGE.width, height: DEFAULT_OG_IMAGE.height, alt: ORGANIZATION_NAME }],
  },
  twitter: {
    card: "summary",
    title: "ENDIAMA Notícias",
    description: "Portal de notícias oficial da ENDIAMA E.P.",
    images: [DEFAULT_OG_IMAGE.url],
  },
  // Favicon and app icons come from the file conventions in this folder
  // (favicon.ico, icon.png, apple-icon.png — the institutional symbol) and
  // from manifest.ts.
  // Search Console / Bing Webmaster ownership tags — emitted only when the
  // corresponding env var is set (see .env.example).
  verification: {
    ...(googleVerification ? { google: googleVerification } : {}),
    ...(bingVerification ? { other: { "msvalidate.01": bingVerification } } : {}),
  },
};

/**
 * Deliberately minimal: this is the ONE layout shared by every route (public
 * and admin alike), so it only renders what is truly global — the <html>/<body>
 * shell, fonts and theme. Public chrome (Header/Footer/...) lives in
 * app/(public)/layout.tsx and admin auth lives in app/admin/layout.tsx — never
 * here. A previous version branched on a request-header-derived pathname to
 * fake that split inside this single layout; that broke because Next.js reuses
 * a shared layout's already-rendered output across client-side navigations
 * instead of re-running it, so navigating from a public page to /admin/login
 * could keep the public branch mounted (and its now-missing AdminAuthProvider
 * would crash the login page into the nearest error boundary). Real route
 * segments — not a header check — are what make Next.js treat "public" and
 * "admin" as genuinely different branches to swap between.
 */
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();

  return (
    <html lang={locale === "en" ? "en" : "pt-AO"} suppressHydrationWarning className={cn("h-full", "antialiased", heading.variable, body.variable, "font-sans")}>
      <body className="min-h-full bg-background text-foreground">
        <NextIntlClientProvider>
          <ThemeProvider>{children}</ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
