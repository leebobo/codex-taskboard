import { z } from "zod";

export const nonEmptyString = z.string().trim().min(1);
export const idempotencyKey = nonEmptyString.max(200);
export const expectedVersion = z.number().int().positive();
export const sessionContextSchema = z.object({
  sessionId: nonEmptyString,
  cwd: nonEmptyString
});

export const errorResultSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: nonEmptyString,
    message: nonEmptyString,
    details: z.record(z.unknown()).optional()
  })
});

export const mutationMetaSchema = z.object({
  version: expectedVersion,
  correlationId: nonEmptyString
});
