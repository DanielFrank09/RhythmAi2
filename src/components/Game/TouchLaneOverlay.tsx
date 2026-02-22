import { memo, useRef, useCallback } from 'react';
import type { GameEngine } from '../../engine/GameEngine';

/* ─────────────────────────────────────────────────────────────────────────────
   TouchLaneOverlay – On-screen tap zones for mobile gameplay
   ─────────────────────────────────────────────────────────────────────────────
   Renders 4 transparent tap zones (one per lane) across the bottom 20% of the
   screen.  Each zone maps `pointerdown`/`pointerup` to the GameEngine's
   `pressLane` / `releaseLane` API so the engine processes touch input
   identically to keyboard input.

   Multi-touch: the component tracks active pointer IDs per lane so two
   simultaneous touches on different lanes both register correctly.
   ─────────────────────────────────────────────────────────────────────────── */

interface TouchLaneOverlayProps {
  /** Ref to the active GameEngine instance. */
  engineRef: React.RefObject<GameEngine | null>;
  /** Key labels to show faintly in each zone. Default: D / F / J / K */
  labels?: readonly string[];
  /** Number of lanes (default 4) */
  laneCount?: number;
}

const DEFAULT_LABELS = ['D', 'F', 'J', 'K'] as const;

const LANE_COLORS = [
  'rgba(231, 76, 60, 0.12)',   // red
  'rgba(46, 204, 113, 0.12)',  // green
  'rgba(52, 152, 219, 0.12)',  // blue
  'rgba(241, 196, 15, 0.12)',  // yellow
];

const LANE_ACTIVE_COLORS = [
  'rgba(231, 76, 60, 0.38)',
  'rgba(46, 204, 113, 0.38)',
  'rgba(52, 152, 219, 0.38)',
  'rgba(241, 196, 15, 0.38)',
];

export const TouchLaneOverlay = memo<TouchLaneOverlayProps>(({
  engineRef,
  labels = DEFAULT_LABELS,
  laneCount = 4,
}) => {
  // Track which pointer IDs are pressed on which lane
  const activePtrs = useRef<Map<number, number>>(new Map()); // pointerId → lane
  // Track active state for visual feedback (lane → count of active pointers)
  const pressedRef = useRef<number[]>(new Array(laneCount).fill(0));
  // DOM refs for each lane button (to toggle active class imperatively for perf)
  const laneRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handlePointerDown = useCallback((lane: number, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // Capture the pointer so pointerup always fires on this element
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    activePtrs.current.set(e.pointerId, lane);
    pressedRef.current[lane]++;

    // Visual feedback
    const btn = laneRefs.current[lane];
    if (btn) btn.setAttribute('data-pressed', 'true');

    // Fire engine input
    engineRef.current?.pressLane(lane);
  }, [engineRef]);

  const handlePointerUp = useCallback((_lane: number, e: React.PointerEvent) => {
    e.preventDefault();

    const registeredLane = activePtrs.current.get(e.pointerId);
    if (registeredLane === undefined) return;
    activePtrs.current.delete(e.pointerId);

    pressedRef.current[registeredLane] = Math.max(0, pressedRef.current[registeredLane] - 1);

    // Only release if no other pointers on this lane
    if (pressedRef.current[registeredLane] === 0) {
      const btn = laneRefs.current[registeredLane];
      if (btn) btn.removeAttribute('data-pressed');
      engineRef.current?.releaseLane(registeredLane);
    }
  }, [engineRef]);

  const handlePointerCancel = handlePointerUp;

  return (
    <div
      className="touch-lane-overlay"
      // Prevent default touch actions (scrolling, zooming) on the entire overlay
      style={{ touchAction: 'none' }}
    >
      {Array.from({ length: laneCount }, (_, lane) => (
        <button
          key={lane}
          ref={(el) => { laneRefs.current[lane] = el; }}
          className="touch-lane-overlay__zone"
          style={{
            '--lane-bg': LANE_COLORS[lane % LANE_COLORS.length],
            '--lane-active-bg': LANE_ACTIVE_COLORS[lane % LANE_ACTIVE_COLORS.length],
          } as React.CSSProperties}
          onPointerDown={(e) => handlePointerDown(lane, e)}
          onPointerUp={(e) => handlePointerUp(lane, e)}
          onPointerCancel={(e) => handlePointerCancel(lane, e)}
          aria-label={`Lane ${labels[lane] ?? lane + 1}`}
          tabIndex={-1}
        >
          <span className="touch-lane-overlay__label">{labels[lane] ?? lane + 1}</span>
        </button>
      ))}
    </div>
  );
});

TouchLaneOverlay.displayName = 'TouchLaneOverlay';
