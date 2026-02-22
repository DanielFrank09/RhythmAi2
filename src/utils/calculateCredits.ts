import type { Difficulty } from '../beatmap/BeatmapGenerator';

export interface GameResult {
  finalScore: number;
  accuracy: number;
  maxCombo: number;
  hitRate: number;
  perfects: number;
  goods: number;
  misses: number;
  difficulty: Difficulty;
  isAutoPlay: boolean;
  completed: boolean;
  resultId?: string;
  /** Song duration in seconds – used to gate coin payouts (must be >30s). */
  songDurationSeconds?: number;
  /** True if this is the first time the player completed this song+difficulty. */
  isFirstCompletion?: boolean;
}

const DIFFICULTY_MULTIPLIER: Record<Difficulty, number> = {
  easy: 0.6,
  medium: 0.8,
  hard: 2.0,
  extreme: 3.0,
  deadly: 4.0,
};

/**
 * Calculate credits (coins) earned for a completed song result.
 *
 * Rules:
 * - Auto-play / incomplete → 0 coins
 * - Song must be > 30 seconds long
 * - Base payout driven by difficulty, accuracy %, and score
 * - Longer songs (>120s / >240s) get a small bonus
 * - First-time completion of a song+difficulty → 3× multiplier
 * - Max coins from any single run = 10
 */
export function calculateCredits(result: GameResult): number {
  // ── Hard blocks ──────────────────────────────────────────────────────────
  if (result.isAutoPlay) {
    console.warn('[credits] Auto-play detected. Award blocked.');
    return 0;
  }

  if (!result.completed) {
    console.warn('[credits] Incomplete run detected. Award blocked.');
    return 0;
  }

  if (result.accuracy < 0 || result.accuracy > 100) {
    console.warn('[credits] Invalid accuracy value. Award blocked.', { accuracy: result.accuracy });
    return 0;
  }

  if (result.finalScore < 0) {
    console.warn('[credits] Negative score detected. Award blocked.', { finalScore: result.finalScore });
    return 0;
  }

  // Song must be longer than 30 seconds to earn any coins
  const duration = result.songDurationSeconds ?? 0;
  if (duration <= 30) {
    console.warn('[credits] Song too short (<30s). No coins awarded.', { duration });
    return 0;
  }

  if (result.finalScore > 99_999_999) {
    console.warn('[credits] Suspiciously high score detected. Reward capped.');
    return 10;
  }

  // ── Base calculation ─────────────────────────────────────────────────────
  // Score component: 0–3 points based on score tier
  const scoreComponent = result.finalScore >= 500_000 ? 3
    : result.finalScore >= 200_000 ? 2
    : result.finalScore >= 50_000 ? 1
    : 0.5;

  // Accuracy component: scales 0–1 (e.g. 85% → 0.85)
  const accuracyComponent = result.accuracy / 100;

  // Difficulty multiplier
  const difficultyMult = DIFFICULTY_MULTIPLIER[result.difficulty] ?? 1;

  let coins = scoreComponent * accuracyComponent * difficultyMult;

  // ── Duration bonus ───────────────────────────────────────────────────────
  // Longer songs reward slightly more (up to +2 coins)
  if (duration > 240) {
    coins += 2;
  } else if (duration > 120) {
    coins += 1;
  }

  // ── First-time completion bonus ──────────────────────────────────────────
  if (result.isFirstCompletion) {
    coins *= 3;
  }

  // ── Final cap ────────────────────────────────────────────────────────────
  // Use Math.ceil so fractional values like 0.24 still earn at least 1 coin,
  // and guarantee a minimum of 1 coin for any run that passed all the guards.
  return Math.min(Math.max(Math.ceil(coins), 1), 10);
}
