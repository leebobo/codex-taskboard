import { expect, it } from "vitest";

import { TaskboardApplication } from "../src/index.js";
import { openDatabase } from "../../db/src/index.js";

it("shares one database-backed application across adapters", () => {
  const database = openDatabase({ databasePath: ":memory:" });
  const app = new TaskboardApplication({
    database,
    storagePath: ":memory:",
    attachmentRoot: "D:/attachments",
    chooseFile: async () => null,
  });

  try {
    expect(app.board.snapshot().projects).toEqual([]);
    expect(app.tasks.listProjects()).toEqual([]);
    expect(app.diagnostics.snapshot()).toMatchObject({ databaseHealthy: true });
  } finally {
    database.close();
  }
});
