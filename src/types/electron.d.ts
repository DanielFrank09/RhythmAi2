/** Type declarations for the Electron preload API exposed on `window` */

interface LocalSongInfo {
  name: string;
  filename: string;
  path: string;
  size: number;
  lastModified: number;
  songId: string | null;
  duration: number | null;
}

interface SongCacheEntry {
  duration: number;
  sampleRate: number;
  songId: string;
  lastAnalyzed: number;
}

interface SongPackStatus {
  downloaded: boolean;
  version: string | null;
}

interface ElectronAPI {
  // Platform
  isElectron: true;
  getVersion(): Promise<string>;
  getUserDataPath(): Promise<string>;
  getSongsDir(): Promise<string>;

  // Song library
  listLocalSongs(): Promise<LocalSongInfo[]>;
  readAudioFile(filePath: string): Promise<ArrayBuffer>;
  importSongs(mode?: 'copy' | 'link'): Promise<string[]>;
  importSongsFromPaths(paths: string[]): Promise<string[]>;
  deleteLocalSong(filePath: string): Promise<boolean>;
  openSongsFolder(): Promise<void>;
  changeSongsDir(): Promise<string | null>;

  // Songs cache
  readSongsCache(): Promise<Record<string, SongCacheEntry>>;
  writeSongsCacheEntry(filename: string, entry: SongCacheEntry): Promise<void>;

  // Beatmap cache
  readBeatmapCache(songId: string): Promise<unknown>;
  writeBeatmapCache(songId: string, data: unknown): Promise<void>;

  // Song ID
  computeSongId(filename: string, durationSeconds: number): Promise<string>;

  // Song packs
  getSongPackStatus(): Promise<SongPackStatus>;
  setSongPackStatus(status: { downloaded: boolean; version: string }): Promise<void>;

  // Offline score queue
  readOfflineScoreQueue(): Promise<unknown[]>;
  writeOfflineScoreQueue(queue: unknown[]): Promise<void>;

  // Built-in audio (bundled songs)
  readBuiltinAudio(relativePath: string): Promise<ArrayBuffer>;

  // External
  openExternal(url: string): Promise<void>;

  // Window mode
  getWindowMode(): Promise<string>;
  setWindowMode(mode: string): Promise<void>;

  // Auto-updater events
  onUpdateAvailable(callback: (info: { version: string }) => void): () => void;
  onUpdateDownloaded(callback: (info: { version: string }) => void): () => void;
  onDownloadProgress(callback: (progress: { percent: number }) => void): () => void;
  installUpdate(): void;

  // Drag & Drop
  onFileDrop(callback: (paths: string[]) => void): () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
