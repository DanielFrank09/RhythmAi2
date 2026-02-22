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
}

const DIFFICULTY_MULTIPLIER: Record<Difficulty, number> = {
  easy: 1,
  medium: 1.5,
  hard: 2,
  extreme: 3,
  deadly: 5,
};

/**
 * Calculate credits earned for a completed song result.
 *
 * Rules:
 * - Auto-play always earns 0 credits
 * - Incomplete songs (quit/failed) earn 0 credits
 * - Formula:
 *   baseCredits = floor(finalScore / 1000)
 *   accuracyMultiplier = accuracy / 100
 *   difficultyMultiplier = by difficulty tier
 *   rawCredits = baseCredits * accuracyMultiplier * difficultyMultiplier
 *   earnedCredits = min(floor(rawCredits), 500)
 */
export function calculateCredits(result: GameResult): number {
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

  if (result.finalScore > 99_999_999) {
    console.warn('[credits] Suspiciously high score detected. Reward capped.', { finalScore: result.finalScore });
    return 500;
  }

  const baseCredits = Math.floor(result.finalScore / 1000);
  const accuracyMultiplier = result.accuracy / 100;
  const difficultyMultiplier = DIFFICULTY_MULTIPLIER[result.difficulty];
  const rawCredits = baseCredits * accuracyMultiplier * difficultyMultiplier;
  return Math.min(Math.floor(rawCredits), 500);
}
