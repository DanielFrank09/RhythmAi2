/**
 * GamePreview.tsx
 *
 * Self-contained live demo of the game engine for the landing page.
 * Renders the real GameEngine + AudioEngine on a canvas, using the
 * procedurally-generated demo song and hand-crafted beatmap.
 *
 * Layout: max-width 900 px, 16 : 9 aspect ratio.
 * Overlays: DFJK hint (fades on first keypress), idle, loading,
 *           end-of-song score + CTA, restart button.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { AudioEngine } from '../../audio/AudioEngine';
import { GameEngine, GameState, TargetFPS, type ScoreState } from '../../engine/GameEngine';
import { generateDemoSong } from '../../lib/demoSongGenerator';
import { DEMO_BEATMAP } from '../../lib/demoBeatmap';
import { DOWNLOAD_LINKS } from '../../lib/downloadLinks';
import { AudioEngineEvent } from '../../audio/types';

export function GamePreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<AudioEngine | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const rafRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing' | 'ended'>('idle');
  const [score, setScore] = useState<ScoreState | null>(null);
  const [showKeys, setShowKeys] = useState(true);

  // Fade key hint on first keypress
  useEffect(() => {
    const hide = (e: KeyboardEvent) => {
      if (['d', 'f', 'j', 'k'].includes(e.key.toLowerCase())) {
        setShowKeys(false);
        window.removeEventListener('keydown', hide);
      }
    };
    window.addEventListener('keydown', hide);
    return () => window.removeEventListener('keydown', hide);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      engineRef.current?.dispose();
      audioRef.current?.stop();
      audioRef.current?.dispose();
    };
  }, []);

  // ── Start / restart ─────────────────────────────────────────────────

  const startDemo = useCallback(async () => {
    if (phase === 'loading' || phase === 'playing') return;
    setPhase('loading');

    try {
      // Audio
      const audio = new AudioEngine({ volume: 0.7 });
      audioRef.current = audio;

      const tempCtx = new AudioContext();
      const songBuffer = await generateDemoSong(tempCtx);
      await tempCtx.close();
      audio.loadBuffer(songBuffer);

      // Canvas
      const canvas = canvasRef.current;
      if (!canvas) throw new Error('Canvas not found');

      engineRef.current?.dispose();
      const ge = new GameEngine(canvas, audio, {
        laneCount: 4,
        scrollSpeed: 700,
        keyBindings: ['d', 'f', 'j', 'k'],
        hitWindow: { perfect: 0.08, good: 0.16 },
        targetFPS: TargetFPS.FPS_60,
      });
      engineRef.current = ge;

      ge.loadBeatmap(DEMO_BEATMAP.notes);
      if (DEMO_BEATMAP.speedMap) {
        try { ge.setSpeedMap(DEMO_BEATMAP.speedMap); } catch { /* noop */ }
      }

      // End detection
      ge.on('stateChange' as any, (data: any) => {
        if (data?.next === GameState.GAME_OVER || data === GameState.GAME_OVER) {
          setPhase('ended');
          setScore(ge.getScore());
          if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
        }
      });
      audio.on(AudioEngineEvent.ENDED, () => {
        if (ge.getState() === GameState.PLAYING) ge.endGame();
      });

      // Show canvas first so it has real layout dimensions, THEN resize + start
      setPhase('playing');
      await new Promise<void>(res => requestAnimationFrame(() => { res(); }));
      await audio.play();
      ge.resize();
      ge.start();

      const tick = () => {
        if (ge.getState() === GameState.PLAYING) setScore({ ...ge.getScore() });
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      console.error('[GamePreview] start failed', err);
      setPhase('idle');
    }
  }, [phase]);

  const restartDemo = useCallback(() => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    engineRef.current?.dispose();
    engineRef.current = null;
    audioRef.current?.stop();
    audioRef.current?.dispose();
    audioRef.current = null;
    setScore(null);
    setPhase('idle');
    setTimeout(() => startDemo(), 100);
  }, [startDemo]);

  // ── Render ──────────────────────────────────────────────────────────

  return (
    <div className="w-full max-w-[900px] mx-auto">
      {/* Label */}
      <div className="flex items-center justify-between mb-3 px-1">
        <span className="text-sm font-medium text-game-muted">
          Demo Track — <span className="text-game-accent">Medium</span>
        </span>
        {phase === 'playing' && (
          <button
            onClick={restartDemo}
            className="text-xs text-game-muted hover:text-white transition-colors"
          >
            ↻ Restart
          </button>
        )}
      </div>

      {/* Container — 16 : 9 */}
      <div className="relative rounded-2xl border border-game-border bg-game-surface overflow-hidden shadow-2xl shadow-game-accent/5">
        <div className="relative w-full" style={{ aspectRatio: '16/9' }}>
          {/* Canvas is always mounted so resize() sees real dimensions.
              Overlays sit on top of it when idle/loading/ended. */}
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full"
          />

          {/* ── Idle overlay ─── */}
          {phase === 'idle' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-game-bg/90">
              <div className="text-6xl mb-4">🎮</div>
              <h3 className="text-xl font-bold mb-2">Ready to play?</h3>
              <p className="text-game-muted text-sm mb-6 max-w-sm text-center">
                A procedurally generated synthwave track with a hand-crafted beatmap.
                <br />
                Use{' '}
                <kbd className="px-1.5 py-0.5 bg-game-panel rounded text-xs font-mono">D</kbd>{' '}
                <kbd className="px-1.5 py-0.5 bg-game-panel rounded text-xs font-mono">F</kbd>{' '}
                <kbd className="px-1.5 py-0.5 bg-game-panel rounded text-xs font-mono">J</kbd>{' '}
                <kbd className="px-1.5 py-0.5 bg-game-panel rounded text-xs font-mono">K</kbd>{' '}
                keys.
              </p>
              <button
                onClick={startDemo}
                className="px-8 py-3 rounded-xl bg-game-accent text-gray-900 font-bold text-base hover:scale-105 transition-transform shadow-lg shadow-game-accent/25"
              >
                ▶ Start Demo
              </button>
            </div>
          )}

          {/* ── Loading overlay ─── */}
          {phase === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-game-bg/90">
              <div className="w-10 h-10 border-4 border-game-accent border-t-transparent rounded-full animate-spin mb-4" />
              <p className="text-game-muted text-sm">Generating demo track…</p>
            </div>
          )}

          {/* ── DFJK hint (fades after first key) ─── */}
          {phase === 'playing' && showKeys && (
            <div className="absolute inset-x-0 bottom-24 flex justify-center gap-3 pointer-events-none animate-pulse">
              {['D', 'F', 'J', 'K'].map((k) => (
                <span
                  key={k}
                  className="w-10 h-10 flex items-center justify-center rounded-lg bg-game-panel/80 border border-game-border text-sm font-mono font-bold text-game-accent"
                >
                  {k}
                </span>
              ))}
            </div>
          )}

          {/* ── Ended overlay ─── */}
          {phase === 'ended' && score && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-game-bg/85 backdrop-blur-sm">
              <h3 className="text-3xl font-bold mb-2">🎉 Demo Complete!</h3>
              <div className="grid grid-cols-3 gap-6 mb-6 text-center">
                <div>
                  <div className="text-2xl font-bold text-game-accent">{score.score.toLocaleString()}</div>
                  <div className="text-xs text-game-muted">Score</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-green-400">{score.maxCombo}x</div>
                  <div className="text-xs text-game-muted">Max Combo</div>
                </div>
                <div>
                  <div className="text-2xl font-bold text-yellow-400">{score.accuracy.toFixed(1)}%</div>
                  <div className="text-xs text-game-muted">Accuracy</div>
                </div>
              </div>
              <div className="flex gap-3">
                <button
                  onClick={restartDemo}
                  className="px-6 py-2.5 rounded-lg bg-game-accent text-gray-900 font-semibold hover:scale-105 transition-transform"
                >
                  ↻ Play Again
                </button>
                <a
                  href={DOWNLOAD_LINKS.windows}
                  className="px-6 py-2.5 rounded-lg bg-game-accent text-gray-900 font-semibold hover:scale-105 transition-transform"
                >
                  Download Windows
                </a>
              </div>
              <a
                href={DOWNLOAD_LINKS.releasesPage}
                className="mt-3 text-xs text-game-muted hover:text-white transition-colors"
              >
                View all releases →
              </a>
            </div>
          )}
        </div>

        {/* ── Score HUD ─── */}
        {phase === 'playing' && score && (
          <div className="flex items-center justify-between px-6 py-3 bg-game-bg border-t border-game-border text-sm">
            <div className="flex items-center gap-6">
              <span className="text-game-muted">
                Score: <span className="text-white font-bold">{score.score.toLocaleString()}</span>
              </span>
              <span className="text-game-muted">
                Combo: <span className="text-game-accent font-bold">{score.combo}x</span>
              </span>
            </div>
            <span className="text-game-muted">
              Accuracy: <span className="text-white font-bold">{score.accuracy.toFixed(1)}%</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
