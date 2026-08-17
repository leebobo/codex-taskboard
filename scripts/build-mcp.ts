import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

export async function buildMcp(outputDirectory = resolve("dist", "mcp")): Promise<void> {
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  await build({
    entryPoints: {
      server: resolve("packages", "mcp", "src", "main.ts"),
      diagnose: resolve("scripts", "diagnose.ts")
    },
    outdir: outputDirectory,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: false,
    legalComments: "none",
    logLevel: "info"
  });
  const migrationSource = resolve("packages", "db", "src", "migrations");
  const migrationDestination = resolve(outputDirectory, "migrations");
  await mkdir(migrationDestination, { recursive: true });
  for (const file of await readdir(migrationSource)) {
    await cp(resolve(migrationSource, file), resolve(migrationDestination, file), { force: true });
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) await buildMcp();
