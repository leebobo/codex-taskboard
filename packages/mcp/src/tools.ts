import { z } from "zod";

import {
  bindProjectInputSchema,
  bindProjectCommandSchema,
  createTaskInputSchema,
  createTaskCommandSchema,
  expectedVersion,
  idempotencyKey,
  nonEmptyString,
  reviewEvidenceSchema,
  sessionContextSchema
} from "../../contracts/src/index.js";
import type { OperationContext, TaskboardApplication } from "../../application/src/index.js";
import { DomainError } from "../../domain/src/index.js";

export const startTaskSchema = sessionContextSchema.extend({
  taskId: nonEmptyString,
  expectedVersion,
  idempotencyKey,
  baseRef: nonEmptyString.optional()
});

export const progressSchema = sessionContextSchema.extend({
  taskId: nonEmptyString,
  expectedVersion,
  idempotencyKey,
  summary: nonEmptyString,
  state: z.enum(["active", "waiting_input", "waiting_permission", "failed", "complete", "unknown"])
});

export const updateSessionSchema = progressSchema.extend({
  purpose: z.enum(["implementation", "review", "repair", "acceptance", "other"])
});

export const addCommentSchema = sessionContextSchema.extend({
  taskId: nonEmptyString,
  body: nonEmptyString,
  idempotencyKey
});

export const attentionSchema = sessionContextSchema.extend({
  taskId: nonEmptyString,
  expectedVersion,
  kind: z.enum(["input_required", "permission_required", "execution_failed", "stale"]),
  message: nonEmptyString,
  idempotencyKey
});

export const reviewSchema = sessionContextSchema.extend({
  taskId: nonEmptyString,
  expectedVersion,
  idempotencyKey,
  evidence: reviewEvidenceSchema
});

export const AUTOMATION_TOOL_DEFINITIONS = [
  { name: "taskboard_bind_project", title: "Bind Taskboard project", schema: bindProjectInputSchema },
  { name: "taskboard_create_task", title: "Create Taskboard task", schema: createTaskInputSchema },
  { name: "taskboard_get_task_context", title: "Read Taskboard task", schema: z.object({ taskId: nonEmptyString }) },
  { name: "taskboard_start_task", title: "Start Taskboard task", schema: startTaskSchema },
  { name: "taskboard_update_progress", title: "Update Taskboard progress", schema: progressSchema },
  { name: "taskboard_update_session", title: "Update Taskboard session", schema: updateSessionSchema },
  { name: "taskboard_add_comment", title: "Add Taskboard comment", schema: addCommentSchema },
  { name: "taskboard_submit_review", title: "Submit Taskboard review", schema: reviewSchema },
  { name: "taskboard_request_attention", title: "Request user attention", schema: attentionSchema },
  { name: "open_taskboard", title: "Open Codex Taskboard", schema: z.object({}) }
] as const;

const mcpContext = (input: { sessionId: string; cwd: string }): OperationContext => ({
  actor: "codex",
  source: "mcp",
  session: { sessionId: input.sessionId, cwd: input.cwd },
});

export async function callAutomationTool(
  application: TaskboardApplication,
  name: string,
  input: unknown
): Promise<any> {
  const service = application.tasks;
  try {
    switch (name) {
      case "taskboard_bind_project":
        { const parsed = bindProjectInputSchema.parse(input); return await service.bindProject(bindProjectCommandSchema.parse(parsed), mcpContext(parsed)); }
      case "taskboard_create_task":
        { const parsed = createTaskInputSchema.parse(input); return await service.createTask(createTaskCommandSchema.parse(parsed), mcpContext(parsed)); }
      case "taskboard_get_task_context": {
        const parsed = z.object({ taskId: nonEmptyString }).parse(input);
        const task = service.getTask(parsed.taskId);
        if (!task) throw new Error("TASK_NOT_FOUND");
        return { task };
      }
      case "taskboard_start_task":
        { const parsed = startTaskSchema.parse(input); return await service.startTask(parsed, mcpContext(parsed)); }
      case "taskboard_update_progress":
        { const parsed = progressSchema.parse(input); return await service.updateProgress(parsed, mcpContext(parsed)); }
      case "taskboard_update_session":
        { const parsed = updateSessionSchema.parse(input); return await service.updateSession(parsed, mcpContext(parsed)); }
      case "taskboard_add_comment":
        { const parsed = addCommentSchema.parse(input); return service.addComment(parsed, mcpContext(parsed)); }
      case "taskboard_submit_review":
        { const parsed = reviewSchema.parse(input); return await service.submitReview(parsed, mcpContext(parsed)); }
      case "taskboard_request_attention":
        { const parsed = attentionSchema.parse(input); return service.requestAttention(parsed, mcpContext(parsed)); }
      case "open_taskboard":
        return { projects: service.listProjects(), selectedProjectId: null };
      default:
        throw new Error("TOOL_NOT_FOUND");
    }
  } catch (error) {
    if (error instanceof z.ZodError && name === "taskboard_submit_review") {
      throw new DomainError(
        "REVIEW_EVIDENCE_INCOMPLETE",
        "All five review evidence groups are required.",
        { issues: error.issues }
      );
    }
    throw error;
  }
}
