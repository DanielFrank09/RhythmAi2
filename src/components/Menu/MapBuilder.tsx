import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { BeatmapNote } from '../../beatmap/BeatmapGenerator';
import { useIsMobile } from '../../hooks/useIsMobile'; // MOBILE: responsive lane layout
import { useTouchNoteInput } from '../../hooks/useTouchNoteInput'; // MOBILE: unified pointer-based note placement
import { type BuiltMapData, loadBuilderMaps, saveBuilderMap, deleteBuilderMap, encodeShareCode, decodeShareCode } from './builderStorage';

// Re-export shared types/helpers so existing consumers still work
export { type BuiltMapData, loadBuilderMaps, saveBuilderMap, deleteBuilderMap } from './builderStorage';

/* ── Constants ────────────────────────────────────────────────────────── */

const LANE_COUNT = 4;
const LANE_LABELS = ['D', 'F', 'J', 'K'];
const LANE_COLORS = ['#ef4444', '#22c55e', '#3b82f6', '#eab308'];

// MOBILE: compact 2-lane mapping for screens ≤ 390px
const COMPACT_LANE_COUNT = 2;
const COMPACT_LANE_LABELS = ['L', 'R'];
const COMPACT_LANE_COLORS = ['#ef4444', '#3b82f6'];
// Maps compact lane index → real 4-lane indices for each "page"
const COMPACT_LANE_PAGES: number[][] = [
  [0, 1], // page 0: original lanes D, F
  [2, 3], // page 1: original lanes J, K
];
const MIN_TOUCH_TARGET_PX = 48; // MOBILE: 48px meets WCAG 2.5.8 / Apple HIG 44pt minimum
const PIXELS_PER_SECOND = 120;
const SNAP_DIVISIONS = [0, 1, 2, 4, 8, 16]; // 0 === Off, then beat divisions
const MIN_ZOOM = 40;
const MAX_ZOOM = 400;

/* ── Props ────────────────────────────────────────────────────────────── */

interface MapBuilderProps {
  /** Called when the user finishes or saves and wants to close the builder. */
  onClose: () => void;
  /** Called when a finished map should be added to personal songs. */
  onFinish: (data: BuiltMapData) => void;
  /** Called when the user wants to test the current chart in actual gameplay. */
  onTest: (data: BuiltMapData) => void;
  /** Pre-load an existing draft for editing. */
  editingMap?: BuiltMapData | null;
}

/* ── Sub-component: Waveform ──────────────────────────────────────────── */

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

  // How many seconds are visible
  const visibleSeconds = w / pxPerSec;
  const startSec = scrollLeft / pxPerSec;
  const endSec = startSec + visibleSeconds;

  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(data.length, Math.ceil(endSec * sampleRate));
  const totalVisibleSamples = endSample - startSample;

  if (totalVisibleSamples <= 0) return;

  const samplesPerPixel = Math.max(1, Math.floor(totalVisibleSamples / w));

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, w, height);

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1;
  ctx.beginPath();

  const mid = height / 2;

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

/* ── Component ────────────────────────────────────────────────────────── */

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

  /* ── Notes ── */
  const [noteHistory, setNoteHistory] = useState<{ stack: BeatmapNote[][]; index: number }>(() => ({
    stack: [editingMap?.notes ?? []],
    index: 0,
  }));
  const [selectedNoteIdx, setSelectedNoteIdx] = useState<number | null>(null);

  /* ── Map id ── */
  const mapIdRef = useRef(
    editingMap?.id ?? `built-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
  );

  /* ── Editor viewport ── */
  const [scrollLeft, setScrollLeft] = useState(0);
  const [pxPerSec, setPxPerSec] = useState(PIXELS_PER_SECOND);
  const [snapDivIdx, setSnapDivIdx] = useState(0); // default Off for free-form tight note placement
  const [snapHeld, setSnapHeld] = useState(false); // transient hold-T override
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

  // MOBILE: 2-lane compact mode for narrow screens (≤ 390px)
  const isMobile = useIsMobile();
  const [compactLanePage, setCompactLanePage] = useState(0);
  const useCompactLanes = isMobile && typeof window !== 'undefined' && window.innerWidth <= 390;
  const activeLaneCount = useCompactLanes ? COMPACT_LANE_COUNT : LANE_COUNT;
  const activeLaneLabels = useCompactLanes ? COMPACT_LANE_LABELS : LANE_LABELS;
  const activeLaneColors = useCompactLanes
    ? COMPACT_LANE_COLORS
    : LANE_COLORS;
  // Map visible lane index → real lane index
  const visibleToRealLane = useCallback(
    (visibleLane: number) =>
      useCompactLanes ? COMPACT_LANE_PAGES[compactLanePage][visibleLane] : visibleLane,
    [useCompactLanes, compactLanePage],
  );

  const timelineRef = useRef<HTMLDivElement>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const notesRef = useRef<BeatmapNote[]>([]);
  const playbackRateRef = useRef(1);
  const suppressPlacementClickRef = useRef(false);

  /* ── Derived ── */
  const notes = useMemo(() => noteHistory.stack[noteHistory.index] ?? [], [noteHistory]);
  const canUndo = noteHistory.index > 0;
  const canRedo = noteHistory.index < noteHistory.stack.length - 1;
  const canCopy = selectedNoteIdx !== null && selectedNoteIdx >= 0 && selectedNoteIdx < notes.length;
  const canPaste = copiedNotes.length > 0;
  const totalWidth = useMemo(() => duration * pxPerSec, [duration, pxPerSec]);
  // Remember last non-zero snap selection so holding T can enable it when Snap is currently Off
  useEffect(() => {
    if (SNAP_DIVISIONS[snapDivIdx] !== 0) prevNonZeroSnapRef.current = snapDivIdx;
  }, [snapDivIdx]);

  // effective snap index respects transient hold state: holding 'T' toggles snap on/off
  const effectiveSnapDivIdx = useMemo(() => {
    if (!snapHeld) return snapDivIdx;
    // when held, invert on/off: if currently off (0) use previous non-zero, else force Off
    if (SNAP_DIVISIONS[snapDivIdx] === 0) return prevNonZeroSnapRef.current ?? 3;
    return 0;
  }, [snapDivIdx, snapHeld]);

  const snapInterval = useMemo(() => {
    const div = SNAP_DIVISIONS[effectiveSnapDivIdx];
    if (!div) return 0; // 0 means snapping is off
    return 60 / bpm / div;
  }, [bpm, effectiveSnapDivIdx]);

  const snapTime = useCallback(
    (t: number) => {
      if (!snapInterval) return t; // no snapping
      return Math.round(t / snapInterval) * snapInterval;
    },
    [snapInterval]
  );

  const getHoldType = useCallback((len: number): 'short' | 'medium' | 'long' => {
    if (len <= 0.3) return 'short';
    if (len <= 0.8) return 'medium';
    return 'long';
  }, []);

  const replaceAllNotes = useCallback((nextNotes: BeatmapNote[]) => {
    setNoteHistory({ stack: [[...nextNotes].sort((a, b) => a.time - b.time)], index: 0 });
    setSelectedNoteIdx(null);
  }, []);

  const pushHistorySnapshot = useCallback((nextNotes: BeatmapNote[], preserveOrder = false) => {
    const normalized = preserveOrder ? [...nextNotes] : [...nextNotes].sort((a, b) => a.time - b.time);
    setNoteHistory((prev) => {
      const current = prev.stack[prev.index] ?? [];
      if (JSON.stringify(current) === JSON.stringify(normalized)) {
        return prev;
      }
      const truncated = prev.stack.slice(0, prev.index + 1);
      const nextStack = [...truncated, normalized];
      return { stack: nextStack, index: nextStack.length - 1 };
    });
  }, []);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const handleCopyNotes = useCallback(() => {
    if (!canCopy || selectedNoteIdx === null) return;
    const selected = notes[selectedNoteIdx];
    if (!selected) return;
    setCopiedNotes([{ ...selected }]);
  }, [canCopy, notes, selectedNoteIdx]);

  const handlePasteNotes = useCallback(() => {
    if (!copiedNotes.length) return;
    const minTime = Math.min(...copiedNotes.map((n) => n.time));
    const targetTime = snapTime(playbackTime);
    const pasted = copiedNotes.map((n) => {
      const shifted = targetTime + (n.time - minTime);
      const time = Math.max(0, Math.min(duration, snapTime(shifted)));
      return {
        ...n,
        time,
      };
    });
    pushHistorySnapshot([...notes, ...pasted]);
    setSelectedNoteIdx(null);
  }, [copiedNotes, snapTime, playbackTime, duration, pushHistorySnapshot, notes]);

  const handleUndo = useCallback(() => {
    setNoteHistory((prev) => (prev.index > 0 ? { ...prev, index: prev.index - 1 } : prev));
    setSelectedNoteIdx(null);
  }, []);

  const handleRedo = useCallback(() => {
    setNoteHistory((prev) => (
      prev.index < prev.stack.length - 1 ? { ...prev, index: prev.index + 1 } : prev
    ));
    setSelectedNoteIdx(null);
  }, []);

  useEffect(() => {
    if (selectedNoteIdx !== null && selectedNoteIdx >= notes.length) {
      setSelectedNoteIdx(null);
    }
  }, [notes.length, selectedNoteIdx]);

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

        if (cancelled) {
          ctx.close();
          return;
        }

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

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioFile]);

  /* ── Draw waveform on scroll/zoom/buffer change ── */
  useEffect(() => {
    if (!waveformCanvasRef.current || !audioBuffer) return;
    drawWaveform(waveformCanvasRef.current, audioBuffer, scrollLeft, pxPerSec, 80);
  }, [audioBuffer, scrollLeft, pxPerSec]);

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
      src.start(0, offset);

      setIsPlaying(true);
      rafIdRef.current = requestAnimationFrame(tickPlayback);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [audioBuffer, playbackTime, tickPlayback, songMixRate]
  );

  const stopPlayback = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    try {
      sourceNodeRef.current?.stop();
    } catch {
      /* already stopped */
    }
    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      /* */
    }
    try {
      gainNodeRef.current?.disconnect();
    } catch {
      /* */
    }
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
    [stopPlayback]
  );

  /* ── Keyboard shortcuts (Space = play/pause, Delete = remove note) ── */
  useEffect(() => {
    if (phase !== 'editor') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) stopPlayback();
        else startPlayback();
      }
      if (e.code === 'Delete' || e.code === 'Backspace') {
        if (selectedNoteIdx !== null) {
          pushHistorySnapshot(notes.filter((_, i) => i !== selectedNoteIdx));
          setSelectedNoteIdx(null);
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      }

      if (
        (e.ctrlKey || e.metaKey) &&
        (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))
      ) {
        e.preventDefault();
        handleRedo();
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
        e.preventDefault();
        handleCopyNotes();
      }

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
        e.preventDefault();
        handlePasteNotes();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyT') setSnapHeld(false);
    };

    const onDown = (e: KeyboardEvent) => {
      // reuse existing key handling
      handleKeyDown(e);
      if (e.code === 'KeyT' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        setSnapHeld(true);
      }
    };

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    phase,
    isPlaying,
    startPlayback,
    stopPlayback,
    selectedNoteIdx,
    notes,
    pushHistorySnapshot,
    handleUndo,
    handleRedo,
    handleCopyNotes,
    handlePasteNotes,
  ]);

  // MOBILE: PointerEvent for hold-drag (works for both mouse and touch)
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
          ? {
            ...note,
            holdDuration: nextHold,
            holdType: getHoldType(nextHold),
          }
          : note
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

  // MOBILE: PointerEvent for note-drag (works for both mouse and touch)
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
      const nextTime = Math.max(
        0,
        Math.min(duration, snapTime(noteDrag.initialTime + deltaX / pxPerSec))
      );

      if (target.lane === nextLane && Math.abs(target.time - nextTime) < 0.0001) return;

      const nextNotes = current.map((note, index) =>
        index === noteDrag.noteIndex
          ? {
            ...note,
            lane: nextLane,
            time: nextTime,
          }
          : note
      );

      pushHistorySnapshot(nextNotes, true);
      setSelectedNoteIdx(noteDrag.noteIndex);
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== noteDrag.pointerId) return;
      setNoteDrag(null);
      setTimeout(() => {
        suppressPlacementClickRef.current = false;
      }, 0);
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

  /* ── Pointer-down on timeline to place note (unified mouse + touch) ── */
  // MOBILE: PointerEvent replaces MouseEvent so touch works identically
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
      // MOBILE: map visible lane → real lane when in compact 2-lane mode
      const visibleLane = Math.min(activeLaneCount - 1, Math.max(0, Math.floor(y / laneHeight)));
      const lane = visibleToRealLane(visibleLane);
      const rawTime = x / pxPerSec;
      const time = snapTime(rawTime);

      if (time < 0 || time > duration) return;

      // Check if there's an existing note near this position (select it instead)
      const clickRadius = 5 / pxPerSec; // px tolerance in time (tighter for precision)
      const existingIdx = notes.findIndex(
        (n) => n.lane === lane && Math.abs(n.time - time) < clickRadius
      );

      if (existingIdx >= 0) {
        setSelectedNoteIdx(existingIdx);
        return;
      }

      const newNote: BeatmapNote = { time, lane };
      if (holdMode) {
        newNote.holdDuration = holdDuration;
        newNote.holdType = getHoldType(holdDuration);
      }

      pushHistorySnapshot([...notes, newNote]);
      setSelectedNoteIdx(null);
    },
    [
      scrollLeft,
      pxPerSec,
      snapTime,
      duration,
      notes,
      holdMode,
      holdDuration,
      getHoldType,
      pushHistorySnapshot,
      activeLaneCount,
      visibleToRealLane,
    ]
  );

  // MOBILE: useTouchNoteInput hook for tap-based note placement on individual lane divs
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

  const { getPointerHandlers: getTouchLaneHandlers } = useTouchNoteInput({
    onNotePlaced: handleTouchNotePlaced,
    getCurrentTime,
  });

  const handleTest = useCallback(() => {
    if (!audioFile) return;
    const mapData: BuiltMapData = {
      id: mapIdRef.current,
      songName,
      notes: [...notes].sort((a, b) => a.time - b.time),
      audioFile,
      duration,
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: editingMap?.isFinished ?? false,
    };
    if (isPlaying) stopPlayback();
    // Persist the current map to the builder DB before testing so progress isn't lost.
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

  /* ── Right-click to delete note ── */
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
      const idx = notes.findIndex(
        (n) => n.lane === lane && Math.abs(n.time - rawTime) < clickRadius
      );

      if (idx >= 0) {
        pushHistorySnapshot(notes.filter((_, i) => i !== idx));
        if (selectedNoteIdx === idx) setSelectedNoteIdx(null);
      }
    },
    [scrollLeft, pxPerSec, notes, selectedNoteIdx, pushHistorySnapshot]
  );

  /* ── Click on timeline to seek ── */
  const handleWaveformClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left + scrollLeft;
      const t = Math.max(0, Math.min(duration, x / pxPerSec));
      setPlaybackTime(t);
      if (isPlaying) {
        startPlayback(t);
      }
    },
    [scrollLeft, pxPerSec, duration, isPlaying, startPlayback]
  );

  /* ── Scroll handler ── */
  const handleScroll = useCallback(
    (e: React.WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        // Zoom
        e.preventDefault();
        setPxPerSec((p) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p - e.deltaY * 0.5)));
      } else {
        // Horizontal scroll
        setScrollLeft((s) => Math.max(0, Math.min(totalWidth - 200, s + e.deltaY + e.deltaX)));
      }
    },
    [totalWidth]
  );

  /* ── Save draft ── */
  const handleSave = useCallback(async () => {
    if (!audioFile) return;
    const mapData: BuiltMapData = {
      id: mapIdRef.current,
      songName,
      notes,
      audioFile,
      duration,
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: false,
    };
    await saveBuilderMap(mapData);
    const code = encodeShareCode(mapData);
    setShareCode(code);
    alert('Draft saved!');
  }, [audioFile, songName, notes, duration, editingMap]);

  /* ── Finish map ── */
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
      createdAt: editingMap?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      isFinished: true,
    };
    await saveBuilderMap(mapData);
    const code = encodeShareCode(mapData);
    setShareCode(code);
    onFinish(mapData);
  }, [audioFile, songName, notes, duration, editingMap, onFinish]);

  /* ── Load a draft into the editor ── */
  const handleLoadDraft = useCallback((draft: BuiltMapData) => {
    mapIdRef.current = draft.id;
    setAudioFile(draft.audioFile);
    setSongName(draft.songName);
    replaceAllNotes(draft.notes);
    setDuration(draft.duration);
    setPhase('editor');
  }, [replaceAllNotes]);

  /* ── Delete a draft ── */
  const handleDeleteDraft = useCallback(async (id: string) => {
    await deleteBuilderMap(id);
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  }, []);

  /* ── Upload handler ── */
  const handleFileSelect = useCallback((e: ChangeEvent<HTMLInputElement>) => {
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
  }, [replaceAllNotes]);

  /* ── Sorted notes for render ── */
  const sortedNotes = useMemo(() => [...notes].sort((a, b) => a.time - b.time), [notes]);

  /* ═══════ RENDER ═══════ */

  /* ── Upload phase ── */
  if (phase === 'upload') {
    return (
      <div className="builder-overlay">
        <div className="builder-upload-panel">
          <button className="builder-close-btn" onClick={onClose}>✕</button>
          <h2 className="builder-title">Map Builder</h2>
          <p className="builder-subtitle">Create your own beatmap — no AI needed</p>

          <div className="builder-upload-area">
            <label className="builder-upload-label">
              <span className="builder-upload-icon">🎵</span>
              <span>Upload an MP3 / audio file</span>
              <input
                type="file"
                accept="audio/*"
                onChange={handleFileSelect}
                className="hidden"
              />
            </label>
          </div>

          <div className="builder-divider" />

          {/* ── Import from share code ── */}
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p style={{ color: '#9fb0c8', fontSize: 13, margin: 0 }}>
              Have a share code from a friend? Paste it below, then upload the matching audio file.
            </p>
            <textarea
              value={importCode}
              onChange={(e) => { setImportCode(e.target.value); setImportError(null); }}
              placeholder="Paste share code here (starts with RHM1:)..."
              style={{
                width: '100%',
                minHeight: 56,
                background: '#1e293b',
                color: '#e2e8f0',
                border: '1px solid #334155',
                borderRadius: 6,
                padding: '8px 10px',
                fontSize: 12,
                fontFamily: 'monospace',
                resize: 'vertical',
              }}
            />
            {importError && (
              <p style={{ color: '#ef4444', fontSize: 12, margin: 0 }}>{importError}</p>
            )}
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 16px',
                background: importCode.trim() ? '#7c3aed' : '#334155',
                color: importCode.trim() ? '#fff' : '#94a3b8',
                borderRadius: 8,
                cursor: importCode.trim() ? 'pointer' : 'not-allowed',
                fontSize: 14,
                fontWeight: 600,
                transition: 'background 0.15s',
              }}
            >
              🎵 Upload Audio & Import Map
              <input
                type="file"
                accept="audio/*"
                className="hidden"
                disabled={!importCode.trim()}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (!file.type.startsWith('audio/')) {
                    setImportError('Please select an audio file (MP3, WAV, etc.)');
                    return;
                  }
                  const decoded = decodeShareCode(importCode);
                  if (!decoded) {
                    setImportError('Invalid share code. Make sure you copied the full code starting with RHM1:');
                    return;
                  }
                  // Create a new map from the decoded data + uploaded audio
                  const newId = `built-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
                  mapIdRef.current = newId;
                  setAudioFile(file);
                  setSongName(decoded.songName);
                  replaceAllNotes(decoded.notes);
                  setDuration(decoded.duration);
                  setImportCode('');
                  setImportError(null);
                  // Phase will switch to 'editor' when audioFile triggers decode
                }}
              />
            </label>
          </div>

          <div className="builder-divider" />

          <button
            className="builder-drafts-btn"
            onClick={() => {
              loadBuilderMaps().then(setDrafts).catch(console.error);
              setPhase('drafts');
            }}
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

          {drafts.length === 0 && (
            <p className="text-gray-400 text-sm mt-4">No saved drafts yet.</p>
          )}

          <div className="builder-drafts-list">
            {drafts.map((d) => (
              <div key={d.id} className="builder-draft-card">
                <div className="builder-draft-info">
                  <span className="builder-draft-name">{d.songName}</span>
                  <span className="builder-draft-meta">
                    {d.notes.length} notes · {d.isFinished ? 'Finished' : 'Draft'} ·{' '}
                    {new Date(d.updatedAt).toLocaleDateString()}
                  </span>
                </div>
                <div className="builder-draft-actions">
                  <button className="builder-btn-sm builder-btn-primary" onClick={() => handleLoadDraft(d)}>
                    Edit
                  </button>
                  <button
                    className="builder-btn-sm builder-btn-danger"
                    onClick={() => handleDeleteDraft(d.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* ── Editor phase ── */
  return (
    <div className="builder-editor">
      {/* ── Top toolbar ── */}
      <div className="builder-toolbar">
        <button className="builder-toolbar-btn" onClick={onClose} title="Back to menu">
          ← Menu
        </button>

        <input
          className="builder-song-name-input"
          type="text"
          value={songName}
          onChange={(e) => setSongName(e.target.value)}
          placeholder="Song name..."
        />

        <div className="builder-toolbar-group">
          <label className="builder-toolbar-label">
            BPM
            <input
              type="number"
              className="builder-toolbar-input"
              value={bpm}
              min={30}
              max={300}
              onChange={(e) => setBpm(Math.max(30, Math.min(300, Number(e.target.value) || 120)))}
            />
          </label>
          <span className="builder-snap-hint" style={{ marginLeft: 8, color: '#9fb0c8', fontSize: 12 }}>
            {SNAP_DIVISIONS[snapDivIdx] === 0 ? 'Hold T to snap' : 'Hold T to disable snap'}
          </span>

          

          <label className="builder-toolbar-label">
            Zoom
            <input
              type="range"
              className="builder-toolbar-range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
            />
          </label>

          <label className="builder-toolbar-label">
            Song Mix
            <input
              type="range"
              className="builder-toolbar-range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={songMixRate}
              onChange={(e) => setSongMixRate(Number(e.target.value))}
            />
            <span>{songMixRate.toFixed(2)}x</span>
          </label>
        </div>

        <div className="builder-toolbar-group">
          <button
            className="builder-toolbar-btn"
            onClick={handleUndo}
            disabled={!canUndo}
            title="Undo (Ctrl/Cmd+Z)"
          >
            ↶ Undo
          </button>
          <button
            className="builder-toolbar-btn"
            onClick={handleRedo}
            disabled={!canRedo}
            title="Redo (Ctrl/Cmd+Y)"
          >
            ↷ Redo
          </button>
          <button
            className="builder-toolbar-btn"
            onClick={handleCopyNotes}
            disabled={!canCopy}
            title="Copy selected note (Ctrl/Cmd+C)"
          >
            ⎘ Copy
          </button>
          <button
            className="builder-toolbar-btn"
            onClick={handlePasteNotes}
            disabled={!canPaste}
            title="Paste notes at current time (Ctrl/Cmd+V)"
          >
            ⎙ Paste
          </button>
          <label className="builder-toolbar-label">
            Snap
            <select
              className="builder-toolbar-select"
              value={snapDivIdx}
              onChange={(e) => setSnapDivIdx(Number(e.target.value))}
            >
              {SNAP_DIVISIONS.map((div, i) => (
                <option key={div} value={i}>
                  {div === 0 ? 'Off' : `1/${div}`}
                </option>
              ))}
            </select>
          </label>
          <button
            className={`builder-toolbar-btn ${holdMode ? 'builder-toolbar-btn--active' : ''}`}
            onClick={() => setHoldMode(!holdMode)}
            title="Toggle hold-note mode"
          >
            {holdMode ? '🔗 Hold ON' : '🔗 Hold'}
          </button>
          {holdMode && (
            <label className="builder-toolbar-label">
              Length
              <input
                type="number"
                className="builder-toolbar-input"
                value={holdDuration}
                step={0.1}
                min={0.1}
                max={5}
                onChange={(e) => setHoldDuration(Math.max(0.1, Number(e.target.value) || 0.5))}
              />
              s
            </label>
          )}
        </div>

        <div className="builder-toolbar-group">
          <button
            className="builder-toolbar-btn"
            onClick={() => {
              if (isPlaying) {
                stopPlayback();
              }
              else startPlayback();
            }}
          >
            {isPlaying ? '⏸ Pause' : '▶ Play'}
          </button>

          <button
            className="builder-toolbar-btn"
            onClick={handleTest}
            disabled={notes.length === 0}
            title="Run full chart test from start"
          >
            🧪 Test
          </button>

          <span className="builder-time-display">
            {formatTime(playbackTime)} / {formatTime(duration)}
          </span>
        </div>

        <div className="builder-toolbar-group builder-toolbar-right">
          <button className="builder-toolbar-btn builder-btn-save" onClick={handleSave}>
            💾 Save
          </button>
          <button className="builder-toolbar-btn builder-btn-finish" onClick={handleFinish}>
            ✅ Finish
          </button>
          <button
            className="builder-toolbar-btn"
            onClick={() => {
              const code = encodeShareCode({ songName, notes, duration });
              setShareCode(code);
            }}
            disabled={notes.length === 0}
            title="Generate a share code for this map"
            style={{ background: '#7c3aed' }}
          >
            🔗 Share
          </button>
        </div>
      </div>

      {/* ── Share code modal ── */}
      {shareCode && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)',
        }}
          onClick={() => setShareCode(null)}
        >
          <div style={{
            background: '#1e293b', borderRadius: 12, padding: '24px 28px',
            maxWidth: 520, width: '90%', boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
          }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ color: '#e2e8f0', margin: '0 0 8px', fontSize: 18 }}>📋 Share Code</h3>
            <p style={{ color: '#94a3b8', fontSize: 13, margin: '0 0 12px' }}>
              Send this code to a friend. They&apos;ll paste it in the Map Builder &quot;Import&quot; section
              and upload the same audio file to play your map!
            </p>
            <textarea
              readOnly
              value={shareCode}
              style={{
                width: '100%', minHeight: 80, background: '#0f172a', color: '#38bdf8',
                border: '1px solid #334155', borderRadius: 6, padding: '8px 10px',
                fontSize: 11, fontFamily: 'monospace', resize: 'vertical',
              }}
              onFocus={(e) => e.target.select()}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button
                style={{
                  padding: '8px 20px', background: '#3b82f6', color: '#fff', border: 'none',
                  borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 14,
                }}
                onClick={() => {
                  navigator.clipboard.writeText(shareCode).then(() => {
                    alert('Share code copied to clipboard!');
                  }).catch(() => {
                    // Fallback: select the textarea
                  });
                }}
              >
                📋 Copy Code
              </button>
              <button
                style={{
                  padding: '8px 20px', background: '#334155', color: '#e2e8f0', border: 'none',
                  borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 14,
                }}
                onClick={() => setShareCode(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Waveform ── */}
      <div className="builder-waveform-container" onWheel={handleScroll}>
        <canvas
          ref={waveformCanvasRef}
          className="builder-waveform-canvas"
          onClick={handleWaveformClick}
        />
        {/* Playhead */}
        <div
          className="builder-playhead"
          style={{ left: `${playbackTime * pxPerSec - scrollLeft}px` }}
        />
      </div>

      {/* ── Note timeline / lanes ── */}
      <div className="builder-lanes-wrapper" onWheel={handleScroll}>
        {/* Lane labels — MOBILE: compact 2-lane mode with page toggle */}
        <div className="builder-lane-labels">
          {activeLaneLabels.map((label, i) => (
            <div key={i} className="builder-lane-label" style={{ borderLeftColor: activeLaneColors[i] }}>
              {label}
            </div>
          ))}
        </div>
        {/* MOBILE: lane page toggle for compact 2-lane mode */}
        {useCompactLanes && (
          <div className="flex items-center gap-1 px-1 py-0.5 text-xs" style={{ background: 'rgba(0,0,0,0.4)' }}>
            {COMPACT_LANE_PAGES.map((page, pageIdx) => (
              <button
                key={pageIdx}
                className={`px-2 py-1 rounded min-h-[44px] ${
                  compactLanePage === pageIdx
                    ? 'bg-sky-600 text-white'
                    : 'bg-gray-700 text-gray-300'
                }`}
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
          onContextMenu={handleTimelineContextMenu}
          style={{ touchAction: 'pan-x' }} // MOBILE: allow horizontal scroll but capture taps
        >
          <div className="builder-timeline-inner" style={{ width: totalWidth }}>
            {/* Grid lines */}
            {renderGridLines(duration, bpm, SNAP_DIVISIONS[snapDivIdx], pxPerSec, scrollLeft, timelineRef.current?.clientWidth ?? 800)}

            {/* Lane backgrounds — MOBILE: uses activeLaneCount for compact 2-lane mode */}
            {Array.from({ length: activeLaneCount }).map((_, i) => (
              <div
                key={i}
                className="builder-lane-bg"
                {...(isMobile ? getTouchLaneHandlers(i) : {})} // MOBILE: tap-to-place via useTouchNoteInput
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

            {/* Notes */}
            {sortedNotes.map((note, idx) => {
              const x = note.time * pxPerSec;
              const timelineHeight = timelineRef.current?.clientHeight ?? 240;
              const y = (note.lane * timelineHeight) / LANE_COUNT;
              const laneH = timelineHeight / LANE_COUNT;
              const holdW = note.holdDuration ? note.holdDuration * pxPerSec : 0;
              const isSelected = idx === selectedNoteIdx;

              // Only render if visible
              const viewStart = scrollLeft - 20;
              const viewEnd = scrollLeft + (timelineRef.current?.clientWidth ?? 800) + 20;
              if (x + holdW < viewStart || x > viewEnd) return null;

              return (
                <div key={idx}>
                  {/* Hold tail */}
                  {holdW > 0 && (
                    <div
                      className="builder-note-hold"
                      style={{
                        left: x,
                        top: y + laneH * 0.3,
                        width: holdW,
                        height: laneH * 0.4,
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
                            noteIndex: idx,
                            startClientX: e.clientX,
                            initialHold: note.holdDuration ?? holdDuration,
                            pointerId: e.pointerId, // MOBILE: track pointer for multi-touch safety
                          });
                        }}
                        title="Drag to stretch hold note"
                      />
                    </div>
                  )}
                  {/* Note head */}
                  <div
                    className={`builder-note ${isSelected ? 'builder-note--selected' : ''}`}
                    style={{
                      left: x - 12,
                      top: y + laneH * 0.12,
                      width: 24,
                      height: laneH * 0.76,
                      backgroundColor: LANE_COLORS[note.lane],
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNoteIdx(idx);
                    }}
                    onPointerDown={(e: React.PointerEvent) => {
                      e.preventDefault();
                      e.stopPropagation();
                      suppressPlacementClickRef.current = true;
                      setSelectedNoteIdx(idx);
                      setNoteDrag({
                        noteIndex: idx,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        initialTime: note.time,
                        initialLane: note.lane,
                        pointerId: e.pointerId, // MOBILE: track pointer for multi-touch safety
                      });
                    }}
                  />
                </div>
              );
            })}

            {/* Playhead */}
            <div
              className="builder-timeline-playhead"
              style={{ left: playbackTime * pxPerSec }}
            />
          </div>
        </div>
      </div>

      {/* ── Bottom info bar ── */}
      <div className="builder-info-bar">
        <span>{notes.length} notes placed</span>
        <span>·</span>
        <span>Left-click: place note</span>
        <span>·</span>
        <span>Right-click: remove note</span>
        <span>·</span>
        <span>Drag note: move time/lane</span>
        <span>·</span>
        <span>Drag hold handle: stretch hold</span>
        <span>·</span>
        <span>Space: play/pause</span>
        <span>·</span>
        <span>Ctrl/Cmd+Z: undo</span>
        <span>·</span>
        <span>Ctrl/Cmd+Y: redo</span>
        <span>·</span>
        <span>Ctrl/Cmd+C / Ctrl/Cmd+V: copy/paste</span>
        <span>·</span>
        <span>Ctrl+Scroll: zoom</span>
        <span>·</span>
        <span>Scroll: pan</span>
        {selectedNoteIdx !== null && (
          <>
            <span>·</span>
            <span className="text-sky-400">
              Selected: Lane {notes[selectedNoteIdx]?.lane + 1} @ {notes[selectedNoteIdx]?.time.toFixed(3)}s
              {notes[selectedNoteIdx]?.holdDuration ? ` (hold ${notes[selectedNoteIdx]?.holdDuration?.toFixed(2)}s)` : ''}
            </span>
            <button
              className="builder-btn-sm builder-btn-danger ml-2"
              onClick={() => {
                pushHistorySnapshot(notes.filter((_, i) => i !== selectedNoteIdx));
                setSelectedNoteIdx(null);
              }}
            >
              Delete
            </button>
          </>
        )}
      </div>

    </div>
  );
});

MapBuilder.displayName = 'MapBuilder';

/* ── Helpers ──────────────────────────────────────────────────────────── */

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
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

  for (let t = startTime; t <= endTime; t += interval) {
    const x = t * pxPerSec;
    const isBeat = Math.abs(t % beatInterval) < 0.001 || Math.abs((t % beatInterval) - beatInterval) < 0.001;
    const isMeasure = Math.abs(t % (beatInterval * 4)) < 0.001 || Math.abs((t % (beatInterval * 4)) - (beatInterval * 4)) < 0.001;

    lines.push(
      <div
        key={t.toFixed(4)}
        className="builder-grid-line"
        style={{
          left: x,
          opacity: isMeasure ? 0.5 : isBeat ? 0.3 : 0.12,
          backgroundColor: isMeasure ? '#fff' : isBeat ? '#94a3b8' : '#475569',
        }}
      />
    );

    if (isMeasure) {
      lines.push(
        <span
          key={`label-${t.toFixed(4)}`}
          className="builder-grid-label"
          style={{ left: x + 2 }}
        >
          {formatTime(t)}
        </span>
      );
    }
  }

  return lines;
}
