import { describe, expect, it } from "vitest";
import { partnerSchema } from "./partners.schema";

const base = { name: "ENDIAMA Mining", logo: "/images/subsidiarias/endiama-mining.webp" };

describe("partnerSchema — website institucional", () => {
  it("aceita https/http absoluto", () => {
    expect(partnerSchema.parse({ ...base, website: "https://www.endiama.co.ao/" }).website).toBe("https://www.endiama.co.ao/");
    expect(partnerSchema.safeParse({ ...base, website: "http://exemplo.ao" }).success).toBe(true);
  });

  it("rejeita esquemas perigosos e endereços incompletos", () => {
    for (const website of ["javascript:alert(1)", "data:text/html,x", "ftp://exemplo.ao", "www.exemplo.ao", "#"]) {
      expect(partnerSchema.safeParse({ ...base, website }).success, website).toBe(false);
    }
  });

  it("'' e null limpam o website (cartão sem ligação)", () => {
    expect(partnerSchema.parse({ ...base, website: "" }).website).toBeNull();
    expect(partnerSchema.parse({ ...base, website: null }).website).toBeNull();
    expect(partnerSchema.parse(base).website).toBeUndefined();
  });

  it("actualização parcial sem website não o altera", () => {
    expect(partnerSchema.partial().parse({ status: "INACTIVE" })).toEqual({ status: "INACTIVE" });
  });
});
