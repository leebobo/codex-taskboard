import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import axe from "axe-core";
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

async function createCliTask(standalone: StandaloneFixture, path: string, title: string, key: string): Promise<StandaloneTask> {
  const result = await standalone.cli([
    "task", "create", "--session-id", `${key}-session`, "--cwd", path,
    "--title", title, "--description", `Real standalone fixture for ${title}`,
    "--idempotency-key", `${key}-create`, "--json",
  ]);
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
  return cliData<{ task: StandaloneTask }>(result).task;
}

async function openProject(page: Page, standalone: StandaloneFixture, displayName: string): Promise<void> {
  await openStandaloneRoot(page, standalone);
  const project = page.getByRole("button", { name: displayName });
  if (!await project.isVisible()) await page.getByRole("button", { name: "Open project navigation" }).click();
  await project.click();
  const closeNavigation = page.getByRole("button", { name: "Close project navigation" });
  if (await closeNavigation.isVisible()) await closeNavigation.click();
}

test("has no serious accessibility violations or shell-level viewport overflow", async ({ page, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "accessibility-project");
  const displayName = "Accessibility E2E project";
  await bindCliProject(standalone, projectPath, displayName, "accessibility");
  await createCliTask(standalone, projectPath, "Accessible standalone task", "accessibility-task");
  await openProject(page, standalone, displayName);

  await page.addScriptTag({ content: axe.source });
  const results = await page.evaluate(async () => await (window as typeof window & { axe: typeof axe }).axe.run(document, {
    resultTypes: ["violations"],
  }));
  expect(results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical")).toEqual([]);

  await page.emulateMedia({ colorScheme: "dark" });
  const darkResults = await page.evaluate(async () => await (window as typeof window & { axe: typeof axe }).axe.run(document, {
    resultTypes: ["violations"],
  }));
  expect(darkResults.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical")).toEqual([]);

  const overflow = await page.evaluate(() => {
    const entries: Array<[string, Element | null]> = [
      ["html", document.documentElement],
      ["body", document.body],
      ["#root", document.querySelector("#root")],
      [".app-shell", document.querySelector(".app-shell")],
      ["main", document.querySelector("main")],
    ];
    return entries.flatMap(([name, element]) => {
      if (!(element instanceof HTMLElement)) return [`${name}:missing`];
      return element.scrollWidth > element.clientWidth + 1
        ? [`${name}:${element.scrollWidth}>${element.clientWidth}`]
        : [];
    });
  });
  expect(overflow).toEqual([]);
});

test("keeps the rendered snapshot offline and resumes real SSE updates", async ({ page, context, standalone }) => {
  const projectPath = resolve(dirname(standalone.projectPath), "offline-project");
  const displayName = "Offline recovery project";
  await bindCliProject(standalone, projectPath, displayName, "offline");
  const task = await createCliTask(standalone, projectPath, "Offline recovery task", "offline-task");
  await openProject(page, standalone, displayName);
  await page.getByRole("button", { name: `打开任务 ${task.title}` }).click();
  const detail = page.getByLabel("Task detail");
  await expect(detail.getByRole("heading", { name: task.title })).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByRole("alert").filter({ hasText: "Live updates disconnected" })).toBeVisible({ timeout: 10_000 });
  await expect(detail.getByRole("heading", { name: task.title })).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("Live updates disconnected")).toHaveCount(0, { timeout: 10_000 });
  const progress = await standalone.cli([
    "task", "progress", "--task-id", task.id, "--expected-version", String(task.version),
    "--session-id", "offline-task-session", "--cwd", projectPath,
    "--summary", "SSE resumed after browser connectivity returned", "--state", "active",
    "--idempotency-key", "offline-progress", "--json",
  ]);
  expect(progress.exitCode, `${progress.stdout}\n${progress.stderr}`).toBe(0);
  await expect(detail.getByText("SSE resumed after browser connectivity returned", { exact: true })).toBeVisible({ timeout: 10_000 });
});
