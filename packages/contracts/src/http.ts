import { z } from "zod";

import { errorResultSchema, expectedVersion, idempotencyKey, nonEmptyString, sessionContextSchema } from "./common.js";
import { createTaskCommandSchema, createTaskInputSchema, reviewEvidenceSchema, updateTaskInputSchema } from "./tasks.js";

export const apiSuccessSchema = z.object({ ok: z.literal(true), data: z.unknown() });
export const apiErrorSchema = errorResultSchema.extend({ correlationId: nonEmptyString.optional() });

export const invalidationSchema = z.object({
  scope: z.enum(["board", "task", "projects", "search", "recycle", "service"]),
  projectId: nonEmptyString.optional(),
  taskId: nonEmptyString.optional(),
  version: z.number().int().nonnegative(),
});

export type Invalidation = z.infer<typeof invalidationSchema>;

const emptyBodySchema = z.object({}).strict();
const taskVersionSchema = z.object({ expectedVersion }).strict();
const taskSelectionSchema = z.object({
  tasks: z.array(z.object({ taskId: nonEmptyString, expectedVersion }).strict()).min(1),
}).strict();

export const browserBindProjectSchema = z.object({
  displayName: nonEmptyString.optional(),
  idempotencyKey,
}).strict();

export const controlBindProjectSchema = sessionContextSchema.extend({
  projectPath: nonEmptyString,
  displayName: nonEmptyString.optional(),
  idempotencyKey,
}).strict();

export const browserCreateTaskSchema = createTaskCommandSchema.extend({
  projectId: nonEmptyString,
}).strict();

export const controlCreateTaskSchema = createTaskInputSchema.strict();
export const updateTaskRequestSchema = updateTaskInputSchema.omit({ taskId: true }).strict();
export const manualCreateTaskSchema = browserCreateTaskSchema;
export const manualUpdateTaskSchema = updateTaskRequestSchema;

export const moveTaskRequestSchema = z.object({
  targetColumnId: nonEmptyString,
  expectedVersion,
  targetPosition: z.number().int().nonnegative().optional(),
}).strict();

export const moveTasksRequestSchema = taskSelectionSchema.extend({ targetColumnId: nonEmptyString }).strict();
export const markReadRequestSchema = z.object({ taskIds: z.array(nonEmptyString).min(1) }).strict();
export const archiveTasksRequestSchema = taskSelectionSchema.extend({ archived: z.boolean().optional() }).strict();
export const duplicateTaskRequestSchema = z.object({
  mode: z.enum(["copy", "subtask"]),
  idempotencyKey,
}).strict();
export const softDeleteRequestSchema = taskVersionSchema;
export const restoreTaskRequestSchema = taskVersionSchema;
export const preparePurgeRequestSchema = emptyBodySchema;
export const prepareEmptyRecycleBinRequestSchema = emptyBodySchema;
export const confirmPurgeRequestSchema = z.object({
  selectionId: nonEmptyString,
  confirmationToken: nonEmptyString,
}).strict();

export const startTaskRequestSchema = sessionContextSchema.extend({
  expectedVersion,
  idempotencyKey,
  baseRef: nonEmptyString.optional(),
}).strict();
export const progressRequestSchema = sessionContextSchema.extend({
  expectedVersion,
  idempotencyKey,
  summary: nonEmptyString,
  state: z.enum(["active", "waiting_input", "waiting_permission", "failed", "complete", "unknown"]),
}).strict();
export const updateSessionRequestSchema = progressRequestSchema.extend({
  purpose: z.enum(["implementation", "review", "repair", "acceptance", "other"]),
}).strict();
export const addCommentRequestSchema = sessionContextSchema.extend({
  body: nonEmptyString,
  idempotencyKey,
}).strict();
export const attentionRequestSchema = sessionContextSchema.extend({
  expectedVersion,
  kind: z.enum(["input_required", "permission_required", "execution_failed", "stale"]),
  message: nonEmptyString,
  idempotencyKey,
}).strict();
export const submitReviewRequestSchema = sessionContextSchema.extend({
  expectedVersion,
  idempotencyKey,
  evidence: reviewEvidenceSchema,
}).strict();
export const acceptReviewRequestSchema = z.object({
  expectedVersion,
  note: nonEmptyString,
  confirmationToken: nonEmptyString,
}).strict();
export const rejectReviewRequestSchema = z.object({
  expectedVersion,
  reason: nonEmptyString,
}).strict();
export const addAttachmentRequestSchema = emptyBodySchema;
export const exportBackupRequestSchema = emptyBodySchema;
export const prepareImportRequestSchema = emptyBodySchema;
export const confirmImportRequestSchema = z.object({
  selectionId: nonEmptyString,
  confirmationToken: nonEmptyString,
}).strict();

export const createColumnRequestSchema = z.object({
  projectId: nonEmptyString,
  name: nonEmptyString,
  idempotencyKey,
}).strict();
export const updateColumnRequestSchema = z.object({
  expectedVersion,
  name: nonEmptyString.optional(),
  hidden: z.boolean().optional(),
  wipLimit: z.number().int().positive().nullable().optional(),
}).strict();
export const reorderColumnRequestSchema = z.object({
  expectedVersion,
  targetPosition: z.number().int().nonnegative(),
}).strict();

export const sessionBootstrapRequestSchema = emptyBodySchema;
export const sessionHeartbeatRequestSchema = emptyBodySchema;
export const stopServerRequestSchema = z.union([
  emptyBodySchema,
  z.object({
    controlCredential: nonEmptyString,
    instanceId: nonEmptyString,
  }).strict(),
]);
