import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { buildPlugin } from "./build-plugin.js";

type PackagePlatform = "win32" | "darwin";
const ROOT = "codex-taskboard";
const INCLUDE = [
  ".codex-plugin",
  ".mcp.json",
  "hooks",
  "skills",
  "dist/mcp",
  "dist/taskboard",
  "dist/ui",
  "docs/setup-windows.md",
  "docs/setup-macos.md",
  "docs/troubleshooting.md",
  "LICENSE",
  "README.md",
  "README.en.md",
  "package.json"
];

export interface PackagePluginOptions {
  skipBuild?: boolean;
  buildOutputRoot?: string;
  archiveOutputPath?: string;
}

export async function packagePlugin(platform: PackagePlatform, options: PackagePluginOptions = {}): Promise<string> {
  const pluginRoot = process.cwd();
  const buildOutputRoot = resolve(options.buildOutputRoot ?? pluginRoot);
  if (!options.skipBuild) await buildPlugin({ outputRoot: buildOutputRoot });
  const zip = new JSZip();
  for (const input of INCLUDE) {
    const sourceRoot = input.startsWith("dist/") ? buildOutputRoot : pluginRoot;
    await addPath(zip, resolve(sourceRoot, input), input);
  }
  zip.file(`${ROOT}/platform.json`, JSON.stringify({ platform, pluginVersion: "0.1.0", node: ">=22" }, null, 2), { date: new Date(0) });
  const output = options.archiveOutputPath
    ? resolve(options.archiveOutputPath)
    : resolve("artifacts", `codex-taskboard-${platform}-0.1.0.zip`);
  const outputDirectory = dirname(output);
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(output, await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } }));
  return output;
}

async function addPath(zip: JSZip, absolutePath: string, archivePath: string): Promise<void> {
  const stat = await import("node:fs/promises").then(({ stat }) => stat(absolutePath));
  if (stat.isDirectory()) {
    for (const child of await readdir(absolutePath)) {
      await addPath(zip, join(absolutePath, child), join(archivePath, child));
    }
    return;
  }
  zip.file(`${ROOT}/${archivePath.split(sep).join("/")}`, await readFile(absolutePath), { date: new Date(0) });
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  const platform = process.argv[2];
  if (platform !== "win32" && platform !== "darwin") throw new Error("Usage: package-plugin <win32|darwin>");
  process.stdout.write(`${basename(await packagePlugin(platform))}\n`);
}
