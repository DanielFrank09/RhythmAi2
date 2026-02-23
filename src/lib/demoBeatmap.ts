/**
 * demoBeatmap.ts
 *
 * Hardcoded beatmap for the 75-second 128 BPM procedural demo track.
 * Notes are placed manually to match the kick/snare/bass/lead layers
 * from demoSongGenerator.ts.
 *
 * BPM 128 → beat = 0.46875 s, bar = 1.875 s, 40 bars = 75 s.
 *
 * Lane mapping:  0 = kick/bass (left)
 *                1 = snare/mid
 *                2 = melody/lead
 *                3 = hi-hat/accent (right)
 */

import type { GeneratedBeatmap } from '../beatmap/BeatmapGenerator';

// beat helper — converts bar.beat to seconds
const B = 0.46875; // 60 / 128
function t(bar: number, beat: number): number {
  return +((bar * 4 + beat) * B).toFixed(4);
}

export const DEMO_BEATMAP: GeneratedBeatmap = {
  bpm: 128,
  duration: 75,
  difficulty: 'medium',
  laneCount: 4,

  speedMap: [
    { time: 0, multiplier: 0.80 },
    { time: t(4, 0), multiplier: 0.90 },
    { time: t(8, 0), multiplier: 0.95 },
    { time: t(16, 0), multiplier: 1.00 },
    { time: t(20, 0), multiplier: 1.05 },
    { time: t(28, 0), multiplier: 1.10 },
    { time: t(32, 0), multiplier: 1.05 },
    { time: t(36, 0), multiplier: 0.90 },
  ],

  notes: [
    // ═══════════════════════════════════════════════════════════════
    // BARS 0-1: Intro — pad only, very sparse (8 notes)
    // ═══════════════════════════════════════════════════════════════
    { time: t(0, 0), lane: 2 },
    { time: t(0, 2), lane: 3 },
    { time: t(0, 3), lane: 2 },
    { time: t(1, 0), lane: 3 },
    { time: t(1, 1), lane: 2 },
    { time: t(1, 2), lane: 3 },
    { time: t(1, 3), lane: 2 },
    { time: t(1, 3.5), lane: 3 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 2-3: Kick + hi-hat enter (14 notes)
    // ═══════════════════════════════════════════════════════════════
    { time: t(2, 0), lane: 0 },
    { time: t(2, 0.5), lane: 2 },
    { time: t(2, 1), lane: 3 },
    { time: t(2, 2), lane: 0 },
    { time: t(2, 2.5), lane: 2 },
    { time: t(2, 3), lane: 3 },
    { time: t(3, 0), lane: 0 },
    { time: t(3, 0.5), lane: 3 },
    { time: t(3, 1), lane: 2 },
    { time: t(3, 1.5), lane: 3 },
    { time: t(3, 2), lane: 0 },
    { time: t(3, 2.5), lane: 2 },
    { time: t(3, 3), lane: 3 },
    { time: t(3, 3.5), lane: 2 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 4-7: Snare + bass enter — building groove (40 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 4
    { time: t(4, 0), lane: 0 },
    { time: t(4, 0.5), lane: 3 },
    { time: t(4, 1), lane: 1 },
    { time: t(4, 1.5), lane: 2 },
    { time: t(4, 2), lane: 0 },
    { time: t(4, 2.5), lane: 3 },
    { time: t(4, 3), lane: 1 },
    { time: t(4, 3.5), lane: 2 },
    // Bar 5
    { time: t(5, 0), lane: 0 },
    { time: t(5, 0.5), lane: 2 },
    { time: t(5, 1), lane: 1 },
    { time: t(5, 1.5), lane: 3 },
    { time: t(5, 2), lane: 0 },
    { time: t(5, 2.5), lane: 2 },
    { time: t(5, 3), lane: 1 },
    { time: t(5, 3.5), lane: 3 },
    // Bar 6
    { time: t(6, 0), lane: 0 },
    { time: t(6, 0.5), lane: 3 },
    { time: t(6, 1), lane: 1 },
    { time: t(6, 1.5), lane: 2 },
    { time: t(6, 2), lane: 0 },
    { time: t(6, 2.5), lane: 3 },
    { time: t(6, 3), lane: 1 },
    { time: t(6, 3.5), lane: 2 },
    // Bar 7
    { time: t(7, 0), lane: 0 },
    { time: t(7, 0.5), lane: 2 },
    { time: t(7, 1), lane: 1 },
    { time: t(7, 1.5), lane: 3 },
    { time: t(7, 2), lane: 0 },
    { time: t(7, 2.5), lane: 2 },
    { time: t(7, 3), lane: 1 },
    { time: t(7, 3.5), lane: 3 },
    // Extra fills bar 7
    { time: t(7, 3), lane: 3 },
    { time: t(7, 3.75), lane: 0 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 8-11: A-section melody — full 4-lane action (40 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 8
    { time: t(8, 0), lane: 0 },
    { time: t(8, 0), lane: 2 },
    { time: t(8, 0.5), lane: 3 },
    { time: t(8, 1), lane: 1 },
    { time: t(8, 1.5), lane: 2 },
    { time: t(8, 2), lane: 0 },
    { time: t(8, 2.5), lane: 3 },
    { time: t(8, 3), lane: 1 },
    { time: t(8, 3), lane: 2 },
    { time: t(8, 3.5), lane: 3 },
    // Bar 9
    { time: t(9, 0), lane: 0 },
    { time: t(9, 0.5), lane: 2 },
    { time: t(9, 1), lane: 1 },
    { time: t(9, 1), lane: 3 },
    { time: t(9, 1.5), lane: 2 },
    { time: t(9, 2), lane: 0 },
    { time: t(9, 2.5), lane: 2 },
    { time: t(9, 3), lane: 1 },
    { time: t(9, 3.5), lane: 3 },
    // Bar 10
    { time: t(10, 0), lane: 0 },
    { time: t(10, 0.5), lane: 2 },
    { time: t(10, 1), lane: 1 },
    { time: t(10, 1.5), lane: 3 },
    { time: t(10, 2), lane: 0 },
    { time: t(10, 2), lane: 2 },
    { time: t(10, 2.5), lane: 3 },
    { time: t(10, 3), lane: 1 },
    { time: t(10, 3.5), lane: 2 },
    // Bar 11 — hold note intro
    { time: t(11, 0), lane: 0 },
    { time: t(11, 0), lane: 2, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(11, 1), lane: 1 },
    { time: t(11, 1.5), lane: 3 },
    { time: t(11, 2), lane: 0 },
    { time: t(11, 2.5), lane: 2 },
    { time: t(11, 3), lane: 1 },
    { time: t(11, 3), lane: 3 },
    { time: t(11, 3.5), lane: 2 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 12-15: A-section continues — denser (44 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 12
    { time: t(12, 0), lane: 0 },
    { time: t(12, 0.5), lane: 2 },
    { time: t(12, 1), lane: 1 },
    { time: t(12, 1), lane: 3 },
    { time: t(12, 1.5), lane: 2 },
    { time: t(12, 2), lane: 0 },
    { time: t(12, 2.5), lane: 3 },
    { time: t(12, 3), lane: 1 },
    { time: t(12, 3.5), lane: 2 },
    { time: t(12, 3.5), lane: 0 },
    // Bar 13
    { time: t(13, 0), lane: 0 },
    { time: t(13, 0), lane: 3 },
    { time: t(13, 0.5), lane: 2 },
    { time: t(13, 1), lane: 1 },
    { time: t(13, 1.5), lane: 3 },
    { time: t(13, 2), lane: 0 },
    { time: t(13, 2), lane: 2 },
    { time: t(13, 2.5), lane: 3 },
    { time: t(13, 3), lane: 1 },
    { time: t(13, 3.5), lane: 2 },
    // Bar 14
    { time: t(14, 0), lane: 0 },
    { time: t(14, 0.5), lane: 3 },
    { time: t(14, 1), lane: 1 },
    { time: t(14, 1.5), lane: 2 },
    { time: t(14, 2), lane: 0 },
    { time: t(14, 2), lane: 3 },
    { time: t(14, 2.5), lane: 2 },
    { time: t(14, 3), lane: 1 },
    { time: t(14, 3), lane: 2, holdDuration: 0.46875, holdType: 'short' },
    { time: t(14, 3.5), lane: 3 },
    // Bar 15 — transition fill
    { time: t(15, 0), lane: 0 },
    { time: t(15, 0), lane: 1 },
    { time: t(15, 0.5), lane: 2 },
    { time: t(15, 1), lane: 3 },
    { time: t(15, 1.5), lane: 0 },
    { time: t(15, 2), lane: 1 },
    { time: t(15, 2), lane: 2 },
    { time: t(15, 2.5), lane: 3 },
    { time: t(15, 3), lane: 0 },
    { time: t(15, 3.25), lane: 1 },
    { time: t(15, 3.5), lane: 2 },
    { time: t(15, 3.75), lane: 3 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 16-19: A-section peak — holds + doubles (44 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 16
    { time: t(16, 0), lane: 0 },
    { time: t(16, 0), lane: 2 },
    { time: t(16, 0.5), lane: 1 },
    { time: t(16, 1), lane: 3 },
    { time: t(16, 1.5), lane: 2 },
    { time: t(16, 2), lane: 0 },
    { time: t(16, 2.5), lane: 1 },
    { time: t(16, 3), lane: 2, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(16, 3), lane: 3 },
    { time: t(16, 3.5), lane: 0 },
    // Bar 17
    { time: t(17, 0), lane: 1 },
    { time: t(17, 0), lane: 3 },
    { time: t(17, 0.5), lane: 2 },
    { time: t(17, 1), lane: 0 },
    { time: t(17, 1.5), lane: 3 },
    { time: t(17, 2), lane: 1 },
    { time: t(17, 2), lane: 2 },
    { time: t(17, 2.5), lane: 0 },
    { time: t(17, 3), lane: 3 },
    { time: t(17, 3.5), lane: 2 },
    // Bar 18
    { time: t(18, 0), lane: 0 },
    { time: t(18, 0.5), lane: 2 },
    { time: t(18, 1), lane: 1 },
    { time: t(18, 1), lane: 3 },
    { time: t(18, 1.5), lane: 0 },
    { time: t(18, 2), lane: 2 },
    { time: t(18, 2.5), lane: 3 },
    { time: t(18, 3), lane: 0, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(18, 3), lane: 1 },
    { time: t(18, 3.5), lane: 2 },
    // Bar 19 — build to B section
    { time: t(19, 0), lane: 0 },
    { time: t(19, 0), lane: 3 },
    { time: t(19, 0.5), lane: 1 },
    { time: t(19, 0.5), lane: 2 },
    { time: t(19, 1), lane: 0 },
    { time: t(19, 1.5), lane: 3 },
    { time: t(19, 2), lane: 1 },
    { time: t(19, 2), lane: 2 },
    { time: t(19, 2.5), lane: 0 },
    { time: t(19, 3), lane: 1 },
    { time: t(19, 3.25), lane: 2 },
    { time: t(19, 3.5), lane: 3 },
    { time: t(19, 3.75), lane: 0 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 20-23: B-section — higher energy melody (44 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 20
    { time: t(20, 0), lane: 0 },
    { time: t(20, 0), lane: 2 },
    { time: t(20, 0.5), lane: 3 },
    { time: t(20, 1), lane: 1 },
    { time: t(20, 1.5), lane: 2 },
    { time: t(20, 2), lane: 0 },
    { time: t(20, 2), lane: 3 },
    { time: t(20, 2.5), lane: 2 },
    { time: t(20, 3), lane: 1 },
    { time: t(20, 3.5), lane: 0 },
    { time: t(20, 3.5), lane: 3 },
    // Bar 21
    { time: t(21, 0), lane: 2 },
    { time: t(21, 0.5), lane: 0 },
    { time: t(21, 1), lane: 1 },
    { time: t(21, 1), lane: 3 },
    { time: t(21, 1.5), lane: 2 },
    { time: t(21, 2), lane: 0 },
    { time: t(21, 2.5), lane: 3 },
    { time: t(21, 3), lane: 1 },
    { time: t(21, 3), lane: 2 },
    { time: t(21, 3.5), lane: 0 },
    // Bar 22
    { time: t(22, 0), lane: 1 },
    { time: t(22, 0), lane: 3 },
    { time: t(22, 0.5), lane: 2 },
    { time: t(22, 1), lane: 0 },
    { time: t(22, 1.5), lane: 1 },
    { time: t(22, 2), lane: 2, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(22, 2), lane: 3 },
    { time: t(22, 3), lane: 0 },
    { time: t(22, 3.5), lane: 1 },
    { time: t(22, 3.5), lane: 3 },
    // Bar 23
    { time: t(23, 0), lane: 0 },
    { time: t(23, 0), lane: 2 },
    { time: t(23, 0.5), lane: 1 },
    { time: t(23, 1), lane: 3 },
    { time: t(23, 1.5), lane: 2 },
    { time: t(23, 2), lane: 0 },
    { time: t(23, 2.5), lane: 1 },
    { time: t(23, 3), lane: 2 },
    { time: t(23, 3), lane: 3 },
    { time: t(23, 3.5), lane: 0 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 24-27: B-section continues — more holds (48 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 24
    { time: t(24, 0), lane: 0 },
    { time: t(24, 0), lane: 3 },
    { time: t(24, 0.5), lane: 2 },
    { time: t(24, 1), lane: 1 },
    { time: t(24, 1.5), lane: 0 },
    { time: t(24, 2), lane: 2, holdDuration: 0.46875, holdType: 'short' },
    { time: t(24, 2), lane: 3 },
    { time: t(24, 2.5), lane: 1 },
    { time: t(24, 3), lane: 0 },
    { time: t(24, 3.5), lane: 2 },
    { time: t(24, 3.5), lane: 3 },
    // Bar 25
    { time: t(25, 0), lane: 1 },
    { time: t(25, 0), lane: 2 },
    { time: t(25, 0.5), lane: 0 },
    { time: t(25, 1), lane: 3 },
    { time: t(25, 1.5), lane: 2 },
    { time: t(25, 2), lane: 0 },
    { time: t(25, 2), lane: 1 },
    { time: t(25, 2.5), lane: 3 },
    { time: t(25, 3), lane: 2, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(25, 3.5), lane: 0 },
    // Bar 26
    { time: t(26, 0), lane: 1 },
    { time: t(26, 0), lane: 3 },
    { time: t(26, 0.5), lane: 0 },
    { time: t(26, 0.5), lane: 2 },
    { time: t(26, 1), lane: 1 },
    { time: t(26, 1.5), lane: 3 },
    { time: t(26, 2), lane: 0 },
    { time: t(26, 2.5), lane: 2 },
    { time: t(26, 3), lane: 1 },
    { time: t(26, 3), lane: 3 },
    { time: t(26, 3.5), lane: 0 },
    { time: t(26, 3.5), lane: 2 },
    // Bar 27
    { time: t(27, 0), lane: 0 },
    { time: t(27, 0), lane: 1 },
    { time: t(27, 0.5), lane: 2 },
    { time: t(27, 0.5), lane: 3 },
    { time: t(27, 1), lane: 0 },
    { time: t(27, 1.5), lane: 1 },
    { time: t(27, 2), lane: 2 },
    { time: t(27, 2), lane: 3 },
    { time: t(27, 2.5), lane: 0 },
    { time: t(27, 3), lane: 1 },
    { time: t(27, 3.5), lane: 2 },
    { time: t(27, 3.5), lane: 3 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 28-31: CLIMAX — maximum density, fast doubles (56 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 28
    { time: t(28, 0), lane: 0 },
    { time: t(28, 0), lane: 2 },
    { time: t(28, 0.25), lane: 1 },
    { time: t(28, 0.5), lane: 3 },
    { time: t(28, 0.75), lane: 2 },
    { time: t(28, 1), lane: 0 },
    { time: t(28, 1), lane: 1 },
    { time: t(28, 1.5), lane: 2 },
    { time: t(28, 1.5), lane: 3 },
    { time: t(28, 2), lane: 0 },
    { time: t(28, 2.5), lane: 1 },
    { time: t(28, 2.5), lane: 2 },
    { time: t(28, 3), lane: 3 },
    { time: t(28, 3.5), lane: 0 },
    { time: t(28, 3.5), lane: 2 },
    // Bar 29
    { time: t(29, 0), lane: 1 },
    { time: t(29, 0), lane: 3 },
    { time: t(29, 0.5), lane: 0 },
    { time: t(29, 0.5), lane: 2 },
    { time: t(29, 1), lane: 1 },
    { time: t(29, 1.5), lane: 0 },
    { time: t(29, 1.5), lane: 3 },
    { time: t(29, 2), lane: 2 },
    { time: t(29, 2), lane: 1 },
    { time: t(29, 2.5), lane: 0 },
    { time: t(29, 3), lane: 3 },
    { time: t(29, 3), lane: 2, holdDuration: 0.46875, holdType: 'short' },
    { time: t(29, 3.5), lane: 1 },
    // Bar 30
    { time: t(30, 0), lane: 0 },
    { time: t(30, 0), lane: 3 },
    { time: t(30, 0.5), lane: 1 },
    { time: t(30, 0.5), lane: 2 },
    { time: t(30, 1), lane: 0 },
    { time: t(30, 1), lane: 3 },
    { time: t(30, 1.5), lane: 2 },
    { time: t(30, 2), lane: 1, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(30, 2), lane: 3 },
    { time: t(30, 2.5), lane: 0 },
    { time: t(30, 3), lane: 2 },
    { time: t(30, 3.5), lane: 1 },
    { time: t(30, 3.5), lane: 3 },
    // Bar 31 — climax peak
    { time: t(31, 0), lane: 0 },
    { time: t(31, 0), lane: 1 },
    { time: t(31, 0), lane: 2 },
    { time: t(31, 0.5), lane: 3 },
    { time: t(31, 1), lane: 0 },
    { time: t(31, 1), lane: 2 },
    { time: t(31, 1.5), lane: 1 },
    { time: t(31, 1.5), lane: 3 },
    { time: t(31, 2), lane: 0 },
    { time: t(31, 2), lane: 2 },
    { time: t(31, 2.5), lane: 1 },
    { time: t(31, 3), lane: 3 },
    { time: t(31, 3), lane: 0 },
    { time: t(31, 3.5), lane: 1 },
    { time: t(31, 3.5), lane: 2 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 32-35: Cool-down — reduced density (40 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 32
    { time: t(32, 0), lane: 0 },
    { time: t(32, 0), lane: 2 },
    { time: t(32, 0.5), lane: 3 },
    { time: t(32, 1), lane: 1 },
    { time: t(32, 1.5), lane: 2 },
    { time: t(32, 2), lane: 0 },
    { time: t(32, 2.5), lane: 3 },
    { time: t(32, 3), lane: 1 },
    { time: t(32, 3.5), lane: 2 },
    // Bar 33
    { time: t(33, 0), lane: 0 },
    { time: t(33, 0.5), lane: 2 },
    { time: t(33, 1), lane: 1 },
    { time: t(33, 1), lane: 3 },
    { time: t(33, 1.5), lane: 0 },
    { time: t(33, 2), lane: 2, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(33, 2.5), lane: 3 },
    { time: t(33, 3), lane: 1 },
    { time: t(33, 3.5), lane: 0 },
    { time: t(33, 3.5), lane: 2 },
    // Bar 34
    { time: t(34, 0), lane: 3 },
    { time: t(34, 0.5), lane: 2 },
    { time: t(34, 1), lane: 1 },
    { time: t(34, 1.5), lane: 0 },
    { time: t(34, 2), lane: 2 },
    { time: t(34, 2), lane: 3 },
    { time: t(34, 2.5), lane: 1 },
    { time: t(34, 3), lane: 0 },
    { time: t(34, 3.5), lane: 3 },
    // Bar 35
    { time: t(35, 0), lane: 0 },
    { time: t(35, 0), lane: 2 },
    { time: t(35, 0.5), lane: 1 },
    { time: t(35, 1), lane: 3 },
    { time: t(35, 1.5), lane: 2 },
    { time: t(35, 2), lane: 0 },
    { time: t(35, 2.5), lane: 1 },
    { time: t(35, 3), lane: 2 },
    { time: t(35, 3.5), lane: 3 },
    { time: t(35, 3.5), lane: 0 },

    // ═══════════════════════════════════════════════════════════════
    // BARS 36-39: Outro — winding down, sparse, final holds (20 notes)
    // ═══════════════════════════════════════════════════════════════
    // Bar 36
    { time: t(36, 0), lane: 0 },
    { time: t(36, 0), lane: 2, holdDuration: 1.875, holdType: 'long' },
    { time: t(36, 1), lane: 3 },
    { time: t(36, 2), lane: 0 },
    { time: t(36, 3), lane: 1 },
    // Bar 37
    { time: t(37, 0), lane: 3 },
    { time: t(37, 0), lane: 2 },
    { time: t(37, 1), lane: 0, holdDuration: 0.9375, holdType: 'medium' },
    { time: t(37, 2), lane: 1 },
    { time: t(37, 3), lane: 2 },
    // Bar 38
    { time: t(38, 0), lane: 0 },
    { time: t(38, 0), lane: 3 },
    { time: t(38, 2), lane: 1, holdDuration: 1.875, holdType: 'long' },
    { time: t(38, 2), lane: 2 },
    // Bar 39 — final bar
    { time: t(39, 0), lane: 0 },
    { time: t(39, 0), lane: 1 },
    { time: t(39, 0), lane: 2 },
    { time: t(39, 0), lane: 3 },
    { time: t(39, 2), lane: 1, holdDuration: 1.875, holdType: 'long' },
    { time: t(39, 2), lane: 2, holdDuration: 1.875, holdType: 'long' },
  ],
};
