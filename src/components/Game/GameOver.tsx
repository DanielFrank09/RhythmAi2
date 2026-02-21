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
}

export const GameOver = memo<GameOverProps>(({ score, outcome, onRestart, onMainMenu, isMultiplayer = false, opponentScore = null }) => {
  const totalNotes = score.judgments.perfect + score.judgments.good + score.judgments.miss;
  const hitRate = totalNotes > 0
    ? ((score.judgments.perfect + score.judgments.good) / totalNotes) * 100
    : 0;

  // Multiplayer verdict
  let mpVerdict: 'win' | 'lose' | 'tie' | null = null;
  if (isMultiplayer && opponentScore) {
    if (score.score > opponentScore.score) mpVerdict = 'win';
    else if (score.score < opponentScore.score) mpVerdict = 'lose';
    else if (score.accuracy > opponentScore.accuracy) mpVerdict = 'win';
    else if (score.accuracy < opponentScore.accuracy) mpVerdict = 'lose';
    else mpVerdict = 'tie';
  }

  const mpTitle = mpVerdict === 'win' ? 'YOU WIN!' : mpVerdict === 'lose' ? 'YOU LOSE!' : mpVerdict === 'tie' ? "IT'S A TIE!" : null;
  const mpColor = mpVerdict === 'win' ? '#22c55e' : mpVerdict === 'lose' ? '#ef4444' : '#facc15';

  // Title to display
  const displayTitle = isMultiplayer && mpTitle
    ? mpTitle
    : outcome === 'lose' ? 'Lose' : 'Game Complete!';

  return (
    <div className="game-over">
      <h1 className="game-over__title" style={isMultiplayer && mpTitle ? { color: mpColor, textShadow: `0 0 20px ${mpColor}55` } : undefined}>{displayTitle}</h1>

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

      {/* Multiplayer comparison */}
      {isMultiplayer && opponentScore && (
        <div className="game-over__mp-comparison">
          <div className="game-over__mp-comparison-title">VS Opponent</div>
          <div className="game-over__mp-row">
            <span>Score</span>
            <span style={{ color: score.score >= opponentScore.score ? '#22c55e' : '#ef4444' }}>{score.score.toLocaleString()}</span>
            <span>vs</span>
            <span style={{ color: opponentScore.score >= score.score ? '#22c55e' : '#ef4444' }}>{opponentScore.score.toLocaleString()}</span>
          </div>
          <div className="game-over__mp-row">
            <span>Accuracy</span>
            <span style={{ color: score.accuracy >= opponentScore.accuracy ? '#22c55e' : '#ef4444' }}>{score.accuracy.toFixed(2)}%</span>
            <span>vs</span>
            <span style={{ color: opponentScore.accuracy >= score.accuracy ? '#22c55e' : '#ef4444' }}>{opponentScore.accuracy.toFixed(2)}%</span>
          </div>
          <div className="game-over__mp-row">
            <span>Max Combo</span>
            <span style={{ color: score.maxCombo >= opponentScore.maxCombo ? '#22c55e' : '#ef4444' }}>{score.maxCombo}x</span>
            <span>vs</span>
            <span style={{ color: opponentScore.maxCombo >= score.maxCombo ? '#22c55e' : '#ef4444' }}>{opponentScore.maxCombo}x</span>
          </div>
        </div>
      )}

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
