// @vitest-environment jsdom
import {
  defaultKeyboardCoordinateGetter,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { describe, expect, it } from "vitest";
import {
  boardKeyboardCoordinates,
  boardKeyboardSensorOptions,
} from "../src/components/board-keyboard-coordinates.js";

type CoordinateArgs = Parameters<KeyboardCoordinateGetter>[1];

function rect(left: number, top = 40, width = 240, height = 500) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function args({
  activeColumn = "todo",
  overColumn = activeColumn,
  scrollLeft = 0,
}: {
  activeColumn?: string;
  overColumn?: string;
  scrollLeft?: number;
} = {}): CoordinateArgs {
  const columnIds = ["todo", "in-progress", "review"];
  const droppableRects = new Map(columnIds.map((id, index) => [id, rect(20 + index * 260 - scrollLeft)]));
  droppableRects.set("task-target:active", rect(28 - scrollLeft, 80, 224, 120));
  const droppableContainers = new Map<string, {
    id: string;
    disabled: boolean;
    data: { current: Record<string, unknown> };
  }>([
    ...columnIds.map((id): [string, {
      id: string;
      disabled: boolean;
      data: { current: Record<string, unknown> };
    }] => [id, {
      id,
      disabled: false,
      data: { current: { column: { id } } },
    }]),
    ["task-target:active", {
      id: "task-target:active",
      disabled: false,
      data: { current: { task: { id: "active", visualColumnId: activeColumn } } },
    }],
  ]);
  return {
    active: "active",
    currentCoordinates: { x: 28 - scrollLeft, y: 80 },
    context: {
      active: null,
      activeNode: null,
      activatorEvent: null,
      collisionRect: rect(28 - scrollLeft, 80, 224, 120),
      collisions: null,
      draggableNodes: new Map([["active", {
        data: { current: { task: { id: "active", visualColumnId: activeColumn } } },
      }]]),
      draggingNode: null,
      draggingNodeRect: null,
      droppableContainers,
      droppableRects,
      over: {
        id: overColumn === activeColumn ? "task-target:active" : overColumn,
        rect: droppableRects.get(overColumn)!,
        disabled: false,
        data: { current: overColumn === activeColumn
          ? { task: { id: "active", visualColumnId: activeColumn } }
          : { column: { id: overColumn } } },
      },
      scrollableAncestors: [],
      scrollAdjustedTranslate: null,
    },
  } as unknown as CoordinateArgs;
}

describe("boardKeyboardCoordinates", () => {
  it("uses immediate scrolling so the next semantic key observes updated column rects", () => {
    expect(boardKeyboardSensorOptions).toEqual({
      coordinateGetter: boardKeyboardCoordinates,
      scrollBehavior: "auto",
    });
  });

  it("moves right from a self task target to the adjacent column droppable", () => {
    const input = args();

    expect(boardKeyboardCoordinates(new KeyboardEvent("keydown", { code: "ArrowRight" }), input)).toEqual({
      x: 288,
      y: 80,
    });
  });

  it("moves left symmetrically from the current column droppable", () => {
    const input = args({ activeColumn: "in-progress", overColumn: "in-progress" });

    expect(boardKeyboardCoordinates(new KeyboardEvent("keydown", { code: "ArrowLeft" }), input)).toEqual({
      x: 28,
      y: 80,
    });
  });

  it("uses scroll-adjusted column rects instead of stale document positions", () => {
    const input = args({ scrollLeft: 180 });

    expect(boardKeyboardCoordinates(new KeyboardEvent("keydown", { code: "ArrowRight" }), input)).toEqual({
      x: 108,
      y: 80,
    });
  });

  it("delegates vertical and unrelated keys to the default getter", () => {
    const input = args();
    for (const code of ["ArrowDown", "KeyA"]) {
      const event = new KeyboardEvent("keydown", { code });
      expect(boardKeyboardCoordinates(event, input)).toEqual(defaultKeyboardCoordinateGetter(event, input));
    }
  });
});
