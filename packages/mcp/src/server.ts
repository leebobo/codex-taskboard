import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { TaskboardApplication, type OperationContext } from "../../application/src/index.js";
import { openDatabase } from "../../db/src/index.js";
import { DomainError } from "../../domain/src/index.js";
import { ensureDataDirectories, getDataPaths, showFileDialog } from "../../platform/src/index.js";
import { reportTaskboardSignalError, runTaskboardServerLifecycle } from "./lifecycle.js";
import { AUTOMATION_TOOL_DEFINITIONS, callAutomationTool } from "./tools.js";

export const TASKBOARD_UI_URI = "ui://codex-taskboard/board.html";

export interface CreateTaskboardMcpServerOptions {
  application: TaskboardApplication;
  uiHtml: string;
}

const toolDescriptions: Record<string, string> = {
  taskboard_bind_project: "Register a confirmed local Git repository or directory with Codex Taskboard.",
  taskboard_create_task: "Create a Taskboard task from the current Codex session after the user explicitly requests it.",
  taskboard_get_task_context: "Read authoritative task context from the local Taskboard database.",
  taskboard_start_task: "Start an existing task and acquire its writable worktree session when applicable.",
  taskboard_update_progress: "Report explicit Codex progress for a task without inferring conversation history.",
  taskboard_update_session: "Update the purpose and explicit state summary of this Codex session.",
  taskboard_add_comment: "Append an explicit Codex comment to a task.",
  taskboard_submit_review: "Submit all five review-evidence groups and move a task to review.",
  taskboard_request_attention: "Add an in-board unread reminder when input, permission, recovery, or refresh is required.",
  open_taskboard: "Open the full offline Codex Taskboard interface."
};

function toolResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
    structuredContent: value as Record<string, unknown>
  };
}

function errorResult(error: unknown) {
  const domain = error instanceof DomainError ? error : undefined;
  const value = {
    ok: false,
    error: {
      code: domain?.code ?? (error instanceof Error ? error.message : "INTERNAL_ERROR"),
      message: error instanceof Error ? error.message : "Unexpected Taskboard error.",
      details: domain?.details ?? {}
    }
  };
  return { ...toolResult(value), isError: true as const };
}

export function createTaskboardMcpServer(options: CreateTaskboardMcpServerOptions): McpServer {
  const server = new McpServer({ name: "codex-taskboard", version: "0.1.0" });
  const { tasks, board, backups, attachments } = options.application;
  const mcpAppContext: OperationContext = { actor: "user", source: "mcp" };

  registerAppResource(
    server,
    "Codex Taskboard",
    TASKBOARD_UI_URI,
    {
      title: "Codex Taskboard",
      description: "Offline board for local projects, tasks, reviews, and Codex sessions.",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } }
    },
    async () => ({
      contents: [{
        uri: TASKBOARD_UI_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: options.uiHtml,
        _meta: { ui: { prefersBorder: false } }
      }]
    })
  );

  for (const definition of AUTOMATION_TOOL_DEFINITIONS) {
    const config = {
      title: definition.title,
      description: toolDescriptions[definition.name],
      inputSchema: definition.schema,
      annotations: {
        readOnlyHint: definition.name === "taskboard_get_task_context" || definition.name === "open_taskboard",
        destructiveHint: false,
        idempotentHint: definition.name !== "taskboard_create_task" && definition.name !== "taskboard_add_comment",
        openWorldHint: false
      }
    };
    const handler = async (input: Record<string, unknown>) => {
      try {
        return toolResult(await callAutomationTool(options.application, definition.name, input));
      } catch (error) {
        return errorResult(error);
      }
    };
    if (definition.name === "open_taskboard") {
      registerAppTool(server, definition.name, {
        ...config,
        _meta: { ui: { resourceUri: TASKBOARD_UI_URI, visibility: ["model", "app"] } }
      }, handler);
    } else {
      server.registerTool(definition.name, config, handler);
    }
  }

  const readOnlyAppTools = new Set([
    "taskboard_ui_snapshot",
    "taskboard_ui_task_detail",
    "taskboard_ui_search",
    "taskboard_ui_recycle_bin",
    "taskboard_ui_prepare_purge",
    "taskboard_ui_prepare_empty_recycle_bin",
  ]);
  const destructiveAppTools = new Set(["taskboard_ui_confirm_purge"]);
  const appOnly = (name: string, title: string, schema: z.ZodType, operation: (input: any) => unknown) => {
    registerAppTool(server, name, {
      title,
      description: `${title} from the interactive Taskboard UI.`,
      inputSchema: schema,
      annotations: {
        readOnlyHint: readOnlyAppTools.has(name),
        destructiveHint: destructiveAppTools.has(name),
        openWorldHint: false,
      },
      _meta: { ui: { resourceUri: TASKBOARD_UI_URI, visibility: ["app"] } }
    }, async (input) => {
      try { return toolResult(await operation(input)); }
      catch (error) { return errorResult(error); }
    });
  };
  appOnly("taskboard_ui_snapshot", "Load Taskboard snapshot", z.object({ projectId: z.string().optional() }), (input) => board.snapshot(input.projectId));
  appOnly("taskboard_ui_task_detail", "Load task detail", z.object({ taskId: z.string().min(1) }), (input) => board.detail(input.taskId));
  appOnly("taskboard_ui_search", "Search Taskboard", z.object({ query: z.string().min(1) }), (input) => board.search(input.query));
  appOnly("taskboard_ui_recycle_bin", "Load recycle bin", z.object({}), () => board.recycleBin());
  appOnly("taskboard_ui_move_task", "Move task", z.object({ taskId: z.string(), targetColumnId: z.string(), expectedVersion: z.number().int().positive(), targetPosition: z.number().int().nonnegative().optional() }), (input) => board.moveTask(input, mcpAppContext));
  appOnly("taskboard_ui_move_tasks", "Move selected tasks", z.object({ tasks: z.array(z.object({ taskId: z.string(), expectedVersion: z.number().int().positive() })).min(1), targetColumnId: z.string() }), (input) => board.moveTasks(input, mcpAppContext));
  appOnly("taskboard_ui_accept_review", "Accept task review", z.object({ taskId: z.string(), expectedVersion: z.number().int().positive(), note: z.string().trim().min(1), confirmationToken: z.string() }), (input) => board.acceptReview(input, mcpAppContext));
  appOnly("taskboard_ui_reject_review", "Reject task review", z.object({ taskId: z.string(), expectedVersion: z.number().int().positive(), reason: z.string().trim().min(1) }), (input) => board.rejectReview(input, mcpAppContext));
  appOnly("taskboard_ui_duplicate_task", "Copy task or create subtask", z.object({ taskId: z.string(), mode: z.enum(["copy", "subtask"]), idempotencyKey: z.string().min(1) }), (input) => board.duplicateTask(input, mcpAppContext));
  appOnly("taskboard_ui_mark_read", "Mark reminders read", z.object({ taskIds: z.array(z.string()).min(1) }), (input) => board.markRead(input, mcpAppContext));
  appOnly("taskboard_ui_archive_tasks", "Set selected task archive state", z.object({ tasks: z.array(z.object({ taskId: z.string(), expectedVersion: z.number().int().positive() })).min(1), archived: z.boolean().optional() }), (input) => board.archiveTasks(input, mcpAppContext));
  appOnly("taskboard_ui_soft_delete", "Move task to recycle bin", z.object({ taskId: z.string(), expectedVersion: z.number().int().positive() }), (input) => board.softDelete(input, mcpAppContext));
  appOnly("taskboard_ui_restore_task", "Restore task from recycle bin", z.object({ taskId: z.string(), expectedVersion: z.number().int().positive() }), (input) => board.restoreTask(input, mcpAppContext));
  appOnly("taskboard_ui_prepare_purge", "Preview permanent task purge", z.object({ taskId: z.string() }), (input) => board.preparePurge(input));
  appOnly("taskboard_ui_prepare_empty_recycle_bin", "Preview empty recycle bin", z.object({}), () => board.prepareEmptyRecycleBin());
  appOnly("taskboard_ui_confirm_purge", "Confirm permanent task purge", z.object({ selectionId: z.string(), confirmationToken: z.string() }), (input) => board.confirmPurge(input, mcpAppContext));
  appOnly("taskboard_ui_export_backup", "Export verified ZIP backup", z.object({}), () => backups.exportBackup(mcpAppContext));
  appOnly("taskboard_ui_prepare_import", "Validate ZIP backup and prepare import", z.object({}), () => backups.prepareImport(mcpAppContext));
  appOnly("taskboard_ui_confirm_import", "Confirm incremental backup merge", z.object({ selectionId: z.string(), confirmationToken: z.string() }), (input) => backups.confirmImport(input, mcpAppContext));
  appOnly("taskboard_ui_add_attachment", "Attach a local file", z.object({ taskId: z.string().min(1) }), async (input) => { const result = await attachments.add(input.taskId, mcpAppContext); return "cancelled" in result ? result : board.detail(input.taskId); });
  appOnly("taskboard_ui_create_custom_column", "Create a custom board column", z.object({ projectId: z.string().min(1), name: z.string().trim().min(1), idempotencyKey: z.string().min(1) }), (input) => board.createCustomColumn(input, mcpAppContext));
  appOnly("taskboard_ui_update_column", "Update a board column", z.object({ columnId: z.string().min(1), expectedVersion: z.number().int().positive(), name: z.string().trim().min(1).optional(), hidden: z.boolean().optional(), wipLimit: z.number().int().positive().nullable().optional() }), (input) => board.updateColumn(input, mcpAppContext));
  appOnly("taskboard_ui_reorder_column", "Reorder a board column", z.object({ columnId: z.string().min(1), expectedVersion: z.number().int().positive(), targetPosition: z.number().int().nonnegative() }), (input) => board.reorderColumn(input, mcpAppContext));

  return server;
}

export async function runStdioTaskboardServer(): Promise<void> {
  const paths = getDataPaths(process.platform);
  await ensureDataDirectories(paths);
  await runTaskboardServerLifecycle({
    openDatabase: () => openDatabase({ databasePath: paths.database }),
    initialize: async (database) => {
      const moduleDir = dirname(fileURLToPath(import.meta.url));
      const uiPath = process.env.TASKBOARD_UI_PATH ?? resolve(moduleDir, "..", "ui", "index.html");
      const uiHtml = await readFile(uiPath, "utf8");
      const transport = new StdioServerTransport();
      const application = new TaskboardApplication({
        database,
        storagePath: paths.database,
        attachmentRoot: paths.attachments,
        chooseFile: (kind) => showFileDialog(process.platform, kind),
      });
      const server = createTaskboardMcpServer({ application, uiHtml });
      return {
        connect: () => server.connect(transport),
        close: () => server.close(),
      };
    },
    signals: {
      add: (signal, listener) => process.once(signal, listener),
      remove: (signal, listener) => process.off(signal, listener),
      onError: reportTaskboardSignalError,
    },
  });
}
