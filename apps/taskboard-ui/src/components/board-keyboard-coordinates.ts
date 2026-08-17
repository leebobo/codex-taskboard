import {
  defaultKeyboardCoordinateGetter,
  type KeyboardCoordinateGetter,
  type KeyboardSensorOptions,
} from "@dnd-kit/core";
import type { UniqueIdentifier } from "@dnd-kit/core";

function columnId(data: Record<string, unknown> | undefined): UniqueIdentifier | undefined {
  const column = data?.column as { id?: UniqueIdentifier } | undefined;
  if (column?.id !== undefined) return column.id;
  const task = data?.task as { visualColumnId?: UniqueIdentifier } | undefined;
  return task?.visualColumnId;
}

export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  if (event.code !== "ArrowLeft" && event.code !== "ArrowRight") {
    return defaultKeyboardCoordinateGetter(event, args);
  }

  const { active, context, currentCoordinates } = args;
  const currentColumnId = columnId(context.over?.data.current)
    ?? columnId(context.draggableNodes.get(active)?.data.current);
  const columns = [...context.droppableContainers.values()]
    .filter((container) => !container.disabled && columnId(container.data.current) === container.id)
    .map((container) => ({ container, rect: context.droppableRects.get(container.id) }))
    .filter((entry): entry is typeof entry & { rect: NonNullable<typeof entry.rect> } =>
      Boolean(entry.rect && entry.rect.width > 0 && entry.rect.height > 0))
    .sort((left, right) => left.rect.left + left.rect.width / 2 - (right.rect.left + right.rect.width / 2));

  const currentIndex = columns.findIndex(({ container }) => container.id === currentColumnId);
  if (currentIndex < 0) return defaultKeyboardCoordinateGetter(event, args);
  const offset = event.code === "ArrowRight" ? 1 : -1;
  const target = columns[currentIndex + offset];
  if (!target) return currentCoordinates;

  const activeWidth = context.collisionRect?.width ?? 0;
  return {
    x: target.rect.left + (target.rect.width - activeWidth) / 2,
    y: currentCoordinates.y,
  };
};

export const boardKeyboardSensorOptions: KeyboardSensorOptions = {
  coordinateGetter: boardKeyboardCoordinates,
  scrollBehavior: "auto",
};
