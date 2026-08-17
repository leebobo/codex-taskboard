import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { bindProjectFromBrowser, cliData, expect, openStandaloneRoot, test } from "./standalone-fixture.js";

test("binds a project, creates a browser task, and receives a CLI update", async ({ page, standalone }) => {
  await page.goto(standalone.bootstrapUrl);
  await expect(page.getByRole("button", { name: "New task" })).toBeVisible();
  await bindProjectFromBrowser(page, standalone, standalone.projectPath);
  await expect(page.getByRole("heading", { name: "git-project", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title").fill("Browser-created task");
  await page.getByLabel("Description").fill("Created through the standalone browser transport.");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await page.getByRole("button", { name: "打开任务 Browser-created task" }).click();

  const task = await standalone.taskByTitle("Browser-created task");
  expect(task.sessionIds).toEqual([]);
  const progress = await standalone.cli([
    "task", "progress",
    "--task-id", task.id,
    "--expected-version", String(task.version),
    "--session-id", "e2e-session",
    "--cwd", standalone.projectPath,
    "--summary", "Progress updated from CLI",
    "--state", "active",
    "--idempotency-key", "progress-1",
    "--json",
  ]);
  expect(progress.exitCode, progress.stderr).toBe(0);
  await expect(page.getByText("Progress updated from CLI", { exact: true })).toBeVisible();
});

test("cancels the native dialog, binds a non-Git project, and edits a browser task", async ({ page, standalone }) => {
  const directoryProject = resolve(dirname(standalone.projectPath), "directory-project");
  await openStandaloneRoot(page, standalone);
  const bindProject = page.getByRole("button", { name: "Bind project" });
  if (!await bindProject.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await standalone.chooseNextDirectory("");
  await bindProject.click();
  await expect(bindProject).toBeEnabled();

  await standalone.chooseNextDirectory(directoryProject);
  await bindProject.click();
  await expect(page.getByRole("heading", { name: "directory-project", exact: true })).toBeVisible();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();

  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Title").fill("Non-Git browser task");
  await page.getByLabel("Description").fill("Original description");
  await expect(page.getByLabel("Execution mode")).toHaveValue("current_directory");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await page.getByRole("button", { name: "打开任务 Non-Git browser task" }).click();
  await page.getByRole("button", { name: "Edit task" }).click();
  await page.getByLabel("Title").fill("Edited non-Git browser task");
  await page.getByLabel("Description").fill("Edited through the production HTTP transport");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByLabel("Task detail").getByRole("heading", { name: "Edited non-Git browser task" })).toBeVisible();
});

test("streams CLI create, session, comment, attention, and review updates", async ({ page, standalone }) => {
  const cliProject = resolve(dirname(standalone.projectPath), "cli-lifecycle-project");
  const reviewPath = resolve(dirname(standalone.projectPath), "cli-review-evidence.json");
  await mkdir(cliProject, { recursive: true });
  const bind = await standalone.cli([
    "project", "bind",
    "--project-path", cliProject,
    "--display-name", "CLI lifecycle project",
    "--session-id", "e2e-cli-session",
    "--cwd", cliProject,
    "--idempotency-key", "cli-bind-1",
    "--json",
  ]);
  expect(bind.exitCode, bind.stderr).toBe(0);
  const created = await standalone.cli([
    "task", "create",
    "--session-id", "e2e-cli-session",
    "--cwd", cliProject,
    "--title", "CLI lifecycle task",
    "--description", "Created from the packaged CLI",
    "--acceptance-criterion", "Visible in the standalone browser",
    "--idempotency-key", "cli-create-1",
    "--json",
  ]);
  expect(created.exitCode, created.stderr).toBe(0);
  let task = cliData<{ task: { id: string; version: number } }>(created).task;
  const started = await standalone.cli([
    "task", "start", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--idempotency-key", "cli-start-1", "--json",
  ]);
  expect(started.exitCode, `${started.stdout}\n${started.stderr}`).toBe(0);
  task = cliData<{ task: { id: string; version: number } }>(started).task;

  await openStandaloneRoot(page, standalone);
  const openNavigation = page.getByRole("button", { name: "Open project navigation" });
  if (await openNavigation.isVisible()) await openNavigation.click();
  await page.getByRole("button", { name: "CLI lifecycle project" }).click();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();
  await page.getByRole("button", { name: "打开任务 CLI lifecycle task" }).click();

  const progress = await standalone.cli([
    "task", "progress", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--summary", "CLI progress summary", "--state", "active",
    "--idempotency-key", "cli-progress-1", "--json",
  ]);
  expect(progress.exitCode, progress.stderr).toBe(0);
  const session = await standalone.cli([
    "session", "update", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--summary", "Waiting for review input", "--state", "waiting_input", "--purpose", "review",
    "--idempotency-key", "cli-session-1", "--json",
  ]);
  expect(session.exitCode, session.stderr).toBe(0);
  const comment = await standalone.cli([
    "task", "comment", "--task-id", task.id,
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--body", "CLI lifecycle comment", "--idempotency-key", "cli-comment-1", "--json",
  ]);
  expect(comment.exitCode, comment.stderr).toBe(0);
  const attention = await standalone.cli([
    "attention", "request", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--kind", "input_required", "--message", "CLI needs exact user input",
    "--idempotency-key", "cli-attention-1", "--json",
  ]);
  expect(attention.exitCode, attention.stderr).toBe(0);
  task = cliData<{ task: { id: string; version: number } }>(attention).task;
  await writeFile(reviewPath, JSON.stringify({
    completed: "Completed the CLI lifecycle",
    filesChanged: ["tests/e2e/standalone-mode.spec.ts"],
    verification: [{ command: "npm run test:e2e", result: "passed" }],
    risks: ["None known"],
    acceptanceSteps: ["Inspect the standalone task detail"],
  }), "utf8");
  const review = await standalone.cli([
    "review", "submit", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "e2e-cli-session", "--cwd", cliProject,
    "--input", reviewPath, "--idempotency-key", "cli-review-1", "--json",
  ]);
  expect(review.exitCode, review.stderr).toBe(0);

  const detail = page.getByLabel("Task detail");
  await expect(detail.getByText("Waiting for review input", { exact: true })).toBeVisible();
  await expect(detail.getByText("CLI lifecycle comment")).toBeVisible();
  await expect(detail.getByText("CLI needs exact user input")).toBeVisible();
  await expect(detail.getByText("Completed the CLI lifecycle", { exact: true })).toBeVisible();
  await expect(page.locator('[data-column="in_review"]')).toContainText("CLI lifecycle task");
});
