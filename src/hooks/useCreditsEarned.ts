import { useEffect, useMemo, useState } from 'react';
import { calculateCredits, type GameResult } from '../utils/calculateCredits';

type AddCreditsFn = (amount: number) => void | Promise<void>;

const awardedResultKeys = new Set<string>();

function getResultKey(result: GameResult): string {
  if (result.resultId) return result.resultId;
  return [
    result.finalScore,
    result.accuracy,
    result.maxCombo,
    result.hitRate,
    result.perfects,
    result.goods,
    result.misses,
    result.difficulty,
    result.isAutoPlay,
    result.completed,
  ].join('|');
}

export function useCreditsEarned(result: GameResult, addCredits: AddCreditsFn) {
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const creditsEarned = useMemo(() => calculateCredits(result), [result]);

  useEffect(() => {
    const awardKey = getResultKey(result);
    if (awardedResultKeys.has(awardKey)) return;

    awardedResultKeys.add(awardKey);

    if (creditsEarned <= 0) return;

    let cancelled = false;
    setIsAdding(true);
    setError(null);

    Promise.resolve(addCredits(creditsEarned))
      .catch((e: unknown) => {
        awardedResultKeys.delete(awardKey);
        if (cancelled) return;
        const message = e instanceof Error ? e.message : 'Failed to add credits';
        setError(message);
      })
      .finally(() => {
        if (cancelled) return;
        setIsAdding(false);
      });

    return () => {
      cancelled = true;
    };
  }, [creditsEarned, result, addCredits]);

  return { creditsEarned, isAdding, error };
}
