import { describe, expect, it } from 'vitest';
import { calculateCredits, type GameResult } from './calculateCredits';

const baseResult: GameResult = {
  finalScore: 10000,
  accuracy: 100,
  maxCombo: 100,
  hitRate: 100,
  perfects: 100,
  goods: 0,
  misses: 0,
  difficulty: 'easy',
  isAutoPlay: false,
  completed: true,
  resultId: 'test-result',
};

describe('calculateCredits', () => {
  it('returns 0 when auto-play is active', () => {
    expect(calculateCredits({ ...baseResult, isAutoPlay: true })).toBe(0);
  });

  it('returns 0 when song is not completed', () => {
    expect(calculateCredits({ ...baseResult, completed: false })).toBe(0);
  });

  it('returns 0 for invalid negative accuracy', () => {
    expect(calculateCredits({ ...baseResult, accuracy: -1 })).toBe(0);
  });

  it('returns 0 for invalid accuracy above 100', () => {
    expect(calculateCredits({ ...baseResult, accuracy: 101 })).toBe(0);
  });

  it('returns 0 for negative final score', () => {
    expect(calculateCredits({ ...baseResult, finalScore: -100 })).toBe(0);
  });

  it('caps suspiciously high score rewards at 500', () => {
    expect(calculateCredits({ ...baseResult, finalScore: 100_000_000, difficulty: 'easy' })).toBe(500);
  });

  it('caps rewards at 500 for high-score Deadly with 100% accuracy', () => {
    const result: GameResult = {
      ...baseResult,
      finalScore: 250000,
      accuracy: 100,
      difficulty: 'deadly',
    };
    expect(calculateCredits(result)).toBe(500);
  });

  it('returns a small reward for 50% accuracy on Easy', () => {
    const result: GameResult = {
      ...baseResult,
      finalScore: 12000,
      accuracy: 50,
      difficulty: 'easy',
    };
    expect(calculateCredits(result)).toBe(6);
  });

  it('returns 0 when score is 0, even with 100% accuracy', () => {
    const result: GameResult = {
      ...baseResult,
      finalScore: 0,
      accuracy: 100,
      difficulty: 'deadly',
    };
    expect(calculateCredits(result)).toBe(0);
  });

  it('returns 0 for score=999 due to floor behavior', () => {
    const result: GameResult = {
      ...baseResult,
      finalScore: 999,
      accuracy: 100,
      difficulty: 'hard',
    };
    expect(calculateCredits(result)).toBe(0);
  });
});
