/**
 * demoSongGenerator.ts
 *
 * Generates a ~75-second synthwave demo track procedurally using the Web Audio
 * API. No MP3 file required — runs entirely in the browser.
 * Used exclusively for the website preview mode.
 */

const BPM = 128;
const BEAT = 60 / BPM;
const BARS = 40;                        // 40 bars ≈ 75 seconds at 128 BPM
const DURATION = BARS * 4 * BEAT;      // 75 seconds

// ── Utility helpers ──────────────────────────────────────────────────────

/** Write a sine burst (kick drum) into the buffer at the given time. */
function writeKick(L: Float32Array, R: Float32Array, sr: number, startSec: number) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(0.15 * sr); // 150ms
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    // Pitch sweep from 150Hz down to 40Hz
    const freq = 150 * Math.exp(-t * 25) + 40;
    const phase = 2 * Math.PI * freq * t;
    const env = Math.exp(-t * 18); // fast decay
    const sample = Math.sin(phase) * env * 0.55;
    L[start + i] += sample;
    R[start + i] += sample;
  }
}

/** White noise hi-hat burst. */
function writeHihat(L: Float32Array, R: Float32Array, sr: number, startSec: number, velocity: number) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(0.04 * sr); // 40ms
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 80) * velocity * 0.2;
    const noise = Math.random() * 2 - 1;
    // Simple high-pass effect — subtract a running average
    const sample = noise * env;
    L[start + i] += sample * 0.7;
    R[start + i] += sample * 0.7;
  }
}

/** Snare: noise burst + sine body. */
function writeSnare(L: Float32Array, R: Float32Array, sr: number, startSec: number) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(0.12 * sr);
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 20);
    const body = Math.sin(2 * Math.PI * 180 * t) * env * 0.3;
    const noise = (Math.random() * 2 - 1) * Math.exp(-t * 30) * 0.25;
    const sample = body + noise;
    L[start + i] += sample;
    R[start + i] += sample;
  }
}

/** Sawtooth oscillator with amplitude envelope. */
function writeSaw(
  L: Float32Array, R: Float32Array, sr: number,
  startSec: number, durSec: number, freq: number,
  amp: number, attack: number, release: number
) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(durSec * sr);
  let phase = 0;
  const dt = freq / sr;
  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    // ADSR-ish: attack then sustain then release in last portion
    let env: number;
    if (t < attack) env = t / attack;
    else if (t > durSec - release) env = (durSec - t) / release;
    else env = 1;
    env = Math.max(0, Math.min(1, env));

    // Band-limited-ish sawtooth (first 6 harmonics)
    let sample = 0;
    for (let h = 1; h <= 6; h++) {
      sample += Math.sin(2 * Math.PI * phase * h) / h;
    }
    sample *= (2 / Math.PI) * env * amp;

    L[start + i] += sample;
    R[start + i] += sample;
    phase += dt;
    if (phase > 1) phase -= 1;
  }
}

/** Square wave lead with slight detuning for width. */
function writeSquareLead(
  L: Float32Array, R: Float32Array, sr: number,
  startSec: number, durSec: number, freq: number, amp: number
) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(durSec * sr);
  const attack = 0.01;
  const release = 0.03;
  const detune = 1.003; // slight stereo detune

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    let env: number;
    if (t < attack) env = t / attack;
    else if (t > durSec - release) env = Math.max(0, (durSec - t) / release);
    else env = 1;

    const phaseL = (t * freq) % 1;
    const phaseR = (t * freq * detune) % 1;
    const sqL = phaseL < 0.5 ? 1 : -1;
    const sqR = phaseR < 0.5 ? 1 : -1;

    // Soften the square wave a bit
    L[start + i] += sqL * env * amp * 0.7;
    R[start + i] += sqR * env * amp * 0.7;
  }
}

/** Pad: sine chord with slow attack/release. */
function writePad(
  L: Float32Array, R: Float32Array, sr: number,
  startSec: number, durSec: number, freqs: number[], amp: number
) {
  const start = Math.floor(startSec * sr);
  const len = Math.floor(durSec * sr);
  const attack = 0.4;
  const release = 0.4;

  for (let i = 0; i < len && start + i < L.length; i++) {
    const t = i / sr;
    let env: number;
    if (t < attack) env = t / attack;
    else if (t > durSec - release) env = Math.max(0, (durSec - t) / release);
    else env = 1;

    let sampleL = 0, sampleR = 0;
    for (const f of freqs) {
      sampleL += Math.sin(2 * Math.PI * f * t);
      sampleR += Math.sin(2 * Math.PI * f * 1.002 * t); // slight detune for width
    }
    const norm = amp * env / freqs.length;
    L[start + i] += sampleL * norm;
    R[start + i] += sampleR * norm;
  }
}

// ── Note frequencies (A = 440) ───────────────────────────────────────
function noteFreq(semitone: number): number {
  return 440 * Math.pow(2, semitone / 12);
}

// Relative to A4=440:  C3=-21, D3=-19, E3=-17, F3=-16, G3=-14, A3=-12, B3=-10
// C4=-9, D4=-7, E4=-5, F4=-4, G4=-2, A4=0, B4=2
// C5=3, D5=5, E5=7

// ── Bass line patterns (semitones relative to A4) ────────────────────
const BASS_PATTERNS = [
  // Am: A2, C3, E3, C3
  [-24, -21, -17, -21],
  // F:  F2, A2, C3, A2
  [-28, -24, -21, -24],
  // C:  C3, E3, G3, E3
  [-21, -17, -14, -17],
  // G:  G2, B2, D3, B2
  [-26, -22, -19, -22],
];

// ── Melody patterns (semitones relative to A4) ──────────────────────
// 8th-note melody, 8 notes per bar — A section
const MELODY_A = [
  [-9, -7, -5, -2, 0, -2, -5, -7],    // Am
  [-4, -2, 0, 3, 5, 3, 0, -2],         // F
  [-9, -5, -2, 0, 3, 0, -2, -5],       // C
  [-14, -10, -7, -5, -2, -5, -7, -10], // G
];

// B section — higher energy variation
const MELODY_B = [
  [0, 3, 5, 7, 5, 3, 0, -2],          // Am high
  [3, 5, 7, 10, 7, 5, 3, 0],           // F high
  [0, -2, 0, 3, 5, 3, 5, 7],           // C rising
  [-2, 0, 3, 5, 3, 0, -2, -5],         // G descending
];

// ── Chord voicings for pads ─────────────────────────────────────────
const PAD_CHORDS = [
  // Am:  A3 C4 E4
  [noteFreq(-12), noteFreq(-9), noteFreq(-5)],
  // F:   F3 A3 C4
  [noteFreq(-16), noteFreq(-12), noteFreq(-9)],
  // C:   C4 E4 G4
  [noteFreq(-9), noteFreq(-5), noteFreq(-2)],
  // G:   G3 B3 D4
  [noteFreq(-14), noteFreq(-10), noteFreq(-7)],
];

// ── Main generator ──────────────────────────────────────────────────

export async function generateDemoSong(audioCtx: AudioContext): Promise<AudioBuffer> {
  const sr = audioCtx.sampleRate;
  const totalSamples = Math.ceil(sr * DURATION);
  const buffer = audioCtx.createBuffer(2, totalSamples, sr);
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);

  // ── Layer 1: Kick on every beat ────────────────────────────────────
  // Bars 0-1: no kick (intro). Bars 2+: four-on-the-floor.
  for (let bar = 2; bar < BARS; bar++) {
    for (let beat = 0; beat < 4; beat++) {
      const time = (bar * 4 + beat) * BEAT;
      writeKick(L, R, sr, time);
    }
  }

  // ── Layer 2: Hi-hats — 8th notes with accent on off-beats ─────────
  // Start at bar 2
  for (let bar = 2; bar < BARS; bar++) {
    for (let eighth = 0; eighth < 8; eighth++) {
      const time = (bar * 4 + eighth * 0.5) * BEAT;
      const velocity = eighth % 2 === 0 ? 0.5 : 1.0;
      writeHihat(L, R, sr, time, velocity);
    }
  }

  // ── Layer 3: Snare on beats 2 and 4 ───────────────────────────────
  for (let bar = 4; bar < BARS; bar++) {
    writeSnare(L, R, sr, (bar * 4 + 1) * BEAT);
    writeSnare(L, R, sr, (bar * 4 + 3) * BEAT);
  }

  // ── Layer 4: Bass line — one note per beat, pattern cycles every 4 bars
  // Starts at bar 4, bass enters with the snare
  for (let bar = 4; bar < BARS; bar++) {
    const pattern = BASS_PATTERNS[bar % 4];
    for (let beat = 0; beat < 4; beat++) {
      const time = (bar * 4 + beat) * BEAT;
      const freq = noteFreq(pattern[beat]) / 2;
      // Bass gets louder during the B section (bars 20-32)
      const amp = (bar >= 20 && bar < 32) ? 0.22 : 0.18;
      writeSaw(L, R, sr, time, BEAT * 0.9, freq, amp, 0.01, 0.05);
    }
  }

  // ── Layer 5: Synth lead melody — 8th notes ────────────────────────
  // A section: bars 8-19, B section: bars 20-35, outro: bars 36-39 (no melody)
  for (let bar = 8; bar < 36; bar++) {
    const melodySet = bar < 20 ? MELODY_A : MELODY_B;
    const pattern = melodySet[bar % 4];
    for (let eighth = 0; eighth < 8; eighth++) {
      const time = (bar * 4 + eighth * 0.5) * BEAT;
      const freq = noteFreq(pattern[eighth]);
      const dur = BEAT * 0.45;
      const amp = bar >= 20 ? 0.15 : 0.12; // louder in B section
      writeSquareLead(L, R, sr, time, dur, freq, amp);
    }
  }

  // ── Layer 6: Pad chords — whole bar durations ─────────────────────
  // Starts at bar 2 for warmth, runs throughout
  for (let bar = 2; bar < BARS - 1; bar++) {
    const chord = PAD_CHORDS[bar % 4];
    const time = bar * 4 * BEAT;
    const dur = 4 * BEAT * 0.95;
    // Fade pad out in the last 4 bars
    const amp = bar >= 36 ? 0.04 : 0.08;
    writePad(L, R, sr, time, dur, chord, amp);
  }

  // ── Gentle master compression (soft clip) ─────────────────────────
  for (let i = 0; i < totalSamples; i++) {
    L[i] = Math.tanh(L[i] * 1.2);
    R[i] = Math.tanh(R[i] * 1.2);
  }

  return buffer;
}

/** BPM of the demo track — exported for beatmap sync. */
export const DEMO_BPM = BPM;
/** Duration of the demo track in seconds. */
export const DEMO_DURATION = DURATION;
