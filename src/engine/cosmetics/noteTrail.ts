// ─────────────────────────────────────────────────────────────────────────────
// NoteTrailRenderer — Draws ghost trails behind falling notes
// ─────────────────────────────────────────────────────────────────────────────

import type { NoteTrailSkin } from './types';

// ── Position History (Circular Buffer) ───────────────────────────────────────

const HISTORY_SIZE = 8;

export interface NotePosition {
  x: number;
  y: number;
}

/**
 * Per-note circular buffer that stores the last N positions.
 * The renderer stores one of these per active note id.
 */
export class NotePositionHistory {
  private buffer: (NotePosition | null)[];
  private head = 0;
  private count = 0;

  constructor(private size = HISTORY_SIZE) {
    this.buffer = new Array(size).fill(null);
  }

  push(x: number, y: number): void {
    this.buffer[this.head] = { x, y };
    this.head = (this.head + 1) % this.size;
    if (this.count < this.size) this.count++;
  }

  /**
   * Returns positions oldest → newest.
   * Never returns more than `count` entries.
   */
  getAll(): NotePosition[] {
    const result: NotePosition[] = [];
    const start = (this.head - this.count + this.size) % this.size;
    for (let i = 0; i < this.count; i++) {
      const idx = (start + i) % this.size;
      const pos = this.buffer[idx];
      if (pos) result.push(pos);
    }
    return result;
  }

  clear(): void {
    this.buffer.fill(null);
    this.head = 0;
    this.count = 0;
  }
}

// ── Trail Skin Registry ──────────────────────────────────────────────────────

export const NOTE_TRAIL_REGISTRY: Record<string, NoteTrailSkin> = {
  trail_default: {
    style: 'none',
    color: '#ffffff',
    ghostCount: 0,
    opacityCurve: 'linear',
  },
  nt_default: {
    style: 'none',
    color: '#ffffff',
    ghostCount: 0,
    opacityCurve: 'linear',
  },
  trail_sparkle: {
    style: 'sparkle',
    color: '#ffffff',
    ghostCount: 6,
    opacityCurve: 'exponential',
  },
  trail_neon: {
    style: 'neon',
    color: '#00ffff',
    ghostCount: 8,
    opacityCurve: 'linear',
  },
  trail_fire: {
    style: 'fire',
    color: '#ff4400',
    ghostCount: 7,
    opacityCurve: 'exponential',
  },
  trail_ghost: {
    style: 'ghost',
    color: '#9966ff',
    ghostCount: 5,
    opacityCurve: 'linear',
  },
  trail_rainbow: {
    style: 'rainbow',
    color: '#ff0000',
    ghostCount: 8,
    opacityCurve: 'linear',
  },
};

export function getNoteTrailSkin(id: string): NoteTrailSkin {
  return NOTE_TRAIL_REGISTRY[id] ?? NOTE_TRAIL_REGISTRY['trail_default'];
}

// ── Trail Renderer ───────────────────────────────────────────────────────────

/**
 * Manages position history for all notes and draws trails.
 */
export class NoteTrailRenderer {
  /** noteId → circular buffer */
  private histories = new Map<number, NotePositionHistory>();

  /**
   * Record the current position of a note. Call once per frame per active note.
   */
  recordPosition(noteId: number, x: number, y: number): void {
    let hist = this.histories.get(noteId);
    if (!hist) {
      hist = new NotePositionHistory();
      this.histories.set(noteId, hist);
    }
    hist.push(x, y);
  }

  /**
   * Remove history for notes that are no longer active.
   * Call once per frame with the set of currently active note ids.
   */
  pruneInactive(activeIds: Set<number>): void {
    for (const id of this.histories.keys()) {
      if (!activeIds.has(id)) {
        this.histories.delete(id);
      }
    }
  }

  /**
   * Draw trail for a single note.
   *
   * @param ctx       Canvas context
   * @param noteId    Unique note id
   * @param noteW     Note width (px)
   * @param noteH     Note height (px)
   * @param laneColor Current lane color (used as base when skin color is dynamic)
   * @param skin      Resolved trail skin config
   * @param frame     Frame counter (for rainbow hue cycling)
   */
  drawTrail(
    ctx: CanvasRenderingContext2D,
    noteId: number,
    noteW: number,
    noteH: number,
    _laneColor: string,
    skin: NoteTrailSkin,
    frame: number,
  ): void {
    if (skin.style === 'none' || skin.ghostCount === 0) return;

    const hist = this.histories.get(noteId);
    if (!hist) return;

    const positions = hist.getAll();
    if (positions.length < 2) return;

    // Draw from oldest → newest (so newest is on top)
    const count = Math.min(positions.length, skin.ghostCount);
    const startIdx = positions.length - count;

    ctx.save();

    for (let i = startIdx; i < positions.length - 1; i++) {
      const pos = positions[i];
      const progress = (i - startIdx) / count; // 0 = oldest, ~1 = newest

      let alpha: number;
      if (skin.opacityCurve === 'exponential') {
        alpha = progress * progress * 0.5;
      } else {
        alpha = progress * 0.5;
      }

      ctx.globalAlpha = alpha;

      switch (skin.style) {
        case 'sparkle': {
          // Small white dots scattered around the note position
          const sparkleCount = 3;
          for (let s = 0; s < sparkleCount; s++) {
            const seed = (i * 7 + s * 13 + frame) & 0xFFFF;
            const offsetX = ((seed * 2654435761 >>> 0) % (noteW * 2)) - noteW;
            const offsetY = ((seed * 340573321 >>> 0) % (noteH * 2)) - noteH;
            const size = 1 + (seed % 3);
            ctx.fillStyle = skin.color;
            ctx.fillRect(pos.x + noteW / 2 + offsetX - size / 2, pos.y + offsetY - size / 2, size, size);
          }
          break;
        }

        case 'neon': {
          // Glowing softened rect at previous positions
          ctx.shadowColor = skin.color;
          ctx.shadowBlur = 12;
          ctx.fillStyle = skin.color;
          const shrink = (1 - progress) * noteW * 0.3;
          const nw = noteW - shrink;
          const nh = noteH * 0.6;
          ctx.fillRect(pos.x + shrink / 2, pos.y - nh / 2, nw, nh);
          ctx.shadowBlur = 0;
          break;
        }

        case 'fire': {
          // Orange/red rects that get smaller and more transparent
          const size = noteW * (0.3 + progress * 0.5);
          const fireH = noteH * 0.4;
          const r = 200 + Math.floor(55 * progress);
          const g = 40 + Math.floor(80 * progress);
          ctx.fillStyle = `rgb(${r}, ${g}, 0)`;
          ctx.fillRect(pos.x + (noteW - size) / 2, pos.y - fireH / 2, size, fireH);
          break;
        }

        case 'ghost': {
          // Fading copies of the note at previous positions
          const ghostAlpha = alpha * 0.6;
          ctx.globalAlpha = ghostAlpha;
          ctx.fillStyle = skin.color;
          ctx.fillRect(pos.x, pos.y - noteH / 2, noteW, noteH);
          break;
        }

        case 'rainbow': {
          // Cycle hue based on frame + position index
          const hue = ((frame * 2 + i * 30) % 360);
          ctx.fillStyle = `hsla(${hue}, 100%, 60%, ${alpha})`;
          ctx.fillRect(pos.x, pos.y - noteH * 0.4, noteW, noteH * 0.8);
          break;
        }
      }
    }

    ctx.restore();
  }

  /** Clear all history (e.g. on song restart). */
  reset(): void {
    this.histories.clear();
  }
}
