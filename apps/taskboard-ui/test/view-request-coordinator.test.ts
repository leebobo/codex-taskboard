import { describe, expect, it } from "vitest";

import { ViewRequestCoordinator } from "../src/app/view-request-coordinator.js";

describe("ViewRequestCoordinator", () => {
  it("coalesces refreshes behind navigation and refreshes the committed target", () => {
    const owner = new ViewRequestCoordinator("p1", null);
    const navigation = owner.beginNavigation("p2", null);
    expect(owner.requestRefresh()).toEqual({ status: "queued" });
    expect(owner.requestRefresh()).toEqual({ status: "queued" });
    expect(owner.settleNavigation(navigation, { ok: true, projectId: "p2" })).toEqual({
      status: "commit", projectId: "p2", taskId: null, queuedRefresh: true,
    });
    const refresh = owner.requestRefresh();
    expect(refresh.status).toBe("start");
    if (refresh.status === "start") {
      expect(refresh.ticket.projectId).toBe("p2");
      expect(refresh.ticket.taskId).toBeNull();
      expect(owner.owns(refresh.ticket)).toBe(true);
    }
  });

  it("restores the displayed project and queued refresh after navigation failure", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const navigation = owner.beginNavigation("p2", null);
    owner.requestRefresh();
    expect(owner.settleNavigation(navigation, { ok: false })).toEqual({
      status: "failed", projectId: "p1", taskId: null, queuedRefresh: true,
    });
    const refresh = owner.requestRefresh();
    expect(refresh.status === "start" && refresh.ticket.projectId).toBe("p1");
  });

  it("rejects a mismatched navigation snapshot as a protocol error", () => {
    const owner = new ViewRequestCoordinator("p1", null);
    const navigation = owner.beginNavigation("p2", null);
    expect(owner.settleNavigation(navigation, { ok: true, projectId: "p3" })).toEqual({
      status: "protocol-error",
      expectedProjectId: "p2",
      actualProjectId: "p3",
      projectId: "p1",
      taskId: null,
      queuedRefresh: false,
    });
  });

  it("invalidates refresh and detail tickets when view ownership changes", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const refresh = owner.requestRefresh();
    const detail = owner.beginDetail("t2");
    if (refresh.status === "start") expect(owner.owns(refresh.ticket)).toBe(false);
    expect(detail && owner.owns(detail)).toBe(true);
    owner.beginNavigation("p2", null);
    expect(detail && owner.owns(detail)).toBe(false);
  });

  it("refuses detail ownership while navigation is pending", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const navigation = owner.beginNavigation("p2", null);

    expect(owner.beginDetail("t1")).toBeNull();
    expect(owner.settleNavigation(navigation, { ok: true, projectId: "p2" })).toEqual({
      status: "commit", projectId: "p2", taskId: null, queuedRefresh: false,
    });
  });

  it("clears pending navigation detail without stranding navigation or its queued refresh", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const navigation = owner.beginNavigation("p2", "t2");
    expect(owner.requestRefresh()).toEqual({ status: "queued" });

    owner.clearDetail();

    expect(owner.owns(navigation)).toBe(true);
    expect(owner.settleNavigation(navigation, { ok: true, projectId: "p2" })).toEqual({
      status: "commit", projectId: "p2", taskId: null, queuedRefresh: true,
    });
    const refresh = owner.requestRefresh();
    expect(refresh.status === "start" && refresh.ticket.projectId).toBe("p2");
    expect(refresh.status === "start" && refresh.ticket.taskId).toBeNull();
    const detail = owner.beginDetail("t3");
    expect(detail && owner.owns(detail)).toBe(true);
  });

  it("invalidates every ticket when the API instance changes", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const detail = owner.beginDetail("t1");
    owner.replaceApi("p1", "t1");
    expect(detail && owner.owns(detail)).toBe(false);
  });

  it("invalidates every ticket during component cleanup", () => {
    const owner = new ViewRequestCoordinator("p1", "t1");
    const detail = owner.beginDetail("t1");
    owner.invalidate();
    expect(detail && owner.owns(detail)).toBe(false);
  });
});
