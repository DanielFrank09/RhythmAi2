import { app, BrowserWindow, ipcMain, shell, dialog, protocol, net } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setupAutoUpdater } from './updater';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Paths ────────────────────────────────────────────────────────────
const DIST = path.join(__dirname, '../dist');
const PRELOAD = path.join(__dirname, 'preload.mjs');
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const IS_DEV = !!DEV_URL;

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.wma']);

let mainWindow: BrowserWindow | null = null;

// ── User-data directories ────────────────────────────────────────────
function ensureDir(dir: string): string {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getSongsDir(): string {
  // Check for custom library path in settings
  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  if (fs.existsSync(settingsFile)) {
    try {
      const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
      if (settings.songsDir && fs.existsSync(settings.songsDir)) {
        return settings.songsDir;
      }
    } catch { /* fall through */ }
  }
  return ensureDir(path.join(app.getPath('userData'), 'songs'));
}

function getBeatmapCacheDir(): string {
  return ensureDir(path.join(app.getPath('userData'), 'beatmap-cache'));
}

function getSongsCachePath(): string {
  return path.join(app.getPath('userData'), 'songs-cache.json');
}

function getSongPackStatusPath(): string {
  return path.join(app.getPath('userData'), 'song-pack-status.json');
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

// ── Songs-cache helpers ──────────────────────────────────────────────
interface SongCacheEntry {
  duration: number;
  sampleRate: number;
  songId: string;
  lastAnalyzed: number;
}

type SongsCache = Record<string, SongCacheEntry>;

function readSongsCache(): SongsCache {
  const p = getSongsCachePath();
  if (!fs.existsSync(p)) return {};
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return {}; }
}

function writeSongsCache(cache: SongsCache): void {
  fs.writeFileSync(getSongsCachePath(), JSON.stringify(cache, null, 2));
}

// ── Deterministic songId (djb2 hash — matches src/lib/songId.ts) ─────
function normalizeName(filename: string): string {
  const noExt = filename.replace(/\.[^/.]+$/, '');
  return noExt.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function djb2(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function computeSongId(filename: string, durationSeconds: number): string {
  const normalized = normalizeName(filename);
  const durationKey = Math.round(durationSeconds);
  const input = `${normalized}::${durationKey}`;
  return `song_${(djb2(input) >>> 0).toString(36)}`;
}

// ── Window mode helpers ──────────────────────────────────────────────
type WindowMode = 'fullscreen' | 'borderless' | 'windowed';

function readWindowMode(): WindowMode {
  const settingsFile = getSettingsPath();
  if (fs.existsSync(settingsFile)) {
    try {
      const s = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
      if (s.windowMode === 'borderless' || s.windowMode === 'windowed') return s.windowMode;
    } catch { /* fall through */ }
  }
  return 'fullscreen'; // default
}

function saveWindowMode(mode: WindowMode): void {
  const settingsFile = getSettingsPath();
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsFile)) {
    try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf-8')); } catch { /* */ }
  }
  settings.windowMode = mode;
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
}

function applyWindowMode(win: BrowserWindow, mode: WindowMode): void {
  switch (mode) {
    case 'fullscreen':
      win.setSimpleFullScreen(false);
      win.setFullScreen(true);
      break;
    case 'borderless':
      win.setFullScreen(false);
      win.setSimpleFullScreen(true);
      break;
    case 'windowed':
      win.setFullScreen(false);
      win.setSimpleFullScreen(false);
      win.setSize(1280, 800);
      win.center();
      break;
  }
}

// ── Window creation ──────────────────────────────────────────────────
function createWindow() {
  const savedMode = readWindowMode();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Rhythm AI',
    icon: IS_DEV
      ? path.join(__dirname, '../public/icon.png')
      : path.join(__dirname, '../dist/icon.png'),
    backgroundColor: '#0a0a0a',
    show: false,
    fullscreen: savedMode === 'fullscreen',
    simpleFullscreen: savedMode === 'borderless',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: !IS_DEV,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    // Apply mode after show to handle borderless on macOS
    if (savedMode === 'borderless') {
      applyWindowMode(mainWindow!, 'borderless');
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  if (DEV_URL) {
    mainWindow.loadURL(DEV_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(DIST, 'index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ── local-song:// protocol ───────────────────────────────────────────
function registerLocalSongProtocol() {
  protocol.handle('local-song', (request) => {
    const filePath = decodeURIComponent(request.url.replace('local-song://', ''));
    return net.fetch(`file://${filePath}`);
  });
}

// ═══════════════════════════════════════════════════════════════════════
// IPC HANDLERS
// ═══════════════════════════════════════════════════════════════════════

ipcMain.handle('is-electron', () => true);
ipcMain.handle('get-app-version', () => app.getVersion());
ipcMain.handle('get-user-data-path', () => app.getPath('userData'));
ipcMain.handle('get-songs-dir', () => getSongsDir());

// ── List local songs with cached metadata ────────────────────────────
ipcMain.handle('list-local-songs', async () => {
  const songsDir = getSongsDir();
  if (!fs.existsSync(songsDir)) return [];
  const cache = readSongsCache();
  const files = fs.readdirSync(songsDir);
  const songs: Array<{
    name: string; path: string; filename: string;
    size: number; lastModified: number; songId: string | null;
    duration: number | null;
  }> = [];

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;

    const fullPath = path.join(songsDir, file);
    const stats = fs.statSync(fullPath);
    const cached = cache[file];
    songs.push({
      name: path.basename(file, ext),
      filename: file,
      path: fullPath,
      size: stats.size,
      lastModified: stats.mtimeMs,
      songId: cached?.songId ?? null,
      duration: cached?.duration ?? null,
    });
  }
  return songs;
});

// ── Read audio file ──────────────────────────────────────────────────
ipcMain.handle('read-audio-file', async (_event, filePath: string) => {
  if (!fs.existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
  const buffer = fs.readFileSync(filePath);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
});

// ── Import songs (file picker, copies into library) ──────────────────
ipcMain.handle('import-songs', async (_event, mode: 'copy' | 'link' = 'copy') => {
  if (!mainWindow) return [];
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Songs',
    filters: [{ name: 'Audio Files', extensions: [...AUDIO_EXTS].map(e => e.slice(1)) }],
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled || result.filePaths.length === 0) return [];

  const songsDir = getSongsDir();
  const imported: string[] = [];
  for (const src of result.filePaths) {
    const basename = path.basename(src);
    const dest = path.join(songsDir, basename);
    if (mode === 'link') {
      // Create a .songlink file pointing to the original
      const linkFile = dest + '.songlink';
      fs.writeFileSync(linkFile, src, 'utf-8');
      imported.push(src);
    } else {
      if (!fs.existsSync(dest)) fs.copyFileSync(src, dest);
      imported.push(dest);
    }
  }
  return imported;
});

// ── Import songs from paths (drag-drop from renderer) ────────────────
ipcMain.handle('import-songs-from-paths', async (_event, filePaths: string[]) => {
  const songsDir = getSongsDir();
  const imported: string[] = [];
  for (const src of filePaths) {
    const ext = path.extname(src).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;
    const dest = path.join(songsDir, path.basename(src));
    if (!fs.existsSync(dest)) fs.copyFileSync(src, dest);
    imported.push(dest);
  }
  return imported;
});

// ── Delete a local song (security-scoped) ────────────────────────────
ipcMain.handle('delete-local-song', async (_event, filePath: string) => {
  const songsDir = getSongsDir();
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(songsDir))) {
    throw new Error('Cannot delete files outside of songs directory');
  }
  if (fs.existsSync(resolved)) { fs.unlinkSync(resolved); return true; }
  return false;
});

// ── Open songs folder ────────────────────────────────────────────────
ipcMain.handle('open-songs-folder', () => shell.openPath(getSongsDir()));

// ── Songs cache read/write ───────────────────────────────────────────
ipcMain.handle('read-songs-cache', () => readSongsCache());

ipcMain.handle('write-songs-cache-entry', async (_event, filename: string, entry: SongCacheEntry) => {
  const cache = readSongsCache();
  cache[filename] = entry;
  writeSongsCache(cache);
});

// ── Beatmap cache ────────────────────────────────────────────────────
ipcMain.handle('read-beatmap-cache', async (_event, songId: string) => {
  const cachePath = path.join(getBeatmapCacheDir(), `${songId}.json`);
  if (!fs.existsSync(cachePath)) return null;
  try { return JSON.parse(fs.readFileSync(cachePath, 'utf-8')); } catch { return null; }
});

ipcMain.handle('write-beatmap-cache', async (_event, songId: string, data: unknown) => {
  const cachePath = path.join(getBeatmapCacheDir(), `${songId}.json`);
  fs.writeFileSync(cachePath, JSON.stringify(data));
});

// ── Compute songId ───────────────────────────────────────────────────
ipcMain.handle('compute-song-id', async (_event, filename: string, durationSeconds: number) => {
  return computeSongId(filename, durationSeconds);
});

// ── Song pack status ─────────────────────────────────────────────────
ipcMain.handle('get-song-pack-status', async () => {
  const p = getSongPackStatusPath();
  if (fs.existsSync(p)) {
    try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { /* */ }
  }
  return { downloaded: false, version: null };
});

ipcMain.handle('set-song-pack-status', async (_event, status: { downloaded: boolean; version: string }) => {
  fs.writeFileSync(getSongPackStatusPath(), JSON.stringify(status, null, 2));
});

// ── Change songs directory ───────────────────────────────────────────
ipcMain.handle('change-songs-dir', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Songs Folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const chosen = result.filePaths[0];
  const settingsPath = getSettingsPath();
  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')); } catch { /* */ }
  }
  settings.songsDir = chosen;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  return chosen;
});

// ── Built-in audio (songs bundled in dist/music/) ────────────────────
ipcMain.handle('read-builtin-audio', async (_event, relativePath: string) => {
  // relativePath is e.g. '/music/Airplane_Mode_320k.mp3'
  // Normalise separators and strip leading slash so path.join works
  const clean = relativePath.replace(/^[/\\]+/, '').replace(/[/\\]+/g, path.sep);
  const filePath = path.join(DIST, clean);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Built-in audio not found: ${filePath}`);
  }
  const buffer = fs.readFileSync(filePath);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
});

// ── External links ───────────────────────────────────────────────────
ipcMain.handle('open-external', async (_event, url: string) => {
  await shell.openExternal(url);
});

// ── Window mode ──────────────────────────────────────────────────────
ipcMain.handle('get-window-mode', () => readWindowMode());

ipcMain.handle('set-window-mode', async (_event, mode: string) => {
  if (mode !== 'fullscreen' && mode !== 'borderless' && mode !== 'windowed') return;
  saveWindowMode(mode as WindowMode);
  if (mainWindow) applyWindowMode(mainWindow, mode as WindowMode);
});

// ── Offline score queue ──────────────────────────────────────────────
function getOfflineQueuePath(): string {
  return path.join(app.getPath('userData'), 'offline-score-queue.json');
}

ipcMain.handle('read-offline-score-queue', () => {
  const p = getOfflineQueuePath();
  if (!fs.existsSync(p)) return [];
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return []; }
});

ipcMain.handle('write-offline-score-queue', (_event, queue: unknown[]) => {
  fs.writeFileSync(getOfflineQueuePath(), JSON.stringify(queue));
});

// ═══════════════════════════════════════════════════════════════════════
// APP LIFECYCLE
// ═══════════════════════════════════════════════════════════════════════
app.whenReady().then(() => {
  registerLocalSongProtocol();
  createWindow();

  if (!IS_DEV) {
    setupAutoUpdater(mainWindow!).catch(() => { /* auto-updater is optional */ });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
});
