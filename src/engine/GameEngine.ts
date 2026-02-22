// ─────────────────────────────────────────────────────────────────────────────
// GameEngine – Central orchestrator for the rhythm game
// ─────────────────────────────────────────────────────────────────────────────
//
//  Owns and coordinates:
//    • Game loop (requestAnimationFrame)
//    • Note spawning, Y-position computation, miss detection
//    • Input → hit-judgment pipeline
//    • Score engine
//    • Canvas renderer invocation
//    • Pause / resume
//
//  Does NOT own:
//    • React state (no useState / useEffect / useRef inside here)
//    • Audio playback (delegated to AudioEngine, received via timing snapshot)
//    • Beat-map generation (receives a BeatmapNote[] as input)
//
//  Timing model:
//    The AudioEngine provides a timing snapshot each frame containing
//    audioContext.currentTime-derived song position.  All note positions
//    are computed from this single source of truth.
//
// ─────────────────────────────────────────────────────────────────────────────

import { EventEmitter } from '../audio/EventEmitter';
import type { AudioEngine } from '../audio/AudioEngine';
import type { BeatmapNote, Difficulty } from '../beatmap/BeatmapGenerator';
import { CanvasRenderer } from './CanvasRenderer';
import { InputManager, type InputEvent } from './InputManager';
import { ScoreEngine } from './ScoreEngine';
import {
  GameState,
  GameEvent,
  NoteState,
  HitJudgment,
  TargetFPS,
  type ActiveNote,
  type GameEngineConfig,
  type GameEventMap,
  type RenderState,
  type RendererConfig,
  type ScoreState,
} from './types';

// Re-export types so consumers can import from GameEngine directly
export { GameState, GameEvent, HitJudgment, TargetFPS, type ScoreState };

// PerfectHitSound type removed — perfect-hit instrument selection deprecated

// ── Default config ───────────────────────────────────────────────────────────

const DEFAULT_CONFIG: GameEngineConfig = {
  laneCount: 4,
  scrollSpeed: 550,
  hitWindow: { perfect: 0.045, good: 0.10 },
  keyBindings: ['d', 'f', 'j', 'k'],
  hitFadeDuration: 0.3,
  missThreshold: 0.40,
  spawnLeadTime: 3,
  initialSpawnDelay: 2,
  targetFPS: TargetFPS.FPS_100,
};

// ── Engine ───────────────────────────────────────────────────────────────────

export class GameEngine extends EventEmitter<GameEventMap> {
  // ── Sub-systems ──────────────────────────────────────────────────────────
  private renderer: CanvasRenderer;
  private input: InputManager;
  private scoreEngine: ScoreEngine;
  private audioEngine: AudioEngine;

  // ── Configuration ────────────────────────────────────────────────────────
  private config: GameEngineConfig;

  // ── State ────────────────────────────────────────────────────────────────
  private state: GameState = GameState.IDLE;

  // All notes from the beatmap (immutable reference)
  private beatmapNotes: BeatmapNote[] = [];

  // Runtime note pool
  private activeNotes: ActiveNote[] = [];

  // Index into beatmapNotes — next note to spawn
  private nextNoteIndex = 0;

  // Auto-incrementing note ID
  private noteIdCounter = 0;

  // rAF handle
  private rafId: number | null = null;

  // Optional adaptive speed map: sorted by time
  private speedMap: Array<{ time: number; multiplier: number }> = [];
  // Difficulty (optional) to apply difficulty-specific constraints
  private difficulty: Difficulty | null = null;
  /** Whether autoplay (bot) is enabled via mods. */
  private autoplayEnabled: boolean = false;
  // Song time when the game was started (audio time snapshot). Used for grace period.
  private songStartTime: number | null = null;

  // Hysteresis state: when multiplier first fell below the recommended minimum
  private belowRecommendedSince: number | null = null;

  // Fixed timestep accumulator for stable FPS
  private fixedDeltaTime = 1 / 100; // Updated based on targetFPS
  private accumulator = 0;
  private lastFrameTime = 0;

  // ── Jank protection ──────────────────────────────────────────────────
  /** Last songTime that was processed (for detecting time jumps) */
  private lastSongTime = 0;

  // Pause bookkeeping
  private pauseKey = 'escape';

  // Canvas dimensions cache
  private canvasWidth = 0;
  private canvasHeight = 0;

  // ── SFX ──────────────────────────────────────────────────────────────────
  /** Shared gain for hit SFX so we can control volume independently. */
  private sfxGain: GainNode | null = null;
  /** Current SFX volume (0..1). */
  private sfxVolume = 0.8;
  // Instrument selection for perfect hits removed.
  /** Volume dip timeout handle for miss effect. */
  private missDipTimeout: ReturnType<typeof setTimeout> | null = null;
  /** Whether miss volume dip feedback is enabled. */
  private missDipEnabled = true;
  /** When true, pressing empty lanes does not count as a miss. */
  private ghostKeyEnabled = true;
  /** Original music volume to restore after miss dip. */
  private originalMusicVolume = 0.7;

  // ── Constructor ──────────────────────────────────────────────────────────

  constructor(
    canvas: HTMLCanvasElement,
    audioEngine: AudioEngine,
    config?: Partial<GameEngineConfig>,
    rendererConfig?: Partial<RendererConfig>,
  ) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.audioEngine = audioEngine;
    this.originalMusicVolume = audioEngine.getVolume();

    this.renderer = new CanvasRenderer(canvas, rendererConfig);
    this.input = new InputManager(this.config.keyBindings, this.config.laneCount);
    this.scoreEngine = new ScoreEngine(this.config.hitWindow);

    const size = this.renderer.getSize();
    this.canvasWidth = size.width;
    this.canvasHeight = size.height;

    // Calculate fixed delta time from target FPS
    this.updateFixedDeltaTime();

    // Listen for pause key
    this.handlePauseKey = this.handlePauseKey.bind(this);
  }

  // ── Public API ──────────────────────────────────────────────────────────

  getState(): GameState {
    return this.state;
  }

  getConfig(): Readonly<GameEngineConfig> {
    return this.config;
  }

  getScore() {
    return this.scoreEngine.getState();
  }

  /** Expose the renderer for cosmetics configuration. */
  getRenderer(): CanvasRenderer {
    return this.renderer;
  }

  /** Scroll speed can be changed at runtime. */
  setScrollSpeed(speed: number): void {
    this.config.scrollSpeed = Math.max(200, Math.min(2000, speed));
  }

  /** Provide an adaptive speed map (time -> multiplier). */
  setSpeedMap(map: Array<{ time: number; multiplier: number }>): void {
    if (!map || map.length === 0) {
      this.speedMap = [];
      return;
    }
    // Ensure sorted and normalised
    const sorted = [...map].sort((a, b) => a.time - b.time);
    // If difficulty has minima, clamp entries to avoid dips below minimum
    const minForDiff = this.getDifficultyMinimum();
    if (minForDiff > 0) {
      this.speedMap = sorted.map((p) => ({ time: p.time, multiplier: Math.max(p.multiplier, minForDiff) }));
    } else {
      this.speedMap = sorted;
    }
  }

  /** Set current difficulty so multiplier rules can be applied. */
  setDifficulty(d: Difficulty | null): void {
    this.difficulty = d;
    // Re-apply difficulty minima to existing speedMap if present
    const minForDiff = this.getDifficultyMinimum();
    if (minForDiff > 0 && this.speedMap.length > 0) {
      this.speedMap = this.speedMap.map((p) => ({ time: p.time, multiplier: Math.max(p.multiplier, minForDiff) }));
    }
  }

  /** Query active multiplier at given song time. */
  getActiveMultiplier(songTime: number): number {
    // initial grace period: if the song just started playing, keep multiplier at 1.0
    if (this.songStartTime !== null && songTime - this.songStartTime < this.config.initialSpawnDelay) return 1;
    if (!this.speedMap || this.speedMap.length === 0) return 1;
    // Find the interval containing songTime
    let idx = 0;
    while (idx < this.speedMap.length - 1 && this.speedMap[idx + 1].time <= songTime) idx++;

    const current = this.speedMap[idx];
    const next = this.speedMap[idx + 1];

    // If there's a next point, ease-in/out interpolate for smooth transitions
    let mult = current.multiplier;
    if (next) {
      const span = next.time - current.time;
      const raw = span > 0 ? Math.max(0, Math.min(1, (songTime - current.time) / span)) : 0;
      // Cubic ease-in/out: smoother ramp-up and ramp-down between speed points
      const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
      mult = current.multiplier * (1 - t) + next.multiplier * t;
    }

    // Apply sensitivity to upward changes (so positive swings can be stronger)
    const sensitivity = this.getDifficultySensitivity();
    if (mult > 1 && sensitivity !== 1) {
      mult = 1 + (mult - 1) * sensitivity;
    }

    // Apply difficulty-specific minima with hysteresis for infrequent deep dips.
    const absMin = this.getDifficultyMinimum(); // absolute minimum allowed
    const recMin = this.getDifficultyRecommendedMinimum(); // recommended (softer) floor

    if (recMin > absMin) {
      // Only allow values below the recommended minimum if they've been
      // sustained for a short period — this reduces rapid, frequent dips.
      if (mult < recMin) {
        if (this.belowRecommendedSince === null) this.belowRecommendedSince = songTime;
        const sustainRequired = this.getDifficultyDipSustain();
        if (songTime - this.belowRecommendedSince < sustainRequired) {
          mult = recMin; // hold at recommended floor until sustained
        } else {
          mult = Math.max(mult, absMin); // allow deeper dip after sustain
        }
      } else {
        // Above recommended — reset and ensure not below absolute
        this.belowRecommendedSince = null;
        mult = Math.max(mult, absMin);
      }
    } else {
      // No special hysteresis — just clamp to absolute minimum
      if (absMin > 0) mult = Math.max(mult, absMin);
    }

    // Cap max speed — all difficulties get higher ceilings for dynamic feel
    const maxCap = this.difficulty === 'hard' ? 1.45
      : this.difficulty === 'extreme' ? 1.60
      : this.difficulty === 'deadly' ? 1.50
      : 1.35;
    mult = Math.min(mult, maxCap);

    return mult;
  }

  /** Return minimum multiplier enforced by difficulty, or 0 if none. */
  private getDifficultyMinimum(): number {
    // Raised floors — keeps speed from dropping too low
    if (this.difficulty === 'hard') return 0.85;
    if (this.difficulty === 'extreme') return 0.82;
    if (this.difficulty === 'deadly') return 0.85;
    if (this.difficulty === 'medium') return 0.70;
    return 0;
  }

  /**
   * Return the recommended minimum multiplier for the difficulty.
   * The engine will prefer this softer floor and only allow dips to the
   * absolute minimum after a short sustained period.
   */
  private getDifficultyRecommendedMinimum(): number {
    // Tighter soft floors — quicker recovery from slow sections
    if (this.difficulty === 'hard') return 0.92;
    if (this.difficulty === 'extreme') return 0.88;
    if (this.difficulty === 'deadly') return 0.90;
    if (this.difficulty === 'medium') return 0.80;
    return 0;
  }

  /** How long (seconds) a dip must persist before allowing absolute floor */
  private getDifficultyDipSustain(): number {
    if (this.difficulty === 'hard') return 1.0; // require ~1s sustained dip before deep slow
    if (this.difficulty === 'extreme') return 0.8;
    return 0.2; // other difficulties: short allow window
  }

  /** Sensitivity multiplier applied to upward swings (mult > 1). */
  private getDifficultySensitivity(): number {
    // All difficulties get amplified upward speed swings for snappier feel
    if (this.difficulty === 'hard') return 1.05;
    if (this.difficulty === 'extreme') return 1.20;
    if (this.difficulty === 'deadly') return 1.15;
    if (this.difficulty === 'medium') return 1.10;
    return 1.05; // even easy gets a slight boost
  }

  /** Update target FPS at runtime. */
  setTargetFPS(fps: TargetFPS): void {
    this.config.targetFPS = fps;
    this.updateFixedDeltaTime();
  }

  /** Get current target FPS. */
  getTargetFPS(): TargetFPS {
    return this.config.targetFPS;
  }

  /** Update key bindings at runtime. */
  setKeyBindings(bindings: string[]): void {
    this.config.keyBindings = bindings;
    this.input.setKeyBindings(bindings);
  }

  /**
   * Programmatic lane press — used by the mobile touch overlay.
   * Equivalent to the player pressing the corresponding keyboard key.
   */
  pressLane(lane: number): void {
    this.input.injectPress(lane);
  }

  /**
   * Programmatic lane release — counterpart to pressLane().
   */
  releaseLane(lane: number): void {
    this.input.injectRelease(lane);
  }

  /** Update music volume (0..1), used by miss-dip restoration too. */
  setMusicVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.originalMusicVolume = clamped;
    if (!this.missDipTimeout) {
      this.audioEngine.setVolume(clamped);
    }
  }

  getMusicVolume(): number {
    return this.originalMusicVolume;
  }

  setMissDipEnabled(enabled: boolean): void {
    this.missDipEnabled = enabled;

    if (!enabled && this.missDipTimeout) {
      clearTimeout(this.missDipTimeout);
      this.missDipTimeout = null;
      this.audioEngine.setVolume(this.originalMusicVolume);
    }
  }

  getMissDipEnabled(): boolean {
    return this.missDipEnabled;
  }

  setGhostKeyEnabled(enabled: boolean): void {
    this.ghostKeyEnabled = enabled;
  }

  getGhostKeyEnabled(): boolean {
    return this.ghostKeyEnabled;
  }

  /** Update hit/perfect SFX volume (0..1). */
  setSfxVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.sfxVolume = clamped;

    const ctx = this.audioEngine.getAudioContext();
    if (this.sfxGain && ctx) {
      this.sfxGain.gain.setValueAtTime(this.sfxVolume, ctx.currentTime);
    }
  }

  getSfxVolume(): number {
    return this.sfxVolume;
  }


  /** Trigger canvas resize (call when canvas becomes visible). */
  resize(): void {
    this.renderer.handleResize();
    const size = this.renderer.getSize();
    this.canvasWidth = size.width;
    this.canvasHeight = size.height;
  }

  // ── Game lifecycle ───────────────────────────────────────────────────────

  /**
   * Load a beatmap and prepare for play.
   * Call this after AudioEngine.load() has completed.
   */
  loadBeatmap(notes: BeatmapNote[]): void {
    this.beatmapNotes = [...notes].sort((a, b) => a.time - b.time);
    this.scoreEngine.setTotalNotes(this.beatmapNotes.length);
    this.reset();
    this.setState(GameState.READY);
  }

  /**
   * Start (or restart) the game.
   * AudioEngine.play() should be called externally before or after this.
   */
  start(): void {
    if (this.state !== GameState.READY && this.state !== GameState.GAME_OVER) {
      throw new Error(`GameEngine: Cannot start in state "${this.state}".`);
    }

    // Ensure canvas geometry is up-to-date before spawning any notes.
    // Without this, hitZoneY may be 0 from when the canvas was hidden,
    // causing early notes to render off-screen (invisible).
    this.resize();

    this.reset();
    this.setState(GameState.PLAYING);

    this.input.attach();
    window.addEventListener('keydown', this.handlePauseKey);

    // Record the authoritative song start time so UI/engine can apply a short
    // grace period where adaptive speed changes are suppressed.
    try {
      this.songStartTime = this.audioEngine.getCurrentTime();
    } catch {}
    this.startLoop();
  }

  /** Pause gameplay. */
  pause(): void {
    if (this.state !== GameState.PLAYING) return;

    this.setState(GameState.PAUSED);
    this.stopLoop();
    this.input.flush();

    // Render one frame to show pause overlay
    this.renderFrame(this.audioEngine.getCurrentTime());
  }

  /** Resume from pause. */
  resume(): void {
    if (this.state !== GameState.PAUSED) return;

    this.setState(GameState.PLAYING);
    this.input.flush();
    this.startLoop();
  }

  /** End the game (called automatically when all notes are done, or manually). */
  endGame(): void {
    this.stopLoop();
    this.input.detach();
    window.removeEventListener('keydown', this.handlePauseKey);
    this.setState(GameState.GAME_OVER);
    this.emit(GameEvent.GAME_OVER, { score: this.scoreEngine.getState() });
  }

  /** Full teardown. */
  dispose(): void {
    this.stopLoop();
    this.input.detach();
    window.removeEventListener('keydown', this.handlePauseKey);
    this.removeAllListeners();
    this.activeNotes = [];
    this.beatmapNotes = [];

    // Cleanup SFX
    if (this.missDipTimeout) {
      clearTimeout(this.missDipTimeout);
      this.missDipTimeout = null;
      // Restore original volume on cleanup
      this.audioEngine.setVolume(this.originalMusicVolume);
    }
    if (this.sfxGain) {
      try { this.sfxGain.disconnect(); } catch { /* already disconnected */ }
      this.sfxGain = null;
    }

    this.setState(GameState.IDLE);
  }

  // ── Game loop ────────────────────────────────────────────────────────────

  /**
   * Game loop with fixed timestep accumulator.
   * 
   * Logic updates run at the configured targetFPS (60/100/144) using a fixed
   * timestep accumulator, ensuring consistent physics and preventing drift.
   * Rendering runs at the monitor's refresh rate for smooth visuals.
   * 
   * This pattern guarantees:
   * - Deterministic simulation independent of frame rate
   * - No note position drift over time
   * - Stable hit detection timing
   */
  private startLoop(): void {
    this.stopLoop();
    this.lastFrameTime = performance.now();
    this.accumulator = 0;

    const tick = (currentTime: number) => {
      if (this.state !== GameState.PLAYING) return;

      // Calculate frame delta (in seconds)
      const deltaTime = (currentTime - this.lastFrameTime) / 1000;
      this.lastFrameTime = currentTime;

      // Accumulate time, capped to prevent spiral of death
      this.accumulator += Math.min(deltaTime, 0.1);

      // Run fixed updates until accumulator is depleted
      // This ensures consistent update rate regardless of render FPS
      while (this.accumulator >= this.fixedDeltaTime) {
        const songTime = this.audioEngine.getCurrentTime();
        this.update(songTime);
        this.accumulator -= this.fixedDeltaTime;
      }

      // Render at monitor refresh rate (smooth visuals)
      const songTime = this.audioEngine.getCurrentTime();
      this.renderFrame(songTime);

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  // ── Update (logic tick) ──────────────────────────────────────────────────

  private update(songTime: number): void {
    const now = performance.now();
    const prevSongTime = this.lastSongTime;
    this.lastSongTime = songTime;

    // 1. Spawn upcoming notes
    this.spawnNotes(songTime);

    // 2. Auto-play support: if autoplay has been enabled as a mod, the engine
    // will automatically hit notes with perfect timing and handle holds.
    // Otherwise process real player input normally.
    if (this.autoplayEnabled) {
      this.processAutoPlay(songTime);
    } else {
      const inputs = this.input.consumeQueue();
      this.processInputs(inputs, songTime, now);
    }

    // 3. Update note positions & detect misses (with jank protection)
    this.updateNotes(songTime, prevSongTime);

    // 4. Check game-over condition
    this.checkGameOver(songTime);
  }

  /** Enable or disable autoplay (used when Auto is selected as a mod). */
  setAutoPlay(enabled: boolean): void {
    this.autoplayEnabled = !!enabled;
  }

  /**
   * Spawn notes that are within `spawnLeadTime` of the current song time.
   * Converts BeatmapNote → ActiveNote.
   */
  private spawnNotes(songTime: number): void {
    const horizon = songTime + this.config.spawnLeadTime;

    while (
      this.nextNoteIndex < this.beatmapNotes.length &&
      this.beatmapNotes[this.nextNoteIndex].time <= horizon
    ) {
      const src = this.beatmapNotes[this.nextNoteIndex];
      const active: ActiveNote = {
        id: this.noteIdCounter++,
        time: src.time,
        lane: src.lane,
        state: NoteState.ACTIVE,
        y: 0, // computed in updateNotes
        holdDuration: src.holdDuration,
        holdType: src.holdType,
      };
      this.activeNotes.push(active);
      this.nextNoteIndex++;
    }
  }

  /** Auto-play: automatically hit notes perfectly for the player. */
  private processAutoPlay(songTime: number): void {
    // For simplicity, we will: (a) ignore player inputs, (b) hit tap notes
    // when songTime is within perfect window, and (c) start+complete holds
    // automatically by marking them held at perfect and completing on end.
    const perfectWindow = this.config.hitWindow.perfect;

    for (const note of this.activeNotes) {
      if (note.state !== NoteState.ACTIVE) continue;

      // Taps
      if (!note.holdDuration || note.holdDuration <= 0) {
        const dt = songTime - note.time;
        if (Math.abs(dt) <= perfectWindow) {
          // Register perfect hit
          note.state = NoteState.HIT;
          note.judgment = HitJudgment.PERFECT;
          note.judgedAt = songTime;

          const hitResult = this.scoreEngine.registerHit(HitJudgment.PERFECT);
          this.renderer.addSplash(note.lane, HitJudgment.PERFECT, songTime);
          this.playHitSound(HitJudgment.PERFECT);

          this.emit(GameEvent.NOTE_HIT, {
            note,
            judgment: HitJudgment.PERFECT,
            timing: 0,
            points: hitResult.points,
            multiplier: hitResult.multiplier,
          });
          this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
        }
      } else {
        // Hold note: start holding when within perfect window, complete at end
          if (!note.isBeingHeld) {
          const dt = songTime - note.time;
          if (Math.abs(dt) <= perfectWindow) {
            note.state = NoteState.HIT;
            note.judgment = HitJudgment.PERFECT;
            note.judgedAt = songTime;
            note.isBeingHeld = true;
            note.holdCompleted = false;

              // Mark lane pressed in InputManager so hold-drop detection
              // and renderer treat the lane as held.
              try { this.input.setLanePressed(note.lane, true); } catch {}

            this.renderer.addSplash(note.lane, HitJudgment.PERFECT, songTime);
            this.playHitSound(HitJudgment.PERFECT);

            this.emit(GameEvent.NOTE_HIT, {
              note,
              judgment: HitJudgment.PERFECT,
              timing: 0,
              points: 0,
              multiplier: this.scoreEngine.getState().multiplier,
            });
          }
          } else if (note.isBeingHeld && !note.holdCompleted) {
          const holdEnd = note.time + (note.holdDuration ?? 0);
          if (songTime >= holdEnd - 0.001) {
            // Complete hold
            note.holdCompleted = true;
            const judgment = note.judgment ?? HitJudgment.PERFECT;
            const hitResult = this.scoreEngine.registerHit(judgment, note.holdType);
            this.renderer.addSplash(note.lane, judgment, songTime);
            // Release synthetic lane press
            try { this.input.setLanePressed(note.lane, false); } catch {}
            this.emit(GameEvent.NOTE_HIT, {
              note,
              judgment,
              timing: 0,
              points: hitResult.points,
              multiplier: hitResult.multiplier,
            });
            this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
          }
        }
      }
    }
  }

  /**
   * Match each press event to the closest ACTIVE note in that lane.
   * Handle hold note initiation on press, hold completion on release.
   *
   * CRITICAL: Uses the input event's timestamp to reconstruct the audio time
   * when the key was actually pressed, rather than the current frame's songTime.
   * This prevents false misses during browser jank/GC pauses where the audio
   * keeps playing but the game loop is frozen.
   */
  private processInputs(inputs: InputEvent[], songTime: number, now: number): void {
    for (const evt of inputs) {
      // ── Reconstruct audio time at the moment the key was pressed ──
      // The input event has a timestamp from when the key was actually pressed.
      // We offset songTime backwards by the age of the input to get tight timing.
      const inputAge = Math.max(0, (now - evt.timestamp) / 1000); // seconds since press
      const correctedSongTime = songTime - inputAge;

      if (evt.type === 'release') {
        // Check for active hold notes in this lane
        this.processHoldRelease(evt.lane, correctedSongTime);
        continue;
      }

      if (evt.type !== 'press') continue;

      // Find the closest active note in this lane within the hit window
      let bestNote: ActiveNote | null = null;
      let bestAbsError = Infinity;

      for (const note of this.activeNotes) {
        if (note.state !== NoteState.ACTIVE) continue;
        if (note.lane !== evt.lane) continue;

        const error = correctedSongTime - note.time;
        const absError = Math.abs(error);

        // Must be within the outer (good) hit window
        // Hold notes get a wider initial hit window (1.5x) for easier engagement
        const isHold = !!(note.holdDuration && note.holdDuration > 0);
        const effectiveWindow = isHold
          ? this.config.hitWindow.good * 1.5
          : this.config.hitWindow.good;
        if (absError <= effectiveWindow && absError < bestAbsError) {
          bestNote = note;
          bestAbsError = absError;
        }
      }

      if (bestNote) {
        const timingError = correctedSongTime - bestNote.time;
        const judgment = this.scoreEngine.judge(timingError);

        if (judgment) {
          // If this is a hold note, start tracking the hold
          if (bestNote.holdDuration && bestNote.holdDuration > 0) {
            bestNote.state = NoteState.HIT;
            bestNote.judgment = judgment;
            bestNote.judgedAt = correctedSongTime;
            bestNote.isBeingHeld = true;
            bestNote.holdCompleted = false;
            bestNote.holdDropped = false;

            this.renderer.addSplash(bestNote.lane, judgment, songTime);
            this.playHitSound(judgment);

            // Don't score yet — scoring happens on hold completion
            // But emit a partial event so UI knows a hold started
            this.emit(GameEvent.NOTE_HIT, {
              note: bestNote,
              judgment,
              timing: timingError,
              points: 0,
              multiplier: this.scoreEngine.getState().multiplier,
            });
          } else {
            // Regular tap note
            bestNote.state = NoteState.HIT;
            bestNote.judgment = judgment;
            bestNote.judgedAt = correctedSongTime;

            const hitResult = this.scoreEngine.registerHit(judgment);
            this.renderer.addSplash(bestNote.lane, judgment, songTime);
            this.playHitSound(judgment);

            this.emit(GameEvent.NOTE_HIT, {
              note: bestNote,
              judgment,
              timing: timingError,
              points: hitResult.points,
              multiplier: hitResult.multiplier,
            });
            this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
          }
        }
        // If judgment is null (edge case), just ignore — don't penalize
      } else if (!this.ghostKeyEnabled) {
        const hadCombo = this.scoreEngine.getState().combo > 0;
        this.scoreEngine.registerMiss();

        const ghostMissNote: ActiveNote = {
          id: -1,
          time: correctedSongTime,
          lane: evt.lane,
          state: NoteState.MISSED,
          y: 0,
          judgedAt: correctedSongTime,
        };

        this.emit(GameEvent.NOTE_MISS, { note: ghostMissNote });
        this.triggerMissDip();
        if (hadCombo) {
          this.emit(GameEvent.COMBO_BREAK, {
            finalCombo: this.scoreEngine.getState().maxCombo,
          });
        }
        this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
      }
      // No note nearby — ignored when ghost key is on, miss when off
    }
  }

  /**
   * Handle key release for hold notes.
   * Checks if the player held long enough to complete the hold.
   */
  private processHoldRelease(lane: number, songTime: number): void {
    for (const note of this.activeNotes) {
      if (note.lane !== lane) continue;
      if (!note.isBeingHeld) continue;

      note.isBeingHeld = false;

      // Calculate how much of the hold was completed
      const holdStart = note.judgedAt ?? note.time;
      const holdEnd = note.time + (note.holdDuration ?? 0);
      const heldDuration = songTime - holdStart;
      const requiredDuration = holdEnd - holdStart;
      const completionRatio = requiredDuration > 0 ? heldDuration / requiredDuration : 1;

      if (completionRatio >= 0.4) {
        // Successfully completed hold — award full points
        note.holdCompleted = true;
        const judgment = note.judgment ?? HitJudgment.GOOD;
        const hitResult = this.scoreEngine.registerHit(judgment, note.holdType);

        this.renderer.addSplash(note.lane, judgment, songTime);

        this.emit(GameEvent.NOTE_HIT, {
          note,
          judgment,
          timing: 0,
          points: hitResult.points,
          multiplier: hitResult.multiplier,
        });
        this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
      } else {
        // Dropped hold too early — treat as miss
        note.holdDropped = true;
        note.state = NoteState.MISSED;

        const hadCombo = this.scoreEngine.getState().combo > 0;
        this.scoreEngine.registerMiss();

        this.emit(GameEvent.NOTE_MISS, { note });
        this.triggerMissDip();
        if (hadCombo) {
          this.emit(GameEvent.COMBO_BREAK, {
            finalCombo: this.scoreEngine.getState().maxCombo,
          });
        }
        this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
      }

      break; // Only process one hold note per lane
    }
  }

  /**
   * Compute Y positions for all live notes.
   * Mark notes as MISSED if they've passed the hit zone + miss threshold.
   * Handle hold note timing (auto-complete or drop).
   * Cull dead notes (faded hit, old miss).
   *
   * JANK PROTECTION: If a large time jump is detected (browser GC, tab switch,
   * compositing stall), notes that were in the playable zone before the jump
   * get extra grace time instead of being instantly marked as missed.
   */
  private updateNotes(songTime: number, prevSongTime: number): void {
    const hitZoneY = this.renderer.getHitZoneY();
    const baseScrollSpeed = this.config.scrollSpeed;
    const mult = this.getActiveMultiplier(songTime);
    const scrollSpeed = baseScrollSpeed * mult;
    const { hitFadeDuration, missThreshold } = this.config;

    // Detect time jumps caused by browser jank.
    // If songTime jumped forward by more than 2× the fixed timestep,
    // a stall occurred. Give notes extra grace.
    const timeJump = songTime - prevSongTime;
    const isJank = timeJump > this.fixedDeltaTime * 3;
    // During jank, extend miss threshold by the jank duration (capped at 1500ms)
    const effectiveMissThreshold = isJank
      ? missThreshold + Math.min(timeJump, 1.5)
      : missThreshold;

    const toRemove: number[] = [];

    for (let i = 0; i < this.activeNotes.length; i++) {
      const note = this.activeNotes[i];

      // Y position: note.time maps to hitZoneY, earlier times are above
      const distance = (note.time - songTime) * scrollSpeed;
      note.y = hitZoneY - distance;

      // ── Hold note: auto-complete if held past the end ────────────
      if (note.isBeingHeld && note.holdDuration) {
        const holdEnd = note.time + note.holdDuration;
        if (songTime >= holdEnd) {
          // Player held all the way through — complete it
          note.isBeingHeld = false;
          note.holdCompleted = true;

          const judgment = note.judgment ?? HitJudgment.GOOD;
          const hitResult = this.scoreEngine.registerHit(judgment, note.holdType);

          this.renderer.addSplash(note.lane, judgment, songTime);

          this.emit(GameEvent.NOTE_HIT, {
            note,
            judgment,
            timing: 0,
            points: hitResult.points,
            multiplier: hitResult.multiplier,
          });
          this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
        }
      }

      // ── Hold note: check if player dropped it (lane released while held) ──
      // Use a small grace period (50ms) to avoid false drops from input glitches
      if (note.isBeingHeld && !this.input.isLanePressed(note.lane)) {
        if (!note.holdReleaseGrace) {
          // Start grace period — don't drop immediately
          note.holdReleaseGrace = songTime;
        } else if (songTime - note.holdReleaseGrace > 0.12) {
          // Grace period expired — actually process the release
          note.holdReleaseGrace = undefined;
          this.processHoldRelease(note.lane, songTime);
        }
      } else if (note.isBeingHeld) {
        // Key is pressed again — reset grace timer
        note.holdReleaseGrace = undefined;
      }

      // Miss detection – note has passed the hit zone beyond the window
      if (note.state === NoteState.ACTIVE && songTime - note.time > effectiveMissThreshold) {
        // ── Fade-in grace: don't penalise misses in the first 2 seconds ──
        const FADE_IN_GRACE = 2.0;
        if (note.time < FADE_IN_GRACE) {
          // Silently remove the note instead of counting a miss
          note.state = NoteState.MISSED;
          note.judgedAt = songTime;
          continue;
        }

        // If a large frame jump skipped over the entire hit window in one tick,
        // do not immediately convert to miss on this frame.
        // This prevents "invisible" phantom misses when the browser stalls.
        const crossedHitWindowDuringJump =
          isJank &&
          prevSongTime < note.time + this.config.hitWindow.good &&
          songTime > note.time + effectiveMissThreshold;

        if (crossedHitWindowDuringJump) {
          continue;
        }

        note.state = NoteState.MISSED;
        note.judgedAt = songTime;

        const hadCombo = this.scoreEngine.getState().combo > 0;
        this.scoreEngine.registerMiss();

        this.emit(GameEvent.NOTE_MISS, { note });
        this.triggerMissDip();
        if (hadCombo) {
          this.emit(GameEvent.COMBO_BREAK, {
            finalCombo: this.scoreEngine.getState().maxCombo,
          });
        }
        this.emit(GameEvent.SCORE_UPDATE, { score: this.scoreEngine.getState() });
      }

      // Cull: remove hit notes after fade, and missed notes after they scroll off
      if (note.state === NoteState.HIT && !note.isBeingHeld) {
        if (note.holdDuration && note.holdDuration > 0) {
          // Hold notes: keep until hold period is done + fade
          const holdEnd = note.time + note.holdDuration;
          if (songTime > holdEnd + hitFadeDuration) {
            toRemove.push(i);
          }
        } else {
          const elapsed = songTime - (note.judgedAt ?? songTime);
          if (elapsed > hitFadeDuration) {
            toRemove.push(i);
          }
        }
      } else if (note.state === NoteState.MISSED) {
        if (note.y > this.canvasHeight + 50) {
          toRemove.push(i);
        }
      }
    }

    // Remove dead notes (iterate in reverse to preserve indices)
    for (let i = toRemove.length - 1; i >= 0; i--) {
      this.activeNotes.splice(toRemove[i], 1);
    }
  }

  /**
   * End the game when all notes have been spawned and processed.
   */
  private checkGameOver(songTime: number): void {
    if (
      this.nextNoteIndex >= this.beatmapNotes.length &&
      this.activeNotes.every(n => n.state !== NoteState.ACTIVE)
    ) {
      // Small grace period after last note
      const lastNoteTime = this.beatmapNotes[this.beatmapNotes.length - 1]?.time ?? 0;
      if (songTime > lastNoteTime + 2) {
        this.endGame();
      }
    }
  }

  // ── Render ───────────────────────────────────────────────────────────────

  private renderFrame(songTime: number): void {
    const size = this.renderer.getSize();
    this.canvasWidth = size.width;
    this.canvasHeight = size.height;

    const renderState: RenderState = {
      songTime,
      notes: this.activeNotes,
      lanePressed: this.input.getLanePressedSnapshot(),
      score: this.scoreEngine.getState(),
      gameState: this.state,
      config: this.config,
      width: this.canvasWidth,
      height: this.canvasHeight,
    };

    this.renderer.render(renderState);
  }

  // ── Pause handling ───────────────────────────────────────────────────────

  private handlePauseKey(e: KeyboardEvent): void {
    if (e.key.toLowerCase() !== this.pauseKey) return;

    if (this.state === GameState.PLAYING) {
      this.audioEngine.pause();
      this.pause();
    } else if (this.state === GameState.PAUSED) {
      this.audioEngine.play();
      this.resume();
    }
  }

  // ── Internal helpers ─────────────────────────────────────────────────────

  private reset(): void {
    this.activeNotes = [];
    this.nextNoteIndex = 0;
    this.noteIdCounter = 0;
    this.scoreEngine.reset();
    this.scoreEngine.setTotalNotes(this.beatmapNotes.length);
    this.input.flush();
  }

  private setState(next: GameState): void {
    const prev = this.state;
    if (prev === next) return;
    this.state = next;
    this.emit(GameEvent.STATE_CHANGE, { prev, next });
  }

  /**
   * Update the fixed delta time based on targetFPS configuration.
   * Called on initialization and when FPS setting changes.
   */
  private updateFixedDeltaTime(): void {
    this.fixedDeltaTime = 1 / this.config.targetFPS;
  }

  // ── SFX helpers ────────────────────────────────────────────────────────

  /**
   * Play a hit sound effect.
   * Perfect hits get a rich, layered bass punch (sub-bass + mid thump + harmonic)
   * that feels deeply satisfying. Good hits get a lighter single-layer thump.
   */
  private playHitSound(judgment: HitJudgment): void {
    const ctx = this.audioEngine.getAudioContext();
    if (!ctx) return;

    // Lazy-create SFX gain node
    if (!this.sfxGain) {
      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.setValueAtTime(this.sfxVolume, ctx.currentTime);
      this.sfxGain.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    // Play a simple short thump; vary pitch slightly by judgment to avoid
    // an unused parameter and give subtle feedback weight.
    const baseFreq = judgment === HitJudgment.PERFECT ? 96 : judgment === HitJudgment.GOOD ? 76 : 68;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.1);
  }
  // Instrument-specific perfect sound helpers removed — unified thump used in playHitSound

  /**
   * Briefly dip the music volume on a miss to give feedback.
   * Drops to ~30% for 200ms then restores.
   */
  private triggerMissDip(): void {
    if (!this.missDipEnabled) return;

    const dippedVolume = this.originalMusicVolume * 0.3;

    // Cancel any pending restoration from a previous miss
    if (this.missDipTimeout) {
      clearTimeout(this.missDipTimeout);
    }

    this.audioEngine.setVolume(dippedVolume);

    // Always restore to original max volume after 200ms
    this.missDipTimeout = setTimeout(() => {
      this.audioEngine.setVolume(this.originalMusicVolume);
      this.missDipTimeout = null;
    }, 200);
  }
}
