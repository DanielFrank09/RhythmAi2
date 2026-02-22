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

/* ── VarInt helpers (used by v3 encoder/decoder) ─────────────────────── */
function writeVarInt(out: number[], v: number): void {
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    out.push(b);
  } while (v !== 0);
}

function readVarInt(buf: Uint8Array, pos: number): [number, number] {
  let val = 0, shift = 0;
  for (;;) {
    const b = buf[pos++];
    val |= (b & 0x7f) << shift;
    shift += 7;
    if ((b & 0x80) === 0) break;
  }
  return [val, pos];
}

/**
 * Encode a BuiltMapData into a compact binary share code.
 *
 * Format v3 (current): variable-length integers + delta-encoded timestamps
 * quantised to 10 ms, giving ~2 bytes/note vs v2's 5 bytes/note (~60% smaller).
 *
 * Layout:
 *   [1]       version = 3
 *   [1]       songName byte length (max 255)
 *   [n]       songName UTF-8
 *   [4]       duration float32 LE
 *   varint    note count
 *   per note:
 *     varint  delta from previous note in 10 ms units
 *     [1]     bits 0-2 = lane, bit 3 = hasHold
 *     varint? hold duration in 10 ms units (only if hasHold)
 *   varint    speedMap point count
 *   per speed point:
 *     varint  absolute time in 10 ms units
 *     varint  multiplier * 1000
 */
export function encodeShareCode(map: Pick<BuiltMapData, 'songName' | 'duration' | 'notes' | 'speedMap'>): string {
  const nameBytes = new TextEncoder().encode(map.songName.slice(0, 255));
  const sortedNotes = [...map.notes].sort((a, b) => a.time - b.time);
  const speedPoints = (map as BuiltMapData).speedMap ?? [];

  const out: number[] = [];

  out.push(3); // version
  out.push(nameBytes.length);
  for (const b of nameBytes) out.push(b);

  // duration as float32 LE
  const tmp = new Uint8Array(4);
  new DataView(tmp.buffer).setFloat32(0, map.duration, true);
  for (const b of tmp) out.push(b);

  writeVarInt(out, sortedNotes.length);

  let prevTime10 = 0;
  for (const n of sortedNotes) {
    const time10 = Math.round(n.time * 100); // seconds → 10 ms units
    const delta = time10 - prevTime10;
    prevTime10 = time10;
    writeVarInt(out, delta);
    const hasHold = n.holdDuration && n.holdDuration > 0 ? 1 : 0;
    out.push((n.lane & 0x07) | (hasHold << 3));
    if (hasHold) {
      writeVarInt(out, Math.max(1, Math.round(n.holdDuration! * 100)));
    }
  }

  writeVarInt(out, speedPoints.length);
  for (const sp of speedPoints) {
    writeVarInt(out, Math.round(sp.time * 100));
    writeVarInt(out, Math.round(sp.multiplier * 1000));
  }

  const buf = new Uint8Array(out);
  let binary = '';
  for (const b of buf) binary += String.fromCharCode(b);
  return 'RHM3:' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Decode a share code back into map metadata + notes.
 * Supports v1 (base64-JSON), v2 (binary fixed-width), and v3 (binary varint delta).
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

    // ── v2 binary fixed-width (RHM2:) ────────────────────────────────────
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

    // ── v3 varint delta (RHM3:) ──────────────────────────────────────────
    if (trimmed.startsWith('RHM3:')) {
      const b64 = trimmed.slice(5).replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(b64);
      const buf = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
      let pos = 0;

      const version = buf[pos++];
      if (version !== 3) return null;

      const nameLen = buf[pos++];
      const songName = new TextDecoder().decode(buf.slice(pos, pos + nameLen));
      pos += nameLen;

      const view = new DataView(buf.buffer);
      const duration = view.getFloat32(pos, true); pos += 4;

      let noteCount: number;
      [noteCount, pos] = readVarInt(buf, pos);

      const notes: BeatmapNote[] = [];
      let prevTime10 = 0;
      for (let i = 0; i < noteCount; i++) {
        let delta: number;
        [delta, pos] = readVarInt(buf, pos);
        prevTime10 += delta;
        const flagByte = buf[pos++];
        const lane = flagByte & 0x07;
        const hasHold = (flagByte >> 3) & 1;
        let holdDuration: number | undefined;
        if (hasHold) {
          let hold10: number;
          [hold10, pos] = readVarInt(buf, pos);
          holdDuration = hold10 / 100;
        }
        const note: BeatmapNote = { time: prevTime10 / 100, lane };
        if (holdDuration && holdDuration > 0) {
          note.holdDuration = holdDuration;
          note.holdType = holdDuration <= 0.3 ? 'short' : holdDuration <= 0.8 ? 'medium' : 'long';
        }
        notes.push(note);
      }

      const speedMap: Array<{ time: number; multiplier: number }> = [];
      let speedCount: number;
      [speedCount, pos] = readVarInt(buf, pos);
      for (let i = 0; i < speedCount; i++) {
        let t10: number, m1000: number;
        [t10, pos] = readVarInt(buf, pos);
        [m1000, pos] = readVarInt(buf, pos);
        speedMap.push({ time: t10 / 100, multiplier: m1000 / 1000 });
      }

      return { songName: songName || 'Imported Map', duration, notes, speedMap: speedMap.length ? speedMap : undefined };
    }

    return null;
  } catch {
    return null;
  }
}
