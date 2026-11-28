import {
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { LANES, type Lane } from "@/domain/board";

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * Drag and drop between the three lanes.
 *
 * Pointer and touch drags drop into the lane under the finger or pointer. Keyboard drags jump a
 * whole lane at a time (right/down for the next lane, left/up for the one before), and the lane
 * they point at is tracked here instead of being worked out from geometry: on a phone the lanes
 * are stacked and much taller than the screen, so positions alone aren't reliable.
 */
export function createLaneDnd() {
  let keyboardLane: Lane | null = null;

  const coordinateGetter: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
    const step = STEP[event.code];
    if (!step) return undefined;
    event.preventDefault();

    const { active, droppableRects, collisionRect } = context;
    const current = keyboardLane ?? (active?.data.current?.lane as Lane | undefined) ?? "backlog";
    const next = LANES[LANES.indexOf(current) + step];
    if (!next) return currentCoordinates;
    keyboardLane = next;

    // Move the dragged card towards the top of that lane, so it stays near the lane's title.
    const rect = droppableRects.get(next);
    if (!rect || !collisionRect) return currentCoordinates;
    return {
      x: rect.left + rect.width / 2 - collisionRect.width / 2,
      y: rect.top + Math.min(rect.height / 2, 120) - collisionRect.height / 2,
    };
  };

  const collisionDetection: CollisionDetection = (args) => {
    if (keyboardLane) {
      return args.droppableContainers.some((c) => c.id === keyboardLane)
        ? [{ id: keyboardLane }]
        : [];
    }
    const underPointer = pointerWithin(args);
    return underPointer.length > 0 ? underPointer : rectIntersection(args);
  };

  /**
   * Where a drop lands: the lane picked with the keyboard, else the lane under the pointer. A
   * quick key press can end a drag before dnd-kit has updated `over`, so the keyboard lane wins.
   */
  const dropLane = (over: { id: string | number } | null): Lane | null =>
    keyboardLane ?? (over?.id as Lane | undefined) ?? null;

  /** Call when a drag starts or ends. */
  const reset = () => {
    keyboardLane = null;
  };

  return { coordinateGetter, collisionDetection, dropLane, reset };
}
