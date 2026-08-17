import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { cliData, expect, openStandaloneRoot, test, type StandaloneFixture } from "./standalone-fixture.js";
import type { Locator, Page } from "@playwright/test";

interface CliTask {
  id: string;
  key: string;
  version: number;
}

async function bindCliProject(standalone: StandaloneFixture, path: string, displayName: string, key: string): Promise<void> {
  await mkdir(path, { recursive: true });
  const result = await standalone.cli([
    "project", "bind", "--project-path", path, "--display-name", displayName,
    "--session-id", `${key}-session`, "--cwd", path,
    "--idempotency-key", `${key}-bind`, "--json",
  ]);
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
}

async function createCliTask(standalone: StandaloneFixture, path: string, title: string, key: string): Promise<CliTask> {
  const result = await standalone.cli([
    "task", "create", "--session-id", `${key}-session`, "--cwd", path,
    "--title", title, "--description", `Lifecycle fixture for ${title}`,
    "--idempotency-key", `${key}-create`, "--json",
  ]);
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  return cliData<{ task: CliTask }>(result).task;
}

async function openProject(page: Parameters<typeof openStandaloneRoot>[0], standalone: StandaloneFixture, displayName: string): Promise<void> {
  await openStandaloneRoot(page, standalone);
  const openNavigation = page.getByRole("button", { name: "Open project navigation" });
  if (await openNavigation.isVisible()) await openNavigation.click();
  await page.getByRole("button", { name: displayName }).click();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();
}

async function openNavigationView(page: Page, name: string): Promise<void> {
  const target = page.getByRole("button", { name });
  if (!await target.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await target.click();
}

async function moveColumnUp(page: Page, name: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await Promise.all([
      page.waitForResponse((response) => response.url().includes("/reorder") && response.ok()),
      page.getByRole("button", { name: `上移列 ${name}` }).click(),
    ]);
  }
}

async function pointerDrag(page: Page, handle: Locator, target: Locator): Promise<void> {
  await handle.scrollIntoViewIfNeeded();
  const sourceBox = await handle.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error("Pointer drag endpoints are not visible.");
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + Math.min(80, targetBox.height / 2), { steps: 16 });
  await page.mouse.up();
}

async function startAndSubmitReview(
  standalone: StandaloneFixture,
  projectPath: string,
  task: CliTask,
  key: string,
): Promise<CliTask> {
  const started = await standalone.cli([
    "task", "start", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", `${key}-session`, "--cwd", projectPath,
    "--idempotency-key", `${key}-start`, "--json",
  ]);
  expect(started.exitCode, `${started.stdout}\n${started.stderr}`).toBe(0);
  const active = cliData<{ task: CliTask }>(started).task;
  const evidencePath = resolve(dirname(projectPath), `${key}-review.json`);
  await writeFile(evidencePath, JSON.stringify({
    completed: `Completed ${key}`,
    filesChanged: ["tests/e2e/task-lifecycle.spec.ts"],
    verification: [{ command: "npm run test:e2e", result: "passed" }],
    risks: ["No known risks"],
    acceptanceSteps: ["Review the standalone task"],
  }), "utf8");
  const review = await standalone.cli([
    "review", "submit", "--task-id", active.id, "--expected-version", String(active.version),
    "--session-id", `${key}-session`, "--cwd", projectPath, "--input", evidencePath,
    "--idempotency-key", `${key}-review`, "--json",
  ]);
  expect(review.exitCode, `${review.stdout}\n${review.stderr}`).toBe(0);
  return cliData<{ task: CliTask }>(review).task;
}

test("rejects review, then requires exact acceptance text", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "review-decisions-project");
  const displayName = "Review decisions project";
  await bindCliProject(standalone, projectPath, displayName, "decision");
  let task = await createCliTask(standalone, projectPath, "Review decisions task", "decision");
  task = await startAndSubmitReview(standalone, projectPath, task, "decision-first");
  await openProject(page, standalone, displayName);
  await page.getByRole("button", { name: "打开任务 Review decisions task" }).click();

  await page.getByRole("button", { name: "驳回" }).click();
  await page.getByLabel("驳回原因").fill("Needs a second review pass");
  await page.getByRole("button", { name: "确认驳回" }).click();
  await expect(page.locator('[data-column="in_progress"]')).toContainText("Review decisions task");

  task = await standalone.taskByTitle("Review decisions task");
  const evidencePath = resolve(dirname(projectPath), "decision-second-review.json");
  await writeFile(evidencePath, JSON.stringify({
    completed: "Addressed the rejection",
    filesChanged: ["tests/e2e/task-lifecycle.spec.ts"],
    verification: [{ command: "npm run test:e2e", result: "passed" }],
    risks: ["None known"],
    acceptanceSteps: ["Accept with the exact token"],
  }), "utf8");
  const review = await standalone.cli([
    "review", "submit", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "decision-session", "--cwd", projectPath, "--input", evidencePath,
    "--idempotency-key", "decision-second-review", "--json",
  ]);
  expect(review.exitCode, `${review.stdout}\n${review.stderr}`).toBe(0);
  await expect(page.getByRole("button", { name: "验收" })).toBeVisible();
  await page.getByRole("button", { name: "验收" }).click();
  await page.getByLabel("验收备注").fill("Reviewed in the standalone browser");
  const confirm = page.getByRole("button", { name: "确认验收" });
  await page.getByLabel("验收确认文本").fill(`ACCEPT ${task.key} wrong`);
  await expect(confirm).toBeDisabled();
  await page.getByLabel("验收确认文本").fill(`ACCEPT ${task.key}`);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.locator('[data-column="done"]')).toContainText("Review decisions task");
});

test("moves tasks by pointer and keyboard, then archives only after exact confirmation", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "movement-project");
  const displayName = "Movement project";
  await bindCliProject(standalone, projectPath, displayName, "movement");
  const pointerTask = await createCliTask(standalone, projectPath, "Pointer movement task", "pointer");
  const keyboardTask = await createCliTask(standalone, projectPath, "Keyboard movement task", "keyboard");
  await openProject(page, standalone, displayName);
  await openNavigationView(page, "设置与备份");
  await page.getByRole("textbox", { name: "新列名称" }).fill("Pointer lane");
  await page.getByRole("button", { name: "添加列" }).click();
  await page.getByRole("textbox", { name: "新列名称" }).fill("Keyboard lane");
  await page.getByRole("button", { name: "添加列" }).click();
  await moveColumnUp(page, "Pointer lane", 3);
  await moveColumnUp(page, "Keyboard lane", 3);
  await openNavigationView(page, "任务看板");

  const pointerCard = page.locator(`[data-task-id="${pointerTask.id}"]`);
  await pointerDrag(page, pointerCard.getByRole("button", { name: "移动任务" }), page.getByRole("region", { name: "Pointer lane" }));
  await expect(page.getByRole("region", { name: "Pointer lane" })).toContainText("Pointer movement task");
  await expect.poll(async () => (await standalone.taskByTitle("Pointer movement task")).visualColumnId).not.toContain(":todo");

  const keyboardCard = page.locator(`[data-task-id="${keyboardTask.id}"]`);
  const keyboardHandle = keyboardCard.getByRole("button", { name: "移动任务" });
  const keyboardLane = page.getByRole("region", { name: "Keyboard lane" });
  const labelledBy = await keyboardLane.getAttribute("aria-labelledby");
  const targetColumnId = labelledBy?.replace(/^column-/, "");
  if (!targetColumnId) throw new Error("Keyboard lane does not expose its column id.");
  await keyboardHandle.focus();
  await keyboardHandle.press("Space");
  await expect(keyboardHandle).toHaveAttribute("aria-pressed", "true");
  const targetAnnouncement = page.locator('[role="status"]')
    .filter({ hasText: `moved over droppable area ${targetColumnId}` });
  const maxKeyboardMoves = await page.locator(".board-column").count() * 2;
  let reachedTarget = false;
  for (let index = 0; index < maxKeyboardMoves && !reachedTarget; index += 1) {
    await keyboardHandle.press("ArrowRight");
    reachedTarget = await targetAnnouncement.waitFor({ state: "attached", timeout: 250 })
      .then(() => true, () => false);
  }
  expect(reachedTarget).toBe(true);
  await keyboardHandle.press("Space");
  await expect(keyboardLane).toContainText("Keyboard movement task");
  await expect.poll(async () => (await standalone.taskByTitle("Keyboard movement task")).visualColumnId).not.toContain(":todo");

  await page.getByRole("checkbox", { name: "选择任务 Pointer movement task" }).check();
  await page.getByRole("button", { name: "归档", exact: true }).click();
  const archive = page.getByRole("button", { name: "确认归档" });
  await page.getByLabel("确认文本").fill("ARCHIVE 2");
  await expect(archive).toBeDisabled();
  await page.getByLabel("确认文本").fill("ARCHIVE 1");
  await expect(archive).toBeEnabled();
  await archive.click();
  await expect(page.getByText("Pointer movement task")).toHaveCount(0);
});

test("creates, hides, and restores a custom column", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "column-settings-project");
  const displayName = "Column settings project";
  await bindCliProject(standalone, projectPath, displayName, "columns");
  await openProject(page, standalone, displayName);
  await openNavigationView(page, "设置与备份");
  await page.getByRole("textbox", { name: "新列名称" }).fill("Blocked by user");
  await page.getByRole("button", { name: "添加列" }).click();
  await expect(page.getByRole("textbox", { name: "列名称 Blocked by user" })).toBeVisible();
  await page.getByRole("button", { name: "隐藏列 Blocked by user" }).click();
  await expect(page.getByRole("button", { name: "显示列 Blocked by user" })).toBeVisible();
  await page.getByRole("button", { name: "显示列 Blocked by user" }).click();
  await expect(page.getByRole("button", { name: "隐藏列 Blocked by user" })).toBeVisible();
});
