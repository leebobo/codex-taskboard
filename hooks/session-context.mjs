import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

async function readStdin() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  return JSON.parse(input);
}

const payload = await readStdin();
const context = {
  sessionId: payload.session_id,
  cwd: payload.cwd
};

if (process.env.PLUGIN_DATA && context.sessionId && context.cwd) {
  const contextDirectory = join(process.env.PLUGIN_DATA, "session-context");
  await mkdir(contextDirectory, { recursive: true });
  await writeFile(
    join(contextDirectory, `${context.sessionId}.json`),
    `${JSON.stringify(context, null, 2)}\n`,
    "utf8"
  );
}

const additionalContext = context.sessionId && context.cwd
  ? [
      "Codex Taskboard session context:",
      `session_id=${context.sessionId}`,
      `cwd=${context.cwd}`,
      "Pass these exact public values to the Taskboard CLI when the user explicitly creates or updates a task. Do not create a task automatically."
    ].join("\n")
  : "Codex Taskboard could not determine the current session context. Ask the user to bind a project before creating a task.";

process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: "SessionStart",
    additionalContext
  },
  suppressOutput: true
}));
