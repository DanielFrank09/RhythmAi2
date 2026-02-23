/**
 * demoBeatmap.ts
 *
 * SUPER-EASY beatmap for the 75-second 128 BPM demo track.
 * ~76 notes, all on strong beats (0, 2), generous spacing.
 * Notes start immediately at bar 0.
 *
 * BPM 128 -> beat = 0.46875 s, bar = 1.875 s, 40 bars = 75 s.
 *
 * Lane mapping:  0 = D (left)
 *                1 = F
 *                2 = J
 *                3 = K (right)
 */

import type { GeneratedBeatmap } from '../beatmap/BeatmapGenerator';

const B = 0.46875; // 60 / 128
function t(bar: number, beat: number): number {
  return +((bar * 4 + beat) * B).toFixed(4);
}

export const DEMO_BEATMAP: GeneratedBeatmap = {
  bpm: 128,
  duration: 75,
  difficulty: 'easy',
  laneCount: 4,

  // Constant easy speed
  speedMap: [
    { time: 0, multiplier: 0.70 },
  ],

  notes: [
    // ===== BARS 0-3: Intro - 1 note per bar (4 notes) =====
    { time: t(0, 0), lane: 0 },
    { time: t(1, 0), lane: 2 },
    { time: t(2, 0), lane: 0 },
    { time: t(3, 0), lane: 2 },

    // ===== BARS 4-7: Warm-up - 2 notes per bar (8 notes) =====
    { time: t(4, 0), lane: 0 },
    { time: t(4, 2), lane: 2 },
    { time: t(5, 0), lane: 2 },
    { time: t(5, 2), lane: 0 },
    { time: t(6, 0), lane: 0 },
    { time: t(6, 2), lane: 2 },
    { time: t(7, 0), lane: 2 },
    { time: t(7, 2), lane: 0 },

    // ===== BARS 8-11: All 4 lanes - 2 notes per bar (8 notes) =====
    { time: t(8, 0), lane: 1 },
    { time: t(8, 2), lane: 2 },
    { time: t(9, 0), lane: 0 },
    { time: t(9, 2), lane: 3 },
    { time: t(10, 0), lane: 1 },
    { time: t(10, 2), lane: 3 },
    { time: t(11, 0), lane: 2 },
    { time: t(11, 2), lane: 0 },

    // ===== BARS 12-15: Gentle build - 2 notes per bar (8 notes) =====
    { time: t(12, 0), lane: 0 },
    { time: t(12, 2), lane: 2 },
    { time: t(13, 0), lane: 1 },
    { time: t(13, 2), lane: 3 },
    { time: t(14, 0), lane: 3 },
    { time: t(14, 2), lane: 1 },
    { time: t(15, 0), lane: 2 },
    { time: t(15, 2), lane: 0 },

    // ===== BARS 16-19: Groove - 2 notes per bar (8 notes) =====
    { time: t(16, 0), lane: 0 },
    { time: t(16, 2), lane: 2 },
    { time: t(17, 0), lane: 1 },
    { time: t(17, 2), lane: 3 },
    { time: t(18, 0), lane: 0 },
    { time: t(18, 2), lane: 2 },
    { time: t(19, 0), lane: 3 },
    { time: t(19, 2), lane: 0 },

    // ===== BARS 20-23: Chorus - 2 notes per bar (8 notes) =====
    { time: t(20, 0), lane: 0 },
    { time: t(20, 2), lane: 2 },
    { time: t(21, 0), lane: 1 },
    { time: t(21, 2), lane: 3 },
    { time: t(22, 0), lane: 2 },
    { time: t(22, 2), lane: 0 },
    { time: t(23, 0), lane: 3 },
    { time: t(23, 2), lane: 1 },

    // ===== BARS 24-27: Variation - 2 notes per bar (8 notes) =====
    { time: t(24, 0), lane: 0 },
    { time: t(24, 2), lane: 1 },
    { time: t(25, 0), lane: 2 },
    { time: t(25, 2), lane: 3 },
    { time: t(26, 0), lane: 0 },
    { time: t(26, 2), lane: 2 },
    { time: t(27, 0), lane: 1 },
    { time: t(27, 2), lane: 3 },

    // ===== BARS 28-31: Cruise - 2 notes per bar (8 notes) =====
    { time: t(28, 0), lane: 2 },
    { time: t(28, 2), lane: 0 },
    { time: t(29, 0), lane: 3 },
    { time: t(29, 2), lane: 1 },
    { time: t(30, 0), lane: 0 },
    { time: t(30, 2), lane: 2 },
    { time: t(31, 0), lane: 1 },
    { time: t(31, 2), lane: 0 },

    // ===== BARS 32-35: Wind-down - 2 notes per bar (8 notes) =====
    { time: t(32, 0), lane: 0 },
    { time: t(32, 2), lane: 2 },
    { time: t(33, 0), lane: 2 },
    { time: t(33, 2), lane: 0 },
    { time: t(34, 0), lane: 1 },
    { time: t(34, 2), lane: 3 },
    { time: t(35, 0), lane: 0 },
    { time: t(35, 2), lane: 2 },

    // ===== BARS 36-39: Outro - 1 note per bar (4 notes) =====
    { time: t(36, 0), lane: 0 },
    { time: t(37, 0), lane: 2 },
    { time: t(38, 0), lane: 0 },
    { time: t(39, 0), lane: 2 },
  ],
};
