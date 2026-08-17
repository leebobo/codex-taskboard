import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type JsonObject = Record<string, unknown>;

export interface PluginValidationResult {
  errors: string[];
  platforms: string[];
  transport: "stdio" | "network" | "unknown";
  forbiddenFeatures: string[];
  hasAppCompatibilityManifest: boolean;
}

export interface PluginValidationOptions {
  requireProductionArtifacts?: boolean;
  productionArtifactsRoot?: string;
}

const FORBIDDEN_KEYS = ["cdp", "inject", "dom-injection", "page-injection"];

function readJson(path: string, errors: string[]): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      errors.push(`${path} must contain a JSON object`);
      return undefined;
    }
    return value as JsonObject;
  } catch (error) {
    errors.push(`${path} is missing or invalid: ${(error as Error).message}`);
    return undefined;
  }
}

function referencedPath(root: string, value: unknown): string | undefined {
  if (typeof value !== "string" || isAbsolute(value)) return undefined;
  return resolve(root, value);
}

export function validatePluginTree(
  inputRoot: string,
  options: PluginValidationOptions = {},
): PluginValidationResult {
  const root = resolve(inputRoot);
  const errors: string[] = [];
  const manifest = readJson(resolve(root, ".codex-plugin", "plugin.json"), errors);
  const packageJson = readJson(resolve(root, "package.json"), errors);
  const mcp = readJson(resolve(root, ".mcp.json"), errors);
  const hooks = readJson(resolve(root, "hooks", "hooks.json"), errors);
  const hasAppCompatibilityManifest = existsSync(resolve(root, ".app.json"));

  if (manifest?.name !== packageJson?.name) {
    errors.push("plugin.json name must match package.json name");
  }

  for (const field of ["skills", "mcpServers"] as const) {
    const path = referencedPath(root, manifest?.[field]);
    if (!path || !existsSync(path)) errors.push(`plugin.json ${field} path is missing`);
  }

  if (!existsSync(resolve(root, "skills", "manage-taskboard", "SKILL.md"))) {
    errors.push("manage-taskboard skill is missing");
  }
  if (!hooks || !existsSync(resolve(root, "hooks", "session-context.mjs"))) {
    errors.push("session context hook is missing");
  }
  if (hasAppCompatibilityManifest || manifest?.apps !== undefined) {
    errors.push("custom Taskboard UI must be an MCP Apps resource, not .app.json");
  }

  if (options.requireProductionArtifacts) {
    const productionArtifactsRoot = resolve(options.productionArtifactsRoot ?? root);
    for (const [path, label] of [
      [["dist", "taskboard", "server.js"], "standalone server"],
      [["dist", "taskboard", "cli.js"], "standalone CLI"],
      [["dist", "ui", "index.html"], "standalone UI"],
    ] as const) {
      if (!existsSync(resolve(productionArtifactsRoot, ...path))) errors.push(`${label} artifact is missing`);
    }
  }

  const platforms = Array.isArray(packageJson?.os)
    ? packageJson.os.filter((item): item is string => typeof item === "string")
    : [];
  if (platforms.join(",") !== "win32,darwin") {
    errors.push("supported platforms must be exactly win32 and darwin");
  }

  const serverMap = mcp?.mcpServers;
  if (serverMap && typeof serverMap === "object" && !Array.isArray(serverMap) &&
      Object.keys(serverMap as JsonObject).some((name) => name.includes("-"))) {
    errors.push("MCP server keys must use underscores so Codex exposes their tools reliably");
  }
  const servers = serverMap && typeof serverMap === "object" && !Array.isArray(serverMap)
    ? Object.values(serverMap as JsonObject)
    : [];
  const stdioServers = servers.filter((server) => {
    if (!server || typeof server !== "object" || Array.isArray(server)) return false;
    const entry = server as JsonObject;
    return entry.command === "node" && !entry.url;
  });
  const transport = servers.length > 0 && stdioServers.length === servers.length
    ? "stdio"
    : servers.length > 0
      ? "network"
      : "unknown";
  if (transport !== "stdio") errors.push("all bundled MCP servers must use stdio");

  const configurationText = JSON.stringify({ manifest, mcp, hooks }).toLowerCase();
  const forbiddenFeatures = FORBIDDEN_KEYS.filter((key) => configurationText.includes(key));
  if (forbiddenFeatures.length > 0) {
    errors.push(`forbidden integration features: ${forbiddenFeatures.join(", ")}`);
  }

  return { errors, platforms, transport, forbiddenFeatures, hasAppCompatibilityManifest };
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const result = validatePluginTree(process.cwd());
  if (result.errors.length > 0) {
    for (const error of result.errors) process.stderr.write(`- ${error}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write("Codex Taskboard plugin contract is valid.\n");
  }
}
