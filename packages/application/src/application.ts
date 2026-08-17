import type { DatabaseHandle } from "../../db/src/index.js";
import type { FileDialogKind } from "../../platform/src/index.js";
import { TaskboardAttachmentService } from "./attachment-service.js";
import { TaskboardBackupService } from "./backup-service.js";
import { TaskboardUiService } from "./board-service.js";
import { TaskboardDiagnosticsService } from "./diagnostics-service.js";
import { TaskboardService } from "./task-service.js";

export interface TaskboardApplicationOptions {
  database: DatabaseHandle;
  storagePath: string;
  attachmentRoot: string;
  chooseFile(kind: FileDialogKind): Promise<string | null>;
}

export class TaskboardApplication {
  readonly tasks: TaskboardService;
  readonly board: TaskboardUiService;
  readonly backups: TaskboardBackupService;
  readonly attachments: TaskboardAttachmentService;
  readonly diagnostics: TaskboardDiagnosticsService;

  constructor(options: TaskboardApplicationOptions) {
    this.tasks = new TaskboardService(options.database);
    this.board = new TaskboardUiService(options.database, {
      storagePath: options.storagePath,
      attachmentRoot: options.attachmentRoot,
    });
    this.backups = new TaskboardBackupService(options.database, options);
    this.attachments = new TaskboardAttachmentService(options.database, {
      attachmentRoot: options.attachmentRoot,
      chooseFile: () => options.chooseFile("open_file"),
    });
    this.diagnostics = new TaskboardDiagnosticsService(options.database);
  }
}
