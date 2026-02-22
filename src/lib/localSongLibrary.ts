/**
 * Local song library — filesystem-backed (Electron) with IndexedDB fallback (web).
 *
 * In Electron mode:
 *   Songs are stored in the OS filesystem: userData/songs/
 *   Metadata cached in userData/songs-cache.json: { [filename]: { duration, sampleRate, songId, lastAnalyzed } }
 *   Analyzed beatmaps cached in userData/beatmap-cache/<songId>.json
 *
 * In web mode:
 *   Falls back to IndexedDB personal songs (existing behaviour).
 */

import { computeSongId } from './songId';

// ── Types ────────────────────────────────────────────────────────────
export interface SongCacheEntry {
  duration: number;
  sampleRate: number;
  songId: string;
  lastAnalyzed: number;        // timestamp ms
}

export interface LocalSong {
  name: string;                // display name (filename without ext)
  filename: string;            // original filename on disk
  path: string;                // full file path
  size: number;
  lastModified: number;
  songId: string | null;       // null until analyzed
  duration: number | null;     // null until analyzed
}

export type SongsCache = Record<string, SongCacheEntry>;

// ── Electron API helper ──────────────────────────────────────────────
function api(): any {
  return (window as any).electronAPI;
}

function isElectronEnv(): boolean {
  return !!api()?.isElectron;
}

// ══════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════

/** List all songs in the local library. */
export async function listSongs(): Promise<LocalSong[]> {
  if (!isElectronEnv()) return listSongsWeb();
  return api().listLocalSongs();
}

/** Read the raw audio bytes for a song. */
export async function readAudioFile(filePath: string): Promise<ArrayBuffer> {
  if (!isElectronEnv()) throw new Error('readAudioFile requires Electron');
  return api().readAudioFile(filePath);
}

/**
 * Import songs into the library.
 * In Electron: opens a native file picker and copies/links files.
 * In web: handled by the component via file input.
 */
export async function importSongs(mode: 'copy' | 'link' = 'copy'): Promise<string[]> {
  if (!isElectronEnv()) throw new Error('importSongs requires Electron');
  return api().importSongs(mode);
}

/** Import songs from drag-drop file paths (Electron only). */
export async function importSongsFromPaths(paths: string[]): Promise<string[]> {
  if (!isElectronEnv()) throw new Error('importSongsFromPaths requires Electron');
  return api().importSongsFromPaths(paths);
}

/** Delete a song from the local library. */
export async function deleteSong(filePath: string): Promise<boolean> {
  if (!isElectronEnv()) throw new Error('deleteSong requires Electron');
  return api().deleteLocalSong(filePath);
}

/** Open the songs folder in the OS file manager. */
export async function openSongsFolder(): Promise<void> {
  if (!isElectronEnv()) throw new Error('openSongsFolder requires Electron');
  return api().openSongsFolder();
}

/** Change the songs library directory (Electron only). */
export async function changeSongsDir(): Promise<string | null> {
  if (!isElectronEnv()) throw new Error('changeSongsDir requires Electron');
  return api().changeSongsDir();
}

// ── Songs cache ──────────────────────────────────────────────────────

/** Read the entire songs-cache.json. */
export async function readSongsCache(): Promise<SongsCache> {
  if (!isElectronEnv()) return {};
  return api().readSongsCache();
}

/** Update a single entry in songs-cache.json. */
export async function updateSongsCacheEntry(
  filename: string,
  duration: number,
  sampleRate: number,
): Promise<string> {
  const songId = computeSongId(filename, duration);
  const entry: SongCacheEntry = {
    duration,
    sampleRate,
    songId,
    lastAnalyzed: Date.now(),
  };
  if (isElectronEnv()) {
    await api().writeSongsCacheEntry(filename, entry);
  }
  return songId;
}

// ── Beatmap cache ────────────────────────────────────────────────────

/** Read a cached beatmap for a songId. Returns null if not cached. */
export async function readBeatmapCache(songId: string): Promise<any | null> {
  if (!isElectronEnv()) {
    // Web fallback: use localStorage
    const raw = localStorage.getItem(`beatmap-cache:${songId}`);
    return raw ? JSON.parse(raw) : null;
  }
  return api().readBeatmapCache(songId);
}

/** Write a beatmap to cache. */
export async function writeBeatmapCache(songId: string, data: any): Promise<void> {
  if (!isElectronEnv()) {
    // Web fallback: use localStorage
    try {
      localStorage.setItem(`beatmap-cache:${songId}`, JSON.stringify(data));
    } catch { /* localStorage quota exceeded — just skip caching */ }
    return;
  }
  return api().writeBeatmapCache(songId, data);
}

// ── Offline score queue ──────────────────────────────────────────────

export interface OfflineScoreEntry {
  songId: string;
  difficulty: string;
  score: number;
  maxCombo: number;
  accuracy: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  timestamp: number;
}

/** Read the offline score queue. */
export async function readOfflineScoreQueue(): Promise<OfflineScoreEntry[]> {
  if (isElectronEnv()) {
    return api().readOfflineScoreQueue() as Promise<OfflineScoreEntry[]>;
  }
  // Web fallback: use localStorage
  const raw = localStorage.getItem('offline-score-queue');
  return raw ? JSON.parse(raw) : [];
}

/** Write the offline score queue. */
export async function writeOfflineScoreQueue(queue: OfflineScoreEntry[]): Promise<void> {
  if (isElectronEnv()) {
    return api().writeOfflineScoreQueue(queue);
  }
  localStorage.setItem('offline-score-queue', JSON.stringify(queue));
}

/** Add a score to the offline queue. */
export async function enqueueOfflineScore(entry: OfflineScoreEntry): Promise<void> {
  const queue = await readOfflineScoreQueue();
  queue.push(entry);
  await writeOfflineScoreQueue(queue);
}

/** Drain the offline queue (returns entries and clears). */
export async function drainOfflineScoreQueue(): Promise<OfflineScoreEntry[]> {
  const queue = await readOfflineScoreQueue();
  if (queue.length > 0) {
    await writeOfflineScoreQueue([]);
  }
  return queue;
}

// ══════════════════════════════════════════════════════════════════════
// WEB FALLBACK (IndexedDB)
// ══════════════════════════════════════════════════════════════════════

const IDB_NAME = 'PersonalSongsDB';
const IDB_STORE = 'songs';

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function listSongsWeb(): Promise<LocalSong[]> {
  try {
    const db = await openIDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const entries = req.result || [];
        resolve(
          entries.map((e: any) => ({
            name: e.name || e.id,
            filename: e.name || e.id,
            path: '',
            size: e.size || 0,
            lastModified: e.lastModified || 0,
            songId: e.songId || null,
            duration: e.duration || null,
          })),
        );
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

// ── Platform check export ────────────────────────────────────────────
export { isElectronEnv as isElectron };
