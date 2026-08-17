import { z } from "zod";
import { nonEmptyString } from "./common.js";

export const exportBackupInputSchema = z.object({
  destinationPath: nonEmptyString
});

export const validateBackupInputSchema = z.object({
  archivePath: nonEmptyString
});

export const importBackupInputSchema = validateBackupInputSchema.extend({
  confirmationToken: nonEmptyString
});
