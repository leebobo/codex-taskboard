export type ViewRequestKind = "navigation" | "refresh" | "detail";

export interface ViewRequestTicket {
  readonly apiGeneration: number;
  readonly epoch: number;
  readonly kind: ViewRequestKind;
  readonly projectId: string | null;
  readonly taskId: string | null;
}

export type RefreshDecision =
  | { status: "queued" }
  | { status: "start"; ticket: ViewRequestTicket };

export type NavigationSettlement =
  | { status: "stale" }
  | { status: "commit" | "failed"; projectId: string | null; taskId: string | null; queuedRefresh: boolean }
  | {
      status: "protocol-error";
      expectedProjectId: string;
      actualProjectId: string | null;
      projectId: string | null;
      taskId: string | null;
      queuedRefresh: boolean;
    };

interface PendingNavigation {
  readonly ticket: ViewRequestTicket;
  readonly previousProjectId: string | null;
  taskId: string | null;
}

export class ViewRequestCoordinator {
  private apiGeneration = 0;
  private epoch = 0;
  private projectId: string | null;
  private taskId: string | null;
  private pendingNavigation: PendingNavigation | undefined;
  private queuedRefresh = false;

  constructor(projectId: string | null, taskId: string | null) {
    this.projectId = projectId;
    this.taskId = taskId;
  }

  replaceApi(projectId: string | null, taskId: string | null): void {
    this.apiGeneration += 1;
    this.advanceEpoch();
    this.projectId = projectId;
    this.taskId = taskId;
    this.pendingNavigation = undefined;
    this.queuedRefresh = false;
  }

  beginNavigation(projectId: string, taskId: string | null): ViewRequestTicket {
    const ticket = this.start("navigation", projectId, taskId);
    this.pendingNavigation = { ticket, previousProjectId: this.projectId, taskId };
    this.taskId = null;
    return ticket;
  }

  settleNavigation(
    ticket: ViewRequestTicket,
    outcome: { ok: true; projectId: string | null } | { ok: false },
  ): NavigationSettlement {
    const pending = this.pendingNavigation;
    if (!pending || pending.ticket !== ticket || !this.owns(ticket)) return { status: "stale" };

    this.pendingNavigation = undefined;
    const queuedRefresh = this.queuedRefresh;
    this.queuedRefresh = false;

    if (!outcome.ok) {
      const restored = this.restoreNavigationFailure(queuedRefresh, pending.previousProjectId);
      return { status: "failed", ...restored };
    }

    if (outcome.projectId !== ticket.projectId) {
      const restored = this.restoreNavigationFailure(queuedRefresh, pending.previousProjectId);
      return {
        status: "protocol-error",
        expectedProjectId: ticket.projectId!,
        actualProjectId: outcome.projectId,
        ...restored,
      };
    }

    this.projectId = ticket.projectId;
    this.taskId = pending.taskId;
    return { status: "commit", projectId: this.projectId, taskId: this.taskId, queuedRefresh };
  }

  requestRefresh(): RefreshDecision {
    if (this.pendingNavigation) {
      this.queuedRefresh = true;
      return { status: "queued" };
    }
    return { status: "start", ticket: this.start("refresh", this.projectId, this.taskId) };
  }

  beginDetail(taskId: string): ViewRequestTicket | null {
    if (this.pendingNavigation) return null;
    this.taskId = taskId;
    return this.start("detail", this.projectId, taskId);
  }

  clearDetail(): void {
    if (this.pendingNavigation) {
      this.pendingNavigation.taskId = null;
      return;
    }
    this.advanceEpoch();
    this.taskId = null;
  }

  invalidate(): void {
    this.advanceEpoch();
    this.pendingNavigation = undefined;
    this.queuedRefresh = false;
  }

  owns(ticket: ViewRequestTicket): boolean {
    return ticket.apiGeneration === this.apiGeneration && ticket.epoch === this.epoch;
  }

  private start(kind: ViewRequestKind, projectId: string | null, taskId: string | null): ViewRequestTicket {
    return {
      apiGeneration: this.apiGeneration,
      epoch: this.advanceEpoch(),
      kind,
      projectId,
      taskId,
    };
  }

  private advanceEpoch(): number {
    this.epoch += 1;
    return this.epoch;
  }

  private restoreNavigationFailure(
    queuedRefresh: boolean,
    previousProjectId: string | null,
  ): { projectId: string | null; taskId: string | null; queuedRefresh: boolean } {
    this.advanceEpoch();
    this.projectId = previousProjectId;
    this.taskId = null;
    return { projectId: this.projectId, taskId: this.taskId, queuedRefresh };
  }
}
