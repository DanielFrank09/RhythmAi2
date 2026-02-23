import { useEffect, useRef, useState, useCallback, lazy, Suspense } from 'react';
import { AudioEngine } from '../audio/AudioEngine';
import { YouTubeAudioEngine } from '../audio/YouTubeAudioEngine';
import { AudioEngineEvent } from '../audio/types';
import { BeatmapGenerator, type Difficulty, type GeneratedBeatmap, type BeatmapNote } from '../beatmap/BeatmapGenerator';
import { YouTubeBeatmapGenerator } from '../beatmap/YouTubeBeatmapGenerator';
import { GameEngine, GameEvent, GameState, TargetFPS, type ScoreState, HitJudgment } from '../engine/GameEngine';
import { SongSelect } from './Menu/SongSelect';
import { loadBuilderMaps, type BuiltMapData } from './Menu/builderStorage';
import { MultiplayerManager, type PlayerScore, type MultiplayerEvent } from '../multiplayer/MultiplayerManager';
import { useIsMobile } from '../hooks/useIsMobile';
import { useFirestoreProfile } from '../hooks/useFirestoreProfile';
import type { GameResult } from '../utils/calculateCredits';
import { TouchLaneOverlay } from './Game/TouchLaneOverlay';
import { LoginScreen } from './Auth/LoginScreen';
import { AccountButton } from './Auth/AccountButton';
import { PreviewBanner } from './Preview/PreviewBanner';
import { UpdateNotification } from './UpdateNotification';
import { LandingPage } from './Landing/LandingPage';
import { submitScore, attachOnlineListener, syncOfflineScores, fetchCloudRecords } from '../lib/scoreSync';
import { auth, firebaseEnabled } from '../firebase';
import '../styles/global.css';
import '../styles/components.css';

const IS_PREVIEW = import.meta.env.VITE_PREVIEW_MODE === 'true';
const IS_ELECTRON = !!(window as any).electronAPI?.isElectron;

// Lazy-loaded components (not needed on initial render)
const Settings = lazy(() => import('./Menu/Settings').then(m => ({ default: m.Settings })));
const GameUI = lazy(() => import('./Game/GameUI').then(m => ({ default: m.GameUI })));
const GameOver = lazy(() => import('./Game/GameOver').then(m => ({ default: m.GameOver })));
const MapBuilder = lazy(() => import('./Menu/MapBuilder').then(m => ({ default: m.MapBuilder })));

type AppState = 'menu' | 'loading' | 'playing' | 'game-over' | 'builder' | 'builder-test-complete';
type GameOutcome = 'win' | 'lose';
type HealthBarColor = 'green' | 'red' | 'blue' | 'yellow' | 'white';

const MISS_HEALTH_DELTA = -0.12;
const GOOD_HEALTH_DELTA = Math.abs(MISS_HEALTH_DELTA) / 3;
const PERFECT_HEALTH_DELTA = (Math.abs(MISS_HEALTH_DELTA) * 2) / 3;
const PASSIVE_HEALTH_DRAIN_PER_SECOND = 0.02;
const TRACK_END_EPSILON_SECONDS = 0.15;
const TRACK_END_FORCE_FINISH_DELAY_MS = 450;

// Scroll speed multipliers relative to MEDIUM difficulty
// Nerfed across the board for calmer baseline; dynamic speed map provides energy response
const SCROLL_MULTIPLIER_BY_DIFFICULTY: Record<Difficulty, number> = {
  easy: 0.85,
  medium: 0.95,
  hard: 0.96,
  extreme: 1.08,
  deadly: 1.15,
};


interface SongBestRecord {
  songId: string;
  songName: string;
  byDifficulty: Partial<Record<Difficulty, { bestScore: number; bestAccuracy: number; wins?: number; losses?: number }>>;
}

interface LegacySongBestRecord {
  songId?: string;
  songName?: string;
  bestScore?: number;
  bestAccuracy?: number;
}

function normalizeSongBestRecords(raw: unknown): Record<string, SongBestRecord> {
  if (!raw || typeof raw !== 'object') return {};

  const output: Record<string, SongBestRecord> = {};
  const difficulties: Difficulty[] = ['easy', 'medium', 'hard', 'extreme', 'deadly'];

  for (const [songId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;

    const entry = value as SongBestRecord & LegacySongBestRecord;
    if (entry.byDifficulty && typeof entry.byDifficulty === 'object') {
      const byDifficulty: SongBestRecord['byDifficulty'] = {};
      for (const difficulty of difficulties) {
        const record = (entry.byDifficulty as Partial<Record<Difficulty, unknown>>)[difficulty];
        if (!record || typeof record !== 'object') continue;

        const maybeRecord = record as { bestScore?: unknown; bestAccuracy?: unknown; wins?: unknown; losses?: unknown };
        if (
          typeof maybeRecord.bestScore === 'number' &&
          Number.isFinite(maybeRecord.bestScore) &&
          maybeRecord.bestScore > 0 &&
          typeof maybeRecord.bestAccuracy === 'number' &&
          Number.isFinite(maybeRecord.bestAccuracy)
        ) {
          byDifficulty[difficulty] = {
            bestScore: maybeRecord.bestScore,
            bestAccuracy: maybeRecord.bestAccuracy,
            wins: typeof maybeRecord.wins === 'number' && Number.isFinite(maybeRecord.wins) ? (maybeRecord.wins as number) : 0,
            losses: typeof maybeRecord.losses === 'number' && Number.isFinite(maybeRecord.losses) ? (maybeRecord.losses as number) : 0,
          };
        }
      }

      if (Object.keys(byDifficulty).length === 0) {
        continue;
      }

      output[songId] = {
        songId,
        songName: typeof entry.songName === 'string' ? entry.songName : songId,
        byDifficulty,
      };
      continue;
    }

    if (
      typeof entry.bestScore === 'number' &&
      Number.isFinite(entry.bestScore) &&
      entry.bestScore > 0 &&
      typeof entry.bestAccuracy === 'number' &&
      Number.isFinite(entry.bestAccuracy)
    ) {
      output[songId] = {
        songId,
        songName: typeof entry.songName === 'string' ? entry.songName : songId,
        byDifficulty: {
          easy: {
            bestScore: entry.bestScore,
            bestAccuracy: entry.bestAccuracy,
            wins: 0,
            losses: 0,
          },
        },
      };
    }
  }

  return output;
}

const INITIAL_SCORE: ScoreState = {
  score: 0,
  combo: 0,
  maxCombo: 0,
  multiplier: 1,
  judgments: { perfect: 0, good: 0, miss: 0 },
  accuracy: 100,
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const gameEngineRef = useRef<GameEngine | null>(null);
  const isMobile = useIsMobile();

  // ── Auth gating ────────────────────────────────────────────────────
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => {
    // If Firebase is disabled or preview mode, skip auth gate
    if (!firebaseEnabled || IS_PREVIEW) return true;
    // If user is already signed in (page refresh), skip gate
    return !!auth?.currentUser;
  });

  // Attach offline score sync listener on mount
  useEffect(() => {
    attachOnlineListener();
  }, []);

  // ── Cloud ↔ local record merge ──────────────────────────────────────
  // Pulls the user's songRecords from Firestore and merges them with
  // localStorage records so data follows the account across devices.
  const mergeCloudRecords = useCallback(async () => {
    try {
      // Also flush any queued offline scores first
      await syncOfflineScores();

      const cloud = await fetchCloudRecords();
      if (!cloud || Object.keys(cloud).length === 0) return;

      setSongBestRecords((prev) => {
        const merged = { ...prev };
        for (const [songId, cloudEntry] of Object.entries(cloud)) {
          if (!cloudEntry?.byDifficulty) continue;

          const local = merged[songId];
          const localByDiff = local?.byDifficulty ?? {};
          const mergedByDiff = { ...localByDiff };

          for (const [diff, cloudRec] of Object.entries(cloudEntry.byDifficulty)) {
            if (!cloudRec) continue;
            const localRec = localByDiff[diff as Difficulty];
            if (!localRec) {
              // Cloud has data for this difficulty but local doesn't
              mergedByDiff[diff as Difficulty] = {
                bestScore: cloudRec.bestScore ?? 0,
                bestAccuracy: cloudRec.bestAccuracy ?? 0,
                wins: 0,
                losses: 0,
              };
            } else {
              // Take the best of cloud vs local
              mergedByDiff[diff as Difficulty] = {
                bestScore: Math.max(localRec.bestScore, cloudRec.bestScore ?? 0),
                bestAccuracy: Math.max(localRec.bestAccuracy, cloudRec.bestAccuracy ?? 0),
                wins: localRec.wins ?? 0,
                losses: localRec.losses ?? 0,
              };
            }
          }

          merged[songId] = {
            songId,
            songName: cloudEntry.songName ?? local?.songName ?? songId,
            byDifficulty: mergedByDiff,
          };
        }
        return merged;
      });
      console.log('[App] Cloud records merged successfully');
    } catch (err) {
      console.warn('[App] mergeCloudRecords failed', err);
    }
  }, []);

  // Merge on mount when already authenticated (e.g. page refresh)
  useEffect(() => {
    if (isAuthenticated && firebaseEnabled && auth?.currentUser) {
      mergeCloudRecords();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Handler for LoginScreen — merge cloud records after login
  const handleAuthenticated = useCallback(() => {
    setIsAuthenticated(true);
    mergeCloudRecords();
  }, [mergeCloudRecords]);

  // In preview mode, show the landing page first
  const [appState, setAppState] = useState<AppState>('menu');
  const [isLoadingBeatmap, setIsLoadingBeatmap] = useState(false);
  const [beatmapProgress, setBeatmapProgress] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [builtSongIds, setBuiltSongIds] = useState<Set<string>>(new Set());
  const [editingBuiltMap, setEditingBuiltMap] = useState<BuiltMapData | null>(null);
  const [builderTestMap, setBuilderTestMap] = useState<BuiltMapData | null>(null);
  const builtMapsRef = useRef<Map<string, BuiltMapData>>(new Map());
  const isBuilderTestRef = useRef(false);
  const [menuLightMode, setMenuLightMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('menuLightMode');
    return saved ? JSON.parse(saved) : false;
  });
  const [currentFPS, setCurrentFPS] = useState<TargetFPS>(TargetFPS.FPS_100);
  const [musicVolume, setMusicVolume] = useState<number>(() => {
    const saved = localStorage.getItem('musicVolume');
    return saved ? Number(saved) : 0.7;
  });
  const [sfxVolume, setSfxVolume] = useState<number>(() => {
    const saved = localStorage.getItem('sfxVolume');
    return saved ? Number(saved) : 0.8;
  });
  const [keyBindings, setKeyBindings] = useState<string[]>(() => {
    const saved = localStorage.getItem('keyBindings');
    return saved ? JSON.parse(saved) : ['d', 'f', 'j', 'k'];
  });
  
  const [missDipEnabled, setMissDipEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('missDipEnabled');
    return saved ? JSON.parse(saved) : true;
  });
  const [ghostKeyEnabled, setGhostKeyEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('ghostKeyEnabled');
    return saved ? JSON.parse(saved) : true;
  });
  const [backtickRetryEnabled, setBacktickRetryEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('backtickRetryEnabled');
    return saved ? JSON.parse(saved) : true;
  });
  const [healthBarColor, setHealthBarColor] = useState<HealthBarColor>(() => {
    const saved = localStorage.getItem('healthBarColor');
    if (saved === 'green' || saved === 'red' || saved === 'blue' || saved === 'yellow' || saved === 'white') {
      return saved;
    }
    return 'red';
  });
  const [leaderboardRuns] = useState<Array<{
    score: number;
    accuracy: number;
    maxCombo: number;
    playedAt: number;
  }>>([]);

  const [score, setScore] = useState<ScoreState>({ ...INITIAL_SCORE });
  const [progress, setProgress] = useState(0);
  const [activeMultiplier, setActiveMultiplier] = useState<number>(1);
  const [lastJudgment, setLastJudgment] = useState<HitJudgment | 'miss' | null>(null);
  const [judgmentKey, setJudgmentKey] = useState(0);
  const [lastPoints, setLastPoints] = useState(0);
  const [lastMultiplier, setLastMultiplier] = useState(1);
  const [currentSongName, setCurrentSongName] = useState('');
  const [isPaused, setIsPaused] = useState(false);
  const [health, setHealth] = useState(1);
  const [gameOutcome, setGameOutcome] = useState<GameOutcome>('win');
  const [lastGameResult, setLastGameResult] = useState<GameResult | null>(null);
  const { addCredits, activeCosmetics } = useFirestoreProfile();
  const [songBestRecords, setSongBestRecords] = useState<Record<string, SongBestRecord>>(() => {
    try {
      const raw = localStorage.getItem('songBestRecords');
      return raw ? normalizeSongBestRecords(JSON.parse(raw)) : {};
    } catch {
      return {};
    }
  });

  const scoreRef = useRef<ScoreState>(score);
  const progressRef = useRef<number>(0);
  const healthRef = useRef<number>(1);
  const gameOutcomeRef = useRef<GameOutcome>('win');
  const failTriggeredRef = useRef(false);
  const currentSongRef = useRef<{ file: File; difficulty: Difficulty; beatmap: GeneratedBeatmap; songId: string; songName: string } | null>(null);
  const currentModsRef = useRef<{ auto?: boolean; speedMod?: number } | null>(null);
  const currentSongMetaRef = useRef<{ songId: string; songName: string } | null>(null);
  const songBestRecordsRef = useRef(songBestRecords);
  const uiIntervalRef = useRef<number | null>(null);
  const backgroundVideoRef = useRef<HTMLVideoElement | null>(null);
  const backgroundVideoUrlRef = useRef<string | null>(null);
  const videoSyncTimerRef = useRef<number | null>(null);
  const lastPlayerInputAtRef = useRef<number>(performance.now());
  const lastDrainTickAtRef = useRef<number | null>(null);
  const nearTrackEndAtRef = useRef<number | null>(null);
  const audioEndedUnsubscribeRef = useRef<(() => void) | null>(null);

  // ── Multiplayer state ──────────────────────────────────────────────────
  const mpManagerRef = useRef<MultiplayerManager>(new MultiplayerManager());
  const [isMultiplayer, setIsMultiplayer] = useState(false);
  const [opponentScore, setOpponentScore] = useState<PlayerScore | null>(null);
  const [opponentFinished, setOpponentFinished] = useState(false);
  const [opponentFinalScore, setOpponentFinalScore] = useState<PlayerScore | null>(null);
  const mpRoleRef = useRef<'host' | 'guest'>('host');

  // Subscribe to multiplayer events
  useEffect(() => {
    const mgr = mpManagerRef.current;
    const unsub = mgr.on((event: MultiplayerEvent) => {
      if (event.kind === 'opponent-score') {
        setOpponentScore({ ...event.data });
      }
      if (event.kind === 'opponent-finished') {
        setOpponentFinished(true);
        setOpponentFinalScore({ ...event.data });
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    localStorage.setItem('songBestRecords', JSON.stringify(songBestRecords));
    songBestRecordsRef.current = songBestRecords;
  }, [songBestRecords]);

  // ── Load built maps on mount ───────────────────────────────────────────
  useEffect(() => {
    loadBuilderMaps()
      .then((maps) => {
        const ids = new Set<string>();
        const mapById = new Map<string, BuiltMapData>();
        for (const m of maps) {
          if (m.isFinished) {
            ids.add(m.id);
            mapById.set(m.id, m);
          }
        }
        setBuiltSongIds(ids);
        builtMapsRef.current = mapById;
      })
      .catch(console.error);
  }, [appState]); // re-scan when coming back from builder

  const applyHealthDelta = useCallback((delta: number, engine: GameEngine) => {
    if (failTriggeredRef.current) return;

    const nextHealth = Math.max(0, Math.min(1, healthRef.current + delta));
    healthRef.current = nextHealth;
    setHealth(nextHealth);

    if (nextHealth <= 0) {
      failTriggeredRef.current = true;
      gameOutcomeRef.current = 'lose';
      setGameOutcome('lose');
      if (uiIntervalRef.current !== null) {
        cancelAnimationFrame(uiIntervalRef.current);
        uiIntervalRef.current = null;
      }
      audioEngineRef.current?.stop();
      engine.endGame();
    }
  }, []);

  // ── Helper: attach event listeners to a game engine ────────────────────
  const attachListeners = useCallback((engine: GameEngine) => {
    engine.on(GameEvent.SCORE_UPDATE, (payload: unknown) => {
      const { score } = payload as { score: ScoreState };
      // Deep-copy so React sees a new reference on every update
      scoreRef.current = { ...score, judgments: { ...score.judgments } };
    });

    engine.on(GameEvent.NOTE_HIT, (payload: unknown) => {
      lastPlayerInputAtRef.current = performance.now();
      const { judgment, points, multiplier } = payload as { judgment: HitJudgment; points: number; multiplier: number };
      // Update all states in a batch to ensure they're synced
      setJudgmentKey((k) => {
        const newKey = k + 1;
        // Use the new key to ensure we're showing latest data
        setLastJudgment(judgment);
        setLastPoints(points);
        setLastMultiplier(multiplier);
        return newKey;
      });

      if (points > 0) {
        if (judgment === HitJudgment.PERFECT) {
          applyHealthDelta(PERFECT_HEALTH_DELTA, engine);
        } else {
          applyHealthDelta(GOOD_HEALTH_DELTA, engine);
        }
      }
    });

    engine.on(GameEvent.NOTE_MISS, () => {
      lastPlayerInputAtRef.current = performance.now();
      setJudgmentKey((k) => {
        const newKey = k + 1;
        setLastJudgment('miss');
        setLastPoints(-50);
        setLastMultiplier(0);
        return newKey;
      });

      applyHealthDelta(MISS_HEALTH_DELTA, engine);
    });

    engine.on(GameEvent.STATE_CHANGE, (payload: unknown) => {
      const { next } = payload as { next: string };
      setIsPaused(next === 'paused');
    });

    engine.on(GameEvent.GAME_OVER, (payload: unknown) => {
      const { score } = payload as { score: ScoreState };
      const copy = { ...score, judgments: { ...score.judgments } };
      scoreRef.current = copy;
      setScore(copy);
      const isBuilderTest = isBuilderTestRef.current;
      const isLoss = gameOutcomeRef.current === 'lose';
      const meta = currentSongMetaRef.current;
      const activeDifficulty = currentSongRef.current?.difficulty;
      // Update best record and wins/losses for this song/difficulty (ignore builder tests)
      // If mods were active for this run, skip counting wins/losses and awarding coins
      const modsActive = currentModsRef.current && (currentModsRef.current.auto === true || typeof currentModsRef.current.speedMod === 'number');

      // Determine first-time completion before updating records
      let isFirstCompletion = false;
      if (!isBuilderTest && meta && activeDifficulty && !modsActive && !isLoss) {
        const currentRecords = songBestRecordsRef.current;
        const rec = currentRecords[meta.songId];
        const recForDiff = rec?.byDifficulty?.[activeDifficulty];
        if (!recForDiff || (recForDiff.wins === 0)) {
          isFirstCompletion = true;
        }
      }

      // Get song duration from audio engine
      const songDurationSeconds = audioEngineRef.current?.getDuration() ?? 0;

      if (!isBuilderTest && meta && activeDifficulty && !modsActive) {
        setSongBestRecords((prev) => {
          const existing = prev[meta.songId];
          const existingForDifficulty = existing?.byDifficulty?.[activeDifficulty];

          const isBetter =
            !existingForDifficulty ||
            copy.score > existingForDifficulty.bestScore ||
            (copy.score === existingForDifficulty.bestScore && copy.accuracy > existingForDifficulty.bestAccuracy);

          const prevWins = existingForDifficulty?.wins ?? 0;
          const prevLosses = existingForDifficulty?.losses ?? 0;
          const newWins = prevWins + (isLoss ? 0 : 1);
          const newLosses = prevLosses + (isLoss ? 1 : 0);

          const newByDifficulty = {
            ...(existing?.byDifficulty ?? {}),
            [activeDifficulty]: {
              bestScore: isBetter ? copy.score : existingForDifficulty?.bestScore ?? copy.score,
              bestAccuracy: isBetter ? copy.accuracy : existingForDifficulty?.bestAccuracy ?? copy.accuracy,
              wins: newWins,
              losses: newLosses,
            },
          };

          return {
            ...prev,
            [meta.songId]: {
              songId: meta.songId,
              songName: meta.songName,
              byDifficulty: newByDifficulty,
            },
          };
        });

        // Submit score to Firestore (with offline queue fallback)
        submitScore({
          songId: meta.songId,
          songName: meta.songName,
          difficulty: activeDifficulty,
          score: copy.score,
          maxCombo: copy.maxCombo,
          accuracy: copy.accuracy,
          perfect: copy.judgments.perfect,
          great: copy.judgments.good,
          good: 0,
          miss: copy.judgments.miss,
        }).catch((err) => console.warn('[App] submitScore failed:', err));
      }

      const totalNotes = copy.judgments.perfect + copy.judgments.good + copy.judgments.miss;
      const hitRate = totalNotes > 0
        ? ((copy.judgments.perfect + copy.judgments.good) / totalNotes) * 100
        : 0;

      setLastGameResult({
        finalScore: copy.score,
        accuracy: copy.accuracy,
        maxCombo: copy.maxCombo,
        hitRate,
        perfects: copy.judgments.perfect,
        goods: copy.judgments.good,
        misses: copy.judgments.miss,
        difficulty: activeDifficulty ?? 'easy',
        isAutoPlay: currentModsRef.current?.auto === true,
        completed: !isLoss,
        resultId: `run-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        songDurationSeconds,
        isFirstCompletion,
      });

      setIsPaused(false);
      // Send final score to multiplayer opponent
      try {
        const mgr = mpManagerRef.current;
        if (mgr.isConnected()) {
          mgr.finishGame({
            score: copy.score,
            combo: copy.combo,
            maxCombo: copy.maxCombo,
            accuracy: copy.accuracy,
            judgments: { ...copy.judgments },
          });
        }
      } catch { /* non-fatal */ }
      setAppState(isBuilderTest ? 'builder-test-complete' : 'game-over');
      if (isBuilderTest) {
        audioEngineRef.current?.stop();
        audioEngineRef.current?.dispose();
        audioEngineRef.current = null;
      }
    });
  }, [applyHealthDelta]);

  // ── Helper: create a fresh GameEngine (needs canvas to be mounted) ─────
  const createGameEngine = useCallback((audioEngine: AudioEngine): GameEngine | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    // Canvas sizing happens later when visible (after appState='playing')
    const engine = new GameEngine(canvas, audioEngine, {
      laneCount: 4,
      scrollSpeed: 800,
      keyBindings: keyBindings,
      hitWindow: { perfect: 0.08, good: 0.16 },
      targetFPS: currentFPS,
    });
    // Apply active cosmetics to the renderer
    engine.getRenderer().setCosmetics(activeCosmetics);
    attachListeners(engine);
    return engine;
  }, [attachListeners, currentFPS, keyBindings, activeCosmetics]);

  // ── Start batched UI updates ───────────────────────────────────────────
  const startUIUpdates = useCallback((audioEngine: AudioEngine) => {
    if (uiIntervalRef.current !== null) cancelAnimationFrame(uiIntervalRef.current);
    lastDrainTickAtRef.current = performance.now();
    nearTrackEndAtRef.current = null;

    const tick = () => {
      const engine = gameEngineRef.current;
      const now = performance.now();
      const previousTick = lastDrainTickAtRef.current ?? now;
      const deltaSeconds = Math.max(0, (now - previousTick) / 1000);
      lastDrainTickAtRef.current = now;

      if (engine && engine.getState() === GameState.PLAYING && !failTriggeredRef.current) {
        if (deltaSeconds > 0) {
          applyHealthDelta(-PASSIVE_HEALTH_DRAIN_PER_SECOND * deltaSeconds, engine);
        }
      }

      if (audioEngine.getDuration() > 0) {
        const currentTime = audioEngine.getCurrentTime();
        const duration = audioEngine.getDuration();
        const p = currentTime / duration;
        progressRef.current = p;
        setProgress(p);
        // Update active multiplier for HUD (query engine if available)
        const engine = gameEngineRef.current;
        if (engine) {
          const activeMult = engine.getActiveMultiplier(currentTime);
          setActiveMultiplier(activeMult);
        }
        // Always spread to create a new reference so React re-renders
        const s = scoreRef.current;
        setScore({ ...s, judgments: { ...s.judgments } });

        // Sync score to multiplayer opponent
        try {
          const mgr = mpManagerRef.current;
          if (mgr.isConnected() && mgr.getState() === 'playing') {
            mgr.updateScore({
              score: s.score,
              combo: s.combo,
              maxCombo: s.maxCombo,
              accuracy: s.accuracy,
              judgments: { ...s.judgments },
            });
          }
        } catch { /* non-fatal */ }

        if (engine && engine.getState() === GameState.PLAYING && duration > 0 && currentTime >= duration - TRACK_END_EPSILON_SECONDS) {
          if (nearTrackEndAtRef.current === null) {
            nearTrackEndAtRef.current = now;
          } else if (now - nearTrackEndAtRef.current >= TRACK_END_FORCE_FINISH_DELAY_MS) {
            if (uiIntervalRef.current !== null) {
              cancelAnimationFrame(uiIntervalRef.current);
              uiIntervalRef.current = null;
            }
            lastDrainTickAtRef.current = null;
            nearTrackEndAtRef.current = null;
            engine.endGame();
            return;
          }
        } else {
          nearTrackEndAtRef.current = null;
        }
      }
      uiIntervalRef.current = requestAnimationFrame(tick);
    };
    uiIntervalRef.current = requestAnimationFrame(tick);
  }, [applyHealthDelta]);

  const stopUIUpdates = useCallback(() => {
    if (uiIntervalRef.current !== null) {
      cancelAnimationFrame(uiIntervalRef.current);
      uiIntervalRef.current = null;
    }
    lastDrainTickAtRef.current = null;
    nearTrackEndAtRef.current = null;
  }, []);

  const clearAudioEndedListener = useCallback(() => {
    audioEndedUnsubscribeRef.current?.();
    audioEndedUnsubscribeRef.current = null;
  }, []);

  const removeBackgroundVideo = useCallback(() => {
    if (videoSyncTimerRef.current !== null) {
      cancelAnimationFrame(videoSyncTimerRef.current);
      videoSyncTimerRef.current = null;
    }
    const v = backgroundVideoRef.current;
    if (v) {
      try { v.pause(); } catch {}
      if (v.parentElement) v.parentElement.removeChild(v);
      backgroundVideoRef.current = null;
    }
    if (backgroundVideoUrlRef.current) {
      try { URL.revokeObjectURL(backgroundVideoUrlRef.current); } catch {}
      backgroundVideoUrlRef.current = null;
    }
    // Inform renderer to stop using video background
    try { (gameEngineRef.current as any)?.getRenderer?.()?.setBackgroundVideo?.(null); } catch {}
    // Reset canvas visuals
    if (canvasRef.current) {
      canvasRef.current.style.opacity = '';
      canvasRef.current.style.zIndex = '';
    }
  }, []);

  // ── Cleanup on unmount ─────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      clearAudioEndedListener();
      stopUIUpdates();
      gameEngineRef.current?.dispose();
      void audioEngineRef.current?.dispose();
      removeBackgroundVideo();
    };
  }, [clearAudioEndedListener, stopUIUpdates]);

  useEffect(() => {
    if (appState !== 'playing') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      lastPlayerInputAtRef.current = performance.now();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [appState]);

  // ── Handle canvas resize ──────────────────────────────────────────────
  useEffect(() => {
    let rafId: number | null = null;
    const handleResize = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        if (canvasRef.current) {
          const rect = canvasRef.current.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          canvasRef.current.width = rect.width * dpr;
          canvasRef.current.height = rect.height * dpr;
        }
      });
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  // ── Start Game ─────────────────────────────────────────────────────────
  const youtubeEngineRef = useRef<YouTubeAudioEngine | null>(null);

  const handleStartGame = useCallback(async (
    file: File | Blob, 
    difficulty: Difficulty, 
    songId: string, 
    songName: string, 
    playbackRate = 1, 
    mods?: { auto?: boolean; speedMod?: number },
    externalNotes?: BeatmapNote[],
    youtubeVideoId?: string,
    _externalSpeedMap?: Array<{ time: number; multiplier: number }>
  ) => {
    try {
      setIsLoadingBeatmap(true);
      setBeatmapProgress(0);
      setCurrentSongName(songName);
      currentSongMetaRef.current = { songId, songName };
      setHealth(1);
      healthRef.current = 1;
      lastPlayerInputAtRef.current = performance.now();
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;
      setIsPaused(false);
      setAppState('loading');

      // ── YouTube IFrame Player path ──────────────────────────────────
      if (youtubeVideoId) {
        // Dispose previous YouTube engine if any
        if (youtubeEngineRef.current) {
          await youtubeEngineRef.current.dispose();
        }
        const ytEngine = new YouTubeAudioEngine({ audioOffset: 0, volume: musicVolume, playbackRate });
        youtubeEngineRef.current = ytEngine;

        await ytEngine.load(youtubeVideoId);
        setBeatmapProgress(30);

        const duration = ytEngine.getDuration();

        // Always generate a proper difficulty-scaled beatmap using YouTubeBeatmapGenerator.
        // This replaces the old heuristic that used fixed 120BPM and ignored difficulty.
        const ytBeatmapGen = new YouTubeBeatmapGenerator();
        const beatmap = ytBeatmapGen.generate(duration, difficulty, youtubeVideoId, songName);
        setBeatmapProgress(100);

        // Store for restart
        currentSongRef.current = { file: new File([], songName), difficulty, beatmap, songId, songName };
        currentModsRef.current = mods ?? null;
        if (externalNotes) (currentSongRef.current as any).externalNotes = externalNotes;
        (currentSongRef.current as any).youtubeVideoId = youtubeVideoId;

        // Dispose old game engine
        gameEngineRef.current?.dispose();

        // Cast YouTubeAudioEngine as AudioEngine (compatible interface)
        const gameEngine = createGameEngine(ytEngine as unknown as AudioEngine);
        if (!gameEngine) throw new Error('Canvas not available');
        gameEngineRef.current = gameEngine;
        try { gameEngine.setDifficulty(difficulty); } catch {}
        try { gameEngine.setAutoPlay(Boolean(mods?.auto)); } catch {}

        // Adjust scroll speed by difficulty and BPM (same as normal audio path)
        try {
          const base = gameEngine.getConfig().scrollSpeed ?? 800;
          const mult = SCROLL_MULTIPLIER_BY_DIFFICULTY[difficulty] ?? 1;
          // BPM-aware: use generated beatmap BPM for scroll speed tuning
          const bpm = beatmap.bpm ?? 120;
          const bpmMult = Math.max(0.80, Math.min(1.30, 1 + (bpm / 120 - 1) * 0.3));
          gameEngine.setScrollSpeed(Math.round(base * mult * bpmMult));
        } catch {}

        // Load beatmap
        gameEngine.loadBeatmap(beatmap.notes);

        // Apply adaptive speed map (energy-based speed changes)
        if (beatmap.speedMap) {
          try {
            gameEngine.setSpeedMap(beatmap.speedMap);
          } catch {}
        }

        // Reset UI
        setScore({ ...INITIAL_SCORE });
        setProgress(0);
        setLastJudgment(null);
        setHealth(1);
        healthRef.current = 1;
        setGameOutcome('win');
        gameOutcomeRef.current = 'win';
        failTriggeredRef.current = false;

        // Start YouTube playback
        await ytEngine.play();
        // Resize canvas BEFORE starting so hitZoneY is computed correctly
        // — prevents early notes from being invisible
        gameEngine.resize();
        gameEngine.start();
        clearAudioEndedListener();
        audioEndedUnsubscribeRef.current = ytEngine.on(AudioEngineEvent.ENDED, () => {
          if (gameEngineRef.current && gameEngineRef.current.getState() === GameState.PLAYING) {
            stopUIUpdates();
            gameEngineRef.current.endGame();
          }
        });
        // Use ytEngine for UI updates (cast for compatibility)
        startUIUpdates(ytEngine as unknown as AudioEngine);
        setAppState('playing');
        // Secondary resize after layout settles
        setTimeout(() => gameEngine.resize(), 50);
        return; // done – skip normal audio path
      }

      // ── Normal Audio File path ──────────────────────────────────────────
      // Create AudioEngine if needed
      if (!audioEngineRef.current) {
        audioEngineRef.current = new AudioEngine({ audioOffset: 0, volume: musicVolume, playbackRate });
      }
      const audioEngine = audioEngineRef.current;
      audioEngine.setVolume(musicVolume);
      // Ensure requested playback rate is applied
      audioEngine.setPlaybackRate(playbackRate);

      // If file is a video, create a background video element for visuals.
      let isVideo = false;
      if (file.type && file.type.startsWith('video/')) {
        isVideo = true;
        // Create video element and insert behind the canvas
        try {
          removeBackgroundVideo();
          const url = URL.createObjectURL(file);
          backgroundVideoUrlRef.current = url;
          const videoEl = document.createElement('video');
          videoEl.src = url;
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.loop = false;
          videoEl.preload = 'auto';
          videoEl.style.position = 'absolute';
          videoEl.style.top = '0';
          videoEl.style.left = '0';
          videoEl.style.width = '100%';
          videoEl.style.height = '100%';
          videoEl.style.objectFit = 'cover';
          videoEl.style.zIndex = '0';
          videoEl.style.pointerEvents = 'none';
          const container = canvasRef.current?.parentElement ?? document.body;
          container.insertBefore(videoEl, canvasRef.current ?? null);
          // Mark container so CSS can adapt for video backgrounds
          try { container.classList.add('video-active'); } catch {}
          backgroundVideoRef.current = videoEl;
          // Make canvas slightly translucent so video is visible beneath
          if (canvasRef.current) {
            canvasRef.current.style.opacity = '0.92';
            canvasRef.current.style.zIndex = '1';
          }
          // Inform renderer if available
          try { (gameEngineRef.current as any)?.getRenderer?.()?.setBackgroundVideo?.(videoEl); } catch {}
        } catch (err) {
          console.warn('Failed to create background video element', err);
        }
      }

      // Load audio file (AudioEngine will attempt to decode audio from the file;
      // many MP4s with embedded audio are decodable by the browser.)
      await audioEngine.load(file instanceof Blob && !(file instanceof File) ? new File([file], 'audio.mp3', { type: file.type }) : file);
      setBeatmapProgress(15);

      const audioBuffer = audioEngine.getAudioBuffer();
      if (!audioBuffer) throw new Error('Failed to load audio buffer');

      // Generate beatmap or use external notes
      let beatmap: GeneratedBeatmap;
      if (externalNotes && externalNotes.length > 0) {
        beatmap = {
          notes: externalNotes,
          bpm: 120, // fallback or passed in
          duration: audioBuffer.duration,
          difficulty,
          laneCount: 4
        };
        setBeatmapProgress(100);
      } else {
        const generator = new BeatmapGenerator({ laneCount: 4 });
        beatmap = generator.generate(audioBuffer, difficulty, (p) => {
          setBeatmapProgress(p);
        });
      }

      // Store for restart
      currentSongRef.current = { file: file instanceof File ? file : new File([file], songName, { type: file.type }), difficulty, beatmap, songId, songName };
      currentModsRef.current = mods ?? null;
      if (externalNotes) (currentSongRef.current as any).externalNotes = externalNotes;

      // Dispose old game engine if any
      gameEngineRef.current?.dispose();

      // Create new game engine (canvas is always mounted now)
      const gameEngine = createGameEngine(audioEngine);
      if (!gameEngine) throw new Error('Canvas not available');
      gameEngineRef.current = gameEngine;
      // Inform engine of chosen difficulty so it can apply multiplier rules
      try { gameEngine.setDifficulty(difficulty); } catch {}
      // If autoplay mod is requested, enable it on the engine
      try { gameEngine.setAutoPlay(Boolean(mods?.auto)); } catch {}
      // Adjust scroll speed according to difficulty (relative to medium)
      try {
        const base = gameEngine.getConfig().scrollSpeed ?? 800;
        const mult = SCROLL_MULTIPLIER_BY_DIFFICULTY[difficulty] ?? 1;
        // BPM-aware scroll speed: dampened influence so fast songs don't spike unplayably.
        // Uses 30% of BPM deviation from 120, clamped to [0.80, 1.30].
        const bpm = (beatmap as any).bpm ?? null;
        let bpmMult = 1;
        if (bpm && typeof bpm === 'number' && bpm > 0) {
          bpmMult = Math.max(0.80, Math.min(1.30, 1 + (bpm / 120 - 1) * 0.3));
        } else {
          // Estimate BPM from note timings if possible
          try {
            const times = (beatmap.notes || []).map((n: any) => n.time).sort((a: number, b: number) => a - b);
            const diffs: number[] = [];
            for (let i = 1; i < Math.min(times.length, 200); i++) diffs.push(times[i] - times[i - 1]);
            if (diffs.length >= 4) {
              const median = diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
              if (median > 0) {
                const estBpm = Math.round(60 / median);
                bpmMult = Math.max(0.80, Math.min(1.30, 1 + (estBpm / 120 - 1) * 0.3));
              }
            }
          } catch {}
        }
        gameEngine.setScrollSpeed(Math.round(base * mult * bpmMult));
      } catch (e) {
        // Safe fallback: ignore if engine doesn't expose config
      }
      // Provide adaptive speed map if generator produced one and set initial active multiplier
      if ((beatmap as any).speedMap) {
        try {
          gameEngine.setSpeedMap((beatmap as any).speedMap);
          const initialMult = gameEngine.getActiveMultiplier(audioEngine.getCurrentTime());
          setActiveMultiplier(initialMult);
        } catch {}
      }
      gameEngine.setMusicVolume(musicVolume);
      gameEngine.setSfxVolume(sfxVolume);
      gameEngine.setMissDipEnabled(missDipEnabled);
      gameEngine.setGhostKeyEnabled(ghostKeyEnabled);

      // Load beatmap
      gameEngine.loadBeatmap(beatmap.notes);
      // Provide adaptive speed map if generator produced one
      if ((beatmap as any).speedMap) {
        try {
          gameEngine.setSpeedMap((beatmap as any).speedMap);
        } catch {}
      }

      // Reset UI
      setScore({ ...INITIAL_SCORE });
      setProgress(0);
      setLastJudgment(null);
      setHealth(1);
      healthRef.current = 1;
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;

      // Start playback
      await audioEngine.play();
      // If we have a background video, attempt to sync/play it to the audio clock
      if (isVideo && backgroundVideoRef.current) {
        const v = backgroundVideoRef.current;
        try {
          v.currentTime = audioEngine.getCurrentTime();
        } catch {}
        v.playbackRate = audioEngine.getPlaybackRate();
        // start playback (may return a promise)
        try { void v.play(); } catch {}

        // Small RAF-based sync to reduce drift
        const sync = () => {
          videoSyncTimerRef.current = requestAnimationFrame(() => {
            try {
              const audioT = audioEngine.getCurrentTime();
              const diff = Math.abs((v.currentTime ?? 0) - audioT);
              if (diff > 0.12) {
                try { v.currentTime = audioT; } catch {}
              }
              v.playbackRate = audioEngine.getPlaybackRate();
            } catch {}
            sync();
          });
        };
        sync();
      }
      // Resize canvas BEFORE starting so hitZoneY is computed correctly
      gameEngine.resize();
      gameEngine.start();
      clearAudioEndedListener();
      audioEndedUnsubscribeRef.current = audioEngine.on(AudioEngineEvent.ENDED, () => {
        if (gameEngineRef.current && gameEngineRef.current.getState() === GameState.PLAYING) {
          stopUIUpdates();
          gameEngineRef.current.endGame();
        }
      });
      startUIUpdates(audioEngine);
      setAppState('playing');
      
      // Secondary resize after layout settles
      setTimeout(() => gameEngine.resize(), 50);
    } catch (err) {
      console.error('Failed to start game:', err);
      const errorMsg = (err as Error).message;
      if (errorMsg.includes('decode') || errorMsg.includes('audio') || errorMsg.includes('codec')) {
        alert('⚠️ Unable to decode this audio file.\n\nThe file may use an unsupported codec. To fix:\n\n1. Install: pip install pydub\n2. Download ffmpeg from ffmpeg.org\n3. Run: python convert_audio.py\n\nThis will convert all songs to a compatible format.\n\nThen refresh the browser.');
      } else {
        alert(`Error: ${errorMsg}`);
      }
      setAppState('menu');
    } finally {
      setIsLoadingBeatmap(false);
    }
  }, [clearAudioEndedListener, createGameEngine, ghostKeyEnabled, missDipEnabled, musicVolume, sfxVolume, startUIUpdates, stopUIUpdates]);

  // ── Main Menu ──────────────────────────────────────────────────────────

  

  // ── Restart ────────────────────────────────────────────────────────────
  const handleRestart = useCallback(async () => {
    const current = currentSongRef.current;
    if (!current) {
      setAppState('menu');
      return;
    }

    // Determine which audio engine to use (YouTube or normal)
    const isYouTube = !!(current as any).youtubeVideoId && youtubeEngineRef.current;
    const audioEngine = isYouTube
      ? (youtubeEngineRef.current as unknown as AudioEngine)
      : audioEngineRef.current;
    if (!audioEngine) return;

    try {
      // Stop current
      audioEngine.stop();
      gameEngineRef.current?.dispose();

      // Create fresh engine
      const gameEngine = createGameEngine(audioEngine);
      if (!gameEngine) throw new Error('Canvas not available');
      gameEngineRef.current = gameEngine;
      gameEngine.setMusicVolume(musicVolume);
      gameEngine.setSfxVolume(sfxVolume);
      gameEngine.setMissDipEnabled(missDipEnabled);
      gameEngine.setGhostKeyEnabled(ghostKeyEnabled);

      // Inform engine of difficulty and load beatmap
      try { gameEngine.setDifficulty(current.difficulty); } catch {}
      // Load beatmap and adjust scroll speed by BPM if available
      gameEngine.loadBeatmap(current.beatmap.notes);
      try {
        const base = gameEngine.getConfig().scrollSpeed ?? 800;
        const mult = SCROLL_MULTIPLIER_BY_DIFFICULTY[current.difficulty] ?? 1;
        const bpm = (current.beatmap as any).bpm ?? null;
        let bpmMult = 1;
        if (bpm && typeof bpm === 'number' && bpm > 0) {
          bpmMult = Math.max(0.80, Math.min(1.30, 1 + (bpm / 120 - 1) * 0.3));
        } else {
          try {
            const times = (current.beatmap.notes || []).map((n: any) => n.time).sort((a: number, b: number) => a - b);
            const diffs: number[] = [];
            for (let i = 1; i < Math.min(times.length, 200); i++) diffs.push(times[i] - times[i - 1]);
            if (diffs.length >= 4) {
              const median = diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
              if (median > 0) {
                const estBpm = Math.round(60 / median);
                bpmMult = Math.max(0.80, Math.min(1.30, 1 + (estBpm / 120 - 1) * 0.3));
              }
            }
          } catch {}
        }
        gameEngine.setScrollSpeed(Math.round(base * mult * bpmMult));
      } catch {}
      // Provide adaptive speed map if present and set HUD initial multiplier
      if ((current.beatmap as any).speedMap) {
        try {
          gameEngine.setSpeedMap((current.beatmap as any).speedMap);
          const initialMult = gameEngine.getActiveMultiplier(audioEngine.getCurrentTime());
          setActiveMultiplier(initialMult);
        } catch {}
      }

      // Reset UI
      setScore({ ...INITIAL_SCORE });
      setProgress(0);
      setLastJudgment(null);
      setCurrentSongName(current.songName);
      currentSongMetaRef.current = { songId: current.songId, songName: current.songName };
      setHealth(1);
      healthRef.current = 1;
      lastPlayerInputAtRef.current = performance.now();
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;
      setIsPaused(false);

      // Start
      audioEngine.seek(0);
      await audioEngine.play();
      // Resize canvas BEFORE starting so hitZoneY is computed correctly
      gameEngine.resize();
      gameEngine.start();
      clearAudioEndedListener();
      audioEndedUnsubscribeRef.current = audioEngine.on(AudioEngineEvent.ENDED, () => {
        if (gameEngineRef.current && gameEngineRef.current.getState() === GameState.PLAYING) {
          stopUIUpdates();
          gameEngineRef.current.endGame();
        }
      });
      startUIUpdates(audioEngine);
      setAppState('playing');
      
      // Secondary resize after layout settles
      setTimeout(() => gameEngine.resize(), 50);
    } catch (err) {
      console.error('Failed to restart:', err);
      setAppState('menu');
    }
  }, [clearAudioEndedListener, createGameEngine, ghostKeyEnabled, missDipEnabled, musicVolume, sfxVolume, startUIUpdates, stopUIUpdates]);

  // ── Main Menu ──────────────────────────────────────────────────────────
  const handleMainMenu = useCallback(() => {
    clearAudioEndedListener();
    stopUIUpdates();
    audioEngineRef.current?.stop();
    gameEngineRef.current?.dispose();
    gameEngineRef.current = null;
    currentSongRef.current = null;
    currentSongMetaRef.current = null;
    setIsPaused(false);
    setHealth(1);
    healthRef.current = 1;
    setGameOutcome('win');
    gameOutcomeRef.current = 'win';
    failTriggeredRef.current = false;
    isBuilderTestRef.current = false;
    setBuilderTestMap(null);
    removeBackgroundVideo();
    setAppState('menu');
    setActiveMultiplier(1);
  }, [clearAudioEndedListener, stopUIUpdates]);

  // ── Multiplayer: start game for both host and guest ────────────────────
  const handleMultiplayerStart = useCallback(async (
    songPathOrFile: string | File,
    songName: string,
    difficulty: Difficulty,
    role: 'host' | 'guest',
    startAt?: number,
  ) => {
    try {
      setIsMultiplayer(true);
      setOpponentScore(null);
      setOpponentFinished(false);
      setOpponentFinalScore(null);
      mpRoleRef.current = role;

      let file: File;
      if (typeof songPathOrFile === 'string') {
        // Fetch the built-in song file
        const response = await fetch(songPathOrFile);
        if (!response.ok) throw new Error(`Failed to load song: ${songPathOrFile}`);
        const blob = await response.blob();
        file = new File([blob], songPathOrFile.split('/').pop() ?? 'song.mp3', { type: blob.type || 'audio/mpeg' });
      } else {
        file = songPathOrFile;
      }

      const songId = `mp-${role}-${Date.now()}`;

      // Start the game via the normal handler
      await handleStartGame(file, difficulty, songId, songName);

      // If we have a coordinated start time, wait until then before actually playing
      if (startAt && startAt > Date.now()) {
        const delay = startAt - Date.now();
        console.log(`[MP] Waiting ${delay}ms for synchronized start...`);
        // Pause audio immediately (handleStartGame auto-plays)
        try {
          audioEngineRef.current?.pause();
          audioEngineRef.current?.seek(0);
        } catch {}
        await new Promise<void>(resolve => setTimeout(resolve, delay));
        // Resume playback at time 0
        try {
          audioEngineRef.current?.seek(0);
          await audioEngineRef.current?.play();
        } catch {}
      }

      // Begin score sync
      mpManagerRef.current.startScoreSync();
    } catch (err) {
      console.error('Multiplayer start failed:', err);
      alert(`Multiplayer start failed: ${(err as Error).message}`);
      setIsMultiplayer(false);
      setAppState('menu');
    }
  }, [handleStartGame]);

  const handleFPSChange = useCallback((fps: TargetFPS) => {
    setCurrentFPS(fps);
    gameEngineRef.current?.setTargetFPS(fps);
  }, []);

  const handleKeyBindingsChange = useCallback((bindings: string[]) => {
    setKeyBindings(bindings);
    localStorage.setItem('keyBindings', JSON.stringify(bindings));
    gameEngineRef.current?.setKeyBindings(bindings);
  }, []);

  const handleMusicVolumeChange = useCallback((volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setMusicVolume(clamped);
    localStorage.setItem('musicVolume', String(clamped));
    audioEngineRef.current?.setVolume(clamped);
    gameEngineRef.current?.setMusicVolume(clamped);
  }, []);

  const handleSfxVolumeChange = useCallback((volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setSfxVolume(clamped);
    localStorage.setItem('sfxVolume', String(clamped));
    gameEngineRef.current?.setSfxVolume(clamped);
  }, []);

  const handleOpenSettings = useCallback(() => setShowSettings(true), []);
  const handleCloseSettings = useCallback(() => setShowSettings(false), []);

  // perfect hit sounds removed — no handler needed

  const handleMissDipEnabledChange = useCallback((enabled: boolean) => {
    setMissDipEnabled(enabled);
    localStorage.setItem('missDipEnabled', JSON.stringify(enabled));
    gameEngineRef.current?.setMissDipEnabled(enabled);
  }, []);

  const handleGhostKeyEnabledChange = useCallback((enabled: boolean) => {
    setGhostKeyEnabled(enabled);
    localStorage.setItem('ghostKeyEnabled', JSON.stringify(enabled));
    gameEngineRef.current?.setGhostKeyEnabled(enabled);
  }, []);

  const handleBacktickRetryChange = useCallback((enabled: boolean) => {
    setBacktickRetryEnabled(enabled);
    localStorage.setItem('backtickRetryEnabled', JSON.stringify(enabled));
  }, []);

  // Backtick retry handler: press ` to instantly restart when playing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '`') {
        if (backtickRetryEnabled && appState === 'playing') {
          e.preventDefault();
          handleRestart();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [backtickRetryEnabled, appState, handleRestart]);

  const handleHealthBarColorChange = useCallback((color: HealthBarColor) => {
    setHealthBarColor(color);
    localStorage.setItem('healthBarColor', color);
  }, []);

  const handleMenuLightModeChange = useCallback((enabled: boolean) => {
    setMenuLightMode(enabled);
    localStorage.setItem('menuLightMode', JSON.stringify(enabled));
  }, []);

  // ── Builder ───────────────────────────────────────────────────────────────────
  const handleOpenBuilder = useCallback(() => {
    setEditingBuiltMap(null);
    setBuilderTestMap(null);
    setAppState('builder');
  }, []);

  const handleEditBuiltMap = useCallback((mapData: BuiltMapData) => {
    setEditingBuiltMap(mapData);
    setBuilderTestMap(null);
    setAppState('builder');
  }, []);

  const handleCloseBuilder = useCallback(() => {
    setEditingBuiltMap(null);
    setBuilderTestMap(null);
    setAppState('menu');
  }, []);

  const handleFinishBuiltMap = useCallback((data: BuiltMapData) => {
    builtMapsRef.current.set(data.id, data);
    setBuiltSongIds((prev) => new Set([...prev, data.id]));
    setEditingBuiltMap(null);
    setAppState('menu');
  }, []);

  const handleStartBuiltMap = useCallback(async (
    file: File,
    builtNotes: BeatmapNote[],
    songId: string,
    songName: string,
    speedMap?: Array<{ time: number; multiplier: number }>,
  ) => {
    try {
      isBuilderTestRef.current = false;
      setIsLoadingBeatmap(true);
      setBeatmapProgress(0);
      setCurrentSongName(songName);
      currentSongMetaRef.current = { songId, songName };
      setHealth(1);
      healthRef.current = 1;
      lastPlayerInputAtRef.current = performance.now();
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.style.opacity = '';
        canvas.style.zIndex = '';
      }

    // Remove container class
    const container = canvasRef.current?.parentElement ?? document.body;
    try { container.classList.remove('video-active'); } catch {}
      if (!audioEngineRef.current) {
        audioEngineRef.current = new AudioEngine({ audioOffset: 0, volume: musicVolume });
      }
      const audioEngine = audioEngineRef.current;
      audioEngine.setVolume(musicVolume);

      await audioEngine.load(file);
      setBeatmapProgress(100);

      const audioBuffer = audioEngine.getAudioBuffer();
      if (!audioBuffer) throw new Error('Failed to load audio buffer');

      const beatmap = {
        notes: builtNotes,
        bpm: 120,
        duration: audioBuffer.duration,
        difficulty: 'hard' as const,
        laneCount: 4,
      };

      currentSongRef.current = { file, difficulty: 'hard', beatmap, songId, songName };

      gameEngineRef.current?.dispose();

      const gameEngine = createGameEngine(audioEngine);
      if (!gameEngine) throw new Error('Canvas not available');
      gameEngineRef.current = gameEngine;
      gameEngine.setMusicVolume(musicVolume);
      gameEngine.setSfxVolume(sfxVolume);
      gameEngine.setMissDipEnabled(missDipEnabled);
      gameEngine.setGhostKeyEnabled(ghostKeyEnabled);

      gameEngine.loadBeatmap(builtNotes);
      if (speedMap?.length) {
        try { gameEngine.setSpeedMap(speedMap); } catch {}
      }

      setScore({ ...INITIAL_SCORE });
      setProgress(0);
      setLastJudgment(null);
      setHealth(1);
      healthRef.current = 1;
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;

      await audioEngine.play();
      // Resize canvas BEFORE starting so hitZoneY is computed correctly
      gameEngine.resize();
      gameEngine.start();
      clearAudioEndedListener();
      audioEndedUnsubscribeRef.current = audioEngine.on(AudioEngineEvent.ENDED, () => {
        if (gameEngineRef.current && gameEngineRef.current.getState() === GameState.PLAYING) {
          stopUIUpdates();
          gameEngineRef.current.endGame();
        }
      });
      startUIUpdates(audioEngine);
      setAppState('playing');

      setTimeout(() => gameEngine.resize(), 50);
    } catch (err) {
      console.error('Failed to start built map:', err);
      alert(`Error: ${(err as Error).message}`);
      setAppState('menu');
    } finally {
      setIsLoadingBeatmap(false);
    }
  }, [clearAudioEndedListener, createGameEngine, ghostKeyEnabled, missDipEnabled, musicVolume, sfxVolume, startUIUpdates, stopUIUpdates]);

  const handleTestBuiltMap = useCallback(async (mapData: BuiltMapData) => {
    try {
      isBuilderTestRef.current = true;
      setBuilderTestMap(mapData);
      setEditingBuiltMap(mapData);
      setIsLoadingBeatmap(true);
      setBeatmapProgress(0);
      setCurrentSongName(`${mapData.songName} (Test)`);
      currentSongMetaRef.current = { songId: mapData.id, songName: mapData.songName };
      setHealth(1);
      healthRef.current = 1;
      lastPlayerInputAtRef.current = performance.now();
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;
      setIsPaused(false);
      setAppState('loading');

      if (!audioEngineRef.current) {
        audioEngineRef.current = new AudioEngine({ audioOffset: 0, volume: musicVolume });
      }
      const audioEngine = audioEngineRef.current;
      audioEngine.setVolume(musicVolume);

      await audioEngine.load(mapData.audioFile);
      setBeatmapProgress(100);

      const audioBuffer = audioEngine.getAudioBuffer();
      if (!audioBuffer) throw new Error('Failed to load audio buffer');

      const beatmap = {
        notes: mapData.notes,
        bpm: 120,
        duration: audioBuffer.duration,
        difficulty: 'hard' as const,
        laneCount: 4,
      };

      currentSongRef.current = {
        file: mapData.audioFile,
        difficulty: 'hard',
        beatmap,
        songId: mapData.id,
        songName: mapData.songName,
      };

      gameEngineRef.current?.dispose();

      const gameEngine = createGameEngine(audioEngine);
      if (!gameEngine) throw new Error('Canvas not available');
      gameEngineRef.current = gameEngine;
      gameEngine.setMusicVolume(musicVolume);
      gameEngine.setSfxVolume(sfxVolume);
      gameEngine.setMissDipEnabled(missDipEnabled);
      gameEngine.setGhostKeyEnabled(ghostKeyEnabled);

      gameEngine.loadBeatmap(mapData.notes);
      if (mapData.speedMap?.length) {
        try { gameEngine.setSpeedMap(mapData.speedMap); } catch {}
      }

      setScore({ ...INITIAL_SCORE });
      setProgress(0);
      setLastJudgment(null);
      setHealth(1);
      healthRef.current = 1;
      setGameOutcome('win');
      gameOutcomeRef.current = 'win';
      failTriggeredRef.current = false;

      await audioEngine.play();
      // Resize canvas BEFORE starting so hitZoneY is computed correctly
      gameEngine.resize();
      gameEngine.start();
      clearAudioEndedListener();
      audioEndedUnsubscribeRef.current = audioEngine.on(AudioEngineEvent.ENDED, () => {
        if (gameEngineRef.current && gameEngineRef.current.getState() === GameState.PLAYING) {
          stopUIUpdates();
          gameEngineRef.current.endGame();
        }
      });
      startUIUpdates(audioEngine);
      setAppState('playing');

      setTimeout(() => gameEngine.resize(), 50);
    } catch (err) {
      console.error('Failed to test built map:', err);
      alert(`Error: ${(err as Error).message}`);
      isBuilderTestRef.current = false;
      setAppState('builder');
    } finally {
      setIsLoadingBeatmap(false);
    }
  }, [clearAudioEndedListener, createGameEngine, ghostKeyEnabled, missDipEnabled, musicVolume, sfxVolume, startUIUpdates, stopUIUpdates]);

  // ── Render ─────────────────────────────────────────────────────────────
  const isPlaying = appState === 'playing' || appState === 'game-over' || appState === 'builder-test-complete';

  // If landing page is active (preview mode), render it instead of the app
  if (IS_PREVIEW) {
    return <LandingPage />;
  }

  return (
    <div className="app">
      {/* Auth gate — show login screen if not authenticated */}
      {!isAuthenticated && (
        <LoginScreen onAuthenticated={handleAuthenticated} />
      )}

      {/* Preview banner for web preview builds */}
      <PreviewBanner />

      {/* Auto-update notification (Electron only) */}
      {IS_ELECTRON && <UpdateNotification />}

      {/* Account button in top-right corner when on menu */}
      {isAuthenticated && appState === 'menu' && (
        <div className="fixed top-3 right-3 z-50">
          <AccountButton
            displayName={undefined}
            onSignOut={() => setIsAuthenticated(false)}
          />
        </div>
      )}

      {/* Canvas is ALWAYS mounted so GameEngine can attach to it.
          Hidden via CSS when not actively playing. */}
      <div className="game" style={{ display: isPlaying ? undefined : 'none' }}>
        <canvas ref={canvasRef} className="game__canvas" />
        {/* Mobile touch zones — rendered over the canvas, hidden on desktop via CSS */}
        {isMobile && appState === 'playing' && (
          <TouchLaneOverlay engineRef={gameEngineRef} />
        )}
        {appState === 'playing' && (
          <Suspense fallback={null}>
            <GameUI
              score={score}
              progress={progress}
              health={health}
              lastJudgment={lastJudgment}
              judgmentKey={judgmentKey}
              lastPoints={lastPoints}
              lastMultiplier={lastMultiplier}
              songName={currentSongName}
              healthBarColor={healthBarColor}
              musicVolume={musicVolume}
              leaderboardRuns={leaderboardRuns}
              onMusicVolumeChange={handleMusicVolumeChange}
              activeMultiplier={activeMultiplier}
              isMultiplayer={isMultiplayer}
              opponentScore={opponentScore}
            />
          </Suspense>
        )}
        {appState === 'playing' && isPaused && (
          <div className="pause-menu-actions">
            <button className="btn" onClick={handleMainMenu}>Return to Menu</button>
            <button className="btn" onClick={handleRestart}>Retry</button>
          </div>
        )}
        {appState === 'game-over' && (
          <Suspense fallback={null}>
            <GameOver
              score={score}
              outcome={gameOutcome}
              gameResult={lastGameResult}
              addCredits={addCredits}
              creditsBannerPersistent={true}
              onRestart={handleRestart}
              onMainMenu={() => {
                // Clean up multiplayer state when going to menu
                setIsMultiplayer(false);
                setOpponentScore(null);
                setOpponentFinished(false);
                setOpponentFinalScore(null);
                handleMainMenu();
              }}
              isMultiplayer={isMultiplayer}
              opponentScore={opponentFinalScore}
              opponentFinished={opponentFinished}
            />
          </Suspense>
        )}
      </div>

      {appState === 'menu' && (
        <SongSelect
          onStartGame={handleStartGame}
          onStartBuiltMap={handleStartBuiltMap}
          onEditBuiltMap={handleEditBuiltMap}
          menuLightMode={menuLightMode}
          isLoading={isLoadingBeatmap}
          bestRecords={songBestRecords}
          builtSongIds={builtSongIds}
          onOpenSettings={handleOpenSettings}
          onOpenBuilder={handleOpenBuilder}
          mpManager={mpManagerRef.current}
          onMultiplayerStart={handleMultiplayerStart}
        />
      )}

      {appState === 'loading' && (
        <div className="menu">
          <div className="loading">
            <div className="loading__spinner" />
            <div className="loading__text">Analyzing audio & generating beatmap...</div>
            <div className="loading__progress">{beatmapProgress}%</div>
          </div>
        </div>
      )}

      {showSettings && (
        <Suspense fallback={null}>
          <Settings
            currentFPS={currentFPS}
            onFPSChange={handleFPSChange}
            keyBindings={keyBindings}
            onKeyBindingsChange={handleKeyBindingsChange}
            musicVolume={musicVolume}
            onMusicVolumeChange={handleMusicVolumeChange}
            sfxVolume={sfxVolume}
            onSfxVolumeChange={handleSfxVolumeChange}
            missDipEnabled={missDipEnabled}
            onMissDipEnabledChange={handleMissDipEnabledChange}
            ghostKeyEnabled={ghostKeyEnabled}
            onGhostKeyEnabledChange={handleGhostKeyEnabledChange}
            backtickRetryEnabled={backtickRetryEnabled}
            onBacktickRetryChange={handleBacktickRetryChange}
            healthBarColor={healthBarColor}
            onHealthBarColorChange={handleHealthBarColorChange}
            menuLightMode={menuLightMode}
            onMenuLightModeChange={handleMenuLightModeChange}
            onClose={handleCloseSettings}
          />
        </Suspense>
      )}

      {appState === 'builder' && (
        <Suspense fallback={<div className="menu"><div className="loading"><div className="loading__spinner" /></div></div>}>
          <MapBuilder
            onClose={handleCloseBuilder}
            onFinish={handleFinishBuiltMap}
            onTest={handleTestBuiltMap}
            editingMap={editingBuiltMap}
          />
        </Suspense>
      )}

      {appState === 'builder-test-complete' && (
        <div className="builder-test-modal-backdrop">
          <div className="builder-test-modal">
            <h3>Test complete</h3>
            <p>Return to editing?</p>
            <div className="builder-draft-actions" style={{ justifyContent: 'center' }}>
              <button
                className="builder-btn-sm builder-btn-primary"
                onClick={() => {
                  isBuilderTestRef.current = false;
                  clearAudioEndedListener();
                  stopUIUpdates();
                  audioEngineRef.current?.stop();
                  gameEngineRef.current?.dispose();
                  gameEngineRef.current = null;
                  if (builderTestMap) {
                    setEditingBuiltMap(builderTestMap);
                    setAppState('builder');
                  } else {
                    setEditingBuiltMap(null);
                    setAppState('menu');
                  }
                }}
              >
                Yes, Return
              </button>
              <button
                className="builder-btn-sm builder-btn-danger"
                onClick={() => {
                  isBuilderTestRef.current = false;
                  clearAudioEndedListener();
                  stopUIUpdates();
                  audioEngineRef.current?.stop();
                  gameEngineRef.current?.dispose();
                  gameEngineRef.current = null;
                  setBuilderTestMap(null);
                  setEditingBuiltMap(null);
                  setAppState('menu');
                }}
              >
                No, Menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
