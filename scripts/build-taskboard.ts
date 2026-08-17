import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

async function copyMigrations(outputDirectory: string): Promise<void> {
  const source = resolve("packages", "db", "src", "migrations");
  const destination = resolve(outputDirectory, "migrations");
  await mkdir(destination, { recursive: true });
  for (const file of await readdir(source)) {
    await cp(resolve(source, file), resolve(destination, file), { force: true });
  }
}

export async function buildTaskboard(outputDirectory = resolve("dist", "taskboard")): Promise<void> {
  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  await build({
    entryPoints: {
      server: resolve("packages", "local-app", "src", "main.ts"),
      cli: resolve("packages", "cli", "src", "main.ts"),
    },
    outdir: outputDirectory,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: false,
    legalComments: "none",
    logLevel: "info",
  });
  await copyMigrations(outputDirectory);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) await buildTaskboard();
