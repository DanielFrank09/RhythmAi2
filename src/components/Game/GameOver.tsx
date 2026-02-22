import { memo } from 'react';
import type { ScoreState } from '../../engine/types';
import type { PlayerScore } from '../../multiplayer/MultiplayerManager';
import { RankDisplay } from './RankDisplay';

interface GameOverProps {
  score: ScoreState;
  outcome: 'win' | 'lose';
  onRestart: () => void;
  onMainMenu: () => void;
  isMultiplayer?: boolean;
  opponentScore?: PlayerScore | null;
  opponentFinished?: boolean;
}

export const GameOver = memo<GameOverProps>(({
  score, outcome, onRestart, onMainMenu,
  isMultiplayer, opponentScore, opponentFinished,
}) => {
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
            <div className={`mp-results__verdict mp-results__verdict--${mpVerdict}`}>
              {mpVerdict === 'win' ? '🏆 Victory!' : mpVerdict === 'lose' ? '💀 Defeat' : '🤝 Tie'}
            </div>

            <div className="mp-results__cards">
              {/* You */}
              <div className={`mp-results__card ${mpVerdict === 'win' ? 'mp-results__card--winner' : ''}`}>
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
              <div className={`mp-results__card ${mpVerdict === 'lose' ? 'mp-results__card--winner' : ''}`}>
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
              <button className="btn" onClick={onMainMenu}>Return to Menu</button>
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

      <RankDisplay accuracy={score.accuracy} />

      <div className="game-over__stats">
        <div className="game-over__stat">
          <span className="game-over__stat-label">Final Score</span>
          <span className="game-over__stat-value">{score.score.toLocaleString()}</span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Max Combo</span>
          <span className="game-over__stat-value">{score.maxCombo}x</span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Accuracy</span>
          <span className="game-over__stat-value">{score.accuracy.toFixed(2)}%</span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Hit Rate</span>
          <span className="game-over__stat-value">{hitRate.toFixed(1)}%</span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Perfect</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-perfect)' }}>
            {score.judgments.perfect}
          </span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Good</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-good)' }}>
            {score.judgments.good}
          </span>
        </div>

        <div className="game-over__stat">
          <span className="game-over__stat-label">Miss</span>
          <span className="game-over__stat-value" style={{ color: 'var(--color-miss)' }}>
            {score.judgments.miss}
          </span>
        </div>
      </div>

      <div className="game-over__actions">
        <button className="btn btn-success" onClick={onRestart}>
          Play Again
        </button>
        <button className="btn" onClick={onMainMenu}>
          Return
        </button>
      </div>
    </div>
  );
});

GameOver.displayName = 'GameOver';
