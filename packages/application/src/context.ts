export type OperationSource = "browser" | "cli" | "mcp";

export interface OperationContext {
  actor: "user" | "codex";
  source: OperationSource;
  session?: { sessionId: string; cwd: string };
}
