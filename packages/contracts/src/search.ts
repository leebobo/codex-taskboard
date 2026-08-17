import { z } from "zod";
import { lifecycleStateSchema, prioritySchema } from "./tasks.js";

export const searchInputSchema = z.object({
  query: z.string(),
  projectId: z.string().min(1).optional(),
  unread: z.boolean().optional(),
  blocked: z.boolean().optional(),
  lifecycleState: lifecycleStateSchema.optional(),
  archived: z.boolean().optional(),
  label: z.string().min(1).optional(),
  priority: prioritySchema.optional(),
  assignee: z.string().min(1).optional(),
  sessionState: z.string().min(1).optional(),
  dueBefore: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(200).default(50)
});
