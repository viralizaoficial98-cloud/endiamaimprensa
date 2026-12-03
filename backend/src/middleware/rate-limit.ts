import type { Request } from "express";
import rateLimit from "express-rate-limit";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * True only for a request the Next.js server makes itself (SSR, sitemaps)
 * straight to the API over loopback: the TCP peer is the local machine AND no
 * proxy header is present. Requests relayed by the cPanel gateway also arrive
 * over loopback but always carry X-Forwarded-For with the visitor's address,
 * so they keep being limited per visitor. Without this, every page render
 * would count against one shared "127.0.0.1" budget and the whole portal would
 * hit the limit under normal traffic.
 */
export function isDirectInternalRequest(req: Request): boolean {
  return LOOPBACK.has(req.socket.remoteAddress ?? "") && !req.headers["x-forwarded-for"];
}

export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 600,
  skip: isDirectInternalRequest,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Demasiados pedidos. Tente novamente mais tarde.", errors: ["rate_limited"] },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Demasiadas tentativas de autenticação. Tente novamente mais tarde.",
    errors: ["rate_limited"],
  },
});
