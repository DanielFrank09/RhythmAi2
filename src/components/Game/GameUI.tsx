import { memo } from 'react';
import type { ScoreState } from '../../engine/types';
import type { PlayerScore } from '../../multiplayer/MultiplayerManager';
import { Scoreboard } from './Scoreboard';
// Combo is now shown inline in the top-controls; keep component import for other uses
// but avoid unused import warning by removing it here.
import { ProgressBar } from './ProgressBar';
import { HitFeedback } from './HitFeedback';
import { SlavaSongEffects } from './SlavaSongEffects';
import type { HitJudgment } from '../../engine/types';
import { ComboDisplay } from './ComboDisplay'; // Ensure ComboDisplay is imported for use


interface GameUIProps {
  score: ScoreState;
  progress: number;
  health: number;
  lastJudgment: HitJudgment | 'miss' | null;
  judgmentKey: number;
  lastPoints: number;
  lastMultiplier: number;
  songName: string;
  healthBarColor: 'green' | 'red' | 'blue' | 'yellow' | 'white';
  musicVolume: number;
  leaderboardRuns: Array<{
    score: number;
    accuracy: number;
    maxCombo: number;
    playedAt: number;
  }>;
  onMusicVolumeChange: (volume: number) => void;
  activeMultiplier?: number;
  isMultiplayer?: boolean;
  opponentScore?: PlayerScore | null;
}

const HEALTH_BAR_STYLES: Record<GameUIProps['healthBarColor'], { color: string; shadow: string }> = {
  green: {
    color: '#22c55e',
    shadow: '0 0 18px rgba(34, 197, 94, 0.95), 0 0 30px rgba(34, 197, 94, 0.75)',
  },
  red: {
    color: '#ff003c',
    shadow: '0 0 18px rgba(255, 0, 60, 0.95), 0 0 30px rgba(255, 0, 60, 0.75)',
  },
  blue: {
    color: '#3b82f6',
    shadow: '0 0 18px rgba(59, 130, 246, 0.95), 0 0 30px rgba(59, 130, 246, 0.75)',
  },
  yellow: {
    color: '#facc15',
    shadow: '0 0 18px rgba(250, 204, 21, 0.95), 0 0 30px rgba(250, 204, 21, 0.75)',
  },
  white: {
    color: '#ffffff',
    shadow: '0 0 18px rgba(255, 255, 255, 0.95), 0 0 30px rgba(255, 255, 255, 0.75)',
  },
};

export const GameUI = memo<GameUIProps>(({ score, progress, health, lastJudgment, judgmentKey, lastPoints, lastMultiplier, songName, healthBarColor, musicVolume, leaderboardRuns, onMusicVolumeChange, activeMultiplier = 1, isMultiplayer = false, opponentScore = null }) => {
  const isSlava = songName.toLowerCase().includes('tel_aviv') || songName.toLowerCase().includes('slava');
  const clampedHealth = Math.max(0, Math.min(1, health));
  const barStyle = HEALTH_BAR_STYLES[healthBarColor];

  const myScoreNum = score.score;
  const oppScoreNum = opponentScore?.score ?? 0;
  const ahead = myScoreNum >= oppScoreNum;
  const diff = Math.abs(myScoreNum - oppScoreNum);

  return (
    <div className="game__ui">
      <div className="health-bar" aria-label="Health bar">
        <div
          className="health-bar__fill"
          style={{ width: `${clampedHealth * 100}%`, background: barStyle.color, boxShadow: barStyle.shadow }}
        />
      </div>
      <Scoreboard score={score} hideRight />

      {/* Top controls: centered area (reserved) and top-right controls for multiplier/speed */}
      <div className="top-controls" aria-hidden />

      <div className="top-right-controls" aria-hidden>
        <div className="game-speed-indicator" aria-hidden={false}>
          <div className="game-speed-indicator__label">Speed</div>
          <div className="game-speed-indicator__value">x{activeMultiplier.toFixed(2)}</div>
        </div>

        <div className={`beat-multiplier-large ${score.multiplier >= 6 ? 'max-multiplier' : ''}`}>
          ×{score.multiplier}
        </div>
      </div>

         {/* Place combo display near the guitar/highway (center-right of playfield).
             Render in an absolutely positioned wrapper so it shares the same Y
             axis as the top-controls (speed HUD) but sits just to the right of
             the playfield/guitar rather than on top of it. */}
         <div className="combo-top-wrapper" aria-hidden>
           <ComboDisplay combo={score.combo} centered={false} />
         </div>
      <HitFeedback 
        key={judgmentKey} 
        judgment={lastJudgment} 
        key_prop={judgmentKey} 
        points={lastPoints} 
        multiplier={lastMultiplier} 
      />
      {/* Multiplayer VS panel — shown above leaderboard on the left */}
      {isMultiplayer && (
        <div className="mp-hud" style={{ left: '8px', right: 'auto', top: '12%', transform: 'none' }}>
          <div className="mp-hud__title">VS Opponent</div>
          {opponentScore ? (
            <>
              <div className="mp-hud__opp-score">{opponentScore.score.toLocaleString()}</div>
              <div className="mp-hud__opp-combo">{opponentScore.combo}x combo &middot; {opponentScore.accuracy.toFixed(1)}%</div>
              <div className={`mp-hud__diff ${ahead ? 'mp-hud__diff--ahead' : 'mp-hud__diff--behind'}`}>
                {ahead ? '+' : '-'}{diff.toLocaleString()}
              </div>
            </>
          ) : (
            <div className="mp-hud__opp-combo">Connecting...</div>
          )}
        </div>
      )}
      <div className="map-leaderboard">
        <div className="map-leaderboard__title">Leaderboard</div>
        {leaderboardRuns.length === 0 ? (
          <div className="map-leaderboard__empty">No past runs yet</div>
        ) : (
          <div className="map-leaderboard__list">
            {leaderboardRuns.slice(0, 5).map((run, index) => (
              <div key={`${run.playedAt}-${index}`} className="map-leaderboard__row">
                <span className="map-leaderboard__rank">#{index + 1}</span>
                <span className="map-leaderboard__score">{run.score.toLocaleString()}</span>
                <span className="map-leaderboard__acc">{run.accuracy.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <ProgressBar progress={progress} />
      
      <div className="game-volume-controls">
        <div className="game-volume-controls__row">
          <label className="game-volume-controls__label">Music {Math.round(musicVolume * 100)}%</label>
          <input
            className="game-volume-controls__slider"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={musicVolume}
            onChange={(e) => onMusicVolumeChange(Number(e.target.value))}
          />
        </div>
      </div>
      {isSlava && (
        <SlavaSongEffects judgment={lastJudgment} judgmentKey={judgmentKey} combo={score.combo} />
      )}
    </div>
  );
});

GameUI.displayName = 'GameUI';
