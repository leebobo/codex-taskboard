import { z } from "zod";
import { expectedVersion, idempotencyKey, nonEmptyString, sessionContextSchema } from "./common.js";

export const prioritySchema = z.enum(["low", "medium", "high", "urgent"]);
export const lifecycleStateSchema = z.enum(["todo", "in_progress", "in_review", "done"]);
export const executionModeSchema = z.enum(["worktree", "existing_branch", "current_directory"]);

export const createTaskInputSchema = sessionContextSchema.extend({
  title: nonEmptyString,
  description: z.string(),
  acceptanceCriteria: z.array(nonEmptyString).default([]),
  priority: prioritySchema.default("medium"),
  labels: z.array(nonEmptyString).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  executionMode: executionModeSchema.optional(),
  parentTaskId: nonEmptyString.nullable().optional(),
  sourceTaskId: nonEmptyString.nullable().optional(),
  idempotencyKey
});

export const createTaskCommandSchema = createTaskInputSchema
  .omit({ sessionId: true, cwd: true })
  .extend({ projectId: nonEmptyString.optional() });

export const updateTaskInputSchema = z.object({
  taskId: nonEmptyString,
  expectedVersion,
  patch: z.object({
    title: nonEmptyString.optional(),
    description: z.string().optional(),
    acceptanceCriteria: z.array(nonEmptyString).optional(),
    priority: prioritySchema.optional(),
    labels: z.array(nonEmptyString).optional(),
    assignee: z.string().nullable().optional(),
    dueDate: z.string().datetime().nullable().optional(),
    lifecycleState: lifecycleStateSchema.optional(),
    visualColumnId: nonEmptyString.optional()
  }).strict()
});

export const reviewEvidenceSchema = z.object({
  completed: nonEmptyString,
  filesChanged: z.array(nonEmptyString).min(1),
  verification: z.array(z.object({ command: nonEmptyString, result: nonEmptyString })).min(1),
  risks: z.array(nonEmptyString).min(1),
  acceptanceSteps: z.array(nonEmptyString).min(1)
});

export type CreateTaskInput = z.infer<typeof createTaskInputSchema>;
export type CreateTaskCommand = z.infer<typeof createTaskCommandSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskInputSchema>;
