import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import JSZip from "jszip";
import type { Page } from "@playwright/test";
import {
  cliData,
  expect,
  openStandaloneRoot,
  test,
  type StandaloneFixture,
  type StandaloneTask,
} from "./standalone-fixture.js";

async function bindCliProject(standalone: StandaloneFixture, path: string, displayName: string, key: string): Promise<void> {
  await mkdir(path, { recursive: true });
  const result = await standalone.cli([
    "project", "bind", "--project-path", path, "--display-name", displayName,
    "--session-id", `${key}-session`, "--cwd", path,
    "--idempotency-key", `${key}-bind`, "--json",
  ]);
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
}

async function createCliTask(
  standalone: StandaloneFixture,
  path: string,
  title: string,
  description: string,
  key: string,
): Promise<StandaloneTask> {
  const result = await standalone.cli([
    "task", "create", "--session-id", `${key}-session`, "--cwd", path,
    "--title", title, "--description", description,
    "--idempotency-key", `${key}-create`, "--json",
  ]);
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  return cliData<{ task: StandaloneTask }>(result).task;
}

async function openNavigationView(page: Page, name: string): Promise<void> {
  const target = page.getByRole("button", { name });
  if (!await target.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await target.click();
}

async function openProject(page: Page, standalone: StandaloneFixture, displayName: string): Promise<void> {
  await openStandaloneRoot(page, standalone);
  const project = page.getByRole("button", { name: displayName });
  if (!await project.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await project.click();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();
}

async function moveTaskToRecycleBin(page: Page, task: StandaloneTask): Promise<void> {
  await page.getByRole("button", { name: `打开任务 ${task.title}` }).click();
  await page.getByRole("button", { name: "移至回收站" }).click();
  const confirm = page.getByRole("button", { name: "确认移至回收站" });
  await page.getByLabel("确认文本").fill(`RECYCLE ${task.key} wrong`);
  await expect(confirm).toBeDisabled();
  await page.getByLabel("确认文本").fill(`RECYCLE ${task.key}`);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText(task.title)).toHaveCount(0);
}

test("searches real projects and filters unread attention", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "search-project");
  const displayName = "Search E2E project";
  await bindCliProject(standalone, projectPath, displayName, "search");
  const unread = await createCliTask(standalone, projectPath, "Permission needle task", "Searchable permission workflow", "search-unread");
  await createCliTask(standalone, projectPath, "Permission needle reference", "Quiet permission documentation", "search-quiet");
  const attention = await standalone.cli([
    "attention", "request", "--task-id", unread.id, "--expected-version", String(unread.version),
    "--session-id", "search-unread-session", "--cwd", projectPath,
    "--kind", "permission_required", "--message", "Permission is required",
    "--idempotency-key", "search-attention", "--json",
  ]);
  expect(attention.exitCode, `${attention.stdout}\n${attention.stderr}`).toBe(0);

  await openStandaloneRoot(page, standalone);
  await openNavigationView(page, "全局搜索");
  await page.getByRole("searchbox", { name: "全局搜索" }).fill("permission");
  await expect(page.getByText(`${displayName} / Permission needle task`)).toBeVisible();
  await expect(page.getByText(`${displayName} / Permission needle reference`)).toBeVisible();
  await page.getByRole("checkbox", { name: "仅未读" }).check();
  await expect(page.getByText("显示 1 / 2 个结果")).toBeVisible();
  await expect(page.getByText("1 条未读")).toBeVisible();
  await expect(page.getByText(`${displayName} / Permission needle reference`)).toHaveCount(0);
});

test("restores a recycled task, then purges it only after exact confirmation", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "recycle-project");
  const displayName = "Recycle E2E project";
  await bindCliProject(standalone, projectPath, displayName, "recycle");
  const task = await createCliTask(standalone, projectPath, "Recycle lifecycle task", "Restore before permanent purge", "recycle-task");
  await openProject(page, standalone, displayName);

  await moveTaskToRecycleBin(page, task);
  await openNavigationView(page, "回收站");
  let row = page.locator(".recycle-row").filter({ hasText: task.title });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "恢复" }).click();
  await expect(row).toHaveCount(0);

  await openNavigationView(page, "任务看板");
  await expect(page.getByText(task.title)).toBeVisible();
  await moveTaskToRecycleBin(page, task);
  await openNavigationView(page, "回收站");
  row = page.locator(".recycle-row").filter({ hasText: task.title });
  await row.getByRole("button", { name: "永久删除" }).click();
  const purge = page.getByRole("button", { name: "确认永久删除" });
  await page.getByLabel("确认文本").fill(`DELETE ${task.key} wrong`);
  await expect(purge).toBeDisabled();
  await page.getByLabel("确认文本").fill(`DELETE ${task.key}`);
  await expect(purge).toBeEnabled();
  await purge.click();
  await expect(row).toHaveCount(0);
  await expect(standalone.taskByTitle(task.title)).rejects.toThrow(/not found/i);
});

test("exports, cancels, previews, and confirms a real backup import", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "backup-project");
  const displayName = "Backup E2E project";
  await bindCliProject(standalone, projectPath, displayName, "backup");
  await createCliTask(standalone, projectPath, "Backup archive task", "Round-trip through a real ZIP", "backup-task");
  await openProject(page, standalone, displayName);
  await openNavigationView(page, "设置与备份");
  await page.getByRole("button", { name: "导出备份", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "备份与恢复" });

  const backupPath = resolve(dirname(standalone.projectPath), "standalone-backup.zip");
  await standalone.chooseNextDirectory("");
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/v1/backups/export") && response.ok()),
    dialog.getByRole("button", { name: "导出备份" }).click(),
  ]);
  expect(await stat(backupPath).catch(() => null)).toBeNull();

  await standalone.chooseNextDirectory(backupPath);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/v1/backups/export") && response.ok()),
    dialog.getByRole("button", { name: "导出备份" }).click(),
  ]);
  await expect.poll(async () => (await stat(backupPath).catch(() => null))?.size ?? 0).toBeGreaterThan(0);
  const zip = await JSZip.loadAsync(await readFile(backupPath));
  expect(zip.file("manifest.json")).not.toBeNull();
  expect(zip.file("data/taskboard.json")).not.toBeNull();

  await standalone.chooseNextDirectory("");
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/v1/backups/import/prepare") && response.ok()),
    dialog.getByRole("button", { name: "导入备份" }).click(),
  ]);
  await expect(dialog.getByLabel("备份合并确认文本")).toHaveCount(0);

  await standalone.chooseNextDirectory(backupPath);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/v1/backups/import/prepare") && response.ok()),
    dialog.getByRole("button", { name: "导入备份" }).click(),
  ]);
  const confirmation = await dialog.getByText(/输入 MERGE \d{4}-\d{2}-\d{2} 确认合并/).textContent();
  const token = confirmation?.match(/MERGE \d{4}-\d{2}-\d{2}/)?.[0];
  if (!token) throw new Error("Backup preview did not expose its confirmation token.");
  const input = dialog.getByLabel("备份合并确认文本");
  const merge = dialog.getByRole("button", { name: "确认增量合并" });
  await input.fill(`${token} wrong`);
  await expect(merge).toBeDisabled();
  await input.fill(token);
  await expect(merge).toBeEnabled();
  await merge.click();
  await expect(dialog.getByRole("status").filter({ hasText: "导入完成" })).toBeVisible();
});
