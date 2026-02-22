/**
 * Local Song Library Manager
 *
 * Manages songs stored on the user's filesystem (Electron) or IndexedDB (web).
 * Provides a unified interface for both platforms.
 */

import { isElectron, getElectronAPI } from './platform';

export interface LocalSong {
  id: string;           // deterministic hash of filename + size
  name: string;         // display name (filename without extension)
  path: string;         // full filesystem path (Electron) or IDB key (web)
  size: number;         // file size in bytes
  lastModified: number; // timestamp
  source: 'local' | 'imported' | 'song-pack';
}

/** Generate a deterministic song ID from name and size */
export function generateSongId(name: string, size: number): string {
  // Simple hash: combine name + size into a stable identifier
  const str = `${name.toLowerCase().trim()}:${size}`;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0; // Convert to 32-bit integer
  }
  return `song_${Math.abs(hash).toString(36)}`;
}

/** List all local songs (Electron: filesystem, Web: IndexedDB) */
export async function listLocalSongs(): Promise<LocalSong[]> {
  if (isElectron()) {
    const api = getElectronAPI();
    const files = await api.listLocalSongs();
    return files.map((f) => ({
      id: generateSongId(f.name, f.size),
      name: f.name,
      path: f.path,
      size: f.size,
      lastModified: f.lastModified,
      source: 'local' as const,
    }));
  }

  // Web fallback: read from IndexedDB
  return listSongsFromIndexedDB();
}

/** Import songs via file picker (Electron) or file input (Web) */
export async function importSongs(): Promise<LocalSong[]> {
  if (isElectron()) {
    const api = getElectronAPI();
    const paths = await api.importSongs();
    if (paths.length === 0) return [];
    // Re-list to get full metadata
    return listLocalSongs();
  }

  // Web: handled by file input element — caller should use importSongsFromFiles()
  return [];
}

/** Import songs from File objects (web fallback) */
export async function importSongsFromFiles(files: File[]): Promise<LocalSong[]> {
  const db = await openSongDB();
  const songs: LocalSong[] = [];

  for (const file of files) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'wma'].includes(ext)) continue;

    const name = file.name.replace(/\.[^/.]+$/, '');
    const buffer = await file.arrayBuffer();
    const songId = generateSongId(name, buffer.byteLength);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      const store = tx.objectStore('songs');
      store.put({
        id: songId,
        name,
        data: buffer,
        size: buffer.byteLength,
        lastModified: file.lastModified,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    songs.push({
      id: songId,
      name,
      path: songId,
      size: buffer.byteLength,
      lastModified: file.lastModified,
      source: 'imported',
    });
  }

  db.close();
  return songs;
}

/** Read audio data for a local song */
export async function readSongAudio(song: LocalSong): Promise<ArrayBuffer> {
  if (isElectron()) {
    const api = getElectronAPI();
    return api.readAudioFile(song.path);
  }

  // Web: read from IndexedDB
  const db = await openSongDB();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const tx = db.transaction('songs', 'readonly');
    const store = tx.objectStore('songs');
    const request = store.get(song.id);
    request.onsuccess = () => {
      db.close();
      if (request.result?.data) {
        resolve(request.result.data);
      } else {
        reject(new Error(`Song not found in library: ${song.name}`));
      }
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

/** Delete a song from the local library */
export async function deleteLocalSong(song: LocalSong): Promise<void> {
  if (isElectron()) {
    const api = getElectronAPI();
    await api.deleteLocalSong(song.path);
    return;
  }

  // Web: remove from IndexedDB
  const db = await openSongDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('songs', 'readwrite');
    const store = tx.objectStore('songs');
    store.delete(song.id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/** Open the songs folder in system file manager (Electron only) */
export async function openSongsFolder(): Promise<void> {
  if (isElectron()) {
    const api = getElectronAPI();
    await api.openSongsFolder();
  }
}

// ── IndexedDB helpers (web fallback) ─────────────────────────────────

const DB_NAME = 'rhythm-ai-songs';
const DB_VERSION = 1;

function openSongDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('songs')) {
        db.createObjectStore('songs', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function listSongsFromIndexedDB(): Promise<LocalSong[]> {
  const db = await openSongDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('songs', 'readonly');
    const store = tx.objectStore('songs');
    const request = store.getAll();
    request.onsuccess = () => {
      db.close();
      const songs: LocalSong[] = (request.result ?? []).map(
        (entry: { id: string; name: string; size: number; lastModified: number }) => ({
          id: entry.id,
          name: entry.name,
          path: entry.id,
          size: entry.size,
          lastModified: entry.lastModified,
          source: 'imported' as const,
        })
      );
      resolve(songs);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}
