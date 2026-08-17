import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildVite } from "vite";
import { buildMcp } from "./build-mcp.js";
import { buildTaskboard } from "./build-taskboard.js";
import { validatePluginTree } from "./check-plugin-manifest.js";

export interface BuildPluginOptions {
  outputRoot?: string;
}

export async function buildPlugin(options: BuildPluginOptions = {}): Promise<void> {
  const outputRoot = resolve(options.outputRoot ?? process.cwd());
  await buildVite({
    configFile: resolve("apps", "taskboard-ui", "vite.config.ts"),
    build: { outDir: resolve(outputRoot, "dist", "ui") },
  });
  await buildTaskboard(resolve(outputRoot, "dist", "taskboard"));
  await buildMcp(resolve(outputRoot, "dist", "mcp"));
  const validation = validatePluginTree(process.cwd(), {
    requireProductionArtifacts: true,
    productionArtifactsRoot: outputRoot,
  });
  if (validation.errors.length > 0) {
    throw new Error(`Built plugin validation failed:\n${validation.errors.map((error) => `- ${error}`).join("\n")}`);
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) await buildPlugin();
