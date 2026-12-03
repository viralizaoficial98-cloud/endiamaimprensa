import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { isDirectInternalRequest } from "./rate-limit";

function req(remoteAddress: string | undefined, headers: Record<string, string> = {}): Request {
  return { socket: { remoteAddress }, headers } as unknown as Request;
}

describe("isDirectInternalRequest", () => {
  it("isenta pedidos do próprio servidor Next.js (loopback, sem proxy)", () => {
    expect(isDirectInternalRequest(req("127.0.0.1"))).toBe(true);
    expect(isDirectInternalRequest(req("::1"))).toBe(true);
    expect(isDirectInternalRequest(req("::ffff:127.0.0.1"))).toBe(true);
  });

  it("continua a limitar pedidos reencaminhados pelo gateway (X-Forwarded-For presente)", () => {
    expect(isDirectInternalRequest(req("127.0.0.1", { "x-forwarded-for": "197.149.1.10" }))).toBe(false);
  });

  it("continua a limitar pedidos externos", () => {
    expect(isDirectInternalRequest(req("197.149.1.10"))).toBe(false);
    expect(isDirectInternalRequest(req(undefined))).toBe(false);
  });
});
