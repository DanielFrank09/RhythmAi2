// ─────────────────────────────────────────────────────────────────────────────
// BeatmapGenerator – Converts audio analysis into playable note sequences
// ─────────────────────────────────────────────────────────────────────────────
//
//  Pipeline:
//    1. Run BeatDetector on the AudioBuffer  → onsets + BPM
//    2. Compute per-band energy profile      → lane assignment
//    3. Detect sustained vocal/instrument segments → hold notes
//    4. Apply difficulty scaling              → note density / lane spread
//    5. Quantize to BPM-aware musical grid    → tight sync
//    6. Return deterministic BeatmapNote[]
//
//  Determinism guarantee:
//    Same AudioBuffer + same Difficulty → identical output, every time.
//    No Math.random() – all "randomness" is derived from audio data via
//    a seeded PRNG keyed on a hash of the PCM content.
//
// ─────────────────────────────────────────────────────────────────────────────

import { BeatDetector, type DetectedBeat, type BeatDetectionResult } from '../audio/BeatDetector';

// ── Public types ─────────────────────────────────────────────────────────────

export type Difficulty = 'easy' | 'medium' | 'hard' | 'extreme' | 'deadly';

/** Hold note duration categories. */
export type HoldDuration = 'short' | 'medium' | 'long';

/** A single note in the generated beatmap. */
export interface BeatmapNote {
  /** Hit time in seconds from the start of the track. */
  time: number;
  /** Zero-based lane index (0 … laneCount-1). */
  lane: number;
  /** If present, this is a hold note with the given duration in seconds. */
  holdDuration?: number;
  /** Category of hold note for scoring purposes. */
  holdType?: HoldDuration;
}

/** Full output from the generator. */
export interface GeneratedBeatmap {
  notes: BeatmapNote[];
  bpm: number;
  duration: number;
  difficulty: Difficulty;
  laneCount: number;
  /** Optional adaptive speed map: time-ordered multiplier changes */
  speedMap?: Array<{ time: number; multiplier: number }>;
}

/** Tuning knobs exposed to callers. */
export interface BeatmapGeneratorConfig {
  /** Number of playable lanes. Default 4. */
  laneCount: number;

  /**
   * Frequency band boundaries (Hz) used for lane mapping.
   * Length must equal laneCount + 1.
   * Default for 4 lanes: [0, 250, 2000, 6000, 22050]
   *   lane 0 = sub-bass / kick
   *   lane 1 = bass / snare body
   *   lane 2 = mids / vocals / guitar
   *   lane 3 = highs / cymbals / hats
   */
  bandBoundaries: number[];

  /** Quantize notes to the nearest grid division (seconds). 0 = no quantize. */
  quantizeGrid: number;
}

// ── Difficulty presets ───────────────────────────────────────────────────────

interface DifficultyProfile {
  /** BeatDetector sensitivity (0–1). Higher = more onsets. */
  sensitivity: number;
  /** Minimum gap between notes in the same lane (seconds). */
  minLaneGap: number;
  /** Minimum gap between any two notes (seconds). */
  minGlobalGap: number;
  /** Max simultaneous notes (chords). 1 = single notes only. */
  maxChordSize: number;
  /** Fraction of detected onsets to keep (0–1). */
  densityFactor: number;
  /** Number of active lanes (chosen from the centre outward). */
  activeLanes: number;
  /** Strength threshold – ignore beats below this (0–1). */
  strengthFloor: number;
  /** Fraction of sustains to convert to holds (0-1). */
  holdFraction: number;
  /** Minimum sustain duration (seconds) to qualify for a hold note. */
  minSustainDuration: number;
  /** How strongly local beat loudness affects adaptive speed (higher => stronger) */
  strengthSensitivity: number;
}

const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: {
    sensitivity: 0.35,
    minLaneGap: 0.6,
    minGlobalGap: 0.4,
    maxChordSize: 1,
    densityFactor: 0.35,
    activeLanes: 3,
    strengthFloor: 0.32,
    holdFraction: 0.55,
    minSustainDuration: 0.6,
    strengthSensitivity: 0.20,
  },
  medium: {
    sensitivity: 0.58,
    minLaneGap: 0.3,
    minGlobalGap: 0.2,
    maxChordSize: 2,
    densityFactor: 0.68,
    activeLanes: 4,
    strengthFloor: 0.14,
    holdFraction: 0.68,
    minSustainDuration: 0.4,
    strengthSensitivity: 0.35,
  },
  hard: {
    sensitivity: 0.72,
    minLaneGap: 0.22,
    minGlobalGap: 0.15,
    maxChordSize: 2,
    densityFactor: 0.76,
    activeLanes: 4,
    strengthFloor: 0.12,
    holdFraction: 0.72,
    minSustainDuration: 0.35,
    // Boosted: higher sensitivity for punchier beat-drop speed response
    strengthSensitivity: 0.70,
  },
  extreme: {
    // Nerfed: wider gaps, lower density, smaller chords for playable challenge
    sensitivity: 0.74,
    minLaneGap: 0.20,
    minGlobalGap: 0.14,
    maxChordSize: 2,
    densityFactor: 0.80,
    activeLanes: 4,
    strengthFloor: 0.10,
    holdFraction: 0.82,
    minSustainDuration: 0.3,
    strengthSensitivity: 0.45,
  },
  deadly: {
    // Nerfed: still hardest but now playable. Wider gaps, fewer chords,
    // lower density so it's demanding without being impossible.
    sensitivity: 0.82,
    minLaneGap: 0.16,
    minGlobalGap: 0.11,
    maxChordSize: 3,
    densityFactor: 0.85,
    activeLanes: 4,
    strengthFloor: 0.08,
    holdFraction: 0.90,
    minSustainDuration: 0.22,
    strengthSensitivity: 0.50,
  },
};

// ── Default config ───────────────────────────────────────────────────────────

const DEFAULT_BAND_BOUNDARIES_4 = [0, 250, 2000, 6000, 22050];

function defaultConfig(laneCount: number): BeatmapGeneratorConfig {
  return {
    laneCount,
    bandBoundaries: laneCount === 4
      ? DEFAULT_BAND_BOUNDARIES_4
      : buildEqualBands(laneCount, 22050),
    quantizeGrid: 0,
  };
}

/** Fallback: logarithmically spaced bands when no explicit boundaries given. */
function buildEqualBands(lanes: number, nyquist: number): number[] {
  const bands: number[] = [0];
  const logMin = Math.log2(60);       // ~60 Hz lower bound
  const logMax = Math.log2(nyquist);
  for (let i = 1; i <= lanes; i++) {
    bands.push(Math.round(2 ** (logMin + (logMax - logMin) * (i / lanes))));
  }
  return bands;
}

// ── Sustained note segment ──────────────────────────────────────────────────

/** A detected segment of sustained audio energy (held vocal, instrument, etc.) */
interface SustainSegment {
  /** Start time in seconds */
  start: number;
  /** End time in seconds */
  end: number;
  /** Duration in seconds */
  duration: number;
  /** Average energy level during the sustain (0-1) */
  energy: number;
  /** Dominant frequency band index */
  dominantBand: number;
}

// ── Generator ────────────────────────────────────────────────────────────────

export class BeatmapGenerator {
  private config: BeatmapGeneratorConfig;

  constructor(config?: Partial<BeatmapGeneratorConfig>) {
    const laneCount = config?.laneCount ?? 4;
    const defaults = defaultConfig(laneCount);
    this.config = {
      ...defaults,
      ...config,
      // Ensure boundaries match lane count
      bandBoundaries: config?.bandBoundaries?.length === laneCount + 1
        ? config.bandBoundaries
        : defaults.bandBoundaries,
    };
  }

  /**
   * Generate a beatmap from a decoded AudioBuffer.
   *
   * Deterministic: identical AudioBuffer + difficulty → identical output.
   * 
   * @param audioBuffer - The decoded audio data
   * @param difficulty - Game difficulty level
   * @param onProgress - Optional callback to track generation progress (0-100)
   */
  generate(
    audioBuffer: AudioBuffer, 
    difficulty: Difficulty,
    onProgress?: (progress: number) => void
  ): GeneratedBeatmap {
    const profile = DIFFICULTY_PROFILES[difficulty];

    onProgress?.(5); // Starting...

    // ── 1. Beat / onset detection ──────────────────────────────────────────
    const detector = new BeatDetector({
      sensitivity: profile.sensitivity,
      minOnsetGap: profile.minGlobalGap,
    });
    const detection: BeatDetectionResult = detector.detect(audioBuffer);

    onProgress?.(25); // Beat detection complete

    // ── 1b. Vocal onset detection ────────────────────────────────────────────
    //    Run a separate spectral flux pass focused only on the vocal frequency
    //    range (180-4500 Hz). This catches syllable/word onsets that the
    //    full-spectrum detector misses in songs with weak percussion but
    //    strong vocals. Merge any new onsets into the beat list.
    const vocalOnsets = this.detectVocalOnsets(audioBuffer, profile.minGlobalGap);
    const existingTimes = new Set(detection.beats.map(b => Math.round(b.time * 100)));
    let mergedNewOnsets = 0;
    for (const vo of vocalOnsets) {
      // Only add if no existing beat is within minGlobalGap
      const key = Math.round(vo.time * 100);
      let tooClose = existingTimes.has(key);
      if (!tooClose) {
        for (const eb of detection.beats) {
          if (Math.abs(eb.time - vo.time) < profile.minGlobalGap) {
            tooClose = true;
            break;
          }
        }
      }
      if (!tooClose) {
        detection.beats.push(vo);
        existingTimes.add(key);
        mergedNewOnsets++;
      }
    }
    if (mergedNewOnsets > 0) {
      detection.beats.sort((a, b) => a.time - b.time);
    }

    onProgress?.(27); // Vocal onset detection complete

    // ── 2. Filter by strength floor ────────────────────────────────────────
    let beats = detection.beats.filter(b => b.strength >= profile.strengthFloor);

    onProgress?.(28); // Filtering complete

    // ── 2b. Vocal-focused beat weighting ───────────────────────────────────
    //    Compute vocal frequency energy (200Hz–4kHz) at each beat's time.
    //    If the song is vocally dominant, boost vocal-aligned beats so they
    //    survive density scaling. This creates beatmaps that follow singing.
    const vocalWeights = this.computeVocalWeights(audioBuffer, beats);
    const avgVocalWeight = vocalWeights.length > 0
      ? vocalWeights.reduce((s, w) => s + w, 0) / vocalWeights.length
      : 0.5;
    const isVocalSong = avgVocalWeight > 0.30;

    if (isVocalSong) {
      for (let i = 0; i < beats.length; i++) {
        const vw = vocalWeights[i];
        if (vw > 0.35) {
          // Boost vocal beats so they survive density culling
          beats[i] = { ...beats[i], strength: Math.min(1, beats[i].strength * (1 + vw * 0.65)) };
        } else {
          // Slightly demote non-vocal beats
          beats[i] = { ...beats[i], strength: beats[i].strength * 0.82 };
        }
      }
    }

    onProgress?.(30); // Vocal weighting complete

    // ── 3. Density scaling – keep only a fraction of onsets ────────────────
    beats = this.applyDensity(beats, profile.densityFactor);

    onProgress?.(35); // Density scaling complete

    // ── 4. Compute per-band energy for lane assignment ─────────────────────
    const bandEnergies = this.computeBandEnergies(audioBuffer);

    onProgress?.(45); // Band energy analysis complete

    // ── 5. Detect sustained audio segments (held vocals, long notes) ───────
    const sustains = this.detectSustainedSegments(
      audioBuffer, detection.beats, profile.minSustainDuration,
    );

    onProgress?.(60); // Sustain detection complete

    // ── 6. Derive deterministic seed from PCM data ─────────────────────────
    const seed = this.hashPCM(audioBuffer);
    const rng = this.createSeededRNG(seed);

    // ── 7. Assign lanes ────────────────────────────────────────────────────
    const activeLanes = Math.min(profile.activeLanes, this.config.laneCount);
    const laneOffset = Math.floor((this.config.laneCount - activeLanes) / 2);

    // Track recent assignments per lane to avoid clustering on one side.
    const recentAssignedTimes: number[][] = [];
    for (let i = 0; i < this.config.laneCount; i++) recentAssignedTimes.push([]);

    // Tweak usage decay & penalty based on difficulty to reduce spam
    let USAGE_DECAY_SECONDS = 8; // lookback window to penalize repeated usage
    let usagePenaltyFactor = 0.28; // larger = stronger spread
    if (difficulty === 'extreme') {
      USAGE_DECAY_SECONDS = 10;
      usagePenaltyFactor = 0.5;
    } else if (difficulty === 'deadly') {
      USAGE_DECAY_SECONDS = 12;
      usagePenaltyFactor = 0.7;
    }

    let notes: BeatmapNote[] = beats.map((beat) => {
      // prune old usages
      for (let l = 0; l < recentAssignedTimes.length; l++) {
        const arr = recentAssignedTimes[l];
        while (arr.length && arr[0] < beat.time - USAGE_DECAY_SECONDS) arr.shift();
      }

      const lane = this.assignLane(
        beat,
        bandEnergies,
        audioBuffer.sampleRate,
        activeLanes,
        laneOffset,
        rng,
        recentAssignedTimes,
        usagePenaltyFactor,
      );

      // record assignment time for balancing
      recentAssignedTimes[lane].push(beat.time);

      return { time: beat.time, lane };
    });

    onProgress?.(70); // Lane assignment complete

    // ── 8. Expand to chords for harder difficulties ────────────────────────
    if (profile.maxChordSize > 1) {
      notes = this.expandChords(notes, beats, profile, activeLanes, laneOffset, rng);
    }

    // Post-process to deconflict overly-aligned notes on very hard profiles
    notes = this.deconflictAlignedNotes(notes, profile, rng);

    // Additional pass: limit simultaneous note groups to reduce spam on
    // extreme/deadly difficulties. We group notes into short time bins and
    // keep at most `maxAllowed` notes per bin deterministically.
    const maxSimultaneous = (() => {
      // Prefer more conservative limits on the hardest difficulties
      if (difficulty === 'deadly') return Math.max(1, Math.min(profile.maxChordSize, activeLanes - 2));
      if (difficulty === 'extreme') return Math.max(1, Math.min(profile.maxChordSize, activeLanes - 1));
      return Math.min(profile.maxChordSize, activeLanes - 1);
    })();
    notes = this.limitSimultaneousNotes(notes, maxSimultaneous, 0.09);

    onProgress?.(75); // Chord expansion complete

    // ── 9. BPM-aware quantization for tight sync ───────────────────────────
    //    Snap notes to the nearest 1/16th note of the detected BPM.
    //    This keeps notes perfectly aligned with the actual beat grid.
    const bpmGrid = detection.bpm > 0 ? (60 / detection.bpm) / 4 : 0; // 1/16th note
    const quantizeGrid = this.config.quantizeGrid > 0
      ? this.config.quantizeGrid
      : bpmGrid;
    if (quantizeGrid > 0) {
      notes = this.quantize(notes, quantizeGrid);
    }

    onProgress?.(80); // Quantization complete

    // ── 10. Enforce minimum gaps per lane ──────────────────────────────────
    notes = this.enforceMinLaneGap(notes, profile.minLaneGap);

    // ── 11. Final sort by time ─────────────────────────────────────────────
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    onProgress?.(85); // Sort complete

    // ── 12. Convert sustained segments to hold notes ───────────────────────
    //    This is the core improvement: rather than randomly sprinkling holds,
    //    we detect WHERE the audio actually sustains (held vocals, long
    //    instrument notes, pads, etc.) and create hold notes for those.
    //    Also add occasional regular tap notes inside early sustained vocal
    //    regions for `hard` difficulty so intros with singing aren't pure
    //    holds with no playable taps.
    notes = this.applySustainHolds(notes, sustains, profile, rng, detection.beats, difficulty);

    // ── 12b. Add micro-hold patterns: short, musical hold notes (0.15-0.5s)
    //     These create rhythmic variety without spamming. The pass will
    //     convert occasional taps into short holds in dense regions or when
    //     small repetitive patterns are detected.
    notes = this.createMicroHolds(notes, profile, rng);

    onProgress?.(90); // Hold note generation complete

    // ── 13. Remove notes hidden inside hold note ranges ────────────────────
    //    Any tap note whose time falls within a hold note's active window
    //    (in the same lane) is invisible to the player and causes phantom
    //    misses. Remove them.
    notes = this.removeNotesInsideHolds(notes);

    // ── 14. Re-enforce lane gaps after hold insertion ──────────────────────
    notes = this.enforceMinLaneGap(notes, profile.minLaneGap);

    // ── 15. Final re-sort ──────────────────────────────────────────────────
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    // ── 16. Fill large gaps with hold notes ────────────────────────────────
    //    Some songs have long instrumental breaks / intros / outros with
    //    no detected onsets. Insert long hold notes so players aren't
    //    just staring at an empty highway for 5+ seconds.
    notes = this.fillLargeGaps(notes, detection.duration, activeLanes, laneOffset, rng, profile);

    // ── 17. Final re-sort ──────────────────────────────────────────────────
    notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

    // ── 18. Strip notes in the first 2 seconds so the player isn't bombarded ──
    notes = notes.filter(n => n.time >= 2.0);

    onProgress?.(100); // Complete!

    // Compute adaptive speed map based on local onset density, loudness, and BPM.
    // Calm baseline (~0.85) that responds dynamically to energy — quiet sections
    // genuinely slow down (as low as 0.60) while energetic sections ramp up to
    // 1.30x max. Creates an addictive push/pull rhythm feel.
    const speedMap: Array<{ time: number; multiplier: number }> = [];
    try {
      const win = 5.0; // 5s analysis window for smoother transitions
      const step = 0.8; // slide every 0.8s for finer resolution
      const avgDensity = detection.beats.length / Math.max(1, detection.duration);
      // Global average strength to compare against local windows
      const globalAvgStrength = detection.beats.length > 0
        ? detection.beats.reduce((s, b) => s + (b.strength ?? 0), 0) / detection.beats.length
        : 0;
      // Sensitivity for how much local loudness affects multiplier (per-difficulty)
      const strengthDampener = difficulty === 'hard' ? 0.90 : 0.78;
      const strengthSensitivity = (profile.strengthSensitivity ?? 0.3) * strengthDampener;
      // Calm baseline raised so even average sections feel peppy
      const calmBaseline = 1.12;
      let lastMult = calmBaseline;
      // Smoothing: lower = snappier response to energy changes
      const smoothing = difficulty === 'hard' ? 0.10 : 0.18;
      for (let t = 0; t < detection.duration; t += step) {
        const windowBeats = detection.beats.filter(b => b.time >= t && b.time < t + win);
        const count = windowBeats.length;
        const density = count / win; // beats per second
        const ratio = avgDensity > 0 ? density / avgDensity : 1;

        // Energy-based multiplier: deviation from calm baseline
        // Hard gets stronger density response for punchier beat drops
        const densityScale = difficulty === 'hard' ? 0.95 : 0.65;
        let mult = calmBaseline + (ratio - 1) * densityScale;

        // Compute local average strength and add gentle boost if local beats are louder
        const localAvgStrength = windowBeats.length > 0
          ? windowBeats.reduce((s, b) => s + (b.strength ?? 0), 0) / windowBeats.length
          : 0;
        const strengthDelta = localAvgStrength - globalAvgStrength;
        const strengthBoost = strengthDelta * strengthSensitivity * (difficulty === 'hard' ? 1.2 : 0.80);

        mult = mult + strengthBoost;

        // ── Dynamic BPM-based speed adjustment ─────────────────────────
        // Compute local tempo from inter-onset intervals in this window.
        // If local BPM is faster than global, speed up slightly; if slower, slow down.
        if (windowBeats.length >= 3 && detection.bpm > 0) {
          const intervals: number[] = [];
          for (let i = 1; i < windowBeats.length; i++) {
            intervals.push(windowBeats[i].time - windowBeats[i - 1].time);
          }
          intervals.sort((a, b) => a - b);
          const medianInterval = intervals[Math.floor(intervals.length / 2)];
          const localBPM = medianInterval > 0 ? 60 / medianInterval : detection.bpm;
          const bpmRatio = localBPM / detection.bpm;
          // BPM influence: hard gets stronger tempo-driven speed changes
          const bpmInfluence = difficulty === 'hard' ? 0.50 : 0.35;
          mult = mult * (1 + (bpmRatio - 1) * bpmInfluence);
        }

        // Floors raised — even quiet sections stay fast; peaks go higher
        let minClamp = 0.88;
        let maxClamp = 1.20;
        if (difficulty === 'hard') {
          minClamp = 0.95;
          maxClamp = 1.35; // capped to match engine max speed
          const allowDeepDip = ratio < 0.5 && strengthDelta < -0.15;
          if (!allowDeepDip && mult < 1.00) mult = 1.00;
        } else if (difficulty === 'extreme' || difficulty === 'deadly') {
          minClamp = 0.92;
          maxClamp = 1.30;
        }

        // Clamp to allowed range
        mult = Math.max(minClamp, Math.min(maxClamp, mult));

        // Smooth transition: blend with previous value for organic feel
        mult = lastMult * smoothing + mult * (1 - smoothing);
        mult = Math.max(minClamp, Math.min(maxClamp, mult));

        // Only record meaningful changes to avoid jitter
        if (Math.abs(mult - lastMult) >= 0.02) {
          speedMap.push({ time: Math.max(0, t), multiplier: Number(mult.toFixed(3)) });
          lastMult = mult;
        }
      }
      // Ensure start has a calm baseline entry
      if (speedMap.length === 0 || speedMap[0].time > 0) {
        speedMap.unshift({ time: 0, multiplier: calmBaseline });
      }
    } catch (e) {
      // non-fatal; fall back to no speed map
    }

    return {
      notes,
      bpm: detection.bpm,
      duration: detection.duration,
      difficulty,
      laneCount: this.config.laneCount,
      speedMap: speedMap.length > 0 ? speedMap : undefined,
    };
  }

  // ── Band energy analysis ─────────────────────────────────────────────────

  /**
   * For each onset time we want to know which frequency band is dominant.
   * Pre-compute a coarse energy-per-band array from the full track.
   *
   * Returns: Float32Array[laneCount] with normalised energy per band.
   */
  private computeBandEnergies(buffer: AudioBuffer): Float32Array {
    const pcm = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const { bandBoundaries, laneCount } = this.config;
    const N = 2048;
    const hop = 1024;
    const frames = Math.floor((pcm.length - N) / hop) + 1;

    // Accumulate energy per band across all frames
    const totalEnergy = new Float32Array(laneCount);

    // Hann window
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    }

    const real = new Float32Array(N);
    const imag = new Float32Array(N);
    const hzPerBin = sampleRate / N;

    for (let f = 0; f < frames; f++) {
      const offset = f * hop;

      // Windowed frame
      for (let i = 0; i < N; i++) {
        real[i] = (pcm[offset + i] ?? 0) * win[i];
        imag[i] = 0;
      }

      this.fft(real, imag);

      // Accumulate magnitude into bands
      const binCount = N / 2;
      for (let bin = 0; bin < binCount; bin++) {
        const freq = bin * hzPerBin;
        const mag = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);

        for (let band = 0; band < laneCount; band++) {
          if (freq >= bandBoundaries[band] && freq < bandBoundaries[band + 1]) {
            totalEnergy[band] += mag;
            break;
          }
        }
      }
    }

    // Normalise to 0–1
    let maxE = 0;
    for (let i = 0; i < laneCount; i++) {
      if (totalEnergy[i] > maxE) maxE = totalEnergy[i];
    }
    if (maxE > 0) {
      for (let i = 0; i < laneCount; i++) {
        totalEnergy[i] /= maxE;
      }
    }

    return totalEnergy;
  }

  // ── Vocal weight analysis ────────────────────────────────────────────────

  /**
   * For each beat, compute what fraction of energy is in the vocal frequency
   * range (200 Hz – 4000 Hz). This covers fundamental frequencies and first
   * harmonics of most human singing voices (male and female).
   *
   * Returns a Float32Array of per-beat vocal weights in [0, 1].
   * A weight near 1.0 means the beat's energy is almost entirely vocal.
   */
  private computeVocalWeights(
    buffer: AudioBuffer,
    beats: DetectedBeat[],
  ): Float32Array {
    if (beats.length === 0) return new Float32Array(0);

    const pcm = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const N = 2048;
    const hzPerBin = sr / N;
    const vocalLow = 180;
    const vocalHigh = 4500;

    // Hann window
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    }

    const weights = new Float32Array(beats.length);

    for (let b = 0; b < beats.length; b++) {
      const centerSample = Math.floor(beats[b].time * sr);
      const offset = Math.max(0, centerSample - Math.floor(N / 2));
      if (offset + N > pcm.length) {
        weights[b] = 0.5; // default for edge beats
        continue;
      }

      const real = new Float32Array(N);
      const imag = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        real[i] = (pcm[offset + i] ?? 0) * win[i];
        imag[i] = 0;
      }
      this.fft(real, imag);

      let vocalEnergy = 0;
      let totalEnergy = 0;
      for (let bin = 0; bin < N / 2; bin++) {
        const freq = bin * hzPerBin;
        const mag = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);
        totalEnergy += mag;
        if (freq >= vocalLow && freq <= vocalHigh) {
          vocalEnergy += mag;
        }
      }

      weights[b] = totalEnergy > 0 ? vocalEnergy / totalEnergy : 0.5;
    }

    return weights;
  }

  // ── Vocal onset detection ──────────────────────────────────────────────────

  /**
   * Detect onsets specifically in the vocal frequency range (180–4500 Hz).
   * Uses spectral flux computed only from vocal-band FFT bins, with adaptive
   * thresholding to find syllable/word boundaries. This catches vocal onsets
   * that full-spectrum detection misses in songs with weak percussion.
   *
   * Returns DetectedBeat[] so results can be merged directly into the beat list.
   */
  private detectVocalOnsets(
    buffer: AudioBuffer,
    minGap: number,
  ): DetectedBeat[] {
    const pcm = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const N = 1024;
    const hop = 512;
    const numFrames = Math.floor((pcm.length - N) / hop) + 1;
    if (numFrames < 10) return [];

    const hzPerBin = sr / N;
    const vocalLowBin = Math.floor(180 / hzPerBin);
    const vocalHighBin = Math.min(Math.ceil(4500 / hzPerBin), N / 2 - 1);

    // Hann window
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    }

    // Compute vocal-band spectral flux
    const flux = new Float32Array(numFrames);
    let prevMag = new Float32Array(vocalHighBin - vocalLowBin + 1);

    for (let f = 0; f < numFrames; f++) {
      const offset = f * hop;
      const real = new Float32Array(N);
      const imag = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        real[i] = (pcm[offset + i] ?? 0) * win[i];
        imag[i] = 0;
      }
      this.fft(real, imag);

      // Only compute magnitude for vocal-band bins
      const mag = new Float32Array(vocalHighBin - vocalLowBin + 1);
      let fluxVal = 0;
      for (let bin = vocalLowBin; bin <= vocalHighBin; bin++) {
        const idx = bin - vocalLowBin;
        mag[idx] = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);
        const diff = mag[idx] - prevMag[idx];
        if (diff > 0) fluxVal += diff;
      }
      flux[f] = fluxVal;
      prevMag = mag;
    }

    // Adaptive peak-picking on vocal flux
    const windowSize = 10;
    const threshMult = 1.6; // slightly stricter than general detector to avoid noise
    let maxFlux = 0;
    for (let f = 0; f < numFrames; f++) {
      if (flux[f] > maxFlux) maxFlux = flux[f];
    }
    if (maxFlux === 0) return [];

    // Normalise
    for (let f = 0; f < numFrames; f++) flux[f] /= maxFlux;

    const onsets: DetectedBeat[] = [];
    let lastOnsetTime = -999;

    for (let f = windowSize; f < numFrames - 1; f++) {
      // Local average
      let sum = 0;
      for (let w = f - windowSize; w < f; w++) sum += flux[w];
      const localAvg = sum / windowSize;

      const threshold = localAvg * threshMult + 0.05;

      if (flux[f] > threshold && flux[f] > flux[f - 1] && flux[f] >= flux[f + 1]) {
        const time = (f * hop) / sr;
        if (time - lastOnsetTime >= minGap && time >= 1.0) {
          onsets.push({ time, strength: Math.min(1, flux[f] * 0.85) });
          lastOnsetTime = time;
        }
      }
    }

    return onsets;
  }

  // ── Lane assignment ──────────────────────────────────────────────────────

  /**
   * Assign a lane to a beat using musical patterns.
   * Creates recognizable patterns like waves, zigzags, and sequences
   * instead of random placements for more engaging gameplay.
   */
  private assignLane(
    beat: DetectedBeat,
    bandEnergies: Float32Array,
    _sampleRate: number,
    activeLanes: number,
    laneOffset: number,
    rng: () => number,
    recentAssignedTimes?: number[][],
    usagePenaltyFactor = 0.28,
  ): number {
    // Use beat time scaled to create pattern index
    const timeScale = beat.time * 2; // Scale factor for pattern speed
    const patternIndex16 = Math.floor(timeScale) % 16; // 16-step index
    const patternIndex8 = patternIndex16 % 8; // 8-step alias for patterns that expect 8 steps
    
    // Determine which frequency band is dominant (within active lanes)
    let dominantBand = 0;
    let maxEnergy = 0;
    for (let i = 0; i < activeLanes; i++) {
      const bandIdx = laneOffset + i;
      const energy = bandEnergies[bandIdx] ?? 0;
      if (energy > maxEnergy) {
        maxEnergy = energy;
        dominantBand = i;
      }
    }
    
    // Choose pattern based on beat strength and RNG seed
    // 28 patterns for maximal variety and addictive brain-tingling feel
    const patternChoice = Math.floor(rng() * 28);
    
    let lane: number;
    
    if (beat.strength > 0.7) {
      // Strong beats: prefer dominant band but factor in recent usage
      let bestScore = -Infinity;
      let bestLane = dominantBand;
      for (let i = 0; i < activeLanes; i++) {
        const bandIdx = laneOffset + i;
        const base = bandEnergies[bandIdx] ?? 0.001;
        const recentCount = recentAssignedTimes ? (recentAssignedTimes[laneOffset + i]?.length ?? 0) : 0;
        const score = base - recentCount * usagePenaltyFactor + rng() * 0.06;
        if (score > bestScore) {
          bestScore = score;
          bestLane = i;
        }
      }
      lane = bestLane;
    } else {
      // Regular beats: Use patterns
      switch (patternChoice) {
        case 0: // Wave pattern (0,1,2,3,3,2,1,0)
          if (patternIndex8 < 4) {
            lane = patternIndex8;
          } else {
            lane = 7 - patternIndex8;
          }
          break;
          
        case 1: // Zigzag pattern (0,2,1,3,1,2,0,2)
          lane = [0, 2, 1, 3, 1, 2, 0, 2][patternIndex8];
          break;
          
        case 2: // Sequential with repetition (0,0,1,1,2,2,3,3)
          lane = Math.floor(patternIndex16 / 2) % activeLanes;
          break;
          
        case 3: // Inward spiral (0,3,1,2,1,3,0,2)
          lane = [0, 3, 1, 2, 1, 3, 0, 2][patternIndex8] % activeLanes;
          break;
          
        case 4: // Staircase up (0,1,2,3 diagonal run)
          lane = patternIndex16 % activeLanes;
          break;
          
        case 5: // Bounce-back (0,1,2,3,2,1,0,1,2,3,2,1) – the addictive flow
          lane = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 3][patternIndex16] % activeLanes;
          break;
          
        case 6: // Gallop (same lane repeated then jump: 0,0,0,3,3,3,1,1)
          lane = [0, 0, 0, 3, 3, 3, 1, 1, 1, 2, 2, 2, 0, 0, 3, 3][patternIndex16] % activeLanes;
          break;
          
        case 7: // Trill (fast alternation between two lanes: 0,2,0,2,1,3,1,3)
          lane = [0, 2, 0, 2, 1, 3, 1, 3, 0, 2, 0, 2, 1, 3, 1, 3][patternIndex16] % activeLanes;
          break;
          
        case 8: // Cascade down then up (3,2,1,0,0,1,2,3) – reverse staircase
          lane = [3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 2, 3][patternIndex16] % activeLanes;
          break;
          
        case 9: // Butterfly (edges in, center out: 0,3,1,2,2,1,3,0)
          lane = [0, 3, 1, 2, 2, 1, 3, 0, 0, 3, 1, 2, 2, 1, 3, 0][patternIndex16] % activeLanes;
          break;
          
        case 10: // Pulse (center emphasis: 1,2,1,2,0,3,1,2)
          lane = [1, 2, 1, 2, 0, 3, 1, 2, 1, 2, 1, 2, 3, 0, 2, 1][patternIndex16] % activeLanes;
          break;
          
        case 11: // Call-and-response (left side, then right side mirror)
          lane = [0, 0, 1, 0, 3, 3, 2, 3, 0, 1, 0, 0, 3, 2, 3, 3][patternIndex16] % activeLanes;
          break;
          
        case 12: // Triplet flow (groups of 3 — hypnotic rolling feel)
          lane = [0, 1, 2, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1][patternIndex16] % activeLanes;
          break;
          
        case 13: // Syncopated groove (off-beat accents — brain-tingling)
          lane = [1, 0, 2, 0, 3, 1, 0, 2, 3, 0, 1, 3, 2, 0, 3, 1][patternIndex16] % activeLanes;
          break;
          
        case 14: // Rolling thunder (fast sweep left-to-right then hold)
          lane = [0, 1, 2, 3, 3, 3, 2, 1, 0, 0, 1, 2, 3, 3, 2, 0][patternIndex16] % activeLanes;
          break;
          
        case 15: // Heartbeat (double-tap rhythm like a heartbeat: ba-dum ba-dum)
          lane = [1, 2, 1, 2, 0, 3, 0, 3, 2, 1, 2, 1, 3, 0, 3, 0][patternIndex16] % activeLanes;
          break;
          
        case 16: // Double-tap cascade (pairs that flow down)
          lane = [0, 0, 1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1, 1, 0, 0][patternIndex16] % activeLanes;
          break;
          
        case 17: // Pendulum swing (wide arcs for a flowing groove)
          lane = [0, 1, 3, 2, 0, 2, 3, 1, 0, 1, 3, 2, 1, 3, 2, 0][patternIndex16] % activeLanes;
          break;

        // ── NEW brain-tingling patterns ──────────────────────────────────

        case 18: // Dopamine rush — accelerating sweep that builds anticipation
          lane = [0, 0, 1, 1, 2, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 3][patternIndex16] % activeLanes;
          break;

        case 19: // Mirror dance — left hand meets right hand symmetrically
          lane = [0, 3, 0, 3, 1, 2, 1, 2, 3, 0, 3, 0, 2, 1, 2, 1][patternIndex16] % activeLanes;
          break;

        case 20: // Heartbeat v2 — irregular pulse like an excited heartbeat
          lane = [1, 1, 2, 1, 1, 3, 2, 2, 0, 0, 1, 0, 0, 2, 3, 3][patternIndex16] % activeLanes;
          break;

        case 21: // Orbit — circular motion that loops hypnotically
          lane = [0, 1, 3, 2, 0, 1, 3, 2, 0, 1, 3, 2, 0, 1, 3, 2][patternIndex16] % activeLanes;
          break;

        case 22: // Tension-release — cluster then spread, builds & releases
          lane = [1, 2, 1, 2, 0, 1, 2, 3, 1, 2, 1, 2, 3, 2, 1, 0][patternIndex16] % activeLanes;
          break;

        case 23: // Shuffle groove — off-beat emphasis that makes you bob
          lane = [0, 2, 0, 3, 1, 3, 1, 0, 2, 0, 2, 3, 1, 3, 0, 2][patternIndex16] % activeLanes;
          break;

        case 24: // Stutter step — repeated hits with sudden jumps (ASMR tingle)
          lane = [0, 0, 0, 2, 3, 3, 3, 1, 2, 2, 2, 0, 1, 1, 1, 3][patternIndex16] % activeLanes;
          break;

        case 25: // Waterfall — cascading pours from one side to other
          lane = [0, 0, 1, 0, 1, 2, 1, 2, 3, 2, 3, 3, 2, 3, 2, 1][patternIndex16] % activeLanes;
          break;

        case 26: // Pinball — bouncing unpredictably but satisfying
          lane = [1, 3, 0, 2, 3, 1, 2, 0, 3, 0, 2, 1, 0, 3, 1, 2][patternIndex16] % activeLanes;
          break;

        default: // Climax pattern — builds inward then explodes out
          lane = [0, 3, 1, 2, 1, 2, 1, 2, 0, 3, 0, 3, 0, 1, 2, 3][patternIndex16] % activeLanes;
          break;
      }
      
      // Ensure lane is within active range
      lane = lane % activeLanes;

      // If chosen lane is overused recently, try to pick a nearby lane with better score
      if (recentAssignedTimes) {
        const chosenIdx = laneOffset + lane;
        const chosenCount = recentAssignedTimes[chosenIdx]?.length ?? 0;
        if (chosenCount > 0) {
          // find alternative with lower recent count and similar pattern score
          let alt: number | null = null;
          let altScore = -Infinity;
          for (let i = 0; i < activeLanes; i++) {
            const idx = laneOffset + i;
            const count = recentAssignedTimes[idx]?.length ?? 0;
            if (count < chosenCount) {
              const score = (bandEnergies[idx] ?? 0) - count * usagePenaltyFactor + rng() * 0.04;
              if (score > altScore) {
                altScore = score;
                alt = i;
              }
            }
          }
          if (alt !== null) lane = alt;
        }
      }
    }
    
    // Ensure we never return an out-of-range lane index. Defensive clamp
    const absLane = laneOffset + lane;
    const clamped = Math.max(0, Math.min(this.config.laneCount - 1, absLane));
    if (clamped !== absLane) {
      // Fallback: if our pattern computation somehow produced an invalid
      // lane (shouldn't happen), clamp to a valid lane to avoid runtime
      // errors like "Cannot read properties of undefined (reading 'push')".
      // A console warning helps during debugging.
      // eslint-disable-next-line no-console
      console.warn('[BeatmapGenerator] clamped invalid lane', { requested: absLane, clamped });
    }
    return clamped;
  }

  // ── Chord expansion ──────────────────────────────────────────────────────

  /**
   * On harder difficulties, strong beats can become 2- or 3-note chords.
   * A chord is multiple notes at the same timestamp in different lanes.
   */
  private expandChords(
    notes: BeatmapNote[],
    beats: DetectedBeat[],
    profile: DifficultyProfile,
    activeLanes: number,
    laneOffset: number,
    rng: () => number,
  ): BeatmapNote[] {
    const expanded: BeatmapNote[] = [];

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const beat = beats[i];
      expanded.push(note);

      // Only expand strong beats into chords
      if (!beat || beat.strength < 0.6) continue;

      let chordSize = Math.min(
        profile.maxChordSize,
        1 + Math.floor(beat.strength * (profile.maxChordSize - 1) + rng() * 0.5),
      );
      // Avoid filling all active lanes with a simultaneous chord — that's
      // unplayable at high speeds. Limit chord size to at most activeLanes-1.
      if (chordSize >= activeLanes) chordSize = Math.max(1, activeLanes - 1);

      const usedLanes = new Set<number>([note.lane]);
      for (let c = 1; c < chordSize; c++) {
        // Pick an adjacent unused lane
        let candidate = -1;
        const direction = rng() > 0.5 ? 1 : -1;
        for (let attempt = 0; attempt < activeLanes; attempt++) {
          const tryLane = note.lane + direction * (attempt + 1);
          if (
            tryLane >= laneOffset &&
            tryLane < laneOffset + activeLanes &&
            !usedLanes.has(tryLane)
          ) {
            candidate = tryLane;
            break;
          }
          // Try opposite direction
          const tryLane2 = note.lane - direction * (attempt + 1);
          if (
            tryLane2 >= laneOffset &&
            tryLane2 < laneOffset + activeLanes &&
            !usedLanes.has(tryLane2)
          ) {
            candidate = tryLane2;
            break;
          }
        }
        if (candidate >= 0) {
          usedLanes.add(candidate);
          // For high difficulties, slightly stagger added chord notes in time
          // to create arpeggio-like patterns instead of raw simultaneous hits.
          let timeOffset = 0;
          if (profile.maxChordSize >= 3) {
            // extreme/deadly/higher: small stagger up to ±0.08s
            const maxStagger = profile.maxChordSize >= 4 ? 0.08 : 0.06;
            timeOffset = (rng() - 0.5) * maxStagger;
          }
          expanded.push({ time: note.time + timeOffset, lane: candidate });
        }
      }
    }

    return expanded;
  }

  /**
   * Spread large simultaneous note groups into small arpeggios / staggered
   * patterns so deadly/extreme maps feel musical and playable at high speed.
   */
  private deconflictAlignedNotes(notes: BeatmapNote[], profile: DifficultyProfile, rng: () => number): BeatmapNote[] {
    if (notes.length === 0) return notes;

    // Group notes by exact time (use a Map keyed by the raw time)
    const timeMap = new Map<number, BeatmapNote[]>();
    for (const n of notes) {
      const arr = timeMap.get(n.time) ?? [];
      arr.push(n);
      timeMap.set(n.time, arr);
    }

    const result: BeatmapNote[] = [];

    for (const [, group] of timeMap.entries()) {
      if (group.length <= 1) {
        result.push(...group);
        continue;
      }

      // Only apply for high-density/chordy difficulties
      if (profile.maxChordSize < 3) {
        result.push(...group);
        continue;
      }

      const n = group.length;
      // If group covers nearly all lanes, we'll stagger; else keep as-is
      // Compute a reasonable stagger step: deadly -> 0.09, extreme -> 0.06
      const staggerBase = profile.maxChordSize >= 4 ? 0.09 : 0.06;

      // Sort group by lane for predictable arpeggio (or randomize slightly)
      if (rng() > 0.5) group.sort((a, b) => a.lane - b.lane);
      else group.sort((a, b) => b.lane - a.lane);

      for (let i = 0; i < group.length; i++) {
        const offset = (i - (n - 1) / 2) * staggerBase;
        const newTime = Math.max(0, group[i].time + offset);
        result.push({ ...group[i], time: Number(newTime.toFixed(4)) });
      }
    }

    // Return sorted by time
    result.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return result;
  }

  // ── Sustained segment detection ──────────────────────────────────────────

  /**
   * Detect segments of sustained audio energy — these correspond to held
   * vocals, long instrument notes, pads, sustained guitar, synth holds, etc.
   *
   * Algorithm:
   *   1. Compute short-time RMS energy in ~20ms windows
   *   2. Compute spectral flux (transient-ness) per window
   *   3. Look for regions where RMS energy stays above a threshold
   *      BUT spectral flux is LOW (= no new attacks, just sustain)
   *   4. Merge adjacent sustain windows into segments
   *   5. Filter by minimum duration
   *
   * Also tracks dominant frequency band per segment so the hold note
   * is assigned to the correct lane.
   */
  private detectSustainedSegments(
    buffer: AudioBuffer,
    beats: DetectedBeat[],
    minDuration: number,
  ): SustainSegment[] {
    const pcm = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const { laneCount, bandBoundaries } = this.config;

    // Analysis params
    const windowSize = Math.round(sr * 0.025); // 25ms windows
    const hopSize = Math.round(sr * 0.010);    // 10ms hop → fine resolution
    const numFrames = Math.floor((pcm.length - windowSize) / hopSize) + 1;
    if (numFrames < 10) return [];

    // 1. Compute per-frame RMS energy and spectral flux
    const rms = new Float32Array(numFrames);
    const flux = new Float32Array(numFrames);

    // Hann window
    const win = new Float32Array(windowSize);
    for (let i = 0; i < windowSize; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
    }

    // For spectral flux we use a small FFT
    const fftN = 512;
    const hzPerBin = sr / fftN;
    let prevMag = new Float32Array(fftN / 2);

    // Per-frame band energies for dominant-band tracking
    const frameBandEnergies: Float32Array[] = [];

    for (let f = 0; f < numFrames; f++) {
      const offset = f * hopSize;

      // RMS
      let sumSq = 0;
      for (let i = 0; i < windowSize; i++) {
        const s = (pcm[offset + i] ?? 0) * win[i];
        sumSq += s * s;
      }
      rms[f] = Math.sqrt(sumSq / windowSize);

      // FFT for spectral flux + band energy
      const real = new Float32Array(fftN);
      const imag = new Float32Array(fftN);
      const n = Math.min(windowSize, fftN);
      for (let i = 0; i < n; i++) {
        real[i] = (pcm[offset + i] ?? 0) * (i < win.length ? win[i] : 0);
      }
      this.fft(real, imag);

      const mag = new Float32Array(fftN / 2);
      const bandE = new Float32Array(laneCount);
      let fluxVal = 0;
      for (let bin = 0; bin < fftN / 2; bin++) {
        mag[bin] = Math.sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);
        const diff = mag[bin] - prevMag[bin];
        if (diff > 0) fluxVal += diff;

        const freq = bin * hzPerBin;
        for (let band = 0; band < laneCount; band++) {
          if (freq >= bandBoundaries[band] && freq < bandBoundaries[band + 1]) {
            bandE[band] += mag[bin];
            break;
          }
        }
      }
      flux[f] = fluxVal;
      prevMag = mag;
      frameBandEnergies.push(bandE);
    }

    // 2. Normalise RMS and flux to 0-1
    let maxRMS = 0, maxFlux = 0;
    for (let f = 0; f < numFrames; f++) {
      if (rms[f] > maxRMS) maxRMS = rms[f];
      if (flux[f] > maxFlux) maxFlux = flux[f];
    }
    if (maxRMS > 0) for (let f = 0; f < numFrames; f++) rms[f] /= maxRMS;
    if (maxFlux > 0) for (let f = 0; f < numFrames; f++) flux[f] /= maxFlux;

    // 3. Mark frames as "sustain" if energy is above threshold AND flux is low
    //    (high energy = something is sounding; low flux = no new onset = sustain)
    const rmsThreshold = 0.12;  // minimum energy to be considered "sounding" (more sensitive)
    const fluxCeiling = 0.30;   // maximum flux to be considered "sustained" (slightly more lenient)
    const isSustain = new Uint8Array(numFrames);

    // Also exclude frames that are too close to a detected beat/onset
    // (those are attack transients, not sustains)
    const beatTimes = new Set<number>();
    for (const b of beats) {
      // Mark a ±30ms zone around each beat as "transient"
      const frameIdx = Math.round(b.time / (hopSize / sr));
      for (let off = -3; off <= 3; off++) {
        beatTimes.add(frameIdx + off);
      }
    }

    for (let f = 0; f < numFrames; f++) {
      if (rms[f] >= rmsThreshold && flux[f] <= fluxCeiling && !beatTimes.has(f)) {
        isSustain[f] = 1;
      }
    }

    // 4. Merge adjacent sustain frames into segments
    const segments: SustainSegment[] = [];
    let segStart = -1;

    for (let f = 0; f <= numFrames; f++) {
      if (f < numFrames && isSustain[f]) {
        if (segStart < 0) segStart = f;
      } else {
        if (segStart >= 0) {
          const startTime = (segStart * hopSize) / sr;
          const endTime = (f * hopSize) / sr;
          const duration = endTime - startTime;

          if (duration >= minDuration) {
            // Average energy across the segment
            let avgEnergy = 0;
            const bandAccum = new Float32Array(laneCount);
            for (let i = segStart; i < f; i++) {
              avgEnergy += rms[i];
              for (let b = 0; b < laneCount; b++) {
                bandAccum[b] += frameBandEnergies[i][b];
              }
            }
            avgEnergy /= (f - segStart);

            // Dominant band
            let domBand = 0;
            let domVal = 0;
            for (let b = 0; b < laneCount; b++) {
              if (bandAccum[b] > domVal) {
                domVal = bandAccum[b];
                domBand = b;
              }
            }

            segments.push({
              start: startTime,
              end: endTime,
              duration,
              energy: avgEnergy,
              dominantBand: domBand,
            });
          }
          segStart = -1;
        }
      }
    }

    return segments;
  }

  // ── Apply sustain-detected hold notes ────────────────────────────────────

  /**
   * Convert tap notes that fall within detected sustain segments into hold notes.
   * The hold duration is derived from the actual sustained audio, not random.
   *
   * Rules:
   * - If a tap note's time falls within a sustain segment, convert it to a hold
   *   whose duration matches the remaining sustain length
   * - Ensure holds don't overlap with the next note in the same lane
   * - Apply difficulty-based holdFraction to control how many sustains→holds
   * - Classify hold type (short/medium/long) from actual duration
   */
  private applySustainHolds(
    notes: BeatmapNote[],
    sustains: SustainSegment[],
    profile: DifficultyProfile,
    rng: () => number,
    fullDetectedBeats?: DetectedBeat[],
    difficulty?: Difficulty,
  ): BeatmapNote[] {
    if (notes.length < 10 || sustains.length === 0) return notes;

    // Build per-lane time index for "next note" lookups
    const laneNotes = new Map<number, number[]>();
    for (const note of notes) {
      if (!laneNotes.has(note.lane)) laneNotes.set(note.lane, []);
      laneNotes.get(note.lane)!.push(note.time);
    }
    for (const times of laneNotes.values()) {
      times.sort((a, b) => a - b);
    }

    const getNextNoteTime = (lane: number, afterTime: number): number => {
      const times = laneNotes.get(lane);
      if (!times) return Infinity;
      for (const t of times) {
        if (t > afterTime + 0.05) return t;
      }
      return Infinity;
    };

    // Beat grid for snapping hold end-times to musical boundaries
    const beatTimes = (fullDetectedBeats ?? []).map(b => b.time).sort((a, b) => a - b);
    const snapToNearestBeat = (time: number, minTime: number): number => {
      if (beatTimes.length === 0) return time;
      let best = time;
      let bestDist = Infinity;
      for (const bt of beatTimes) {
        if (bt < minTime) continue;
        const d = Math.abs(bt - time);
        if (d < bestDist) { bestDist = d; best = bt; }
        if (bt > time + 0.3) break; // no need to search further
      }
      return bestDist < 0.2 ? best : time; // only snap if close enough
    };

    // Sort sustains by start time for binary-search-like matching
    sustains.sort((a, b) => a.start - b.start);

    let holdCount = 0;
    let lastHoldEnd = -999;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.holdDuration) continue; // already a hold

      // Find a sustain segment that contains this note's time
      const sustain = this.findSustainAt(sustains, note.time);
      if (!sustain) continue;

      // Allow notes within the first 40% of the sustain (was 0.5s fixed)
      // This catches notes that line up mid-sustain for better coverage
      const maxEntry = Math.max(0.5, sustain.duration * 0.4);
      if (note.time - sustain.start > maxEntry) continue;

      // Probabilistic: only convert `holdFraction` of qualifying notes
      if (rng() > profile.holdFraction) continue;

      // Don't create holds too close together
      if (note.time < lastHoldEnd + 0.5) continue;

      // Calculate hold duration = remaining sustain from note's time to segment end
      let holdDuration = sustain.end - note.time;

      // Clamp to sane range
      holdDuration = Math.max(0.25, Math.min(holdDuration, 4.0));

      // Ensure hold doesn't overlap next note in same lane (leave 0.15s gap)
      const nextTime = getNextNoteTime(note.lane, note.time);
      const maxDuration = nextTime - note.time - 0.15;
      if (maxDuration < 0.25) continue; // not enough room

      holdDuration = Math.min(holdDuration, maxDuration);

      // Snap hold end to nearest beat for musical feel
      const rawEnd = note.time + holdDuration;
      const snappedEnd = snapToNearestBeat(rawEnd, note.time + 0.2);
      holdDuration = Math.max(0.25, Math.min(snappedEnd - note.time, maxDuration));

      // Classify
      let holdType: HoldDuration;
      if (holdDuration <= 0.7) holdType = 'short';
      else if (holdDuration <= 1.5) holdType = 'medium';
      else holdType = 'long';

      notes[i] = {
        ...note,
        holdDuration,
        holdType,
      };
      holdCount++;
      lastHoldEnd = note.time + holdDuration;
    }

    // Add extra regular taps inside early sustains for 'hard' difficulty.
    // This helps vocal-led intros (e.g. Imogen Heap - Headlock) where
    // the detection sometimes produces only holds. We inject taps at
    // detected beat times within the sustain, mapped to a nearby lane.
    try {
      if (difficulty === 'hard' && Array.isArray(fullDetectedBeats) && fullDetectedBeats.length > 0) {
        const introCutoff = 18; // seconds — consider first 18s as intro region
        const extraNotes: BeatmapNote[] = [];
        for (const s of sustains) {
          if (s.start > introCutoff) break; // only early sustains
          // Find detected beats inside this sustain (use full detection list)
          const innerBeats = fullDetectedBeats.filter(b => b.time >= s.start && b.time <= s.end + 0.001);
          if (innerBeats.length === 0) continue;

          for (const b of innerBeats) {
            // Skip if there's already a tap very near this time
            const nearby = notes.find(n => Math.abs(n.time - b.time) < 0.08);
            if (nearby) continue;

            // Choose a lane near the sustain's dominant band (shift by +1 to avoid same-lane hold)
            const baseLane = Math.max(0, Math.min(this.config.laneCount - 1, s.dominantBand));
            let lane = Math.min(this.config.laneCount - 1, baseLane + 1);
            if (lane === baseLane && baseLane > 0) lane = baseLane - 1;

            extraNotes.push({ time: b.time, lane });
          }
        }

        if (extraNotes.length > 0) {
          notes = [...notes, ...extraNotes];
          notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
        }
      }
    } catch (e) {
      // Non-critical - if anything goes wrong, just ignore extra injection
    }

    const minHoldTarget = Math.max(1, Math.floor(notes.length * this.getMinimumHoldRatio(profile)));
    if (holdCount < minHoldTarget) {
      return this.ensureMinimumHolds(notes, profile, rng, minHoldTarget - holdCount);
    }

    return notes;
  }

  private getMinimumHoldRatio(profile: DifficultyProfile): number {
    if (profile.minLaneGap >= 0.6) return 0.04;   // easy
    if (profile.minLaneGap >= 0.3) return 0.07;   // medium
    return 0.10;                                  // hard
  }

  private ensureMinimumHolds(
    notes: BeatmapNote[],
    profile: DifficultyProfile,
    rng: () => number,
    needed: number,
  ): BeatmapNote[] {
    if (needed <= 0) return notes;

    const holdCandidates = notes
      .map((note, index) => ({ note, index }))
      .filter(({ note }) => !note.holdDuration)
      .sort((a, b) => a.note.time - b.note.time);

    if (holdCandidates.length === 0) return notes;

    const laneTimes = new Map<number, number[]>();
    for (const note of notes) {
      if (!laneTimes.has(note.lane)) laneTimes.set(note.lane, []);
      laneTimes.get(note.lane)!.push(note.time);
    }
    for (const times of laneTimes.values()) {
      times.sort((a, b) => a - b);
    }

    const maxByDifficulty = profile.minLaneGap >= 0.6
      ? { min: 0.35, max: 0.7 }
      : profile.minLaneGap >= 0.3
        ? { min: 0.4, max: 1.0 }
        : { min: 0.45, max: 1.35 };

    const usedWindows: Array<{ start: number; end: number }> = [];

    const getNextTimeInLane = (lane: number, after: number): number => {
      const times = laneTimes.get(lane) ?? [];
      for (const time of times) {
        if (time > after + 0.01) return time;
      }
      return Infinity;
    };

    let added = 0;
    for (let i = 0; i < holdCandidates.length && added < needed; i++) {
      const { note, index } = holdCandidates[i];

      if (i % 2 === 1 && rng() < 0.5) continue;

      const nextTime = getNextTimeInLane(note.lane, note.time);
      const maxDurationByLane = Math.max(0, nextTime - note.time - 0.15);
      const durationCap = Math.min(maxByDifficulty.max, maxDurationByLane);
      if (durationCap < maxByDifficulty.min) continue;

      const candidateDuration = Math.max(
        maxByDifficulty.min,
        Math.min(durationCap, maxByDifficulty.min + rng() * (durationCap - maxByDifficulty.min)),
      );

      const start = note.time;
      const end = note.time + candidateDuration;
      const overlaps = usedWindows.some((window) => start < window.end + 0.35 && end > window.start - 0.2);
      if (overlaps) continue;

      let holdType: HoldDuration;
      if (candidateDuration <= 0.7) holdType = 'short';
      else if (candidateDuration <= 1.5) holdType = 'medium';
      else holdType = 'long';

      notes[index] = {
        ...note,
        holdDuration: candidateDuration,
        holdType,
      };

      usedWindows.push({ start, end });
      added++;
    }

    return notes;
  }

  /**
   * Create short 'micro' hold notes to add musical variety without spamming.
   * - Converts occasional taps into 0.15-0.5s holds in dense windows.
   * - Converts alternating notes in tight same-lane sequences to short holds.
   */
  private createMicroHolds(
    notes: BeatmapNote[],
    profile: DifficultyProfile,
    rng: () => number,
  ): BeatmapNote[] {
    if (notes.length < 8) return notes;

    const microFracByDiff: Record<string, number> = {
      easy: 0.04,
      medium: 0.08,
      hard: 0.14,
      extreme: 0.20,
      deadly: 0.28,
    };
    const microFrac = microFracByDiff[(Object.keys(DIFFICULTY_PROFILES) as string[]).find(k => DIFFICULTY_PROFILES[k as Difficulty] === profile) as string] ?? microFracByDiff.medium;

    // Build per-lane sorted indices for quick neighbor queries
    const laneTimes = new Map<number, { idx: number; time: number }[]>();
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (!laneTimes.has(n.lane)) laneTimes.set(n.lane, []);
      laneTimes.get(n.lane)!.push({ idx: i, time: n.time });
    }

    const result = [...notes];
    const usedWindows: Array<{ start: number; end: number }> = [];

    // 1) Dense-window conversion: slide 1s window and convert up to one note per window
    const WINDOW = 1.0;
    const STEP = 0.25;
    const times = result.map((n) => n.time);
    for (let t = times[0]; t <= times[times.length - 1]; t += STEP) {
      const windowNotes = result.filter(n => n.time >= t && n.time < t + WINDOW && !n.holdDuration);
      if (windowNotes.length === 0) continue;
      const density = windowNotes.length / WINDOW;
      // Only consider denser regions
      if (density < 2.5) continue;

      // Probabilistic convert based on microFrac
      if (rng() > microFrac) continue;

      // Pick candidate note (median index) and try to convert
      const candidate = windowNotes[Math.floor(windowNotes.length / 2)];
      const i = result.indexOf(candidate);
      if (i < 0) continue;

      // Ensure we don't create overlapping micro-holds
      const start = candidate.time;
      const end = start + 0.25 + rng() * 0.2; // 0.25-0.45s
      const overlaps = usedWindows.some(w => start < w.end + 0.2 && end > w.start - 0.15);
      if (overlaps) continue;

      // Ensure enough gap to next note in same lane
      const lane = candidate.lane;
      const laneArr = laneTimes.get(lane) ?? [];
      const posInLane = laneArr.findIndex(x => x.time === candidate.time && x.idx === i);
      const nextTime = posInLane >= 0 && posInLane < laneArr.length - 1 ? laneArr[posInLane + 1].time : Infinity;
      if (nextTime - start < 0.18) continue;

      result[i] = { ...result[i], holdDuration: Number((end - start).toFixed(3)), holdType: (end - start) <= 0.35 ? 'short' : 'medium' };
      usedWindows.push({ start, end });
    }

    // 2) Alternating holds in tight same-lane sequences
    for (const [, arr] of laneTimes.entries()) {
      if (arr.length < 3) continue;
      // Find runs where consecutive gaps are small
      let runStart = 0;
      for (let i = 1; i < arr.length; i++) {
        const gap = arr[i].time - arr[i - 1].time;
        if (gap <= 0.5) continue;
        // process run [runStart .. i-1]
        const runLen = i - runStart;
        if (runLen >= 3) {
          // Convert every other note in this run to short holds probabilistically
          for (let j = runStart; j < i; j += 2) {
            if (rng() > microFrac * 1.5) continue;
            const idx = arr[j].idx;
            const note = result[idx];
            if (note.holdDuration) continue;
            const start = note.time;
            const duration = 0.15 + rng() * 0.30; // 0.15-0.45s
            const next = arr[j + 1] ? arr[j + 1].time : Infinity;
            if (next - start < 0.12) continue;
            result[idx] = { ...note, holdDuration: Number(duration.toFixed(3)), holdType: duration <= 0.35 ? 'short' : 'medium' };
          }
        }
        runStart = i;
      }
    }

    // 3) Rhythmic "burst" micro-holds: in sections where energy spikes,
    //    add quick holds that give a brain-tingling staccato feel
    const sortedByTime = [...result].sort((a, b) => a.time - b.time);
    for (let i = 2; i < sortedByTime.length - 2; i++) {
      const note = sortedByTime[i];
      if (note.holdDuration) continue;
      // Check for local cluster (3+ notes within 0.6s)
      const nearby = sortedByTime.filter(n => Math.abs(n.time - note.time) < 0.3).length;
      if (nearby < 3) continue;
      if (rng() > microFrac * 0.8) continue;
      const idx = result.indexOf(note);
      if (idx < 0) continue;
      const dur = 0.12 + rng() * 0.18; // very short 0.12-0.30s burst holds
      const nextInLane = result.find(n => n.lane === note.lane && n.time > note.time + 0.05);
      if (nextInLane && nextInLane.time - note.time < dur + 0.1) continue;
      result[idx] = { ...note, holdDuration: Number(dur.toFixed(3)), holdType: 'short' };
    }

    // Return sorted notes
    result.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return result;
  }

  /**
   * Binary-search-like lookup: find the sustain segment that contains `time`.
   */
  private findSustainAt(sustains: SustainSegment[], time: number): SustainSegment | null {
    // Linear scan is fine since sustains are sorted and typically < 200 segments
    for (const s of sustains) {
      if (time >= s.start && time <= s.end - 0.2) return s;
      if (s.start > time + 1) break; // past any possible match
    }
    return null;
  }

  // ── Remove notes hidden inside holds ─────────────────────────────────────

  /**
   * After hold notes are assigned, any other note in the same lane whose hit
   * time falls within a hold note's active window is invisible to the player.
   * These phantom notes silently trigger misses. Remove them.
   *
   * Also removes any note in ANY lane that overlaps with the hold note's time
   * range if it would be too close to be playable (within 0.1s of hold start).
   */
  private removeNotesInsideHolds(notes: BeatmapNote[]): BeatmapNote[] {
    // Collect all hold note ranges per lane
    const holdRanges: { lane: number; start: number; end: number }[] = [];
    for (const note of notes) {
      if (note.holdDuration && note.holdDuration > 0) {
        holdRanges.push({
          lane: note.lane,
          start: note.time,
          end: note.time + note.holdDuration,
        });
      }
    }

    if (holdRanges.length === 0) return notes;

    return notes.filter((note) => {
      // Hold notes themselves always survive
      if (note.holdDuration && note.holdDuration > 0) return true;

      // Check if this tap note is hidden inside any hold note in the same lane
      for (const hold of holdRanges) {
        if (note.lane !== hold.lane) continue;

        // Note falls within the hold's active range (with a small buffer)
        // Allow notes that are at the exact start (that's the hold's own head)
        if (note.time > hold.start + 0.05 && note.time < hold.end + 0.1) {
          return false; // Remove — this note is invisible
        }
      }

      return true; // Keep
    });
  }

  // ── Fill large gaps with hold notes ──────────────────────────────────────

  /**
   * Scan the final note list for long empty stretches (gaps > 3 s).
   * Fill them with long hold notes so players always have something to do.
   * Uses a staggered lane pattern so multiple notes can cascade across the gap.
   */
  private fillLargeGaps(
    notes: BeatmapNote[],
    duration: number,
    activeLanes: number,
    laneOffset: number,
    rng: () => number,
    _profile: DifficultyProfile,
  ): BeatmapNote[] {
    if (notes.length === 0) return notes;

    const MIN_GAP = 2.5;  // Only fill gaps longer than 2.5 seconds (was 3s)
    const HOLD_MIN = 1.2; // Minimum hold note length
    const HOLD_MAX = 4.0; // Maximum hold note length
    const NOTE_SPACING = 0.4; // Space between start of consecutive fill notes
    const EDGE_BUFFER = 0.3; // Buffer before gap end so note isn't cut off

    // Collect gap windows: time ranges with no notes
    const sorted = [...notes].sort((a, b) => a.time - b.time);
    const gaps: Array<{ start: number; end: number }> = [];

    // Check gap before first note
    if (sorted[0].time > MIN_GAP + 1.0) {
      gaps.push({ start: 1.0, end: sorted[0].time - EDGE_BUFFER });
    }

    // Check gaps between consecutive notes
    for (let i = 0; i < sorted.length - 1; i++) {
      const noteEnd = sorted[i].holdDuration
        ? sorted[i].time + sorted[i].holdDuration!
        : sorted[i].time;
      const nextStart = sorted[i + 1].time;
      const gap = nextStart - noteEnd;
      if (gap >= MIN_GAP) {
        gaps.push({ start: noteEnd + EDGE_BUFFER, end: nextStart - EDGE_BUFFER });
      }
    }

    // Check gap after last note
    const lastNote = sorted[sorted.length - 1];
    const lastEnd = lastNote.holdDuration
      ? lastNote.time + lastNote.holdDuration!
      : lastNote.time;
    if (duration - lastEnd > MIN_GAP) {
      gaps.push({ start: lastEnd + EDGE_BUFFER, end: duration - 1.0 });
    }

    if (gaps.length === 0) return notes;

    const newNotes: BeatmapNote[] = [];

    for (const gap of gaps) {
      const gapLen = gap.end - gap.start;
      if (gapLen < HOLD_MIN + 0.2) continue;

      // Determine how many hold notes to place
      // For short gaps (3-5s): 1-2 holds. For long gaps (5+s): cascade of holds.
      let cursor = gap.start;
      let laneIndex = Math.floor(rng() * activeLanes);

      while (cursor + HOLD_MIN < gap.end) {
        const remaining = gap.end - cursor;
        // Hold duration: between HOLD_MIN and HOLD_MAX, but leave room for more notes
        let holdLen = Math.min(
          HOLD_MAX,
          remaining - NOTE_SPACING,
          HOLD_MIN + rng() * (Math.min(HOLD_MAX, remaining) - HOLD_MIN),
        );
        holdLen = Math.max(HOLD_MIN, holdLen);

        // Don't extend past the gap
        if (cursor + holdLen > gap.end - 0.1) {
          holdLen = gap.end - cursor - 0.1;
          if (holdLen < HOLD_MIN) break;
        }

        const lane = laneOffset + (laneIndex % activeLanes);

        let holdType: HoldDuration;
        if (holdLen <= 0.7) holdType = 'short';
        else if (holdLen <= 1.5) holdType = 'medium';
        else holdType = 'long';

        newNotes.push({
          time: cursor,
          lane,
          holdDuration: holdLen,
          holdType,
        });

        // Move cursor past this hold + spacing
        cursor += holdLen + NOTE_SPACING;
        // Rotate lanes for visual variety
        laneIndex += 1 + Math.floor(rng() * 2);
      }
    }

    return [...notes, ...newNotes];
  }

  // ── Density scaling ──────────────────────────────────────────────────────

  /**
   * Keep only `factor` fraction of onsets.
   * Deterministically selects the strongest beats to survive culling.
   */
  private applyDensity(beats: DetectedBeat[], factor: number): DetectedBeat[] {
    if (factor >= 1) return beats;

    const targetCount = Math.max(1, Math.round(beats.length * factor));
    if (beats.length <= targetCount) return beats;

    // Sort by strength descending, pick top N, then re-sort by time
    const ranked = [...beats].sort((a, b) => b.strength - a.strength);
    const kept = ranked.slice(0, targetCount);
    kept.sort((a, b) => a.time - b.time);
    return kept;
  }

  // ── Quantization ─────────────────────────────────────────────────────────

  /**
   * Snap note times to the nearest grid line.
   * Merges notes that collapse onto the same time+lane after snapping.
   */
  private quantize(notes: BeatmapNote[], grid: number): BeatmapNote[] {
    const seen = new Set<string>();
    const result: BeatmapNote[] = [];

    for (const note of notes) {
      const snapped = Math.round(note.time / grid) * grid;
      const key = `${snapped.toFixed(4)}:${note.lane}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push({ time: snapped, lane: note.lane });
      }
    }
    return result;
  }

  // ── Minimum gap enforcement ──────────────────────────────────────────────

  /**
   * Remove notes in the same lane that are closer than minGap seconds.
   * Keeps the earlier note.
   */
  private enforceMinLaneGap(notes: BeatmapNote[], minGap: number): BeatmapNote[] {
    // Track last kept note index per lane so we can prefer hold notes on conflicts
    const lastKeptIndexByLane = new Map<number, number>();
    const sorted = [...notes].sort((a, b) => a.time - b.time || a.lane - b.lane);
    const result: BeatmapNote[] = [];

    for (const note of sorted) {
      const lastIndex = lastKeptIndexByLane.get(note.lane);
      const prev = lastIndex !== undefined ? result[lastIndex]?.time ?? -Infinity : -Infinity;

      if (note.time - prev >= minGap) {
        result.push(note);
        lastKeptIndexByLane.set(note.lane, result.length - 1);
        continue;
      }

      const prevNote = lastIndex !== undefined ? result[lastIndex] : null;
      const currentIsHold = Boolean(note.holdDuration && note.holdDuration > 0);
      const prevIsHold = Boolean(prevNote?.holdDuration && prevNote.holdDuration > 0);

      // If two notes conflict, prefer a hold note over a tap note.
      if (lastIndex !== undefined && prevNote && currentIsHold && !prevIsHold) {
        result[lastIndex] = note;
      }
    }
    return result;
  }

  // ── Deterministic seeded PRNG ────────────────────────────────────────────

  /**
   * Simple hash of the first 10 000 PCM samples.
   * Produces a 32-bit integer seed.
   */
  private hashPCM(buffer: AudioBuffer): number {
    const data = buffer.getChannelData(0);
    const len = Math.min(data.length, 10_000);
    let hash = 0x811c9dc5; // FNV offset basis
    for (let i = 0; i < len; i++) {
      // Convert float →  deterministic integer bits
      const bits = (data[i] * 32768) | 0;
      hash ^= bits & 0xff;
      hash = Math.imul(hash, 0x01000193); // FNV prime
      hash ^= (bits >> 8) & 0xff;
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }

  /**
   * Mulberry32 – fast 32-bit seeded PRNG.
   * Returns a function that yields deterministic floats in [0, 1).
   */
  private createSeededRNG(seed: number): () => number {
    let s = seed | 0;
    return () => {
      s |= 0;
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ── Minimal radix-2 FFT (same as BeatDetector) ──────────────────────────

  private fft(real: Float32Array, imag: Float32Array): void {
    const N = real.length;
    if (N <= 1) return;

    let j = 0;
    for (let i = 0; i < N; i++) {
      if (i < j) {
        [real[i], real[j]] = [real[j], real[i]];
        [imag[i], imag[j]] = [imag[j], imag[i]];
      }
      let m = N >> 1;
      while (m >= 1 && j >= m) {
        j -= m;
        m >>= 1;
      }
      j += m;
    }

    for (let size = 2; size <= N; size <<= 1) {
      const halfSize = size >> 1;
      const angle = (-2 * Math.PI) / size;
      for (let i = 0; i < N; i += size) {
        for (let k = 0; k < halfSize; k++) {
          const twR = Math.cos(angle * k);
          const twI = Math.sin(angle * k);
          const eIdx = i + k;
          const oIdx = i + k + halfSize;
          const tR = twR * real[oIdx] - twI * imag[oIdx];
          const tI = twR * imag[oIdx] + twI * real[oIdx];
          real[oIdx] = real[eIdx] - tR;
          imag[oIdx] = imag[eIdx] - tI;
          real[eIdx] += tR;
          imag[eIdx] += tI;
        }
      }
    }
  }

  /**
   * Limit the number of simultaneous notes inside short time bins.
   * Groups notes by rounding to `Math.round(time / window)` and keeps
   * a deterministic selection of `maxAllowed` notes per group.
   */
  private limitSimultaneousNotes(notes: BeatmapNote[], maxAllowed: number, window = 0.09): BeatmapNote[] {
    if (notes.length === 0 || maxAllowed <= 0) return notes;

    const bins = new Map<number, BeatmapNote[]>();
    for (const n of notes) {
      const key = Math.round(n.time / window);
      const arr = bins.get(key) ?? [];
      arr.push(n);
      bins.set(key, arr);
    }

    const result: BeatmapNote[] = [];
    for (const group of bins.values()) {
      if (group.length <= maxAllowed) {
        result.push(...group);
        continue;
      }

      // Deterministic selection: sort by lane then pick evenly-spaced indices
      group.sort((a, b) => a.lane - b.lane || a.time - b.time);
      const n = group.length;
      for (let i = 0; i < maxAllowed; i++) {
        const idx = Math.floor(i * n / maxAllowed);
        result.push(group[idx]);
      }
    }

    // Keep notes sorted for downstream passes
    result.sort((a, b) => a.time - b.time || a.lane - b.lane);
    return result;
  }
}
