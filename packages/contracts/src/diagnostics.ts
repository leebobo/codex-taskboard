import { z } from "zod";

export const diagnosticsResultSchema = z.object({
  pluginVersion: z.string(),
  platform: z.enum(["win32", "darwin"]),
  storageRoot: z.string(),
  databaseHealthy: z.boolean(),
  gitAvailable: z.boolean(),
  networkListener: z.literal(false)
});
