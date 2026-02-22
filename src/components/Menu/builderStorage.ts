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
