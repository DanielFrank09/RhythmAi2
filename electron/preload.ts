import { contextBridge, ipcRenderer } from 'electron';

// ── Types for the exposed API ────────────────────────────────────────
export interface SongCacheEntry {
  duration: number;
  sampleRate: number;
  songId: string;
  lastAnalyzed: number;
}

export interface LocalSongInfo {
  name: string;
  filename: string;
  path: string;
  size: number;
  lastModified: number;
  songId: string | null;
  duration: number | null;
}

// ── Exposed API ──────────────────────────────────────────────────────
const electronAPI = {
  // Platform
  isElectron: () => true as const,
  getVersion: (): Promise<string> => ipcRenderer.invoke('get-app-version'),
  getUserDataPath: (): Promise<string> => ipcRenderer.invoke('get-user-data-path'),
  getSongsDir: (): Promise<string> => ipcRenderer.invoke('get-songs-dir'),

  // Song library
  listLocalSongs: (): Promise<LocalSongInfo[]> => ipcRenderer.invoke('list-local-songs'),
  readAudioFile: (filePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('read-audio-file', filePath),
  importSongs: (mode?: 'copy' | 'link'): Promise<string[]> =>
    ipcRenderer.invoke('import-songs', mode),
  importSongsFromPaths: (paths: string[]): Promise<string[]> =>
    ipcRenderer.invoke('import-songs-from-paths', paths),
  deleteLocalSong: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('delete-local-song', filePath),
  openSongsFolder: (): Promise<void> => ipcRenderer.invoke('open-songs-folder'),
  changeSongsDir: (): Promise<string | null> => ipcRenderer.invoke('change-songs-dir'),

  // Songs cache
  readSongsCache: (): Promise<Record<string, SongCacheEntry>> =>
    ipcRenderer.invoke('read-songs-cache'),
  writeSongsCacheEntry: (filename: string, entry: SongCacheEntry): Promise<void> =>
    ipcRenderer.invoke('write-songs-cache-entry', filename, entry),

  // Beatmap cache
  readBeatmapCache: (songId: string): Promise<unknown> =>
    ipcRenderer.invoke('read-beatmap-cache', songId),
  writeBeatmapCache: (songId: string, data: unknown): Promise<void> =>
    ipcRenderer.invoke('write-beatmap-cache', songId, data),

  // Song ID
  computeSongId: (filename: string, durationSeconds: number): Promise<string> =>
    ipcRenderer.invoke('compute-song-id', filename, durationSeconds),

  // Song packs
  getSongPackStatus: (): Promise<{ downloaded: boolean; version: string | null }> =>
    ipcRenderer.invoke('get-song-pack-status'),
  setSongPackStatus: (status: { downloaded: boolean; version: string }): Promise<void> =>
    ipcRenderer.invoke('set-song-pack-status', status),

  // Offline score queue
  readOfflineScoreQueue: (): Promise<unknown[]> =>
    ipcRenderer.invoke('read-offline-score-queue'),
  writeOfflineScoreQueue: (queue: unknown[]): Promise<void> =>
    ipcRenderer.invoke('write-offline-score-queue', queue),

  // Built-in audio (songs bundled with the app)
  readBuiltinAudio: (relativePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('read-builtin-audio', relativePath),

  // External
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('open-external', url),

  // Window mode (fullscreen, borderless, windowed)
  getWindowMode: (): Promise<string> => ipcRenderer.invoke('get-window-mode'),
  setWindowMode: (mode: string): Promise<void> => ipcRenderer.invoke('set-window-mode', mode),

  // Auto-updater events
  onUpdateAvailable: (callback: (info: { version: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { version: string }) =>
      callback(info);
    ipcRenderer.on('update-available', handler);
    return () => ipcRenderer.removeListener('update-available', handler);
  },
  onUpdateDownloaded: (callback: (info: { version: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { version: string }) =>
      callback(info);
    ipcRenderer.on('update-downloaded', handler);
    return () => ipcRenderer.removeListener('update-downloaded', handler);
  },
  onDownloadProgress: (callback: (progress: { percent: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: { percent: number }) =>
      callback(progress);
    ipcRenderer.on('download-progress', handler);
    return () => ipcRenderer.removeListener('download-progress', handler);
  },
  installUpdate: (): void => {
    ipcRenderer.send('install-update');
  },

  // File drop (renderer → main import)
  onFileDrop: (callback: (paths: string[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, paths: string[]) => callback(paths);
    ipcRenderer.on('files-dropped', handler);
    return () => ipcRenderer.removeListener('files-dropped', handler);
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

export type ElectronAPI = typeof electronAPI;
