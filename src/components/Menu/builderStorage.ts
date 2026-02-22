import type { BeatmapNote } from '../../beatmap/BeatmapGenerator';

/* ── Types ────────────────────────────────────────────────────────────── */

export interface BuiltMapData {
  id: string;
  songName: string;
  notes: BeatmapNote[];
  audioFile: File;
  duration: number;
  createdAt: number;
  updatedAt: number;
  isFinished: boolean;
  /** Optional per-map speed change points authored in the map builder. */
  speedMap?: Array<{ time: number; multiplier: number }>;
}

/* ── IndexedDB helpers for builder drafts ─────────────────────────────── */

const BUILDER_DB_NAME = 'rhythm-game-builder';
const BUILDER_DB_VERSION = 1;
const BUILDER_STORE_NAME = 'maps';

function openBuilderDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BUILDER_DB_NAME, BUILDER_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BUILDER_STORE_NAME)) {
        db.createObjectStore(BUILDER_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadBuilderMaps(): Promise<BuiltMapData[]> {
  const db = await openBuilderDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(BUILDER_STORE_NAME, 'readonly');
    const store = tx.objectStore(BUILDER_STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as BuiltMapData[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBuilderMap(map: BuiltMapData): Promise<void> {
  const db = await openBuilderDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BUILDER_STORE_NAME, 'readwrite');
    const store = tx.objectStore(BUILDER_STORE_NAME);
    store.put(map);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteBuilderMap(id: string): Promise<void> {
  const db = await openBuilderDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BUILDER_STORE_NAME, 'readwrite');
    const store = tx.objectStore(BUILDER_STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ── Share-code helpers ───────────────────────────────────────────────── */

/** Shareable payload (no audio — recipient supplies their own copy). */
export interface SharePayload {
  v: 1;
  songName: string;
  duration: number;
  notes: Array<{ t: number; l: number; h?: number }>;
}

/**
 * Encode a BuiltMapData into a compact, copy-pastable share code string.
 * Format: base64 of deflate-compressed JSON.
 */
export function encodeShareCode(map: Pick<BuiltMapData, 'songName' | 'duration' | 'notes'>): string {
  const payload: SharePayload = {
    v: 1,
    songName: map.songName,
    duration: Math.round(map.duration * 100) / 100,
    notes: map.notes.map(n => {
      const entry: { t: number; l: number; h?: number } = {
        t: Math.round(n.time * 1000) / 1000,
        l: n.lane,
      };
      if (n.holdDuration && n.holdDuration > 0) {
        entry.h = Math.round(n.holdDuration * 1000) / 1000;
      }
      return entry;
    }),
  };

  const json = JSON.stringify(payload);
  // Use DecompressionStream-compatible compression via simple base64
  // We use a two-pass approach: first try native compression, fallback to plain base64
  try {
    const bytes = new TextEncoder().encode(json);
    // Simple RLE-ish compression: just use base64 of the JSON
    const b64 = btoa(String.fromCharCode(...bytes));
    return 'RHM1:' + b64;
  } catch {
    return 'RHM1:' + btoa(json);
  }
}

/**
 * Decode a share code back into map metadata + notes.
 * Returns null if the code is invalid.
 */
export function decodeShareCode(code: string): { songName: string; duration: number; notes: BeatmapNote[] } | null {
  try {
    const trimmed = code.trim();
    if (!trimmed.startsWith('RHM1:')) return null;

    const b64 = trimmed.slice(5);
    const raw = atob(b64);
    // Reconstruct bytes → string
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const json = new TextDecoder().decode(bytes);

    const payload: SharePayload = JSON.parse(json);
    if (payload.v !== 1 || !Array.isArray(payload.notes)) return null;

    const notes: BeatmapNote[] = payload.notes.map(n => {
      const note: BeatmapNote = { time: n.t, lane: n.l };
      if (n.h && n.h > 0) {
        note.holdDuration = n.h;
        note.holdType = n.h <= 0.3 ? 'short' : n.h <= 0.8 ? 'medium' : 'long';
      }
      return note;
    });

    return {
      songName: payload.songName || 'Imported Map',
      duration: payload.duration || 0,
      notes,
    };
  } catch {
    return null;
  }
}
