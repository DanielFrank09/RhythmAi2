// ─────────────────────────────────────────────────────────────────────────────
// YouTubeBeatmapGenerator – High-quality heuristic beatmap generation for
// YouTube songs where raw audio analysis is not possible (cross-origin iframe).
//
// Since we can't access the actual PCM audio data from YouTube's IFrame Player,
// this generator creates musically compelling, difficulty-scaled beatmaps by:
//
//   1. Using the actual song duration (from YouTube player API)
//   2. Simulating realistic song structure (intro/verse/chorus/bridge/outro)
//   3. Selecting a plausible BPM seeded from the video ID
//   4. Generating diverse lane patterns (waves, trills, sweeps, etc.)
//   5. Adding hold notes, chords, and musical rest periods
//   6. Creating an energy-responsive adaptive speed map
//   7. Full difficulty scaling from Easy to Deadly
//
// Determinism: Same videoId + difficulty + duration → identical output.
// ─────────────────────────────────────────────────────────────────────────────

import type { Difficulty, BeatmapNote, GeneratedBeatmap } from './BeatmapGenerator';

// ── Song section definition ──────────────────────────────────────────────────

interface SongSection {
  name: string;
  startTime: number;
  endTime: number;
  /** Energy level 0–1 (how intense this section is) */
  energy: number;
  /** Fraction of beats to place notes on (0–1) */
  density: number;
  /** Probability of turning a note into a hold note */
  holdProb: number;
  /** Probability of expanding a note into a chord */
  chordProb: number;
  /** Pattern style for lane assignment */
  patternStyle: 'sparse' | 'flowing' | 'intense' | 'breakdown' | 'climax';
}

// ── Difficulty profiles ──────────────────────────────────────────────────────

interface YTDifficultyProfile {
  /** Multiplier on section density */
  baseDensity: number;
  /** Maximum simultaneous notes in a chord */
  maxChordSize: number;
  /** Fraction of notes converted to holds */
  holdFraction: number;
  /** Minimum gap between any two notes (seconds) */
  minGap: number;
  /** Minimum gap between notes in the same lane */
  minLaneGap: number;
  /** Number of active lanes */
  activeLanes: number;
  /** Minimum beat strength to keep (0–1) */
  strengthFloor: number;
  /** Sub-beat divisions (1 = quarter notes, 2 = eighth, 4 = sixteenth) */
  maxSubdivision: number;
  /** Speed map sensitivity */
  speedSensitivity: number;
  /** Minimum speed multiplier */
  speedMin: number;
  /** Maximum speed multiplier */
  speedMax: number;
  /** Calm baseline speed */
  speedBaseline: number;
}

const DIFFICULTY_PROFILES: Record<Difficulty, YTDifficultyProfile> = {
  easy: {
    baseDensity: 0.28,
    maxChordSize: 1,
    holdFraction: 0.20,
    minGap: 0.50,
    minLaneGap: 0.80,
    activeLanes: 3,
    strengthFloor: 0.40,
    maxSubdivision: 1,
    speedSensitivity: 0.12,
    speedMin: 0.90,
    speedMax: 1.15,
    speedBaseline: 1.0,
  },
  medium: {
    baseDensity: 0.50,
    maxChordSize: 2,
    holdFraction: 0.25,
    minGap: 0.28,
    minLaneGap: 0.45,
    activeLanes: 4,
    strengthFloor: 0.20,
    maxSubdivision: 2,
    speedSensitivity: 0.22,
    speedMin: 0.85,
    speedMax: 1.30,
    speedBaseline: 1.05,
  },
  hard: {
    baseDensity: 0.72,
    maxChordSize: 2,
    holdFraction: 0.30,
    minGap: 0.16,
    minLaneGap: 0.28,
    activeLanes: 4,
    strengthFloor: 0.10,
    maxSubdivision: 4,
    speedSensitivity: 0.38,
    speedMin: 0.88,
    speedMax: 1.35,
    speedBaseline: 1.10,
  },
  extreme: {
    baseDensity: 0.85,
    maxChordSize: 3,
    holdFraction: 0.32,
    minGap: 0.11,
    minLaneGap: 0.20,
    activeLanes: 4,
    strengthFloor: 0.06,
    maxSubdivision: 4,
    speedSensitivity: 0.42,
    speedMin: 0.90,
    speedMax: 1.30,
    speedBaseline: 1.12,
  },
  deadly: {
    baseDensity: 0.93,
    maxChordSize: 3,
    holdFraction: 0.38,
    minGap: 0.08,
    minLaneGap: 0.14,
    activeLanes: 4,
    strengthFloor: 0.04,
    maxSubdivision: 4,
    speedSensitivity: 0.48,
    speedMin: 0.92,
    speedMax: 1.25,
    speedBaseline: 1.15,
  },
};

// ── Lane patterns ────────────────────────────────────────────────────────────
// Each pattern is a 16-step sequence of lane indices (0–3).

const PATTERNS = {
  // Smooth flowing patterns
  wave:       [0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0],
  bounce:     [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3],
  cascade:    [3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 2, 3],
  snake:      [0, 0, 1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1, 1, 0, 0],

  // Energetic patterns
  zigzag:     [0, 3, 1, 2, 0, 3, 1, 2, 3, 0, 2, 1, 3, 0, 2, 1],
  trill:      [0, 2, 0, 2, 1, 3, 1, 3, 0, 2, 0, 2, 1, 3, 1, 3],
  gallop:     [0, 0, 0, 3, 3, 3, 1, 1, 1, 2, 2, 2, 0, 0, 3, 3],
  burst:      [1, 0, 2, 3, 1, 0, 3, 2, 0, 1, 3, 2, 0, 1, 2, 3],

  // Intense/climax patterns
  storm:      [0, 3, 1, 2, 3, 0, 2, 1, 0, 2, 3, 1, 2, 0, 1, 3],
  thunder:    [0, 1, 2, 3, 3, 3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 0],
  heartbeat:  [1, 2, 1, 2, 0, 3, 0, 3, 2, 1, 2, 1, 3, 0, 3, 0],
  butterfly:  [0, 3, 1, 2, 2, 1, 3, 0, 0, 3, 1, 2, 2, 1, 3, 0],

  // Sparse/calm patterns
  pulse:      [1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2, 1, 1, 2, 2],
  gentle:     [0, 1, 0, 2, 0, 1, 0, 3, 0, 2, 0, 1, 0, 3, 0, 2],
  breathe:    [1, 2, 1, 2, 3, 2, 1, 2, 1, 2, 1, 0, 1, 2, 1, 2],

  // Breakdown patterns
  stutter:    [1, 1, 3, 3, 0, 0, 2, 2, 1, 1, 3, 3, 0, 0, 2, 2],
  triplet:    [0, 1, 2, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1],
  call:       [0, 0, 1, 0, 3, 3, 2, 3, 0, 1, 0, 0, 3, 2, 3, 3],
};

const PATTERN_BY_STYLE: Record<SongSection['patternStyle'], (keyof typeof PATTERNS)[]> = {
  sparse:    ['pulse', 'gentle', 'breathe'],
  flowing:   ['wave', 'bounce', 'cascade', 'snake'],
  intense:   ['zigzag', 'trill', 'gallop', 'burst'],
  breakdown: ['stutter', 'triplet', 'call', 'gentle'],
  climax:    ['storm', 'thunder', 'heartbeat', 'butterfly', 'zigzag', 'trill'],
};

// ── Seeded PRNG ──────────────────────────────────────────────────────────────

function hashString(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 – fast deterministic PRNG */
function createRNG(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Generator ────────────────────────────────────────────────────────────────

export class YouTubeBeatmapGenerator {
  /**
   * Generate a high-quality beatmap for a YouTube song.
   *
   * @param duration  Actual song duration in seconds (from YouTube player)
   * @param difficulty Game difficulty level
   * @param videoId   YouTube video ID (used as deterministic seed)
   * @param title     Optional video title (may contain BPM hints)
   */
  generate(
    duration: number,
    difficulty: Difficulty,
    videoId: string,
    title?: string,
  ): GeneratedBeatmap {
    const seed = hashString(videoId + difficulty);
    const rng = createRNG(seed);
    const profile = DIFFICULTY_PROFILES[difficulty];

    // 1. Determine BPM
    const bpm = this.determineBPM(rng, title);

    // 2. Generate song structure
    const sections = this.generateSongStructure(duration, rng);

    // 3. Generate raw note events on a beat grid
    let notes = this.generateNotes(sections, duration, bpm, profile, rng);

    // 4. Apply difficulty density scaling
    notes = this.applyDensity(notes, profile, rng);

    // 5. Assign lanes using musical patterns
    notes = this.assignLanes(notes, sections, duration, profile, rng);

    // 6. Add chords for harder difficulties
    if (profile.maxChordSize > 1) {
      notes = this.expandChords(notes, sections, duration, profile, rng);
    }

    // 7. Add hold notes
    notes = this.addHoldNotes(notes, sections, duration, profile, rng);

    // 8. Enforce minimum gaps
    notes = this.enforceMinGaps(notes, profile);

    // 9. Fill large gaps with sparse notes
    notes = this.fillLargeGaps(notes, duration, profile, rng);

    // 10. Final sort
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    // 10b. Strip notes in the first 2 seconds so the player isn't bombarded
    notes = notes.filter(n => n.time >= 2.0);

    // 11. Generate speed map
    const speedMap = this.generateSpeedMap(sections, duration, profile, rng);

    return {
      notes,
      bpm,
      duration,
      difficulty,
      laneCount: 4,
      speedMap,
    };
  }

  // ── BPM Selection ──────────────────────────────────────────────────────

  private determineBPM(rng: () => number, title?: string): number {
    // Try to extract BPM from title (e.g. "Song Name 128 BPM")
    if (title) {
      const bpmMatch = title.match(/(\d{2,3})\s*bpm/i);
      if (bpmMatch) {
        const parsed = parseInt(bpmMatch[1], 10);
        if (parsed >= 60 && parsed <= 240) return parsed;
      }
    }

    // Pick a plausible BPM from common music tempo ranges
    // Weighted towards the most common pop/rock/electronic tempos
    const r = rng();
    if (r < 0.08) return Math.round(72 + rng() * 18);         // 72–90  (slow ballad)
    if (r < 0.22) return Math.round(90 + rng() * 20);         // 90–110 (hip-hop, R&B)
    if (r < 0.55) return Math.round(110 + rng() * 22);        // 110–132 (pop, rock)
    if (r < 0.78) return Math.round(120 + rng() * 20);        // 120–140 (dance, EDM)
    if (r < 0.92) return Math.round(140 + rng() * 20);        // 140–160 (drum & bass)
    return Math.round(155 + rng() * 25);                       // 155–180 (fast electronic)
  }

  // ── Song Structure ─────────────────────────────────────────────────────

  private generateSongStructure(duration: number, rng: () => number): SongSection[] {
    const sections: SongSection[] = [];
    const pct = (p: number) => p * duration;

    if (duration < 60) {
      // Very short: simplified structure
      sections.push(
        { name: 'intro',   startTime: pct(0),    endTime: pct(0.10), energy: 0.20, density: 0.25, holdProb: 0.15, chordProb: 0,    patternStyle: 'sparse' },
        { name: 'main',    startTime: pct(0.10),  endTime: pct(0.85), energy: 0.70, density: 0.75, holdProb: 0.15, chordProb: 0.12, patternStyle: 'flowing' },
        { name: 'outro',   startTime: pct(0.85),  endTime: pct(1.0),  energy: 0.25, density: 0.30, holdProb: 0.25, chordProb: 0,    patternStyle: 'sparse' },
      );
    } else if (duration < 150) {
      // Short song (1–2.5 min)
      sections.push(
        { name: 'intro',    startTime: pct(0),     endTime: pct(0.08), energy: 0.15, density: 0.20, holdProb: 0.20, chordProb: 0,    patternStyle: 'sparse' },
        { name: 'verse1',   startTime: pct(0.08),  endTime: pct(0.30), energy: 0.50, density: 0.60, holdProb: 0.12, chordProb: 0.05, patternStyle: 'flowing' },
        { name: 'chorus1',  startTime: pct(0.30),  endTime: pct(0.50), energy: 0.85, density: 0.88, holdProb: 0.08, chordProb: 0.18, patternStyle: 'intense' },
        { name: 'verse2',   startTime: pct(0.50),  endTime: pct(0.65), energy: 0.55, density: 0.62, holdProb: 0.12, chordProb: 0.08, patternStyle: 'flowing' },
        { name: 'chorus2',  startTime: pct(0.65),  endTime: pct(0.88), energy: 0.92, density: 0.95, holdProb: 0.06, chordProb: 0.22, patternStyle: 'climax' },
        { name: 'outro',    startTime: pct(0.88),  endTime: pct(1.0),  energy: 0.25, density: 0.28, holdProb: 0.30, chordProb: 0,    patternStyle: 'sparse' },
      );
    } else {
      // Standard song (2.5+ min) — realistic verse/chorus structure
      const hasPreChorus = rng() > 0.35;
      const hasBridge = rng() > 0.30;
      const hasBuildUp = rng() > 0.50;

      let cursor = 0;
      const push = (name: string, lengthPct: number, energy: number, density: number, holdProb: number, chordProb: number, style: SongSection['patternStyle']) => {
        const start = cursor;
        cursor += lengthPct;
        sections.push({ name, startTime: pct(start), endTime: pct(cursor), energy, density, holdProb, chordProb, patternStyle: style });
      };

      // Intro (4–8% of song)
      push('intro', 0.05 + rng() * 0.03, 0.15, 0.18, 0.22, 0, 'sparse');

      // Verse 1
      const v1len = hasPreChorus ? 0.12 + rng() * 0.03 : 0.15 + rng() * 0.04;
      push('verse1', v1len, 0.45, 0.55, 0.12, 0.04, 'flowing');

      // Pre-chorus 1 (build-up)
      if (hasPreChorus) {
        push('prechorus1', 0.05 + rng() * 0.03, 0.62, 0.68, 0.08, 0.10, 'intense');
      }

      // Chorus 1
      push('chorus1', 0.12 + rng() * 0.04, 0.85, 0.85, 0.06, 0.18, 'intense');

      // Post-chorus / transition
      if (rng() > 0.6) {
        push('transition1', 0.03 + rng() * 0.02, 0.40, 0.35, 0.20, 0.02, 'sparse');
      }

      // Verse 2
      const v2len = hasPreChorus ? 0.10 + rng() * 0.03 : 0.13 + rng() * 0.04;
      push('verse2', v2len, 0.50, 0.58, 0.12, 0.06, 'flowing');

      // Pre-chorus 2
      if (hasPreChorus) {
        push('prechorus2', 0.05 + rng() * 0.03, 0.68, 0.72, 0.08, 0.12, 'intense');
      }

      // Chorus 2 (slightly more intense)
      push('chorus2', 0.12 + rng() * 0.05, 0.90, 0.92, 0.05, 0.22, 'climax');

      // Bridge (calm breakdown or intense)
      if (hasBridge) {
        const bridgeCalm = rng() > 0.45;
        push('bridge', 0.08 + rng() * 0.04,
          bridgeCalm ? 0.30 : 0.72,
          bridgeCalm ? 0.35 : 0.78,
          bridgeCalm ? 0.30 : 0.08,
          bridgeCalm ? 0.02 : 0.15,
          bridgeCalm ? 'breakdown' : 'intense',
        );
      }

      // Build-up to final chorus
      if (hasBuildUp && cursor < 0.82) {
        push('buildup', 0.04 + rng() * 0.02, 0.75, 0.80, 0.04, 0.08, 'intense');
      }

      // Final chorus (most intense part)
      const remainForOutro = 0.08;
      const finalChorusLen = Math.max(0.10, 1.0 - cursor - remainForOutro);
      push('finalchorus', finalChorusLen, 0.95, 1.0, 0.04, 0.28, 'climax');

      // Outro
      const outroLen = Math.max(0.04, 1.0 - cursor);
      push('outro', outroLen, 0.20, 0.22, 0.35, 0, 'sparse');
    }

    return sections;
  }

  // ── Note Generation ────────────────────────────────────────────────────

  private generateNotes(
    sections: SongSection[],
    duration: number,
    bpm: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    const notes: BeatmapNote[] = [];
    const beatInterval = 60 / bpm;
    const subBeatInterval = beatInterval / profile.maxSubdivision;

    for (const section of sections) {
      const sectionDuration = section.endTime - section.startTime;
      if (sectionDuration <= 0) continue;

      // Effective density = section density * difficulty density
      const effectiveDensity = section.density * profile.baseDensity;

      // Step through the section on the beat grid
      let t = section.startTime;

      // Start on the nearest beat boundary for tight sync
      const beatsFromStart = Math.ceil(t / subBeatInterval);
      t = beatsFromStart * subBeatInterval;

      while (t < section.endTime && t < duration - 0.5) {
        // Probability of placing a note at this time step
        // On-beat positions (quarter notes) get higher probability
        const isOnBeat = Math.abs((t / beatInterval) - Math.round(t / beatInterval)) < 0.01;
        const isOnHalfBeat = Math.abs((t / (beatInterval / 2)) - Math.round(t / (beatInterval / 2))) < 0.01;

        let probability = effectiveDensity;
        if (isOnBeat) {
          probability = Math.min(1, probability * 1.5); // boost on-beat
        } else if (isOnHalfBeat) {
          probability = probability * 0.85; // slightly reduce half-beats
        } else {
          probability = probability * 0.5; // reduce off-beats (sixteenths)
        }

        // Add energy-driven variation: high energy sections get more consistent hits
        probability = probability * (0.6 + section.energy * 0.4);

        if (rng() < probability) {
          // Compute a "strength" for this note based on position + section energy
          const strength = section.energy * (isOnBeat ? 1.0 : isOnHalfBeat ? 0.75 : 0.55);

          if (strength >= profile.strengthFloor) {
            notes.push({
              time: Number(t.toFixed(4)),
              lane: 0, // lane assigned later
            });
          }
        }

        t += subBeatInterval;
      }
    }

    return notes;
  }

  // ── Density Scaling ────────────────────────────────────────────────────

  private applyDensity(notes: BeatmapNote[], profile: YTDifficultyProfile, rng: () => number): BeatmapNote[] {
    if (notes.length === 0) return notes;

    // Sort by time
    notes.sort((a, b) => a.time - b.time);

    // Remove notes that are too close together
    const filtered: BeatmapNote[] = [notes[0]];
    for (let i = 1; i < notes.length; i++) {
      const gap = notes[i].time - filtered[filtered.length - 1].time;
      if (gap >= profile.minGap) {
        filtered.push(notes[i]);
      } else if (rng() < 0.3) {
        // Occasionally keep the newer note instead (adds variation)
        filtered[filtered.length - 1] = notes[i];
      }
    }

    return filtered;
  }

  // ── Lane Assignment ────────────────────────────────────────────────────

  private assignLanes(
    notes: BeatmapNote[],
    sections: SongSection[],
    _duration: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    const activeLanes = profile.activeLanes;
    const laneOffset = Math.floor((4 - activeLanes) / 2);

    // Track recent lane usage for balancing
    const recentLaneTimes: number[][] = Array.from({ length: 4 }, () => []);
    const USAGE_DECAY = 6; // seconds lookback

    // Choose a pattern for each section
    const sectionPatterns = new Map<string, number[]>();
    for (const section of sections) {
      const patternNames = PATTERN_BY_STYLE[section.patternStyle];
      const chosenName = patternNames[Math.floor(rng() * patternNames.length)];
      sectionPatterns.set(section.name, PATTERNS[chosenName]);
    }

    // Track pattern step index per section for continuity
    const sectionStepIndex = new Map<string, number>();

    return notes.map((note) => {
      // Find which section this note belongs to
      const section = sections.find(s => note.time >= s.startTime && note.time < s.endTime)
        || sections[sections.length - 1];

      // Get pattern for this section
      const pattern = sectionPatterns.get(section.name) || PATTERNS.wave;

      // Get and advance step index
      const stepIdx = sectionStepIndex.get(section.name) || 0;
      sectionStepIndex.set(section.name, stepIdx + 1);

      // Determine lane from pattern
      let lane = pattern[stepIdx % pattern.length] % activeLanes;

      // Prune old usage records
      for (let l = 0; l < recentLaneTimes.length; l++) {
        const arr = recentLaneTimes[l];
        while (arr.length > 0 && arr[0] < note.time - USAGE_DECAY) arr.shift();
      }

      // Anti-spam: if chosen lane is heavily used recently, pick a less-used one
      const chosenUsage = recentLaneTimes[laneOffset + lane]?.length ?? 0;
      if (chosenUsage > 3) {
        let bestLane = lane;
        let bestUsage = chosenUsage;
        for (let l = 0; l < activeLanes; l++) {
          const usage = recentLaneTimes[laneOffset + l]?.length ?? 0;
          if (usage < bestUsage) {
            bestUsage = usage;
            bestLane = l;
          }
        }
        // Blend: 70% chance to switch to less-used lane
        if (rng() < 0.7) lane = bestLane;
      }

      // Clamp to valid range
      const absLane = Math.max(0, Math.min(3, laneOffset + lane));

      // Record usage
      recentLaneTimes[absLane].push(note.time);

      return { ...note, lane: absLane };
    });
  }

  // ── Chord Expansion ────────────────────────────────────────────────────

  private expandChords(
    notes: BeatmapNote[],
    sections: SongSection[],
    _duration: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    const expanded: BeatmapNote[] = [];

    for (const note of notes) {
      expanded.push(note);

      // Find section for chord probability
      const section = sections.find(s => note.time >= s.startTime && note.time < s.endTime)
        || sections[sections.length - 1];

      // Decide if this should be a chord
      const chordProb = section.chordProb * (profile.maxChordSize > 1 ? 1 : 0);
      if (rng() >= chordProb) continue;

      // Don't exceed max chord size
      let chordSize = Math.min(
        profile.maxChordSize,
        1 + Math.floor(rng() * profile.maxChordSize),
      );
      // Never fill all lanes
      if (chordSize >= profile.activeLanes) chordSize = profile.activeLanes - 1;

      const usedLanes = new Set<number>([note.lane]);

      for (let c = 1; c < chordSize; c++) {
        // Prefer adjacent lanes for natural hand movement
        const direction = rng() > 0.5 ? 1 : -1;
        for (let attempt = 1; attempt <= 3; attempt++) {
          const tryLane = note.lane + direction * attempt;
          if (tryLane >= 0 && tryLane <= 3 && !usedLanes.has(tryLane)) {
            usedLanes.add(tryLane);
            expanded.push({ time: note.time, lane: tryLane });
            break;
          }
          const tryLane2 = note.lane - direction * attempt;
          if (tryLane2 >= 0 && tryLane2 <= 3 && !usedLanes.has(tryLane2)) {
            usedLanes.add(tryLane2);
            expanded.push({ time: note.time, lane: tryLane2 });
            break;
          }
        }
      }
    }

    return expanded;
  }

  // ── Hold Notes ─────────────────────────────────────────────────────────

  private addHoldNotes(
    notes: BeatmapNote[],
    sections: SongSection[],
    _duration: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    // Sort by time first
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    // Group notes by time to identify non-chord notes (single notes that can become holds)
    const timeGroups = new Map<number, BeatmapNote[]>();
    for (const n of notes) {
      const key = Math.round(n.time * 100) / 100;
      const arr = timeGroups.get(key) ?? [];
      arr.push(n);
      timeGroups.set(key, arr);
    }

    // Track which lanes have active holds (to avoid overlapping)
    const laneHoldEnd: number[] = [0, 0, 0, 0];

    return notes.map((note) => {
      // Skip if this note's lane already has an active hold
      if (note.time < laneHoldEnd[note.lane]) return note;

      // Find section
      const section = sections.find(s => note.time >= s.startTime && note.time < s.endTime)
        || sections[sections.length - 1];

      // Probability of making this a hold note
      const holdProb = section.holdProb * profile.holdFraction * 3; // scale up since we multiply two small numbers

      if (rng() >= holdProb || note.holdDuration) return note; // already a hold or skip

      // Determine hold duration based on section and difficulty
      const beatInterval = 60 / 120; // approximate, using section energy as guide
      let holdDur: number;
      const r = rng();
      if (r < 0.4) {
        holdDur = beatInterval * (1 + Math.floor(rng() * 2)); // 1–2 beats (short)
      } else if (r < 0.75) {
        holdDur = beatInterval * (2 + Math.floor(rng() * 3)); // 2–4 beats (medium)
      } else {
        holdDur = beatInterval * (4 + Math.floor(rng() * 5)); // 4–8 beats (long)
      }

      // Cap hold at section boundary
      holdDur = Math.min(holdDur, section.endTime - note.time - 0.1);
      holdDur = Math.max(0.2, holdDur); // minimum hold duration

      // Determine hold type
      const holdType = holdDur < 0.6 ? 'short' as const : holdDur < 1.5 ? 'medium' as const : 'long' as const;

      // Mark lane as occupied
      laneHoldEnd[note.lane] = note.time + holdDur;

      return {
        ...note,
        holdDuration: Number(holdDur.toFixed(3)),
        holdType,
      };
    });
  }

  // ── Gap Enforcement ────────────────────────────────────────────────────

  private enforceMinGaps(notes: BeatmapNote[], profile: YTDifficultyProfile): BeatmapNote[] {
    if (notes.length === 0) return notes;

    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    // Global minimum gap
    const filtered: BeatmapNote[] = [notes[0]];
    const lastTimePerLane: number[] = [-Infinity, -Infinity, -Infinity, -Infinity];
    lastTimePerLane[notes[0].lane] = notes[0].time;

    for (let i = 1; i < notes.length; i++) {
      const note = notes[i];
      const lastSameLane = lastTimePerLane[note.lane];

      // Same-lane gap check
      if (note.time - lastSameLane < profile.minLaneGap) continue;

      // Global gap check (allow simultaneous notes for chords)
      const lastAny = filtered[filtered.length - 1].time;
      if (Math.abs(note.time - lastAny) > 0.01 && note.time - lastAny < profile.minGap) continue;

      filtered.push(note);
      lastTimePerLane[note.lane] = note.time;
    }

    return filtered;
  }

  // ── Large Gap Fill ─────────────────────────────────────────────────────

  private fillLargeGaps(
    notes: BeatmapNote[],
    duration: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    if (notes.length === 0) return notes;

    notes.sort((a, b) => a.time - b.time);

    const maxGap = 4.0; // fill gaps larger than 4 seconds
    const additions: BeatmapNote[] = [];

    // Check gap from start
    if (notes[0].time > maxGap + 1) {
      const lane = Math.floor(rng() * profile.activeLanes);
      additions.push({ time: 2.0, lane, holdDuration: Math.min(2, notes[0].time - 3), holdType: 'medium' });
    }

    // Check gaps between notes
    for (let i = 0; i < notes.length - 1; i++) {
      const gap = notes[i + 1].time - notes[i].time;
      if (gap <= maxGap) continue;

      // Place a few sparse notes in the gap
      const fillCount = Math.max(1, Math.floor(gap / 3));

      for (let f = 0; f < fillCount; f++) {
        const t = notes[i].time + (gap * (f + 1)) / (fillCount + 1);
        const lane = Math.floor(rng() * profile.activeLanes);
        const laneOffset = Math.floor((4 - profile.activeLanes) / 2);

        if (rng() < 0.4) {
          // Hold note to fill the gap
          const holdDur = Math.min(1.5, gap / (fillCount + 1) * 0.6);
          additions.push({
            time: Number(t.toFixed(4)),
            lane: laneOffset + lane,
            holdDuration: Number(holdDur.toFixed(3)),
            holdType: holdDur < 0.6 ? 'short' : 'medium',
          });
        } else {
          additions.push({
            time: Number(t.toFixed(4)),
            lane: laneOffset + lane,
          });
        }
      }
    }

    // Check gap to end
    if (notes.length > 0 && duration - notes[notes.length - 1].time > maxGap + 1) {
      const lane = Math.floor(rng() * profile.activeLanes);
      additions.push({
        time: Number((duration - 3).toFixed(4)),
        lane,
        holdDuration: 1.5,
        holdType: 'medium',
      });
    }

    return [...notes, ...additions];
  }

  // ── Speed Map Generation ───────────────────────────────────────────────

  private generateSpeedMap(
    sections: SongSection[],
    duration: number,
    profile: YTDifficultyProfile,
    rng: () => number,
  ): Array<{ time: number; multiplier: number }> {
    const speedMap: Array<{ time: number; multiplier: number }> = [];
    const step = 0.8; // resolution: generate one entry per 0.8 seconds
    const baseline = profile.speedBaseline;
    const sensitivity = profile.speedSensitivity;
    let lastMult = baseline;

    // Add a slight deterministic vibrato for musical feel
    const vibratoFreq = 0.15 + rng() * 0.15;
    const vibratoAmp = 0.02 + rng() * 0.02;

    for (let t = 0; t < duration; t += step) {
      // Find current section
      const section = sections.find(s => t >= s.startTime && t < s.endTime)
        || sections[sections.length - 1];

      // Target multiplier based on section energy
      const energyMult = baseline + (section.energy - 0.5) * sensitivity * 2;

      // Smooth transition between sections (use section boundaries for fade)
      const sectionDuration = section.endTime - section.startTime;
      const sectionProgress = sectionDuration > 0 ? (t - section.startTime) / sectionDuration : 0.5;

      // Ease in/out at section boundaries
      let easeMultiplier = 1;
      if (sectionProgress < 0.15) {
        // Smooth transition from previous section
        easeMultiplier = 0.5 + sectionProgress / 0.15 * 0.5;
      } else if (sectionProgress > 0.85) {
        // Prepare for next section
        easeMultiplier = 0.5 + (1 - sectionProgress) / 0.15 * 0.5;
      }

      // Add subtle vibrato
      const vibrato = Math.sin(2 * Math.PI * t * vibratoFreq) * vibratoAmp;

      // Build-up: gradual increase in first 10% of song
      const buildUp = t < duration * 0.10 ? 0.7 + (t / (duration * 0.10)) * 0.3 : 1;

      // Wind-down: gradual decrease in last 8% of song
      const windDown = t > duration * 0.92 ? 0.7 + ((duration - t) / (duration * 0.08)) * 0.3 : 1;

      let mult = lastMult * 0.15 + (energyMult * easeMultiplier + vibrato) * buildUp * windDown * 0.85;

      // Clamp to difficulty range
      mult = Math.max(profile.speedMin, Math.min(profile.speedMax, mult));

      // Only record meaningful changes
      if (Math.abs(mult - lastMult) >= 0.015 || t === 0) {
        speedMap.push({ time: Number(t.toFixed(2)), multiplier: Number(mult.toFixed(3)) });
      }
      lastMult = mult;
    }

    // Ensure start entry exists
    if (speedMap.length === 0 || speedMap[0].time > 0) {
      speedMap.unshift({ time: 0, multiplier: baseline });
    }

    return speedMap;
  }
}
