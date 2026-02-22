import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { BeatmapNote } from '../../beatmap/BeatmapGenerator';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useTouchNoteInput } from '../../hooks/useTouchNoteInput';
import { type BuiltMapData, loadBuilderMaps, saveBuilderMap, deleteBuilderMap, encodeShareCode, decodeShareCode } from './builderStorage';

// Re-export shared types/helpers so existing consumers still work
export { type BuiltMapData, loadBuilderMaps, saveBuilderMap, deleteBuilderMap } from './builderStorage';

/* ══════════════════════════════════════════════════════════════════════ */
/*  Constants                                                            */
/* ══════════════════════════════════════════════════════════════════════ */

const LANE_COUNT = 4;
const LANE_LABELS = ['D', 'F', 'J', 'K'];
const LANE_COLORS = ['#ef4444', '#22c55e', '#3b82f6', '#eab308'];

// Real-time keyboard placement: key → lane
const LANE_KEY_MAP: Record<string, number> = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 };

// MOBILE: compact 2-lane mapping for screens ≤ 390px
const COMPACT_LANE_COUNT = 2;
const COMPACT_LANE_LABELS = ['L', 'R'];
const COMPACT_LANE_COLORS = ['#ef4444', '#3b82f6'];
const COMPACT_LANE_PAGES: number[][] = [
  [0, 1],
  [2, 3],
];
const MIN_TOUCH_TARGET_PX = 48;
const PIXELS_PER_SECOND = 120;
const SNAP_DIVISIONS = [0, 1, 2, 4, 8, 16];
const MIN_ZOOM = 40;
const MAX_ZOOM = 400;
const AUTO_SAVE_MS = 30_000; // auto-save every 30s

/* ══════════════════════════════════════════════════════════════════════ */
/*  Props                                                                */
/* ══════════════════════════════════════════════════════════════════════ */

interface MapBuilderProps {
  onClose: () => void;
  onFinish: (data: BuiltMapData) => void;
  onTest: (data: BuiltMapData) => void;
  editingMap?: BuiltMapData | null;
}

/* ══════════════════════════════════════════════════════════════════════ */
/*  Waveform drawing                                                     */
/* ══════════════════════════════════════════════════════════════════════ */

function drawWaveform(
  canvas: HTMLCanvasElement,
  audioBuffer: AudioBuffer,
  scrollLeft: number,
  pxPerSec: number,
  height: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  canvas.width = w * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, height);

  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const visibleSeconds = w / pxPerSec;
  const startSec = scrollLeft / pxPerSec;
  const endSec = startSec + visibleSeconds;
  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(data.length, Math.ceil(endSec * sampleRate));
  const totalVisibleSamples = endSample - startSample;

  if (totalVisibleSamples <= 0) return;
  const samplesPerPixel = Math.max(1, Math.floor(totalVisibleSamples / w));

  // Background
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, height);

  // Waveform fill
  const mid = height / 2;
  ctx.fillStyle = 'rgba(56, 189, 248, 0.15)';
  ctx.beginPath();
  ctx.moveTo(0, mid);
  for (let px = 0; px < w; px++) {
    const sampleIdx = startSample + px * samplesPerPixel;
    let max = 0;
    for (let s = 0; s < samplesPerPixel && sampleIdx + s < data.length; s++) {
      const v = Math.abs(data[sampleIdx + s]);
      if (v > max) max = v;
    }
    ctx.lineTo(px, mid - max * mid);
  }
  for (let px = w - 1; px >= 0; px--) {
    const sampleIdx = startSample + px * samplesPerPixel;
    let max = 0;
    for (let s = 0; s < samplesPerPixel && sampleIdx + s < data.length; s++) {
      const v = Math.abs(data[sampleIdx + s]);
      if (v > max) max = v;
    }
    ctx.lineTo(px, mid + max * mid);
  }
  ctx.closePath();
  ctx.fill();

  // Waveform stroke (center line)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let px = 0; px < w; px++) {
    const sampleIdx = startSample + px * samplesPerPixel;
    let min = 0;
    let max = 0;
    for (let s = 0; s < samplesPerPixel && sampleIdx + s < data.length; s++) {
      const v = data[sampleIdx + s];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    ctx.moveTo(px, mid + min * mid);
    ctx.lineTo(px, mid + max * mid);
  }
  ctx.stroke();
}

/* ══════════════════════════════════════════════════════════════════════ */
/*  Minimap drawing                                                      */
/* ══════════════════════════════════════════════════════════════════════ */

function drawMinimap(
  canvas: HTMLCanvasElement,
  notes: BeatmapNote[],
  duration: number,
  height: number,
  playbackTime: number,
  viewStart: number, // seconds
  viewEnd: number, // seconds
) {
  const ctx = canvas.getContext('2d');
  if (!ctx || !duration) return;

  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  canvas.width = w * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);

  // Background
  ctx.fillStyle = '#0c1021';
  ctx.fillRect(0, 0, w, height);

  // Note density heatmap
  const bucketCount = Math.min(w, 200);
  const bucketDuration = duration / bucketCount;
  const buckets = new Float32Array(bucketCount);
  let maxDensity = 0;
  for (const note of notes) {
    const bi = Math.min(bucketCount - 1, Math.floor(note.time / bucketDuration));
    buckets[bi]++;
    if (buckets[bi] > maxDensity) maxDensity = buckets[bi];
  }

  if (maxDensity > 0) {
    const bw = w / bucketCount;
    for (let i = 0; i < bucketCount; i++) {
      const intensity = buckets[i] / maxDensity;
      if (intensity > 0) {
        const r = Math.round(59 + intensity * 196);
        const g = Math.round(130 - intensity * 80);
        const b = Math.round(246 - intensity * 100);
        ctx.fillStyle = `rgba(${r},${g},${b},${0.2 + intensity * 0.6})`;
        ctx.fillRect(i * bw, 0, bw + 1, height);
      }
    }
  }

  // Draw individual notes as tiny dots
  const laneH = height / LANE_COUNT;
  for (const note of notes) {
    const x = (note.time / duration) * w;
    const y = note.lane * laneH + laneH / 2;
    ctx.fillStyle = LANE_COLORS[note.lane] + 'cc';
    ctx.fillRect(x - 0.5, y - 1.5, 1.5, 3);
  }

  // Viewport indicator
  const vx1 = Math.max(0, (viewStart / duration) * w);
  const vx2 = Math.min(w, (viewEnd / duration) * w);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
  ctx.fillRect(vx1, 0, vx2 - vx1, height);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 1;
  ctx.strokeRect(vx1, 0, vx2 - vx1, height);

  // Playhead
  const px = (playbackTime / duration) * w;
  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(px - 1, 0, 2, height);
}

/* ══════════════════════════════════════════════════════════════════════ */
/*  Component                                                            */
/* ══════════════════════════════════════════════════════════════════════ */

type BuilderPhase = 'upload' | 'drafts' | 'editor';

export const MapBuilder = memo<MapBuilderProps>(({ onClose, onFinish, onTest, editingMap }) => {
  /* ── Phase / state ── */
  const [phase, setPhase] = useState<BuilderPhase>(editingMap ? 'editor' : 'upload');
  const [drafts, setDrafts] = useState<BuiltMapData[]>([]);

  /* ── Audio ── */
  const [audioFile, setAudioFile] = useState<File | null>(editingMap?.audioFile ?? null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [duration, setDuration] = useState(editingMap?.duration ?? 0);
  const [songName, setSongName] = useState(editingMap?.songName ?? '');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  /* ── Playback ── */
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackTime, setPlaybackTime] = useState(0);
  const playStartCtxTimeRef = useRef(0);
  const playStartOffsetRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);

  /* ── Notes + undo history ── */
  const [noteHistory, setNoteHistory] = useState<{ stack: BeatmapNote[][]; index: number }>(() => ({
    stack: [editingMap?.notes ?? []],
    index: 0,
  }));
  const [selectedNoteIdx, setSelectedNoteIdx] = useState<number | null>(null);
  const [selectedNoteIndices, setSelectedNoteIndices] = useState<Set<number>>(new Set());

  /* ── Map id ── */
  const mapIdRef = useRef(
    editingMap?.id ?? `built-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  );

  /* ── Editor viewport ── */
  const [scrollLeft, setScrollLeft] = useState(0);
  const [pxPerSec, setPxPerSec] = useState(PIXELS_PER_SECOND);
  const [snapDivIdx, setSnapDivIdx] = useState(0);
  const [snapHeld, setSnapHeld] = useState(false);
  const prevNonZeroSnapRef = useRef<number | null>(3);
  const [bpm, setBpm] = useState(120);
  const [holdMode, setHoldMode] = useState(false);
  const [holdDuration, setHoldDuration] = useState(0.5);
  const [songMixRate, setSongMixRate] = useState(1);
  const [copiedNotes, setCopiedNotes] = useState<BeatmapNote[]>([]);
  const [holdDrag, setHoldDrag] = useState<{ noteIndex: number; startClientX: number; initialHold: number; pointerId: number } | null>(null);
  const [noteDrag, setNoteDrag] = useState<{ noteIndex: number; startClientX: number; startClientY: number; initialTime: number; initialLane: number; pointerId: number } | null>(null);
  const [shareCode, setShareCode] = useState<string | null>(null);
  const [importCode, setImportCode] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  /* ── Speed changes map ── */
  const [speedMap, setSpeedMap] = useState<Array<{ time: number; multiplier: number }>>(
    () => [...(editingMap?.speedMap ?? [])].sort((a, b) => a.time - b.time),
  );
  const speedMapRef = useRef<Array<{ time: number; multiplier: number }>>(editingMap?.speedMap ?? []);
  const [showSpeedPanel, setShowSpeedPanel] = useState(false);

  /* ── NEW: Tap mode (real-time D/F/J/K placement) ── */
  const [tapMode, setTapMode] = useState(false);

  /* ── NEW: Ghost note preview ── */
  const [ghostNote, setGhostNote] = useState<{ time: number; lane: number } | null>(null);

  /* ── NEW: BPM tap detector ── */
  const [, setBpmTaps] = useState<number[]>([]);
  const [detectedBpm, setDetectedBpm] = useState<number | null>(null);

  /* ── NEW: Auto-save ── */
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ── NEW: Shortcuts help panel ── */
  const [showShortcuts, setShowShortcuts] = useState(false);

  /* ── NEW: Metronome ── */
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const lastMetronomeBeatRef = useRef(-1);

  // MOBILE: 2-lane compact mode
  const isMobile = useIsMobile();
  const [compactLanePage, setCompactLanePage] = useState(0);
  const useCompactLanes = isMobile && typeof window !== 'undefined' && window.innerWidth <= 390;
  const activeLaneCount = useCompactLanes ? COMPACT_LANE_COUNT : LANE_COUNT;
  const activeLaneLabels = useCompactLanes ? COMPACT_LANE_LABELS : LANE_LABELS;
  const activeLaneColors = useCompactLanes ? COMPACT_LANE_COLORS : LANE_COLORS;
  const visibleToRealLane = useCallback(
    (visibleLane: number) =>
      useCompactLanes ? COMPACT_LANE_PAGES[compactLanePage][visibleLane] : visibleLane,
    [useCompactLanes, compactLanePage],
  );

  /* ── Refs ── */
  const timelineRef = useRef<HTMLDivElement>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement>(null);
  const notesRef = useRef<BeatmapNote[]>([]);
  const playbackRateRef = useRef(1);
  const suppressPlacementClickRef = useRef(false);
  const playbackTimeRef = useRef(0);

  /* ── Derived ── */
  const notes = useMemo(() => noteHistory.stack[noteHistory.index] ?? [], [noteHistory]);
  const canUndo = noteHistory.index > 0;
  const canRedo = noteHistory.index < noteHistory.stack.length - 1;
  const hasSelection = selectedNoteIndices.size > 0 || selectedNoteIdx !== null;
  const canCopy = hasSelection;
  const canPaste = copiedNotes.length > 0;
  const totalWidth = useMemo(() => duration * pxPerSec, [duration, pxPerSec]);

  // Snap tracking
  useEffect(() => {
    if (SNAP_DIVISIONS[snapDivIdx] !== 0) prevNonZeroSnapRef.current = snapDivIdx;
  }, [snapDivIdx]);

  const effectiveSnapDivIdx = useMemo(() => {
    if (!snapHeld) return snapDivIdx;
    if (SNAP_DIVISIONS[snapDivIdx] === 0) return prevNonZeroSnapRef.current ?? 3;
    return 0;
  }, [snapDivIdx, snapHeld]);

  const snapInterval = useMemo(() => {
    const div = SNAP_DIVISIONS[effectiveSnapDivIdx];
    if (!div) return 0;
    return 60 / bpm / div;
  }, [bpm, effectiveSnapDivIdx]);

  const snapTime = useCallback(
    (t: number) => {
      if (!snapInterval) return t;
      return Math.round(t / snapInterval) * snapInterval;
    },
    [snapInterval],
  );

  const getHoldType = useCallback((len: number): 'short' | 'medium' | 'long' => {
    if (len <= 0.3) return 'short';
    if (len <= 0.8) return 'medium';
    return 'long';
  }, []);

  /* ── Note statistics ── */
  const noteStats = useMemo(() => {
    if (notes.length === 0 || duration === 0) return { nps: 0, total: 0, holds: 0 };
    const holds = notes.filter(n => n.holdDuration && n.holdDuration > 0).length;
    const nps = notes.length / duration;
    return { nps, total: notes.length, holds };
  }, [notes, duration]);

  /* ── History helpers ── */
  const replaceAllNotes = useCallback((nextNotes: BeatmapNote[]) => {
    setNoteHistory({ stack: [[...nextNotes].sort((a, b) => a.time - b.time)], index: 0 });
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, []);

  const pushHistorySnapshot = useCallback((nextNotes: BeatmapNote[], preserveOrder = false) => {
    const normalized = preserveOrder ? [...nextNotes] : [...nextNotes].sort((a, b) => a.time - b.time);
    setNoteHistory((prev) => {
      const current = prev.stack[prev.index] ?? [];
      if (JSON.stringify(current) === JSON.stringify(normalized)) return prev;
      const truncated = prev.stack.slice(0, prev.index + 1);
      const nextStack = [...truncated, normalized];
      return { stack: nextStack, index: nextStack.length - 1 };
    });
  }, []);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    speedMapRef.current = speedMap;
  }, [speedMap]);

  useEffect(() => {
    playbackTimeRef.current = playbackTime;
  }, [playbackTime]);

  /* ── Copy / Paste ── */
  const getSelectedIndices = useCallback((): number[] => {
    if (selectedNoteIndices.size > 0) return Array.from(selectedNoteIndices);
    if (selectedNoteIdx !== null) return [selectedNoteIdx];
    return [];
  }, [selectedNoteIndices, selectedNoteIdx]);

  const handleCopyNotes = useCallback(() => {
    const indices = getSelectedIndices();
    if (indices.length === 0) return;
    const copied = indices
      .filter(i => i >= 0 && i < notes.length)
      .map(i => ({ ...notes[i] }));
    if (copied.length > 0) setCopiedNotes(copied);
  }, [getSelectedIndices, notes]);

  const handlePasteNotes = useCallback(() => {
    if (!copiedNotes.length) return;
    const minTime = Math.min(...copiedNotes.map((n) => n.time));
    const targetTime = snapTime(playbackTime);
    const pasted = copiedNotes.map((n) => {
      const shifted = targetTime + (n.time - minTime);
      const time = Math.max(0, Math.min(duration, snapTime(shifted)));
      return { ...n, time };
    });
    pushHistorySnapshot([...notes, ...pasted]);
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, [copiedNotes, snapTime, playbackTime, duration, pushHistorySnapshot, notes]);

  const handleUndo = useCallback(() => {
    setNoteHistory((prev) => (prev.index > 0 ? { ...prev, index: prev.index - 1 } : prev));
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, []);

  const handleRedo = useCallback(() => {
    setNoteHistory((prev) =>
      prev.index < prev.stack.length - 1 ? { ...prev, index: prev.index + 1 } : prev
    );
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedNoteIndices(new Set(notes.map((_, i) => i)));
    setSelectedNoteIdx(null);
  }, [notes]);

  const handleDeleteSelected = useCallback(() => {
    const indices = getSelectedIndices();
    if (indices.length === 0) return;
    const indicesSet = new Set(indices);
    pushHistorySnapshot(notes.filter((_, i) => !indicesSet.has(i)));
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, [getSelectedIndices, pushHistorySnapshot, notes]);

  const handleClearAll = useCallback(() => {
    if (notes.length === 0) return;
    pushHistorySnapshot([]);
    setSelectedNoteIdx(null);
    setSelectedNoteIndices(new Set());
  }, [notes.length, pushHistorySnapshot]);

  useEffect(() => {
    if (selectedNoteIdx !== null && selectedNoteIdx >= notes.length) {
      setSelectedNoteIdx(null);
    }
  }, [notes.length, selectedNoteIdx]);

  /* ── NEW: BPM tap detector ── */
  const handleBpmTap = useCallback(() => {
    const now = performance.now();
    setBpmTaps((prev) => {
      const recent = prev.filter((t) => now - t < 5000); // keep last 5 seconds
      const next = [...recent, now];
      if (next.length >= 3) {
        const intervals: number[] = [];
        for (let i = 1; i < next.length; i++) {
          intervals.push(next[i] - next[i - 1]);
        }
        const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
        const detected = Math.round(60000 / avgMs);
        setDetectedBpm(detected);
      }
      return next;
    });
  }, []);

  const handleApplyDetectedBpm = useCallback(() => {
    if (detectedBpm && detectedBpm >= 30 && detectedBpm <= 300) {
      setBpm(detectedBpm);
    }
  }, [detectedBpm]);

  /* ── Load drafts ── */
  useEffect(() => {
    loadBuilderMaps().then(setDrafts).catch(console.error);
  }, []);

  /* ── Decode uploaded audio ── */
  useEffect(() => {
    if (!audioFile) return;
    let cancelled = false;

    (async () => {
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const arrayBuf = await audioFile.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        if (cancelled) { ctx.close(); return; }
        setAudioBuffer(decoded);
        setDuration(decoded.duration);
        if (!songName) {
          setSongName(audioFile.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());
        }
        setPhase('editor');
      } catch (err) {
        console.error('Failed to decode audio:', err);
        alert('Could not decode audio file. Please use a standard MP3.');
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioFile]);

  /* ── Draw waveform ── */
  useEffect(() => {
    if (!waveformCanvasRef.current || !audioBuffer) return;
    drawWaveform(waveformCanvasRef.current, audioBuffer, scrollLeft, pxPerSec, 80);
  }, [audioBuffer, scrollLeft, pxPerSec]);

  /* ── Draw minimap ── */
  useEffect(() => {
    if (!minimapCanvasRef.current || !duration) return;
    const viewStart = scrollLeft / pxPerSec;
    const viewEnd = viewStart + (timelineRef.current?.clientWidth ?? 800) / pxPerSec;
    drawMinimap(minimapCanvasRef.current, notes, duration, 32, playbackTime, viewStart, viewEnd);
  }, [notes, duration, playbackTime, scrollLeft, pxPerSec]);

  /* ── Metronome tick ── */
  useEffect(() => {
    if (!metronomeEnabled || !isPlaying || !audioCtxRef.current) return;
    const beatInterval = 60 / bpm;
    const currentBeat = Math.floor(playbackTime / beatInterval);
    if (currentBeat !== lastMetronomeBeatRef.current && currentBeat >= 0) {
      lastMetronomeBeatRef.current = currentBeat;
      try {
        const ctx = audioCtxRef.current;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = currentBeat % 4 === 0 ? 1200 : 800;
        gain.gain.value = 0.08;
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.08);
      } catch { /* ignore */ }
    }
  }, [metronomeEnabled, isPlaying, playbackTime, bpm]);

  /* ── Playback loop ── */
  const tickPlayback = useCallback(() => {
    if (!audioCtxRef.current) return;
    const elapsed = audioCtxRef.current.currentTime - playStartCtxTimeRef.current;
    const t = playStartOffsetRef.current + elapsed * playbackRateRef.current;
    if (t >= duration) {
      stopPlayback();
      setPlaybackTime(duration);
      return;
    }
    setPlaybackTime(t);
    rafIdRef.current = requestAnimationFrame(tickPlayback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration]);

  const startPlayback = useCallback(
    (fromTime?: number) => {
      if (!audioBuffer || !audioCtxRef.current) return;
      stopPlayback();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume();

      const gain = ctx.createGain();
      gain.gain.value = 0.8;
      gain.connect(ctx.destination);
      gainNodeRef.current = gain;

      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.playbackRate.value = songMixRate;
      src.connect(gain);
      sourceNodeRef.current = src;

      const offset = fromTime ?? playbackTime;
      playStartOffsetRef.current = offset;
      playStartCtxTimeRef.current = ctx.currentTime;
      playbackRateRef.current = songMixRate;
      lastMetronomeBeatRef.current = -1;
      src.start(0, offset);

      setIsPlaying(true);
      rafIdRef.current = requestAnimationFrame(tickPlayback);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [audioBuffer, playbackTime, tickPlayback, songMixRate],
  );

  const stopPlayback = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    try { sourceNodeRef.current?.stop(); } catch { /* */ }
    try { sourceNodeRef.current?.disconnect(); } catch { /* */ }
    try { gainNodeRef.current?.disconnect(); } catch { /* */ }
    sourceNodeRef.current = null;
    gainNodeRef.current = null;
    setIsPlaying(false);
  }, []);

  /* ── Cleanup ── */
  useEffect(
    () => () => {
      stopPlayback();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    },
    [stopPlayback],
  );

  /* ── NEW: Auto-save ── */
  useEffect(() => {
    if (phase !== 'editor' || !audioFile) return;

    const timer = setInterval(async () => {
      try {
        setAutoSaveStatus('saving');
        const mapData: BuiltMapData = {
          id: mapIdRef.current,
          songName,
          notes: notesRef.current,
          audioFile,
          duration,
          speedMap: speedMapRef.current,
          createdAt: editingMap?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
          isFinished: false,
        };
        await saveBuilderMap(mapData);
        setAutoSaveStatus('saved');
        autoSaveTimerRef.current = setTimeout(() => setAutoSaveStatus('idle'), 2500);
      } catch {
        setAutoSaveStatus('idle');
      }
    }, AUTO_SAVE_MS);

    return () => {
      clearInterval(timer);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [phase, audioFile, songName, duration, editingMap]);

  /* ══════════════════════════════════════════════════════════════════════ */
  /*  Keyboard shortcuts                                                   */
  /* ══════════════════════════════════════════════════════════════════════ */

  useEffect(() => {
    if (phase !== 'editor') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      // ── Real-time D/F/J/K note placement in tap mode ──
      if (tapMode && LANE_KEY_MAP[e.code] !== undefined) {
        e.preventDefault();
        const lane = LANE_KEY_MAP[e.code];
        const time = snapTime(playbackTimeRef.current);
        if (time >= 0 && time <= duration) {
          const newNote: BeatmapNote = { time, lane };
          if (holdMode) {
            newNote.holdDuration = holdDuration;
            newNote.holdType = getHoldType(holdDuration);
          }
          pushHistorySnapshot([...notesRef.current, newNote]);
        }
        return;
      }

      // Space = play/pause
      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) stopPlayback();
        else startPlayback();
      }

      // Delete/Backspace = remove selected notes
      if (e.code === 'Delete' || e.code === 'Backspace') {
        handleDeleteSelected();
      }

      // Ctrl+Z = undo
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      }

      // Ctrl+Y or Ctrl+Shift+Z = redo
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        e.preventDefault();
        handleRedo();
      }

      // Ctrl+C = copy
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
        e.preventDefault();
        handleCopyNotes();
      }

      // Ctrl+V = paste
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
        e.preventDefault();
        handlePasteNotes();
      }

      // Ctrl+A = select all
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
        e.preventDefault();
        handleSelectAll();
      }

      // T hold = snap toggle
      if (e.code === 'KeyT') {
        setSnapHeld(true);
      }

      // Arrow keys = navigate playhead
      if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : snapInterval || (60 / bpm);
        setPlaybackTime((t) => Math.max(0, t - step));
      }
      if (e.code === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : snapInterval || (60 / bpm);
        setPlaybackTime((t) => Math.min(duration, t + step));
      }

      // + / - = zoom
      if (e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        setPxPerSec((p) => Math.min(MAX_ZOOM, p + 20));
      }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        setPxPerSec((p) => Math.max(MIN_ZOOM, p - 20));
      }

      // ? = toggle shortcuts help
      if (e.code === 'Slash' && e.shiftKey) {
        setShowShortcuts((s) => !s);
      }

      // Escape = deselect / close modals
      if (e.code === 'Escape') {
        setSelectedNoteIdx(null);
        setSelectedNoteIndices(new Set());
        setShowShortcuts(false);
        setShareCode(null);
      }

      // Home = go to start
      if (e.code === 'Home') {
        e.preventDefault();
        setPlaybackTime(0);
        setScrollLeft(0);
      }

      // End = go to end
      if (e.code === 'End') {
        e.preventDefault();
        setPlaybackTime(duration);
      }

      // R = toggle tap mode
      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) {
        setTapMode((m) => !m);
      }

      // M = toggle metronome
      if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey) {
        setMetronomeEnabled((m) => !m);
      }

      // H = toggle hold mode
      if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey) {
        setHoldMode((m) => !m);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyT') setSnapHeld(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    phase, isPlaying, startPlayback, stopPlayback, tapMode, holdMode, holdDuration,
    getHoldType, snapTime, duration, pushHistorySnapshot, handleUndo, handleRedo,
    handleCopyNotes, handlePasteNotes, handleSelectAll, handleDeleteSelected,
    snapInterval, bpm,
  ]);

  /* ── Hold-drag for stretching hold notes ── */
  useEffect(() => {
    if (!holdDrag) return;
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== holdDrag.pointerId) return;
      const current = notesRef.current;
      const target = current[holdDrag.noteIndex];
      if (!target || typeof target.holdDuration !== 'number') return;
      const deltaSeconds = (event.clientX - holdDrag.startClientX) / pxPerSec;
      const maxDuration = Math.max(0.1, duration - target.time);
      const nextHold = Math.max(0.1, Math.min(maxDuration, holdDrag.initialHold + deltaSeconds));
      if (Math.abs(nextHold - target.holdDuration) < 0.005) return;
      const nextNotes = current.map((note, index) =>
        index === holdDrag.noteIndex
          ? { ...note, holdDuration: nextHold, holdType: getHoldType(nextHold) }
          : note,
      );
      pushHistorySnapshot(nextNotes);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== holdDrag.pointerId) return;
      setHoldDrag(null);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [holdDrag, pxPerSec, duration, pushHistorySnapshot, getHoldType]);

  /* ── Note-drag for moving notes ── */
  useEffect(() => {
    if (!noteDrag) return;
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== noteDrag.pointerId) return;
      const current = notesRef.current;
      const target = current[noteDrag.noteIndex];
      if (!target) return;
      const laneHeight = (timelineRef.current?.clientHeight ?? 240) / LANE_COUNT;
      const deltaX = event.clientX - noteDrag.startClientX;
      const deltaY = event.clientY - noteDrag.startClientY;
      const laneOffset = Math.round(deltaY / laneHeight);
      const nextLane = Math.max(0, Math.min(LANE_COUNT - 1, noteDrag.initialLane + laneOffset));
      const nextTime = Math.max(0, Math.min(duration, snapTime(noteDrag.initialTime + deltaX / pxPerSec)));
      if (target.lane === nextLane && Math.abs(target.time - nextTime) < 0.0001) return;
      const nextNotes = current.map((note, index) =>
        index === noteDrag.noteIndex ? { ...note, lane: nextLane, time: nextTime } : note,
      );
      pushHistorySnapshot(nextNotes, true);
      setSelectedNoteIdx(noteDrag.noteIndex);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== noteDrag.pointerId) return;
      setNoteDrag(null);
      setTimeout(() => { suppressPlacementClickRef.current = false; }, 0);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [noteDrag, duration, snapTime, pxPerSec, pushHistorySnapshot]);

  /* ── Sync DOM scroll position from scrollLeft state ── */
  useEffect(() => {
    if (timelineRef.current && timelineRef.current.scrollLeft !== scrollLeft) {
      timelineRef.current.scrollLeft = scrollLeft;
    }
  }, [scrollLeft]);

  /* ── Auto-scroll during playback ── */
  useEffect(() => {
    if (!isPlaying || !timelineRef.current) return;
    const px = playbackTime * pxPerSec;
    const container = timelineRef.current;
    const viewWidth = container.clientWidth;
    if (px < scrollLeft || px > scrollLeft + viewWidth - 60) {
      setScrollLeft(Math.max(0, px - 100));
    }
  }, [playbackTime, pxPerSec, isPlaying, scrollLeft]);

  /* ══════════════════════════════════════════════════════════════════════ */
  /*  Timeline interaction handlers                                       */
  /* ══════════════════════════════════════════════════════════════════════ */

  // Ghost note tracking
  const handleTimelinePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left + scrollLeft;
      const y = e.clientY - rect.top;
      const laneAreaHeight = e.currentTarget.clientHeight || 240;
      const laneHeight = laneAreaHeight / activeLaneCount;
      const visibleLane = Math.min(activeLaneCount - 1, Math.max(0, Math.floor(y / laneHeight)));
      const lane = visibleToRealLane(visibleLane);
      const rawTime = x / pxPerSec;
      const time = snapTime(rawTime);
      if (time >= 0 && time <= duration) {
        setGhostNote({ time, lane });
      } else {
        setGhostNote(null);
      }
    },
    [scrollLeft, pxPerSec, snapTime, duration, activeLaneCount, visibleToRealLane],
  );

  const handleTimelinePointerLeave = useCallback(() => {
    setGhostNote(null);
  }, []);

  // Click to place note (with multi-select support)
  const handleTimelinePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (suppressPlacementClickRef.current) {
        suppressPlacementClickRef.current = false;
        return;
      }

      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left + scrollLeft;
      const y = e.clientY - rect.top;
      const laneAreaHeight = e.currentTarget.clientHeight || 240;
      const laneHeight = laneAreaHeight / activeLaneCount;
      const visibleLane = Math.min(activeLaneCount - 1, Math.max(0, Math.floor(y / laneHeight)));
      const lane = visibleToRealLane(visibleLane);
      const rawTime = x / pxPerSec;
      const time = snapTime(rawTime);

      if (time < 0 || time > duration) return;

      // Check if clicking on existing note
      const clickRadius = 5 / pxPerSec;
      const existingIdx = notes.findIndex(
        (n) => n.lane === lane && Math.abs(n.time - time) < clickRadius,
      );

      if (existingIdx >= 0) {
        // Multi-select with Shift
        if (e.shiftKey) {
          setSelectedNoteIndices((prev) => {
            const next = new Set(prev);
            if (next.has(existingIdx)) next.delete(existingIdx);
            else next.add(existingIdx);
            return next;
          });
          setSelectedNoteIdx(null);
        } else {
          setSelectedNoteIdx(existingIdx);
          setSelectedNoteIndices(new Set());
        }
        return;
      }

      // Clicking empty space deselects and places note
      setSelectedNoteIdx(null);
      setSelectedNoteIndices(new Set());

      const newNote: BeatmapNote = { time, lane };
      if (holdMode) {
        newNote.holdDuration = holdDuration;
        newNote.holdType = getHoldType(holdDuration);
      }
      pushHistorySnapshot([...notes, newNote]);
    },
    [scrollLeft, pxPerSec, snapTime, duration, notes, holdMode, holdDuration, getHoldType, pushHistorySnapshot, activeLaneCount, visibleToRealLane],
  );

  // MOBILE: touch note placement
  const handleTouchNotePlaced = useCallback(
    (lane: number, time: number) => {
      const snapped = snapTime(time);
      if (snapped < 0 || snapped > duration) return;
      const newNote: BeatmapNote = { time: snapped, lane: visibleToRealLane(lane) };
      if (holdMode) {
        newNote.holdDuration = holdDuration;
        newNote.holdType = getHoldType(holdDuration);
      }
      pushHistorySnapshot([...notesRef.current, newNote]);
    },
    [snapTime, duration, visibleToRealLane, holdMode, holdDuration, getHoldType, pushHistorySnapshot],
  );

  const getCurrentTime = useCallback(() => playbackTime, [playbackTime]);
  const { getPointerHandlers: getTouchLaneHandlers } = useTouchNoteInput({ onNotePlaced: handleTouchNotePlaced, getCurrentTime });

  // Test
  const handleTest = useCallback(() => {
    if (!audioFile) return;
    const mapData: BuiltMapData = {
      id: mapIdRef.current,
      songName,
      notes: [...notes].sort((a, b) => a.time - b.time),
      audioFile,
      duration,
      speedMap: [...speedMap],
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: editingMap?.isFinished ?? false,
    };
    if (isPlaying) stopPlayback();
    (async () => {
      try {
        await saveBuilderMap(mapData);
        setDrafts((prev) => {
          const exists = prev.some((p) => p.id === mapData.id);
          if (exists) return prev.map((p) => (p.id === mapData.id ? mapData : p));
          return [mapData, ...prev];
        });
      } catch (err) {
        console.error('Failed to save map before test:', err);
      }
      onTest(mapData);
    })();
  }, [audioFile, songName, notes, duration, editingMap, isPlaying, stopPlayback, onTest]);

  // Right-click delete
  const handleTimelineContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left + scrollLeft;
      const y = e.clientY - rect.top;
      const laneAreaHeight = e.currentTarget.clientHeight || 240;
      const laneHeight = laneAreaHeight / LANE_COUNT;
      const lane = Math.min(LANE_COUNT - 1, Math.max(0, Math.floor(y / laneHeight)));
      const rawTime = x / pxPerSec;
      const clickRadius = 12 / pxPerSec;
      const idx = notes.findIndex((n) => n.lane === lane && Math.abs(n.time - rawTime) < clickRadius);
      if (idx >= 0) {
        pushHistorySnapshot(notes.filter((_, i) => i !== idx));
        if (selectedNoteIdx === idx) setSelectedNoteIdx(null);
        setSelectedNoteIndices((prev) => {
          const next = new Set(prev);
          next.delete(idx);
          return next;
        });
      }
    },
    [scrollLeft, pxPerSec, notes, selectedNoteIdx, pushHistorySnapshot],
  );

  // Waveform click to seek
  const handleWaveformClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left + scrollLeft;
      const t = Math.max(0, Math.min(duration, x / pxPerSec));
      setPlaybackTime(t);
      if (isPlaying) startPlayback(t);
    },
    [scrollLeft, pxPerSec, duration, isPlaying, startPlayback],
  );

  // Minimap click to navigate
  const handleMinimapClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const fraction = x / rect.width;
      const t = Math.max(0, Math.min(duration, fraction * duration));
      setPlaybackTime(t);
      setScrollLeft(Math.max(0, t * pxPerSec - (timelineRef.current?.clientWidth ?? 800) / 2));
      if (isPlaying) startPlayback(t);
    },
    [duration, pxPerSec, isPlaying, startPlayback],
  );

  // Scroll handler
  const handleScroll = useCallback(
    (e: React.WheelEvent) => {
      e.preventDefault(); // always stop native scroll so DOM position is driven solely by React state
      if (e.ctrlKey || e.metaKey) {
        setPxPerSec((p) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p - e.deltaY * 0.5)));
      } else {
        setScrollLeft((s) => Math.max(0, Math.min(totalWidth - 200, s + e.deltaY + e.deltaX)));
      }
    },
    [totalWidth],
  );

  /* ── Speed Map handlers ── */
  const addSpeedPoint = useCallback(() => {
    const t = Math.round(playbackTime * 100) / 100;
    setSpeedMap((prev) => {
      if (prev.some((p) => Math.abs(p.time - t) < 0.05)) return prev;
      return [...prev, { time: t, multiplier: 1.0 }].sort((a, b) => a.time - b.time);
    });
    setShowSpeedPanel(true);
  }, [playbackTime]);

  const removeSpeedPoint = useCallback((idx: number) => {
    setSpeedMap((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const updateSpeedPoint = useCallback((idx: number, field: 'time' | 'multiplier', val: number) => {
    setSpeedMap((prev) => {
      const next = prev.map((p, i) => i === idx ? { ...p, [field]: val } : p);
      if (field === 'time') return [...next].sort((a, b) => a.time - b.time);
      return next;
    });
  }, []);

  /* ── Save / Finish ── */
  const handleSave = useCallback(async () => {
    if (!audioFile) return;
    const mapData: BuiltMapData = {
      id: mapIdRef.current,
      songName,
      notes,
      audioFile,
      duration,
      speedMap: speedMapRef.current,
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: false,
    };
    await saveBuilderMap(mapData);
    setAutoSaveStatus('saved');
    setTimeout(() => setAutoSaveStatus('idle'), 2500);
    const code = encodeShareCode(mapData);
    setShareCode(code);
  }, [audioFile, songName, notes, duration, editingMap]);

  const handleFinish = useCallback(async () => {
    if (!audioFile) return;
    if (notes.length < 5) {
      alert('Place at least 5 notes before finishing.');
      return;
    }
    const mapData: BuiltMapData = {
      id: mapIdRef.current,
      songName,
      notes,
      audioFile,
      duration,
      speedMap: speedMapRef.current,
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: true,
    };
    await saveBuilderMap(mapData);
    const code = encodeShareCode(mapData);
    setShareCode(code);
    onFinish(mapData);
  }, [audioFile, songName, notes, duration, editingMap, onFinish]);

  const handleLoadDraft = useCallback(
    (draft: BuiltMapData) => {
      mapIdRef.current = draft.id;
      setAudioFile(draft.audioFile);
      setSongName(draft.songName);
      replaceAllNotes(draft.notes);
      setDuration(draft.duration);
      setPhase('editor');
    },
    [replaceAllNotes],
  );

  const handleDeleteDraft = useCallback(async (id: string) => {
    await deleteBuilderMap(id);
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const handleFileSelect = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('audio/')) {
        alert('Please select an audio file (MP3, WAV, etc.)');
        return;
      }
      mapIdRef.current = `built-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      replaceAllNotes([]);
      setPlaybackTime(0);
      setScrollLeft(0);
      setAudioFile(file);
    },
    [replaceAllNotes],
  );

  const sortedNotes = useMemo(() => [...notes].sort((a, b) => a.time - b.time), [notes]);

  /* ══════════════════════════════════════════════════════════════════════ */
  /*  RENDER                                                               */
  /* ══════════════════════════════════════════════════════════════════════ */

  /* ── Upload phase ── */
  if (phase === 'upload') {
    return (
      <div className="builder-overlay">
        <div className="builder-upload-panel">
          <button className="builder-close-btn" onClick={onClose}>✕</button>
          <h2 className="builder-title">🎸 Map Builder</h2>
          <p className="builder-subtitle">Create professional beatmaps — your way</p>

          <div className="builder-upload-area">
            <label className="builder-upload-label">
              <span className="builder-upload-icon">🎵</span>
              <span>Drop an audio file or click to browse</span>
              <span style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>MP3, WAV, OGG, FLAC supported</span>
              <input type="file" accept="audio/*" onChange={handleFileSelect} className="hidden" />
            </label>
          </div>

          <div className="builder-divider" />

          {/* Import from share code */}
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p style={{ color: '#9fb0c8', fontSize: 13, margin: 0 }}>
              Have a share code? Paste it below, then upload the matching audio file.
            </p>
            <textarea
              value={importCode}
              onChange={(e) => { setImportCode(e.target.value); setImportError(null); }}
              placeholder="Paste share code here (starts with RHM1:)..."
              style={{
                width: '100%', minHeight: 56, background: '#1e293b', color: '#e2e8f0',
                border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: 12,
                fontFamily: 'monospace', resize: 'vertical',
              }}
            />
            {importError && <p style={{ color: '#ef4444', fontSize: 12, margin: 0 }}>{importError}</p>}
            <label
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 16px',
                background: importCode.trim() ? '#7c3aed' : '#334155',
                color: importCode.trim() ? '#fff' : '#94a3b8',
                borderRadius: 8, cursor: importCode.trim() ? 'pointer' : 'not-allowed', fontSize: 14, fontWeight: 600,
                transition: 'background 0.15s',
              }}
            >
              🎵 Upload Audio & Import Map
              <input
                type="file" accept="audio/*" className="hidden" disabled={!importCode.trim()}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (!file.type.startsWith('audio/')) { setImportError('Please select an audio file (MP3, WAV, etc.)'); return; }
                  const decoded = decodeShareCode(importCode);
                  if (!decoded) { setImportError('Invalid share code. Make sure you copied the full code.'); return; }
                  const newId = `built-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                  mapIdRef.current = newId;
                  setAudioFile(file);
                  setSongName(decoded.songName);
                  replaceAllNotes(decoded.notes);
                  setDuration(decoded.duration);
                  if (decoded.speedMap?.length) setSpeedMap(decoded.speedMap);
                  setImportCode('');
                  setImportError(null);
                }}
              />
            </label>
          </div>

          <div className="builder-divider" />

          <button
            className="builder-drafts-btn"
            onClick={() => { loadBuilderMaps().then(setDrafts).catch(console.error); setPhase('drafts'); }}
          >
            📂 Open Saved Drafts ({drafts.length})
          </button>
        </div>
      </div>
    );
  }

  /* ── Drafts phase ── */
  if (phase === 'drafts') {
    return (
      <div className="builder-overlay">
        <div className="builder-upload-panel" style={{ maxWidth: 600 }}>
          <button className="builder-close-btn" onClick={() => setPhase('upload')}>← Back</button>
          <h2 className="builder-title">Saved Drafts</h2>
          {drafts.length === 0 && <p className="text-gray-400 text-sm mt-4">No saved drafts yet.</p>}
          <div className="builder-drafts-list">
            {drafts.map((d) => (
              <div key={d.id} className="builder-draft-card">
                <div className="builder-draft-info">
                  <span className="builder-draft-name">{d.songName}</span>
                  <span className="builder-draft-meta">
                    {d.notes.length} notes · {d.isFinished ? '✅ Finished' : '📝 Draft'} · {new Date(d.updatedAt).toLocaleDateString()}
                  </span>
                </div>
                <div className="builder-draft-actions">
                  <button className="builder-btn-sm builder-btn-primary" onClick={() => handleLoadDraft(d)}>Edit</button>
                  <button className="builder-btn-sm builder-btn-danger" onClick={() => handleDeleteDraft(d.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* ══════════════════════════════════════════════════════════════════════ */
  /*  Editor phase                                                         */
  /* ══════════════════════════════════════════════════════════════════════ */

  return (
    <div className="builder-editor">
      {/* ── Top toolbar: organized into clear sections ── */}
      <div className="builder-toolbar">
        {/* Section 1: Navigation */}
        <div className="builder-toolbar-section">
          <button className="builder-toolbar-btn" onClick={onClose} title="Back to menu">← Menu</button>
          <input
            className="builder-song-name-input"
            type="text"
            value={songName}
            onChange={(e) => setSongName(e.target.value)}
            placeholder="Song name..."
          />
        </div>

        {/* Section 2: Transport */}
        <div className="builder-toolbar-section builder-section-transport">
          <button
            className={`builder-toolbar-btn builder-transport-btn ${isPlaying ? 'builder-transport-btn--playing' : ''}`}
            onClick={() => { if (isPlaying) stopPlayback(); else startPlayback(); }}
            title="Space"
          >
            {isPlaying ? '⏸' : '▶'}
          </button>
          <button
            className="builder-toolbar-btn builder-transport-btn"
            onClick={() => { setPlaybackTime(0); setScrollLeft(0); }}
            title="Home"
          >
            ⏮
          </button>
          <span className="builder-time-display">
            {formatTime(playbackTime)} / {formatTime(duration)}
          </span>
          <button
            className="builder-toolbar-btn"
            onClick={handleTest}
            disabled={notes.length === 0}
            title="Test play your map"
          >
            🎮 Test
          </button>
        </div>

        {/* Section 3: Tools */}
        <div className="builder-toolbar-section builder-section-tools">
          <button
            className={`builder-toolbar-btn ${tapMode ? 'builder-toolbar-btn--active builder-tap-mode-btn' : ''}`}
            onClick={() => setTapMode(!tapMode)}
            title="Tap mode: press D/F/J/K to place notes in real-time (R)"
          >
            {tapMode ? '🎹 TAP ON' : '🎹 Tap'}
          </button>

          <button
            className={`builder-toolbar-btn ${holdMode ? 'builder-toolbar-btn--active' : ''}`}
            onClick={() => setHoldMode(!holdMode)}
            title="Toggle hold-note mode (H)"
          >
            {holdMode ? '🔗 Hold ON' : '🔗 Hold'}
          </button>
          {holdMode && (
            <label className="builder-toolbar-label">
              <input
                type="number" className="builder-toolbar-input" value={holdDuration}
                step={0.1} min={0.1} max={5}
                onChange={(e) => setHoldDuration(Math.max(0.1, Number(e.target.value) || 0.5))}
              />s
            </label>
          )}

          <div className="builder-toolbar-divider" />

          <label className="builder-toolbar-label">
            Snap
            <select
              className="builder-toolbar-select" value={snapDivIdx}
              onChange={(e) => setSnapDivIdx(Number(e.target.value))}
            >
              {SNAP_DIVISIONS.map((div, i) => (
                <option key={div} value={i}>{div === 0 ? 'Off' : `1/${div}`}</option>
              ))}
            </select>
          </label>

          <button
            className={`builder-toolbar-btn ${metronomeEnabled ? 'builder-toolbar-btn--active' : ''}`}
            onClick={() => setMetronomeEnabled(!metronomeEnabled)}
            title="Toggle metronome (M)"
          >
            {metronomeEnabled ? '🔔 Metro ON' : '🔔 Metro'}
          </button>
        </div>

        {/* Section 4: BPM */}
        <div className="builder-toolbar-section builder-section-bpm">
          <label className="builder-toolbar-label">
            BPM
            <input
              type="number" className="builder-toolbar-input" value={bpm}
              min={30} max={300}
              onChange={(e) => setBpm(Math.max(30, Math.min(300, Number(e.target.value) || 120)))}
            />
          </label>
          <button
            className="builder-toolbar-btn builder-bpm-tap-btn"
            onClick={handleBpmTap}
            title="Tap to the beat to detect BPM"
          >
            🥁 Tap
          </button>
          {detectedBpm && (
            <button
              className="builder-toolbar-btn builder-bpm-apply-btn"
              onClick={handleApplyDetectedBpm}
              title={`Apply detected BPM: ${detectedBpm}`}
            >
              → {detectedBpm}
            </button>
          )}
        </div>

        {/* Section 5: Edit */}
        <div className="builder-toolbar-section">
          <button className="builder-toolbar-btn" onClick={handleUndo} disabled={!canUndo} title="Ctrl+Z">↶</button>
          <button className="builder-toolbar-btn" onClick={handleRedo} disabled={!canRedo} title="Ctrl+Y">↷</button>
          <button className="builder-toolbar-btn" onClick={handleCopyNotes} disabled={!canCopy} title="Ctrl+C">⎘</button>
          <button className="builder-toolbar-btn" onClick={handlePasteNotes} disabled={!canPaste} title="Ctrl+V">⎙</button>
          <button className="builder-toolbar-btn" onClick={handleSelectAll} disabled={notes.length === 0} title="Ctrl+A">☐ All</button>
          {hasSelection && (
            <button className="builder-toolbar-btn builder-btn-danger-sm" onClick={handleDeleteSelected} title="Delete">🗑</button>
          )}
          {notes.length > 0 && (
            <button className="builder-toolbar-btn builder-btn-danger-sm" onClick={handleClearAll} title="Clear all notes">✕ Clear</button>
          )}
        </div>

        {/* Section 6: View */}
        <div className="builder-toolbar-section">
          <label className="builder-toolbar-label">
            Zoom
            <input
              type="range" className="builder-toolbar-range" min={MIN_ZOOM} max={MAX_ZOOM} value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
            />
          </label>
          <label className="builder-toolbar-label">
            Speed
            <input
              type="range" className="builder-toolbar-range" min={0.5} max={1.5} step={0.05} value={songMixRate}
              onChange={(e) => setSongMixRate(Number(e.target.value))}
            />
            <span>{songMixRate.toFixed(2)}x</span>
          </label>
        </div>

        {/* Section 7: File operations */}
        <div className="builder-toolbar-section builder-toolbar-right">
          {/* Auto-save indicator */}
          <span className="builder-autosave-indicator">
            {autoSaveStatus === 'saving' && '💾 Saving...'}
            {autoSaveStatus === 'saved' && '✅ Saved'}
          </span>

          <button className="builder-toolbar-btn builder-btn-save" onClick={handleSave}>💾 Save</button>
          <button className="builder-toolbar-btn builder-btn-finish" onClick={handleFinish}>✅ Finish</button>
          <button
            className="builder-toolbar-btn builder-btn-share"
            onClick={() => { const code = encodeShareCode({ songName, notes, duration }); setShareCode(code); }}
            disabled={notes.length === 0}
            title="Generate a share code"
          >
            🔗 Share
          </button>
          <button
            className="builder-toolbar-btn"
            onClick={() => setShowShortcuts(true)}
            title="Keyboard shortcuts (?)"
          >
            ⌨
          </button>
        </div>
      </div>

      {/* ── Tap mode banner ── */}
      {tapMode && (
        <div className="builder-tap-banner">
          <span className="builder-tap-banner-pulse" />
          <span>🎹 TAP MODE ACTIVE — Press <b>D F J K</b> to place notes in real-time while audio plays</span>
          <button onClick={() => setTapMode(false)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: 14 }}>✕</button>
        </div>
      )}

      {/* ── Speed Changes Panel ── */}
      <div style={{ display: 'flex', flexDirection: 'column', background: 'rgba(0,0,0,0.35)', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px' }}>
          <button
            className="builder-toolbar-btn"
            style={{ fontSize: 12, padding: '2px 8px' }}
            onClick={() => setShowSpeedPanel((s) => !s)}
          >
            🏎 Speed Changes ({speedMap.length}) {showSpeedPanel ? '▲' : '▼'}
          </button>
          <button
            className="builder-toolbar-btn"
            style={{ fontSize: 12, padding: '2px 8px', color: '#86efac' }}
            onClick={addSpeedPoint}
            title="Add a speed change point at the current playhead position"
          >
            ⊕ Add at {formatTime(playbackTime)}
          </button>
        </div>
        {showSpeedPanel && (
          <div style={{ padding: '4px 10px 8px', display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflowY: 'auto' }}>
            {speedMap.length === 0 ? (
              <span style={{ fontSize: 11, color: '#64748b', fontStyle: 'italic' }}>
                No speed changes yet. Press play and click "⊕ Add at …" to place a speed change at the current time.
              </span>
            ) : (
              speedMap.map((pt, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="number"
                    min={0}
                    max={duration}
                    step={0.01}
                    value={pt.time}
                    onChange={(e) => updateSpeedPoint(i, 'time', Math.max(0, Math.min(duration, Number(e.target.value))))}
                    style={{ width: 62, fontSize: 11, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 4, color: '#e2e8f0', padding: '2px 4px', textAlign: 'center' }}
                    title="Time (seconds)"
                  />
                  <span style={{ fontSize: 10, color: '#94a3b8', minWidth: 32 }}>{formatTime(pt.time)}</span>
                  <input
                    type="range"
                    min={0.25}
                    max={2.0}
                    step={0.05}
                    value={pt.multiplier}
                    onChange={(e) => updateSpeedPoint(i, 'multiplier', Number(e.target.value))}
                    style={{ flex: 1, accentColor: pt.multiplier > 1 ? '#f59e0b' : pt.multiplier < 1 ? '#60a5fa' : '#94a3b8' }}
                  />
                  <span style={{ fontSize: 12, minWidth: 40, color: pt.multiplier > 1 ? '#f59e0b' : pt.multiplier < 1.0 ? '#60a5fa' : '#94a3b8', fontWeight: 600 }}>
                    {pt.multiplier.toFixed(2)}x
                  </span>
                  <button
                    onClick={() => removeSpeedPoint(i)}
                    style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 14, padding: '0 2px', lineHeight: 1 }}
                    title="Remove this speed point"
                  >✕</button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* ── Minimap ── */}
      <div className="builder-minimap-container" title="Click to navigate">
        <canvas
          ref={minimapCanvasRef}
          className="builder-minimap-canvas"
          onClick={handleMinimapClick}
        />
        <div className="builder-minimap-stats">
          <span>{noteStats.total} notes</span>
          <span>{noteStats.nps.toFixed(1)} NPS</span>
          {noteStats.holds > 0 && <span>{noteStats.holds} holds</span>}
        </div>
      </div>

      {/* ── Waveform ── */}
      <div className="builder-waveform-container" onWheel={handleScroll}>
        <canvas ref={waveformCanvasRef} className="builder-waveform-canvas" onClick={handleWaveformClick} />
        <div className="builder-playhead" style={{ left: `${playbackTime * pxPerSec - scrollLeft}px` }} />
      </div>

      {/* ── Note timeline / lanes ── */}
      <div className="builder-lanes-wrapper" onWheel={handleScroll}>
        {/* Lane labels */}
        <div className="builder-lane-labels">
          {activeLaneLabels.map((label, i) => (
            <div key={i} className="builder-lane-label" style={{ borderLeftColor: activeLaneColors[i] }}>
              <span className="builder-lane-letter">{label}</span>
              {tapMode && <span className="builder-lane-tap-hint">tap</span>}
            </div>
          ))}
        </div>

        {/* MOBILE: lane page toggle */}
        {useCompactLanes && (
          <div className="flex items-center gap-1 px-1 py-0.5 text-xs" style={{ background: 'rgba(0,0,0,0.4)' }}>
            {COMPACT_LANE_PAGES.map((page, pageIdx) => (
              <button
                key={pageIdx}
                className={`px-2 py-1 rounded min-h-[44px] ${compactLanePage === pageIdx ? 'bg-sky-600 text-white' : 'bg-gray-700 text-gray-300'}`}
                onClick={() => setCompactLanePage(pageIdx)}
              >
                {page.map((l) => LANE_LABELS[l]).join(' / ')}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable timeline */}
        <div
          ref={timelineRef}
          className="builder-timeline"
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerLeave={handleTimelinePointerLeave}
          onContextMenu={handleTimelineContextMenu}
          onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
          style={{ touchAction: 'pan-x' }}
        >
          <div className="builder-timeline-inner" style={{ width: totalWidth }}>
            {/* Grid lines */}
            {renderGridLines(duration, bpm, SNAP_DIVISIONS[snapDivIdx], pxPerSec, scrollLeft, timelineRef.current?.clientWidth ?? 800)}

            {/* Lane backgrounds */}
            {Array.from({ length: activeLaneCount }).map((_, i) => (
              <div
                key={i}
                className="builder-lane-bg"
                {...(isMobile ? getTouchLaneHandlers(i) : {})}
                style={{
                  top: `${(i * (timelineRef.current?.clientHeight ?? 240)) / activeLaneCount}px`,
                  height: `${Math.max(MIN_TOUCH_TARGET_PX, (timelineRef.current?.clientHeight ?? 240) / activeLaneCount)}px`,
                  backgroundColor: i % 2 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.05)',
                }}
              />
            ))}

            {Array.from({ length: activeLaneCount - 1 }).map((_, i) => (
              <div
                key={`lane-divider-${i}`}
                className="builder-lane-divider"
                style={{ top: `${((i + 1) * (timelineRef.current?.clientHeight ?? 240)) / activeLaneCount}px` }}
              />
            ))}

            {/* Ghost note preview */}
            {ghostNote && !noteDrag && !holdDrag && (() => {
              const timelineHeight = timelineRef.current?.clientHeight ?? 240;
              const gx = ghostNote.time * pxPerSec;
              const gy = (ghostNote.lane * timelineHeight) / LANE_COUNT;
              const laneH = timelineHeight / LANE_COUNT;
              const viewStart = scrollLeft - 20;
              const viewEnd = scrollLeft + (timelineRef.current?.clientWidth ?? 800) + 20;
              if (gx < viewStart || gx > viewEnd) return null;
              return (
                <div
                  className="builder-ghost-note"
                  style={{
                    left: gx - 12,
                    top: gy + laneH * 0.12,
                    width: 24,
                    height: laneH * 0.76,
                    backgroundColor: LANE_COLORS[ghostNote.lane],
                  }}
                />
              );
            })()}

            {/* Notes */}
            {sortedNotes.map((note, idx) => {
              const x = note.time * pxPerSec;
              const timelineHeight = timelineRef.current?.clientHeight ?? 240;
              const y = (note.lane * timelineHeight) / LANE_COUNT;
              const laneH = timelineHeight / LANE_COUNT;
              const holdW = note.holdDuration ? note.holdDuration * pxPerSec : 0;
              const isSelected = idx === selectedNoteIdx || selectedNoteIndices.has(idx);

              const viewStart = scrollLeft - 20;
              const viewEnd = scrollLeft + (timelineRef.current?.clientWidth ?? 800) + 20;
              if (x + holdW < viewStart || x > viewEnd) return null;

              return (
                <div key={idx}>
                  {holdW > 0 && (
                    <div
                      className="builder-note-hold"
                      style={{
                        left: x, top: y + laneH * 0.3, width: holdW, height: laneH * 0.4,
                        backgroundColor: LANE_COLORS[note.lane] + '55',
                        borderColor: LANE_COLORS[note.lane],
                      }}
                    >
                      <div
                        className="builder-note-hold-handle"
                        onPointerDown={(e: React.PointerEvent) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedNoteIdx(idx);
                          setHoldDrag({
                            noteIndex: idx, startClientX: e.clientX,
                            initialHold: note.holdDuration ?? holdDuration,
                            pointerId: e.pointerId,
                          });
                        }}
                        title="Drag to stretch hold note"
                      />
                    </div>
                  )}
                  <div
                    className={`builder-note ${isSelected ? 'builder-note--selected' : ''}`}
                    style={{
                      left: x - 12, top: y + laneH * 0.12, width: 24, height: laneH * 0.76,
                      backgroundColor: LANE_COLORS[note.lane],
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.shiftKey) {
                        setSelectedNoteIndices((prev) => {
                          const next = new Set(prev);
                          if (next.has(idx)) next.delete(idx);
                          else next.add(idx);
                          return next;
                        });
                      } else {
                        setSelectedNoteIdx(idx);
                        setSelectedNoteIndices(new Set());
                      }
                    }}
                    onPointerDown={(e: React.PointerEvent) => {
                      e.preventDefault();
                      e.stopPropagation();
                      suppressPlacementClickRef.current = true;
                      setSelectedNoteIdx(idx);
                      setNoteDrag({
                        noteIndex: idx, startClientX: e.clientX, startClientY: e.clientY,
                        initialTime: note.time, initialLane: note.lane, pointerId: e.pointerId,
                      });
                    }}
                  />
                </div>
              );
            })}

            {/* Playhead */}
            <div className="builder-timeline-playhead" style={{ left: playbackTime * pxPerSec }} />
          </div>
        </div>
      </div>

      {/* ── Bottom info bar ── */}
      <div className="builder-info-bar">
        <div className="builder-info-stats">
          <span className="builder-stat">{noteStats.total} notes</span>
          <span className="builder-stat">{noteStats.nps.toFixed(1)} NPS</span>
          {noteStats.holds > 0 && <span className="builder-stat">{noteStats.holds} holds</span>}
          <span className="builder-stat">{formatTime(duration)}</span>
        </div>
        <div className="builder-info-hints">
          <span>Click: place</span>
          <span>Right-click: delete</span>
          <span>Drag: move</span>
          <span>Shift+click: multi-select</span>
          <span>Space: play/pause</span>
          <span>D/F/J/K: tap place</span>
          <span title="Press ? for all shortcuts">⌨ ? for shortcuts</span>
        </div>
        {hasSelection && (
          <div className="builder-info-selection">
            <span className="text-sky-400">
              {selectedNoteIndices.size > 0
                ? `${selectedNoteIndices.size} notes selected`
                : selectedNoteIdx !== null && notes[selectedNoteIdx]
                ? `Lane ${notes[selectedNoteIdx].lane + 1} @ ${notes[selectedNoteIdx].time.toFixed(3)}s${notes[selectedNoteIdx].holdDuration ? ` (hold ${notes[selectedNoteIdx].holdDuration?.toFixed(2)}s)` : ''}`
                : ''}
            </span>
            <button className="builder-btn-sm builder-btn-danger ml-2" onClick={handleDeleteSelected}>Delete</button>
          </div>
        )}
      </div>

      {/* ── Share code modal ── */}
      {shareCode && (
        <div
          className="builder-modal-backdrop"
          onClick={() => setShareCode(null)}
        >
          <div className="builder-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ color: '#e2e8f0', margin: '0 0 8px', fontSize: 18 }}>📋 Share Code</h3>
            <p style={{ color: '#94a3b8', fontSize: 13, margin: '0 0 12px' }}>
              Send this code to a friend. They&apos;ll paste it in the Map Builder &quot;Import&quot; section
              and upload the same audio file.
            </p>
            <textarea
              readOnly value={shareCode}
              style={{
                width: '100%', minHeight: 80, background: '#0f172a', color: '#38bdf8',
                border: '1px solid #334155', borderRadius: 6, padding: '8px 10px',
                fontSize: 11, fontFamily: 'monospace', resize: 'vertical',
              }}
              onFocus={(e) => e.target.select()}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button
                className="builder-modal-btn builder-modal-btn--primary"
                onClick={() => {
                  navigator.clipboard.writeText(shareCode).then(() => {
                    alert('Share code copied to clipboard!');
                  }).catch(() => {});
                }}
              >
                📋 Copy Code
              </button>
              <button className="builder-modal-btn" onClick={() => setShareCode(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Keyboard shortcuts panel ── */}
      {showShortcuts && (
        <div
          className="builder-modal-backdrop"
          onClick={() => setShowShortcuts(false)}
        >
          <div className="builder-modal builder-shortcuts-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ color: '#e2e8f0', margin: '0 0 16px', fontSize: 20, fontWeight: 800 }}>⌨️ Keyboard Shortcuts</h3>
            <div className="builder-shortcuts-grid">
              <ShortcutRow keys="Space" desc="Play / Pause" />
              <ShortcutRow keys="R" desc="Toggle Tap Mode" />
              <ShortcutRow keys="D F J K" desc="Place note (in Tap mode)" />
              <ShortcutRow keys="H" desc="Toggle Hold Mode" />
              <ShortcutRow keys="M" desc="Toggle Metronome" />
              <ShortcutRow keys="T (hold)" desc="Toggle snap on/off" />
              <ShortcutRow keys="←  →" desc="Move playhead (beat)" />
              <ShortcutRow keys="Shift + ←  →" desc="Move playhead (1 sec)" />
              <ShortcutRow keys="Home / End" desc="Jump to start / end" />
              <ShortcutRow keys="+ / −" desc="Zoom in / out" />
              <ShortcutRow keys="Ctrl + Z" desc="Undo" />
              <ShortcutRow keys="Ctrl + Y" desc="Redo" />
              <ShortcutRow keys="Ctrl + C" desc="Copy selected notes" />
              <ShortcutRow keys="Ctrl + V" desc="Paste notes at playhead" />
              <ShortcutRow keys="Ctrl + A" desc="Select all notes" />
              <ShortcutRow keys="Shift + Click" desc="Multi-select notes" />
              <ShortcutRow keys="Delete" desc="Delete selected notes" />
              <ShortcutRow keys="Right-click" desc="Delete note at cursor" />
              <ShortcutRow keys="Ctrl + Scroll" desc="Zoom" />
              <ShortcutRow keys="Scroll" desc="Pan timeline" />
              <ShortcutRow keys="Esc" desc="Deselect / Close" />
              <ShortcutRow keys="?" desc="Toggle this panel" />
            </div>
            <button
              className="builder-modal-btn"
              onClick={() => setShowShortcuts(false)}
              style={{ marginTop: 16, width: '100%' }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

MapBuilder.displayName = 'MapBuilder';

/* ══════════════════════════════════════════════════════════════════════ */
/*  Helper components                                                    */
/* ══════════════════════════════════════════════════════════════════════ */

function ShortcutRow({ keys, desc }: { keys: string; desc: string }) {
  return (
    <div className="builder-shortcut-row">
      <span className="builder-shortcut-keys">
        {keys.split(/\s+/).map((k, i) => (
          k === '+' || k === '/' ? <span key={i} className="builder-shortcut-sep">{k}</span>
          : <kbd key={i} className="builder-kbd">{k}</kbd>
        ))}
      </span>
      <span className="builder-shortcut-desc">{desc}</span>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */
/*  Helper functions                                                     */
/* ══════════════════════════════════════════════════════════════════════ */

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 10);
  return `${m}:${s.toString().padStart(2, '0')}.${ms}`;
}

function renderGridLines(
  duration: number,
  bpm: number,
  snapDiv: number,
  pxPerSec: number,
  scrollLeft: number,
  viewWidth: number,
): React.ReactNode[] {
  const beatInterval = 60 / bpm;
  const interval = snapDiv === 0 ? beatInterval : 60 / bpm / snapDiv;
  const startTime = Math.max(0, Math.floor((scrollLeft / pxPerSec) / interval) * interval);
  const endTime = Math.min(duration, (scrollLeft + viewWidth) / pxPerSec + interval);

  const lines: React.ReactNode[] = [];
  let measureNum = 0;

  for (let t = startTime; t <= endTime; t += interval) {
    const x = t * pxPerSec;
    const isBeat = Math.abs(t % beatInterval) < 0.001 || Math.abs((t % beatInterval) - beatInterval) < 0.001;
    const isMeasure = Math.abs(t % (beatInterval * 4)) < 0.001 || Math.abs((t % (beatInterval * 4)) - (beatInterval * 4)) < 0.001;

    if (isMeasure) {
      measureNum = Math.round(t / (beatInterval * 4)) + 1;
    }

    lines.push(
      <div
        key={t.toFixed(4)}
        className={`builder-grid-line ${isMeasure ? 'builder-grid-line--measure' : isBeat ? 'builder-grid-line--beat' : ''}`}
        style={{
          left: x,
          opacity: isMeasure ? 0.6 : isBeat ? 0.3 : 0.12,
          backgroundColor: isMeasure ? '#e2e8f0' : isBeat ? '#94a3b8' : '#475569',
        }}
      />,
    );

    if (isMeasure) {
      lines.push(
        <span key={`label-${t.toFixed(4)}`} className="builder-grid-label" style={{ left: x + 3 }}>
          <span className="builder-grid-measure-num">M{measureNum}</span>
          <span className="builder-grid-time">{formatTime(t)}</span>
        </span>,
      );
    } else if (isBeat) {
      const beatInMeasure = Math.round((t % (beatInterval * 4)) / beatInterval) + 1;
      lines.push(
        <span key={`beat-${t.toFixed(4)}`} className="builder-grid-beat-label" style={{ left: x + 2 }}>
          {beatInMeasure}
        </span>,
      );
    }
  }

  return lines;
}
