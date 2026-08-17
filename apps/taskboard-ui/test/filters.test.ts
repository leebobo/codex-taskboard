import { describe, expect, it } from "vitest";

import { EMPTY_FILTERS, filterBoardTasks } from "../src/components/FilterBar.js";
import { fixtureState } from "./fixtures.js";

describe("board filters", () => {
  it("hides archived tasks by default and combines active filters", () => {
    const tasks = fixtureState().tasks;
    tasks[0] = { ...tasks[0]!, blockedBy: ["t9"], sessionStates: ["active"] };
    tasks[1] = { ...tasks[1]!, archived: true, sessionStates: ["waiting_permission"] };

    expect(filterBoardTasks(tasks, EMPTY_FILTERS).map((task) => task.id)).toEqual(["t1"]);
    expect(filterBoardTasks(tasks, { ...EMPTY_FILTERS, unreadOnly: true, blockedOnly: true, priority: "high", sessionState: "active" }).map((task) => task.id)).toEqual(["t1"]);
    expect(filterBoardTasks(tasks, { ...EMPTY_FILTERS, archivedOnly: true }).map((task) => task.id)).toEqual(["t2"]);
    expect(filterBoardTasks(tasks, { ...EMPTY_FILTERS, lifecycleState: "in_progress", columnId: "p1:in_progress" }).map((task) => task.id)).toEqual(["t1"]);
    expect(filterBoardTasks(tasks, { ...EMPTY_FILTERS, lifecycleState: "todo" })).toEqual([]);
  });

  it("never shows recycle-bin tasks on the regular or archived board", () => {
    const deleted = { ...fixtureState().tasks[0]!, archived: true, deletedAt: "2026-08-14T03:00:00.000Z" };

    expect(filterBoardTasks([deleted], EMPTY_FILTERS)).toEqual([]);
    expect(filterBoardTasks([deleted], { ...EMPTY_FILTERS, archivedOnly: true })).toEqual([]);
  });
});
