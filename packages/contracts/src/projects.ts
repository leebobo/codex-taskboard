import { z } from "zod";
import { idempotencyKey, nonEmptyString, sessionContextSchema } from "./common.js";

export const bindProjectInputSchema = sessionContextSchema.extend({
  projectPath: nonEmptyString,
  displayName: nonEmptyString.optional(),
  idempotencyKey
});

export const bindProjectCommandSchema = z.object({
  projectPath: nonEmptyString,
  displayName: nonEmptyString.optional(),
  idempotencyKey,
});

export type BindProjectInput = z.infer<typeof bindProjectInputSchema>;
export type BindProjectCommand = z.infer<typeof bindProjectCommandSchema>;
