import { vi } from "vitest";
import type { TaskboardApi } from "../src/api/types.js";
import { fixtureState } from "./fixtures.js";

export function createApiFixture(overrides: Partial<TaskboardApi> = {}): TaskboardApi {
  return {
    snapshot: vi.fn(async () => fixtureState()),
    detail: vi.fn(async (taskId: string) => ({ ...fixtureState().selectedTask!, taskId })),
    search: vi.fn(async () => []),
    recycleBin: vi.fn(async () => []),
    moveTask: vi.fn(async () => fixtureState()),
    moveTasks: vi.fn(async () => fixtureState()),
    acceptReview: vi.fn(async () => fixtureState()),
    rejectReview: vi.fn(async () => fixtureState()),
    duplicateTask: vi.fn(async () => fixtureState()),
    markRead: vi.fn(async () => fixtureState()),
    archiveTasks: vi.fn(async () => fixtureState()),
    exportBackup: vi.fn(async () => ({ cancelled: true as const })),
    prepareImport: vi.fn(async () => ({ cancelled: true as const })),
    confirmImport: vi.fn(async () => ({ added: 0, skipped: 0, conflictCopies: 0, remappedRelationships: 0, attachmentFailures: [] })),
    softDelete: vi.fn(async () => fixtureState()),
    restoreTask: vi.fn(async () => fixtureState()),
    preparePurge: vi.fn(async () => ({ selectionId: "purge-1", confirmationToken: "DELETE DEMO-1", impact: { summary: "Delete one task", paths: [], branches: [], worktrees: [], taskCount: 1, irreversible: true } })),
    prepareEmptyRecycleBin: vi.fn(async () => ({ selectionId: "purge-all", confirmationToken: "DELETE ALL 0", impact: { summary: "Delete all tasks", paths: [], branches: [], worktrees: [], taskCount: 0, irreversible: true } })),
    confirmPurge: vi.fn(async () => fixtureState()),
    addAttachment: vi.fn(async () => ({ cancelled: true as const })),
    createCustomColumn: vi.fn(async () => fixtureState()),
    updateColumn: vi.fn(async () => fixtureState()),
    reorderColumn: vi.fn(async () => fixtureState()),
    bindProject: vi.fn(async () => ({ cancelled: true as const })),
    createTask: vi.fn(async () => fixtureState()),
    updateTask: vi.fn(async () => fixtureState()),
    ...overrides,
  };
}
