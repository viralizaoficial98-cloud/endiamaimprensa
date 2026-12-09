import { z } from "zod";

/** Website institucional: só http(s) absoluto (nunca javascript:, data:, etc.).
 * "" ou null limpam o campo — a entidade passa a ser mostrada sem ligação. */
const websiteSchema = z
  .union([
    z
      .string()
      .trim()
      .url()
      .refine((v) => /^https?:\/\//i.test(v), "O website tem de começar por http:// ou https://"),
    z.literal(""),
    z.null(),
  ])
  .transform((v) => (v ? v : null));

export const partnerSchema = z.object({
  name: z.string().trim().min(2),
  logo: z.string().min(1),
  website: websiteSchema.optional(),
  description: z.string().optional(),
  order: z.number().int().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});
