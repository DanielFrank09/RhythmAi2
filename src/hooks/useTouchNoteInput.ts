import { useCallback, useRef } from 'react';

/**
 * Maximum duration (ms) between pointerdown → pointerup for a placement to count.
 * Anything longer is treated as a drag/scroll and ignored.
 */
const TAP_THRESHOLD_MS = 200;

interface UseTouchNoteInputOptions {
  /** Called when a valid tap places a note. */
  onNotePlaced: (lane: number, time: number) => void;
  /** Returns the current audio playback time in seconds. */
  getCurrentTime: () => number;
}

interface PointerHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => void;
}

/**
 * Custom hook that converts pointer events on a lane `<div>` into
 * note-placement callbacks.  Works identically for mouse, touch, and pen.
 *
 * Multi-touch prevention: only the *first* pointer that touches a lane is
 * tracked.  Additional fingers are silently ignored until the first pointer
 * lifts.
 *
 * Drag rejection: `onNotePlaced` fires only when the pointer is released
 * within {@link TAP_THRESHOLD_MS} of the initial press.
 *
 * Usage:
 * ```tsx
 * const { getPointerHandlers } = useTouchNoteInput({ onNotePlaced, getCurrentTime });
 * // ...
 * {lanes.map((_, lane) => (
 *   <div key={lane} {...getPointerHandlers(lane)} />
 * ))}
 * ```
 */
export function useTouchNoteInput({ onNotePlaced, getCurrentTime }: UseTouchNoteInputOptions) {
  // Map of pointerId → { lane, timestamp } for in-flight presses.
  // Using a ref so we never trigger re-renders on transient touch state.
  const activePointers = useRef<Map<number, { lane: number; downTime: number }>>(new Map());

  // Track which lanes already have an active pointer (multi-touch guard).
  const activeLanes = useRef<Set<number>>(new Set());

  const handlePointerDown = useCallback(
    (lane: number, e: React.PointerEvent<HTMLDivElement>) => {
      // MOBILE: multi-touch prevention — only first pointer per lane counts
      if (activeLanes.current.has(lane)) return;

      // Capture the pointer so pointerup fires even if the finger drifts
      // outside the element.
      e.currentTarget.setPointerCapture(e.pointerId);

      activePointers.current.set(e.pointerId, { lane, downTime: performance.now() });
      activeLanes.current.add(lane);
    },
    [],
  );

  const handlePointerUp = useCallback(
    (_lane: number, e: React.PointerEvent<HTMLDivElement>) => {
      const entry = activePointers.current.get(e.pointerId);
      if (!entry) return;

      activePointers.current.delete(e.pointerId);
      activeLanes.current.delete(entry.lane);

      // MOBILE: only a short tap (< 200 ms) places a note; drag/scroll is ignored
      const elapsed = performance.now() - entry.downTime;
      if (elapsed > TAP_THRESHOLD_MS) return;

      // Fire the callback with the lane from *down* (not up – finger may drift)
      onNotePlaced(entry.lane, getCurrentTime());
    },
    [onNotePlaced, getCurrentTime],
  );

  const handlePointerCancel = useCallback(
    (_lane: number, e: React.PointerEvent<HTMLDivElement>) => {
      const entry = activePointers.current.get(e.pointerId);
      if (!entry) return;
      activePointers.current.delete(e.pointerId);
      activeLanes.current.delete(entry.lane);
      // Cancelled pointers (e.g. palm rejection, OS gesture) never place notes.
    },
    [],
  );

  /**
   * Returns the `onPointerDown / onPointerUp / onPointerCancel` props
   * to spread onto a lane `<div>`.  The `lane` number is baked into the
   * closures so the handler knows which lane was tapped.
   */
  const getPointerHandlers = useCallback(
    (lane: number): PointerHandlers => ({
      onPointerDown: (e) => handlePointerDown(lane, e),
      onPointerUp: (e) => handlePointerUp(lane, e),
      onPointerCancel: (e) => handlePointerCancel(lane, e),
    }),
    [handlePointerDown, handlePointerUp, handlePointerCancel],
  );

  return { getPointerHandlers } as const;
}
