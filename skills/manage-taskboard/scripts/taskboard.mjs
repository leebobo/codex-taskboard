import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const cliPath = resolve(fileURLToPath(new URL("../../../dist/taskboard/cli.js", import.meta.url)));
const cliModule = await import(pathToFileURL(cliPath).href);
const implementation = cliModule.default ?? cliModule;
const runCli = cliModule.runCli ?? implementation.runCli;
const createDefaultCliDependencies = cliModule.createDefaultCliDependencies
  ?? implementation.createDefaultCliDependencies;

if (typeof runCli !== "function" || typeof createDefaultCliDependencies !== "function") {
  throw new Error("PACKAGED_CLI_INVALID");
}

const result = await runCli(process.argv.slice(2), createDefaultCliDependencies());
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.exitCode;
