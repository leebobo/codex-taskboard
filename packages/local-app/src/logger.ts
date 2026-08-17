import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface SafeLogRecord {
  level: "info" | "warn" | "error";
  code: string;
  correlationId?: string;
  adapter?: "browser" | "cli" | "mcp" | "system";
  message: string;
}

export interface SafeLoggerOptions {
  directory: string;
  maxBytes?: number;
  retainedFiles?: number;
}

const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_RETAINED_FILES = 5;

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export class SafeLogger {
  private readonly path: string;
  private readonly maxBytes: number;
  private readonly retainedFiles: number;
  private pending = Promise.resolve();

  constructor(private readonly options: SafeLoggerOptions) {
    this.path = join(options.directory, "taskboard.log");
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.retainedFiles = options.retainedFiles ?? DEFAULT_RETAINED_FILES;
  }

  write(record: SafeLogRecord & Record<string, unknown>): Promise<void> {
    const safe: SafeLogRecord = {
      level: record.level,
      code: record.code,
      ...(record.correlationId ? { correlationId: record.correlationId } : {}),
      ...(record.adapter ? { adapter: record.adapter } : {}),
      message: record.message.slice(0, 2_000),
    };
    const line = `${JSON.stringify(safe)}\n`;
    const operation = this.pending.then(() => this.append(line));
    this.pending = operation.catch(() => undefined);
    return operation;
  }

  private async append(line: string): Promise<void> {
    await mkdir(this.options.directory, { recursive: true });
    const currentSize = await stat(this.path).then((value) => value.size).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return 0;
      throw error;
    });
    if (currentSize > 0 && currentSize + Buffer.byteLength(line) > this.maxBytes) await this.rotate();
    await writeFile(this.path, line, { encoding: "utf8", flag: "a" });
  }

  private async rotate(): Promise<void> {
    const last = this.retainedFiles - 1;
    if (last < 1) {
      await writeFile(this.path, "", "utf8");
      return;
    }
    await rm(`${this.path}.${last}`, { force: true });
    for (let index = last - 1; index >= 1; index -= 1) {
      const source = `${this.path}.${index}`;
      if (await exists(source)) await rename(source, `${this.path}.${index + 1}`);
    }
    if (await exists(this.path)) await rename(this.path, `${this.path}.1`);
  }
}
