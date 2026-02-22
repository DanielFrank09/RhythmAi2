import { memo, useMemo } from 'react';
import type { ScoreState } from '../../engine/types';
import type { PlayerScore } from '../../multiplayer/MultiplayerManager';
import { calculateCredits, type GameResult } from '../../utils/calculateCredits';
import { RankDisplay } from './RankDisplay';
import { CreditsEarnedDisplay } from './CreditsEarnedDisplay';
import { useIsMobile } from '../../hooks/useIsMobile'; // MOBILE: responsive breakpoint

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

interface GameOverProps {
  score: ScoreState;
  outcome: 'win' | 'lose';
  onRestart: () => void;
  onMainMenu: () => void;
  isMultiplayer?: boolean;
  opponentScore?: PlayerScore | null;
  opponentFinished?: boolean;
  gameResult?: GameResult | null;
  addCredits?: (amount: number) => void | Promise<void>;
  creditsBannerPersistent?: boolean;
}

const GameOver = memo<GameOverProps>(({
  score, outcome, onRestart, onMainMenu,
  isMultiplayer, opponentScore, opponentFinished,
  gameResult, addCredits, creditsBannerPersistent: _creditsBannerPersistent = true,
}) => {
  const isMobile = useIsMobile(); // MOBILE: drives all ≤768px layout switches

  const fallbackResult = useMemo<GameResult>(() => ({
    finalScore: 0,
    accuracy: 0,
    maxCombo: 0,
    hitRate: 0,
    perfects: 0,
    goods: 0,
    misses: 0,
    difficulty: 'easy',
    isAutoPlay: false,
    completed: false,
    resultId: 'fallback',
  }), []);

  const effectiveResult = gameResult ?? fallbackResult;
  const creditsEarned = useMemo(() => calculateCredits(effectiveResult), [effectiveResult]);

  const handleCreditsAnimationComplete = () => {
    if (!addCredits || creditsEarned <= 0) return;
    const awardKey = getResultKey(effectiveResult);
    if (awardedResultKeys.has(awardKey)) return;

    awardedResultKeys.add(awardKey);
    Promise.resolve(addCredits(creditsEarned)).catch((error: unknown) => {
      awardedResultKeys.delete(awardKey);
      console.error('Failed to award credits after animation', error);
    });
  };

  const totalNotes = score.judgments.perfect + score.judgments.good + score.judgments.miss;
  const hitRate = totalNotes > 0
    ? ((score.judgments.perfect + score.judgments.good) / totalNotes) * 100
    : 0;

  /* ── Multiplayer verdict ── */
  const mpVerdict = (() => {
    if (!isMultiplayer || !opponentScore) return null;
    if (score.score > opponentScore.score) return 'win';
    if (score.score < opponentScore.score) return 'lose';
    // Tie-break on accuracy
    if (score.accuracy > opponentScore.accuracy) return 'win';
    if (score.accuracy < opponentScore.accuracy) return 'lose';
    return 'tie';
  })();

  /* ── Multiplayer game-over screen ── */
  if (isMultiplayer) {
    return (
      <div className="mp-results">
        {!opponentFinished ? (
          <div className="mp-results__card-waiting">
            <h2>Waiting for opponent to finish...</h2>
            <div className="mp-results__card-score">{score.score.toLocaleString()}</div>
            <div className="mp-results__card-stat">Accuracy: {score.accuracy.toFixed(2)}%</div>
          </div>
        ) : (
          <>
            {/* MOBILE: clamp font-size for fluid verdict banner scaling */}
            <div
              className={`mp-results__verdict mp-results__verdict--${mpVerdict}`}
              style={{ fontSize: 'clamp(1.5rem, 6vw, 3rem)' }}
            >
              {mpVerdict === 'win' ? '🏆 Victory!' : mpVerdict === 'lose' ? '💀 Defeat' : '🤝 Tie'}
            </div>

            {/* MOBILE: flex-col stacks You card above Opponent card on small screens */}
            <div className={`mp-results__cards${isMobile ? ' flex-col' : ''}`}>
              {/* You */}
              <div
                className={`mp-results__card ${mpVerdict === 'win' ? 'mp-results__card--winner' : ''}`}
                style={isMobile ? { padding: '0.75rem' } : undefined} // MOBILE: -25% padding
              >
                <div className="mp-results__card-title">You</div>
                <div className="mp-results__card-score">{score.score.toLocaleString()}</div>
                <div className="mp-results__card-stat">Accuracy: {score.accuracy.toFixed(2)}%</div>
                <div className="mp-results__card-stat">Max Combo: {score.maxCombo}x</div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-perfect)' }}>
                  Perfect: {score.judgments.perfect}
                </div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-good)' }}>
                  Good: {score.judgments.good}
                </div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-miss)' }}>
                  Miss: {score.judgments.miss}
                </div>
              </div>

              {/* Opponent */}
              <div
                className={`mp-results__card ${mpVerdict === 'lose' ? 'mp-results__card--winner' : ''}`}
                style={isMobile ? { padding: '0.75rem' } : undefined} // MOBILE: -25% padding
              >
                <div className="mp-results__card-title">Opponent</div>
                <div className="mp-results__card-score">{opponentScore!.score.toLocaleString()}</div>
                <div className="mp-results__card-stat">Accuracy: {opponentScore!.accuracy.toFixed(2)}%</div>
                <div className="mp-results__card-stat">Max Combo: {opponentScore!.maxCombo}x</div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-perfect)' }}>
                  Perfect: {opponentScore!.judgments.perfect}
                </div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-good)' }}>
                  Good: {opponentScore!.judgments.good}
                </div>
                <div className="mp-results__card-stat" style={{ color: 'var(--color-miss)' }}>
                  Miss: {opponentScore!.judgments.miss}
                </div>
              </div>
            </div>

            <div className="mp-results__actions">
              {/* MOBILE: full-width button with 44px min touch target */}
              <button
                className={`btn${isMobile ? ' w-full min-h-[44px]' : ''}`}
                onClick={onMainMenu}
              >Return to Menu</button>
            </div>
          </>
        )}
      </div>
    );
  }

  /* ── Solo game-over screen ── */
  return (
    <div className="game-over">
      <h1 className="game-over__title">{outcome === 'lose' ? 'Lose' : 'Game Complete!'}</h1>

      {gameResult && (
        <CreditsEarnedDisplay
          creditsEarned={creditsEarned}
          onAnimationComplete={handleCreditsAnimationComplete}
        />
      )}

      <RankDisplay accuracy={score.accuracy} />

      {/* MOBILE: 2-col grid (desktop: 3-col); override min-width that overflows 375px */}
      <div
        className={`game-over__stats grid gap-2 ${isMobile ? 'grid-cols-2' : 'grid-cols-3'}`}
        style={isMobile ? { minWidth: 'unset', width: '100%' } : undefined}
      >
        {/* MOBILE: flex-col so label stacks above value within each grid cell */}
        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Final Score</span>
          <span className="game-over__stat-value">{score.score.toLocaleString()}</span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Max Combo</span>
          <span className="game-over__stat-value">{score.maxCombo}x</span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Accuracy</span>
          <span className="game-over__stat-value">{score.accuracy.toFixed(2)}%</span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Hit Rate</span>
          <span className="game-over__stat-value">{hitRate.toFixed(1)}%</span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Perfect</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-perfect)' }}>
            {score.judgments.perfect}
          </span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Good</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-good)' }}>
            {score.judgments.good}
          </span>
        </div>

        <div
          className="game-over__stat"
          style={isMobile ? { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '2px' } : undefined}
        >
          <span className="game-over__stat-label">Miss</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-miss)' }}>
            {score.judgments.miss}
          </span>
        </div>
      </div>

      {/* MOBILE: stack buttons in a column; each is full-width with 44px min touch target */}
      <div className={`game-over__actions${isMobile ? ' flex-col w-full' : ''}`}>
        <button
          className={`btn btn-success${isMobile ? ' w-full min-h-[44px]' : ''}`}
          onClick={onRestart}
        >
          Play Again
        </button>
        <button
          className={`btn${isMobile ? ' w-full min-h-[44px]' : ''}`}
          onClick={onMainMenu}
        >
          Return
        </button>
      </div>
    </div>
  );
});

GameOver.displayName = 'GameOver';

export { GameOver };
