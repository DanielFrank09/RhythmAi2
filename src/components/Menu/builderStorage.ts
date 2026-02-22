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
 * Encode a BuiltMapData into a compact binary share code.
 * Format v2: binary-packed notes (4 bytes time, 1 byte flags, 2 bytes optional hold)
 * instead of JSON, yielding ~4-5x smaller codes than v1.
 *
 * Layout:
 *   [1]  version = 2
 *   [1]  songName byte length (max 255)
 *   [n]  songName UTF-8
 *   [4]  duration (float32 LE)
 *   [4]  note count (uint32 LE)
 *   per note:
 *     [4]  time ms (uint32 LE)
 *     [1]  lane (low 4 bits) | hasHold flag (bit 4)
 *     [2?] hold duration ms (uint16 LE, only present if hasHold)
 *   [2]  speedMap point count (uint16 LE)
 *   per speed point:
 *     [4]  time ms (uint32 LE)
 *     [2]  multiplier * 1000 (uint16 LE)
 */
export function encodeShareCode(map: Pick<BuiltMapData, 'songName' | 'duration' | 'notes' | 'speedMap'>): string {
  const nameBytes = new TextEncoder().encode(map.songName.slice(0, 255));
  const sortedNotes = [...map.notes].sort((a, b) => a.time - b.time);
  const speedPoints = (map as BuiltMapData).speedMap ?? [];

  // Pre-calculate size
  let noteBytes = 0;
  for (const n of sortedNotes) {
    noteBytes += 5; // time(4) + flags(1)
    if (n.holdDuration && n.holdDuration > 0) noteBytes += 2;
  }
  const totalBytes = 1 + 1 + nameBytes.length + 4 + 4 + noteBytes + 2 + speedPoints.length * 6;

  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  let pos = 0;

  buf[pos++] = 2; // version
  buf[pos++] = nameBytes.length;
  buf.set(nameBytes, pos); pos += nameBytes.length;
  view.setFloat32(pos, map.duration, true); pos += 4;
  view.setUint32(pos, sortedNotes.length, true); pos += 4;

  for (const n of sortedNotes) {
    const hasHold = n.holdDuration && n.holdDuration > 0 ? 1 : 0;
    view.setUint32(pos, Math.round(n.time * 1000), true); pos += 4;
    buf[pos++] = (n.lane & 0x0f) | (hasHold << 4);
    if (hasHold) {
      view.setUint16(pos, Math.min(65535, Math.round(n.holdDuration! * 1000)), true); pos += 2;
    }
  }

  view.setUint16(pos, speedPoints.length, true); pos += 2;
  for (const sp of speedPoints) {
    view.setUint32(pos, Math.round(sp.time * 1000), true); pos += 4;
    view.setUint16(pos, Math.round(sp.multiplier * 1000), true); pos += 2;
  }

  let binary = '';
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
  // base64url (no padding, URL-safe chars)
  return 'RHM2:' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decode a share code back into map metadata + notes.
 * Supports both v2 (binary) and legacy v1 (base64-JSON) codes.
 * Returns null if the code is invalid.
 */
export function decodeShareCode(code: string): { songName: string; duration: number; notes: BeatmapNote[]; speedMap?: Array<{ time: number; multiplier: number }> } | null {
  try {
    const trimmed = code.trim();

    // ── Legacy v1 (RHM1:) ────────────────────────────────────────────────
    if (trimmed.startsWith('RHM1:')) {
      const b64 = trimmed.slice(5);
      const raw = atob(b64);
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
      return { songName: payload.songName || 'Imported Map', duration: payload.duration || 0, notes };
    }

    // ── v2 binary (RHM2:) ────────────────────────────────────────────────
    if (trimmed.startsWith('RHM2:')) {
      const b64 = trimmed.slice(5).replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(b64);
      const buf = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
      const view = new DataView(buf.buffer);
      let pos = 0;

      const version = buf[pos++];
      if (version !== 2) return null;

      const nameLen = buf[pos++];
      const songName = new TextDecoder().decode(buf.slice(pos, pos + nameLen));
      pos += nameLen;

      const duration = view.getFloat32(pos, true); pos += 4;
      const noteCount = view.getUint32(pos, true); pos += 4;

      const notes: BeatmapNote[] = [];
      for (let i = 0; i < noteCount; i++) {
        const timeMs = view.getUint32(pos, true); pos += 4;
        const flags = buf[pos++];
        const lane = flags & 0x0f;
        const hasHold = (flags >> 4) & 1;
        let holdDuration: number | undefined;
        if (hasHold) {
          holdDuration = view.getUint16(pos, true) / 1000; pos += 2;
        }
        const note: BeatmapNote = { time: timeMs / 1000, lane };
        if (holdDuration && holdDuration > 0) {
          note.holdDuration = holdDuration;
          note.holdType = holdDuration <= 0.3 ? 'short' : holdDuration <= 0.8 ? 'medium' : 'long';
        }
        notes.push(note);
      }

      const speedMap: Array<{ time: number; multiplier: number }> = [];
      if (pos < buf.length - 1) {
        const speedCount = view.getUint16(pos, true); pos += 2;
        for (let i = 0; i < speedCount; i++) {
          const t = view.getUint32(pos, true) / 1000; pos += 4;
          const m = view.getUint16(pos, true) / 1000; pos += 2;
          speedMap.push({ time: t, multiplier: m });
        }
      }

      return { songName: songName || 'Imported Map', duration, notes, speedMap: speedMap.length ? speedMap : undefined };
    }

    return null;
  } catch {
    return null;
  }
}
