import { useCallback, useMemo, useState, useEffect, useRef, type ChangeEvent, type DragEvent } from 'react';
import type { Difficulty, BeatmapNote } from '../../beatmap/BeatmapGenerator';
import { loadBuilderMaps, deleteBuilderMap, type BuiltMapData } from './MapBuilder';
// MultiplayerLobby temporarily unused — multiplayer tab shows "Under Development"
import ShopModal from './ShopModal';
import { AudioEngine } from '../../audio/AudioEngine';
import { SignalingClient } from '../../multiplayer/Signaling';
// BeatmapGenerator removed from this file because YouTube import uses Piped fallback (no server-side generation here)
// Multiplayer UI: host/join now wired to SignalingClient; logs printed to console

/* ── Song source tab type ─────────────────────────────────────────────── */
type SongTab = 'builtin' | 'personal' | 'youtube' | 'yt-mp3' | 'multiplayer';

interface SongEntry {
  id: string;
  name: string;
  source: SongTab;
  path?: string;
  file?: File;
  youtubeVideoId?: string;
}

interface PersonalSongRecord {
  id: string;
  name: string;
  file?: File;
  youtubeVideoId?: string;
}

const PERSONAL_DB_NAME = 'rhythm-game-personal-songs';
const PERSONAL_DB_VERSION = 1;
const PERSONAL_STORE_NAME = 'songs';

function openPersonalSongsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PERSONAL_DB_NAME, PERSONAL_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PERSONAL_STORE_NAME)) {
        db.createObjectStore(PERSONAL_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadPersonalSongsFromDb(): Promise<SongEntry[]> {
  const db = await openPersonalSongsDb();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PERSONAL_STORE_NAME, 'readonly');
    const store = transaction.objectStore(PERSONAL_STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      const records = (request.result as PersonalSongRecord[]) ?? [];
      resolve(
        records.map((record) => ({
          id: record.id,
          name: record.name,
          source: 'personal' as const,
          file: record.file,
          youtubeVideoId: record.youtubeVideoId,
        }))
      );
    };

    request.onerror = () => reject(request.error);
  });
}

async function savePersonalSongsToDb(songs: SongEntry[]): Promise<void> {
  const db = await openPersonalSongsDb();

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(PERSONAL_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(PERSONAL_STORE_NAME);

    store.clear();
    songs.forEach((song) => {
      if (song.file || song.youtubeVideoId) {
        store.put({ id: song.id, name: song.name, file: song.file, youtubeVideoId: song.youtubeVideoId } satisfies PersonalSongRecord);
      }
    });

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

/* ── Song data ────────────────────────────────────────────────────────── */
const BUILT_IN_SONGS: SongEntry[] = [
  { id: 'b1', name: 'Airplane Mode', source: 'builtin', path: '/music/Airplane_Mode_320k.mp3' },
  { id: 'b2', name: 'ANRI - I Can\'t Stop The Loneliness', source: 'builtin', path: '/music/ANRI_-_I_Can\'t_Stop_The_Loneliness_320k.mp3' },
  { id: 'b3', name: 'Central Cee - Booga', source: 'builtin', path: '/music/Central_Cee_-_Booga_(Lyrics)_320k.mp3' },
  { id: 'b4', name: 'Don Toliver - FWU', source: 'builtin', path: '/music/Don_Toliver_-_FWU_(AUDIO)_320k.mp3' },
  { id: 'b5', name: 'Hi Fi Set - Sky Restaurant', source: 'builtin', path: '/music/Hi_Fi_Set_-_Sky_Restaurant_320k.mp3' },
  { id: 'b6', name: 'Imogen Heap - Headlock', source: 'builtin', path: '/music/Imogen_Heap_-_Headlock_(Lyrics)_320k.mp3' },
  { id: 'b7', name: 'Like Him', source: 'builtin', path: '/music/Like_Him_320k.mp3' },
  { id: 'b8', name: 'Lil Tecca - Dark Thoughts', source: 'builtin', path: '/music/Lil_Tecca_-_Dark_Thoughts_(Official_Video)_320k.mp3' },
  { id: 'b9', name: 'Lil Uzi Vert - What You Saying', source: 'builtin', path: '/music/Lil_Uzi_Vert_-_What_You_Saying_(Lyrics)_320k.mp3' },
  { id: 'b10', name: 'NIWA FULL SHOWCASE - Teno and More', source: 'builtin', path: '/music/NIWA_FULL_SHOWCASE_-_Teno_and_More_320k.mp3' },
  { id: 'b11', name: 'Playboi Carti - Kelly K', source: 'builtin', path: '/music/Playboi_Carti_-_Kelly_K_(Audio)_320k.mp3' },
  { id: 'b12', name: 'PUT IT ONG', source: 'builtin', path: '/music/PUT_IT_ONG_320k.mp3' },
  { id: 'b13', name: 'RAYE - Where Is My Husband', source: 'builtin', path: '/music/RAYE_-_Where_Is_My_Husband_320k.mp3' },
  { id: 'b14', name: 'Spectrum [スペクトラム] - F-L-Y', source: 'builtin', path: '/music/Spectrum_[スペクトラム]_-_F-L-Y_(1980)_320k.mp3' },
  { id: 'b15', name: 'The Weeknd, Playboi Carti - Timeless', source: 'builtin', path: '/music/The_Weeknd,_Playboi_Carti_-_Timeless_(Audio)_320k.mp3' },
  { id: 'b16', name: 'Yasuha - Flyday Chinatown', source: 'builtin', path: '/music/Yasuha_-_Flyday_Chinatown_320k.mp3' },
  { id: 'b17', name: 'ミカヅキBIGWAVE - Emotional Prism', source: 'builtin', path: '/music/ミカヅキBIGWAVE_-_Emotional_Prism_感情的なプリズム_320k.mp3' },
  { id: 'b18', name: 'Lost Umbrella 稲葉曇', source: 'builtin', path: '/music/Lost Umbrella 稲葉曇.mp3' },
  // Newly added songs (display names are concise as requested)
  { id: 'b19', name: '20min', source: 'builtin', path: '/music/20 Min 0.mp3' },
  { id: 'b20', name: 'Remember The Rain', source: 'builtin', path: '/music/Remember The Rain.mp3' },
  { id: 'b21', name: 'Tell Me You Like', source: 'builtin', path: '/music/Tell me you like it (poodeemix).mp3' },
  { id: 'b22', name: 'The Perfect Pair', source: 'builtin', path: '/music/the perfect pair 0.mp3' },
  { id: 'b23', name: 'Bay City', source: 'builtin', path: '/music/黄昏のBAY CITY 0.mp3' },
];

const YOUTUBE_SONGS: SongEntry[] = [
  { id: 'yt-1', name: 'YouTube Import Placeholder #1', source: 'youtube' },
  { id: 'yt-2', name: 'YouTube Import Placeholder #2', source: 'youtube' },
];

const YT_MP3_SONGS: SongEntry[] = [
  { id: 'ytmp3-1', name: 'YouTube to MP3 Placeholder #1', source: 'yt-mp3' },
  { id: 'ytmp3-2', name: 'YouTube to MP3 Placeholder #2', source: 'yt-mp3' },
];

const TAB_OPTIONS: { id: SongTab; label: string }[] = [
  { id: 'builtin', label: 'Built In' },
  { id: 'personal', label: 'Personal' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'yt-mp3', label: 'YouTube to MP3' },
  { id: 'multiplayer', label: 'Multiplayer' },
];

const DIFFICULTIES: { value: Difficulty; label: string; color: string }[] = [
  { value: 'easy', label: 'Easy', color: 'bg-green-500 hover:bg-green-400' },
  { value: 'medium', label: 'Medium', color: 'bg-orange-500 hover:bg-orange-400' },
  { value: 'hard', label: 'Hard', color: 'bg-red-500 hover:bg-red-400' },
  { value: 'extreme', label: 'Extreme', color: 'bg-purple-500 hover:bg-purple-400' },
  { value: 'deadly', label: 'Deadly', color: 'bg-red-900 hover:bg-red-800' },
];

/* ── Props ────────────────────────────────────────────────────────────── */
interface SongSelectProps {
  onStartGame: (
    file: File | Blob, 
    difficulty: Difficulty, 
    songId: string, 
    songName: string, 
    playbackRate?: number, 
    mods?: { auto?: boolean; speedMod?: number },
    externalNotes?: import('../../beatmap/BeatmapGenerator').BeatmapNote[],
    youtubeVideoId?: string,
    externalSpeedMap?: Array<{ time: number; multiplier: number }>
  ) => void;
  onStartBuiltMap?: (file: File, notes: import('../../beatmap/BeatmapGenerator').BeatmapNote[], songId: string, songName: string) => void;
  onEditBuiltMap?: (mapData: BuiltMapData) => void;
  menuLightMode?: boolean;
  isLoading: boolean;
  bestRecords: Record<string, {
    songId: string;
    songName: string;
    byDifficulty: Partial<Record<Difficulty, { bestScore: number; bestAccuracy: number; wins?: number; losses?: number }>>;
  }>;
  builtSongIds?: Set<string>;
  onOpenSettings?: () => void;
  onOpenBuilder?: () => void;
}

function fileNameToTitle(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

const DIFFICULTY_RANK: Record<Difficulty, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
  extreme: 4,
  deadly: 5,
};

function getHardestClearedDifficulty(
  byDifficulty?: Partial<Record<Difficulty, { bestScore: number; bestAccuracy: number }>>
): Difficulty | null {
  if (!byDifficulty) return null;

  let hardest: Difficulty | null = null;
  for (const difficulty of Object.keys(byDifficulty) as Difficulty[]) {
    if (!hardest || DIFFICULTY_RANK[difficulty] > DIFFICULTY_RANK[hardest]) {
      hardest = difficulty;
    }
  }

  return hardest;
}

const HARDEST_DIFFICULTY_STYLES: Record<Difficulty, string> = {
  easy: 'bg-green-500 text-white',
  medium: 'bg-orange-500 text-white',
  hard: 'bg-red-500 text-white',
  extreme: 'bg-purple-500 text-white',
  deadly: 'bg-red-900 text-white',
};

/* ── Component ────────────────────────────────────────────────────────── */
export const SongSelect = ({ onStartGame, onStartBuiltMap, onEditBuiltMap, menuLightMode = false, isLoading, bestRecords, builtSongIds, onOpenSettings, onOpenBuilder }: SongSelectProps) => {
  const [activeTab, setActiveTab] = useState<SongTab>('builtin');
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty | null>(null);
  const [personalSongs, setPersonalSongs] = useState<SongEntry[]>([]);
  const [builtMaps, setBuiltMaps] = useState<BuiltMapData[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [lastPlayedMap, setLastPlayedMap] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem('rhythm_last_played');
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  });
  const [songFilter, setSongFilter] = useState<'alphabetic' | 'lastPlayed' | 'longest' | 'shortest'>('alphabetic');
  const [songDurations, setSongDurations] = useState<Record<string, number>>({});
  const [ytQuery, setYtQuery] = useState('');
  // We avoid in-page API fetches to prevent CORS issues; searches open YouTube in a new tab.
  

  // --- Multiplayer pane component ---
  function MultiplayerPane() {
    const clientRef = useRef<SignalingClient | null>(null);
    const [roomCode, setRoomCode] = useState<string | null>(null);
    const [isHostMode, setIsHostMode] = useState(false);
    const [logs, setLogs] = useState<string[]>([]);
    const [pin, setPin] = useState('');
    const [displayName, setDisplayName] = useState<string>(() => {
      try { return localStorage.getItem('mp_display_name') || ''; } catch { return ''; }
    });
    const [toast, setToast] = useState<string | null>(null);

    const pushLog = (msg: string) => {
      console.log('[MP LOG]', msg);
      setLogs((s) => [...s, msg].slice(-200));
    };

    const showToast = (msg: string, ms = 3000) => {
      setToast(msg);
      window.setTimeout(() => setToast(null), ms);
    };

    const ensureClient = () => {
      if (clientRef.current) return clientRef.current;
      const c = new SignalingClient();
      clientRef.current = c;
      c.onMessage((type, payload, from) => {
        console.debug('[SIGNAL]', type, payload, from);
        pushLog(`${type}: ${typeof payload === 'object' ? JSON.stringify(payload) : String(payload)}`);
        if (type === 'connected') pushLog('Signaling: connected');
        if (type === 'created' || type === 'joined') {
          const room = payload?.room ?? c.room ?? null;
          setRoomCode(room);
          pushLog(`Room: ${room}`);
          // If we created the room, enter host lobby UI
          if (type === 'created') {
            setIsHostMode(true);
          }
        }
        if (type === 'error') {
          console.error('[SIGNAL ERROR]', payload);
        }
      });
      c.connect();
      pushLog('Signaling: connect() called');
      return c;
    };

    const generateRoomCode = (len = 6) => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let out = '';
      for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
      return out;
    };

    const handleHost = () => {
      try {
        // Generate a shareable room code immediately and show the lobby.
        const code = generateRoomCode();
        setIsHostMode(true);
        setRoomCode(code);
        pushLog(`Entering host lobby (room: ${code})`);

        const c = ensureClient();
        try { localStorage.setItem('mp_display_name', displayName); } catch {}
        try {
          // Ask the signaling server to create a room with our desired code.
          c.createRoom(code);
          // Announce our display name to peers via signaling (best-effort)
          try { c.broadcastData({ cmd: 'meta', displayName: displayName || 'Host' }); } catch {}
          pushLog(`Requested room creation for ${code}`);
        } catch (err) {
          console.error('createRoom failed', err);
          pushLog(`createRoom failed: ${(err as Error).message}`);
        }
      } catch (e) {
        console.error('Host error', e);
        pushLog(`Host error: ${(e as Error).message}`);
      }
    };

    const handleJoin = () => {
      try {
        const code = pin.trim().toUpperCase();
        if (!code) {
          pushLog('Join failed: no PIN entered');
          return;
        }
        const c = ensureClient();
        c.joinRoom(code);
        pushLog(`Join requested for ${code}`);
      } catch (e) {
        console.error('Join error', e);
        pushLog(`Join error: ${(e as Error).message}`);
      }
    };

    const handleLeave = () => {
      try {
        const c = clientRef.current;
        if (c && c.ws) {
          try { c.ws.close(); } catch {}
        }
        clientRef.current = null;
        setRoomCode(null);
        pushLog('Left room / disconnected');
      } catch (e) {
        console.error('Leave error', e);
      }
    };

    const handleStart = () => {
      try {
        if (!chosenFile) {
          pushLog('Start failed: no song selected');
          return;
        }

        const songName = chosenFile.name;
        const songId = `host-local-${Date.now()}`;

        // Build mods payload with only speedMod (no auto)
        const mods = { speedMod: mpSpeedMod };

        // If signaling is connected, broadcast the start command to peers.
        const c = clientRef.current;
        const wsOpen = !!(c && (c as any).ws && (c as any).ws.readyState === WebSocket.OPEN);
        if (wsOpen) {
          try {
            c.broadcastData({ cmd: 'start', ts: Date.now(), song: songName, songId, difficulty: mpDifficulty ?? 'medium', mods, hostName: displayName || 'Host' });
              pushLog('Broadcasted start to peers');
          } catch (err) {
            console.error('Broadcast failed', err);
            pushLog(`Broadcast failed: ${(err as Error).message}`);
          }
        } else {
            pushLog('Signaling not connected; starting local offline game only');
        }

        // Always start the local game for the host with chosen difficulty and speed mod.
        try {
          onStartGame(chosenFile, (mpDifficulty ?? 'medium') as Difficulty, songId, songName, undefined, { speedMod: mpSpeedMod });
          pushLog('Local host game started');
          showToast(`Started ${mpDifficulty ?? 'medium'} @ ${mpSpeedMod}x`);
        } catch (err) {
          console.error('Local start failed', err);
          pushLog(`Local start failed: ${(err as Error).message}`);
        }
      } catch (e) {
        console.error('Start error', e);
        pushLog(`Start error: ${(e as Error).message}`);
      }
    };

    const [chosenFile, setChosenFile] = useState<File | null>(null);
    const [mpDifficulty, setMpDifficulty] = useState<Difficulty | null>('medium');
    const [mpSpeedMod, setMpSpeedMod] = useState<number>(1);
    const fileRef = useRef<HTMLInputElement | null>(null);
    const handleChooseFile = () => {
      if (!fileRef.current) return;
      fileRef.current.click();
    };
    const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0] ?? null;
      if (f) {
        setChosenFile(f);
        pushLog(`Chosen file: ${f.name}`);
      }
    };

    if (isHostMode) {
      // Host lobby view (matches provided mockup) with requested styling
      const font = { fontFamily: 'Comic Sans MS, Comic Sans, cursive' };
      return (
        <div style={{ display: 'flex', gap: 40, alignItems: 'flex-start', width: '100%', justifyContent: 'space-between', ...font }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <button style={{ background: '#ffffff', color: '#000000', padding: '20px 48px', fontSize: 20, borderRadius: 12 }}>{displayName || 'Player 1'}</button>
            <button style={{ background: '#ffffff', color: '#000000', padding: '20px 48px', fontSize: 20, borderRadius: 12 }}>Player 2</button>
            <button style={{ background: '#ffffff', color: '#000000', padding: '20px 48px', fontSize: 20, borderRadius: 12 }}>Player 3</button>
            <button style={{ background: '#ffffff', color: '#000000', padding: '20px 48px', fontSize: 20, borderRadius: 12 }}>Player 4</button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24 }}>
            <input ref={fileRef} type="file" accept="audio/*" onChange={onFileChange} style={{ display: 'none' }} />
            <button onClick={handleChooseFile} style={{ background: '#dbeffc', color: '#000000', padding: '28px 54px', fontSize: 28, borderRadius: 12 }}>Choose song/mp3</button>
            {chosenFile && <div style={{ color: '#000000' }}>{chosenFile.name}</div>}

            {/* Difficulty picker shown after song selection */}
                {chosenFile && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
                <div style={{ fontSize: 16, color: '#fff', marginTop: 6 }}>Select difficulty</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['easy', 'medium', 'hard', 'extreme', 'deadly'].map((d) => (
                    <button
                      key={d}
                      onClick={() => setMpDifficulty(d as Difficulty)}
                      style={{
                        padding: '8px 12px',
                        borderRadius: 8,
                        background: mpDifficulty === d ? '#000' : '#fff',
                        color: mpDifficulty === d ? '#fff' : '#000',
                        fontFamily: 'Comic Sans MS, Comic Sans, cursive'
                      }}
                    >
                      {d}
                    </button>
                  ))}
                </div>

                <div style={{ marginTop: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
                  <div style={{ color: '#000' }}>Speed:</div>
                  <select value={mpSpeedMod} onChange={(e) => setMpSpeedMod(Number(e.target.value))} style={{ fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}>
                    <option value={0.5}>0.5x</option>
                    <option value={0.75}>0.75x</option>
                    <option value={1}>1x</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.5}>1.5x</option>
                    <option value={2}>2x</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ background: '#ffffff', padding: '12px 24px', fontSize: 20, color: '#000000', borderRadius: 8 }}>{roomCode ?? 'Game code'}</div>
              <button
                onClick={() => {
                  if (roomCode) {
                    try { navigator.clipboard.writeText(roomCode); showToast('Room code copied'); pushLog('Room code copied to clipboard'); } catch (e) { pushLog('Copy failed'); }
                  }
                }}
                style={{ padding: '8px 12px', borderRadius: 8 }}
              >
                Copy
              </button>
            </div>
              <button onClick={handleStart} style={{ background: '#000000', color: '#ffffff', padding: '18px 36px', fontSize: 22, borderRadius: 999 }}>start</button>
          </div>
        </div>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <input
            placeholder="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            style={{ width: 360, height: 40, fontSize: 16, textAlign: 'center', borderRadius: 8, border: '1px solid #0b1220', padding: '6px 10px', fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}
          />
          <div style={{ fontSize: 13, color: '#e6f0fb', opacity: 0.9 }}>{displayName ? `Name: ${displayName}` : 'Set display name to show above Host'}</div>
          <button
            onClick={handleHost}
            className="btn"
            style={{ background: '#dbeffc', color: '#071124', padding: '18px 72px', fontSize: 22, borderRadius: 12, fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}
          >
            Host
          </button>
        </div>

        <input
          placeholder="Enter PIN"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          style={{ width: 360, height: 56, fontSize: 20, textAlign: 'center', borderRadius: 12, border: '1px solid #0b1220', background: '#ffffff', color: '#071124', fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}
        />

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={handleJoin}
            className="btn"
            style={{ background: '#dbeffc', color: '#071124', padding: '18px 36px', fontSize: 18, borderRadius: 12, fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}
          >
            Join
          </button>

          <button
            onClick={handleLeave}
            className="btn"
            style={{ background: '#f8d7da', color: '#210712', padding: '12px 18px', fontSize: 14, borderRadius: 12, fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}
          >
            Disconnect
          </button>
        </div>

        <div style={{ width: 560, maxHeight: 200, overflow: 'auto', background: '#071124', color: '#e6f0fb', padding: 12, borderRadius: 12, fontFamily: 'Comic Sans MS, Comic Sans, cursive' }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Multiplayer Log</div>
          {roomCode && <div><strong>Room:</strong> {roomCode}</div>}
          <div>
            {logs.map((l, i) => (
              <div key={i} style={{ fontSize: 12, opacity: 0.95 }}>{l}</div>
            ))}
          </div>
        </div>
        {toast && (
          <div style={{ position: 'fixed', bottom: 20, right: 20, background: '#111827', color: '#fff', padding: '10px 14px', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.4)' }}>
            {toast}
          </div>
        )}
      </div>
    );
  }

  // YouTube search & import helpers
  const searchYouTube = async () => {
    // Avoid CORS issues by opening a YouTube search page in a new tab rather than calling public APIs.
    if (!ytQuery.trim()) return;
    const q = encodeURIComponent(ytQuery.trim());
    // Prefer opening YouTube search to avoid third-party CORS errors from Piped instances.
    try {
      const ytUrl = `https://www.youtube.com/results?search_query=${q}`;
      window.open(ytUrl, '_blank');
    } catch (e) {
      console.error('Failed to open search page', e);
      alert('Unable to open search in a new tab. Please open YouTube and search manually.');
    }
  };

  // Analyze a YouTube URL by asking the server to generate a heuristic beatmap.
  const [analyzeUrl, setAnalyzeUrl] = useState('');
  const [analyzeLoading, setAnalyzeLoading] = useState(false);
  const [analyzeResult, setAnalyzeResult] = useState<any | null>(null);

  const extractVideoId = (url: string): string | null => {
    if (/^[A-Za-z0-9_-]{11}$/.test(url)) return url;
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtu.be')) return u.pathname.split('/').filter(Boolean)[0] || null;
      const v = u.searchParams.get('v');
      if (v) return v;
      const seg = u.pathname.split('/').filter(Boolean);
      const idx = seg.findIndex(s => s === 'shorts' || s === 'embed');
      if (idx >= 0) return seg[idx + 1] || null;
    } catch { return null; }
    return null;
  };

  const analyzeYouTube = async () => {
    if (!analyzeUrl.trim()) return;
    setAnalyzeLoading(true);
    setAnalyzeResult(null);
    try {
      // 1. Try server-side analysis first (may work if proxy instances recover)
      const endpoint = (import.meta as any).env.DEV
        ? 'http://localhost:5001/rhythm-ai-a12e3/us-central1/app/analyze-youtube'
        : '/api/analyze-youtube';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: analyzeUrl.trim() }),
        signal: AbortSignal.timeout(30000),
      });
      if (resp.ok) {
        const json = await resp.json();
        setAnalyzeResult(json);
        return;
      }
      console.warn('Server analysis failed:', resp.status);
    } catch (e) {
      console.warn('Server analysis error:', e);
    }

    // 2. Server failed — generate heuristic beatmap + use YouTube IFrame for playback
    const videoId = extractVideoId(analyzeUrl.trim());
    if (!videoId) {
      setAnalyzeResult({ _error: 'Invalid YouTube URL' });
      setAnalyzeLoading(false);
      return;
    }

    // Use YouTube oEmbed to get the title
    let title = `YouTube ${videoId}`;
    try {
      const oembed = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`, { signal: AbortSignal.timeout(5000) });
      if (oembed.ok) {
        const data = await oembed.json();
        title = data.title || title;
      }
    } catch {}

    // Generate heuristic beatmap (YouTube IFrame will provide actual audio)
    const fallback = generateHeuristicBeatmapFromUrl(analyzeUrl.trim(), title);
    setAnalyzeResult({ ...fallback, _useYouTubePlayer: true });
    setAnalyzeLoading(false);
  };

  const [playLoading, setPlayLoading] = useState(false);
  const [ytDifficulty, setYtDifficulty] = useState<Difficulty>('medium');

  const handlePlayYouTube = async () => {
    if (!analyzeResult || !analyzeUrl.trim()) return;
    setPlayLoading(true);
    try {
      const videoId = extractVideoId(analyzeUrl.trim());

      // Convert timeMs to time (seconds) if needed by engine
      const mappedNotes = (analyzeResult.notes || []).map((n: any) => ({
        time: n.time != null ? n.time : (n.timeMs || 0) / 1000,
        lane: (n.lane || 0)
      }));

      // Use YouTube IFrame Player for playback (always works)
      onStartGame(
        new Blob(), // dummy blob — YouTubeAudioEngine handles audio
        ytDifficulty,
        `yt-${videoId || analyzeResult.videoId}`,
        analyzeResult.title || 'YouTube Song',
        1,
        { auto: autoModEnabled },
        mappedNotes,
        videoId || analyzeResult.videoId, // YouTube video ID triggers IFrame Player
        analyzeResult.speedMap // pass heuristic speed map
      );
    } catch (e) {
      console.error('Play failed', e);
      alert('Failed to start YouTube playback. Please try again.');
    } finally {
      setPlayLoading(false);
    }
  };

  const handleSaveYouTubeToPersonal = () => {
    if (!analyzeResult) return;
    const videoId = extractVideoId(analyzeUrl.trim());
    if (!videoId) return;
    const title = analyzeResult.title || `YouTube Song (${videoId})`;
    // Check if already saved
    const existingId = `yt-personal-${videoId}`;
    if (personalSongs.some((s) => s.id === existingId)) {
      alert('This YouTube song is already saved to Personal Songs.');
      return;
    }
    const newEntry: SongEntry = {
      id: existingId,
      name: title,
      source: 'personal',
      youtubeVideoId: videoId,
    };
    setPersonalSongs((prev) => [newEntry, ...prev]);
    alert(`"${title}" saved to Personal Songs!`);
  };

  function generateHeuristicBeatmapFromUrl(url: string, videoTitle?: string) {
    // Extract a video id if present to use as a pseudo-seed
    let vid = 'unknown';
    try {
      const m = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/) || url.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
      if (m && m[1]) vid = m[1];
    } catch {}

    const durationSeconds = 210; // 3.5 min reasonable default
    const bpm = 120;
    const beatSec = 60 / bpm;
    const notes = [] as any[];
    let t = 1.0; // start 1 second in
    let i = 0;

    // Create more musical patterns: alternating, doubles, runs
    const patterns = [
      [0], [1], [2], [3],           // singles
      [0], [2], [1], [3],           // alternating
      [0, 2], [1, 3],               // doubles
      [0], [1], [2], [3],           // singles again
      [3], [2], [1], [0],           // reverse run
      [0], [3], [1], [2],           // mixed
    ];

    while (t < durationSeconds - 1) {
      const pattern = patterns[i % patterns.length];
      for (const lane of pattern) {
        notes.push({ time: t, lane });
      }
      i++;
      t += beatSec;
    }

    // Generate heuristic speed map — simulate energy curves that build up
    // during choruses and calm down during verses. Uses a seeded oscillation
    // driven by the video ID so each song gets a unique but deterministic
    // energy profile. Calm baseline ~0.85, ramps up to 1.30x during peaks.
    const speedMap: Array<{ time: number; multiplier: number }> = [];
    let seedHash = 0;
    for (let c = 0; c < vid.length; c++) {
      seedHash = ((seedHash << 5) - seedHash + vid.charCodeAt(c)) | 0;
    }
    const seedF = (Math.abs(seedHash) % 10000) / 10000; // 0..1 deterministic seed
    const calmBase = 0.85;
    // Simulate verse/chorus structure with overlapping sine waves
    for (let s = 0; s < durationSeconds; s += 2) {
      // Primary wave: ~30s period (verse/chorus cycle)
      const wave1 = Math.sin((2 * Math.PI * s) / (28 + seedF * 10));
      // Secondary wave: ~12s period (build-ups within sections)
      const wave2 = Math.sin((2 * Math.PI * s) / (10 + seedF * 6)) * 0.3;
      // Gradual build-up from start of song
      const buildUp = Math.min(1, s / 30);
      // Calm-down towards end
      const windDown = s > durationSeconds - 20 ? Math.max(0.6, 1 - (s - (durationSeconds - 20)) / 25) : 1;
      // Combine: calm baseline, modulated by energy waves
      let mult = calmBase + (wave1 * 0.20 + wave2 * 0.10) * buildUp * windDown;
      mult = Math.max(0.60, Math.min(1.30, mult));
      speedMap.push({ time: s, multiplier: Number(mult.toFixed(3)) });
    }
    speedMap.unshift({ time: 0, multiplier: calmBase });

    return { videoId: vid, title: videoTitle || `YouTube Song (${vid})`, durationSeconds, bpm, notes, speedMap };
  }

  

  // Demo playback
  const demoAudioEngineRef = useRef<AudioEngine | null>(null);
  const demoTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [demoPlayingSongId, setDemoPlayingSongId] = useState<string | null>(null);
  const [showShop, setShowShop] = useState(false);
  const [showMods, setShowMods] = useState(false);
  const [modType, setModType] = useState<'none' | 'speed' | 'slow'>('none');
  const [modValue, setModValue] = useState<number>(1);
  // Auto mod toggle: when enabled, the engine will auto-play this song
  const [autoModEnabled, setAutoModEnabled] = useState<boolean>(false);

  // Load personal songs from IndexedDB on mount
  useEffect(() => {
    loadPersonalSongsFromDb()
      .then((songsFromDb) => setPersonalSongs(songsFromDb))
      .catch((error) => console.error('Failed to load personal songs from IndexedDB', error));
  }, []);

  // Load built maps from builder IDB
  useEffect(() => {
    loadBuilderMaps()
      .then((maps) => setBuiltMaps(maps.filter((m) => m.isFinished)))
      .catch(console.error);
  }, []);

  // Cleanup demo audio engine on unmount
  useEffect(() => {
    return () => {
      if (demoTimeoutRef.current) {
        clearTimeout(demoTimeoutRef.current);
      }
      demoAudioEngineRef.current?.dispose();
    };
  }, []);

  // Save personal songs to IndexedDB whenever they change
  useEffect(() => {
    savePersonalSongsToDb(personalSongs).catch((error) =>
      console.error('Failed to save personal songs to IndexedDB', error)
    );
  }, [personalSongs]);

  

  /* Derived */
  const builtSongEntries = useMemo<SongEntry[]>(() =>
    builtMaps.map((m) => ({
      id: m.id,
      name: m.songName,
      source: 'personal' as const,
      file: m.audioFile,
    })),
    [builtMaps]
  );

  const builtNotesLookup = useMemo<Map<string, BeatmapNote[]>>(() => {
    const map = new Map<string, BeatmapNote[]>();
    builtMaps.forEach((m) => map.set(m.id, m.notes));
    return map;
  }, [builtMaps]);

  const builtMapLookup = useMemo<Map<string, BuiltMapData>>(() => {
    const map = new Map<string, BuiltMapData>();
    builtMaps.forEach((m) => map.set(m.id, m));
    return map;
  }, [builtMaps]);

  const songs = useMemo(() => {
    if (activeTab === 'builtin') return BUILT_IN_SONGS;
    if (activeTab === 'personal') return [...builtSongEntries, ...personalSongs];
    if (activeTab === 'youtube') return YOUTUBE_SONGS;
    return YT_MP3_SONGS;
  }, [activeTab, personalSongs, builtSongEntries]);

  // Background load durations for songs that have a path or file but no known duration yet
  useEffect(() => {
    let active = true;
    const toLoad = songs.filter((s) => !songDurations[s.id] && (s.path || s.file));
    toLoad.forEach((song) => {
      try {
        if (song.file) {
          const url = URL.createObjectURL(song.file);
          const a = new Audio();
          a.preload = 'metadata';
          a.src = url;
          const onLoaded = () => {
            if (!active) return;
            setSongDurations((prev) => ({ ...prev, [song.id]: Math.round(a.duration) }));
            a.removeEventListener('loadedmetadata', onLoaded);
            URL.revokeObjectURL(url);
          };
          a.addEventListener('loadedmetadata', onLoaded);
        } else if (song.path) {
          const a = new Audio();
          a.preload = 'metadata';
          a.src = song.path;
          const onLoaded = () => {
            if (!active) return;
            setSongDurations((prev) => ({ ...prev, [song.id]: Math.round(a.duration) }));
            a.removeEventListener('loadedmetadata', onLoaded);
          };
          a.addEventListener('loadedmetadata', onLoaded);
        }
      } catch (err) {
        console.debug('Failed to prefetch duration for', song.id, err);
      }
    });

    return () => { active = false; };
  }, [songs, songDurations]);

  const sortedSongs = useMemo(() => {
    const list = [...songs];
    if (songFilter === 'alphabetic') {
      list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (songFilter === 'lastPlayed') {
      list.sort((a, b) => (lastPlayedMap[b.id] || 0) - (lastPlayedMap[a.id] || 0));
    } else if (songFilter === 'longest') {
      list.sort((a, b) => (songDurations[b.id] || 0) - (songDurations[a.id] || 0));
    } else if (songFilter === 'shortest') {
      list.sort((a, b) => (songDurations[a.id] || 0) - (songDurations[b.id] || 0));
    }
    return list;
  }, [songs, songFilter, lastPlayedMap, songDurations]);

  

  const selectedSong = useMemo(() => songs.find((s) => s.id === selectedSongId) ?? null, [songs, selectedSongId]);
  const selectedSongRecord = useMemo(
    () => (selectedSongId ? bestRecords[selectedSongId] : undefined),
    [bestRecords, selectedSongId]
  );
  const selectedIsBuilt = selectedSongId ? (builtSongIds?.has(selectedSongId) ?? false) : false;
  const canStart = selectedIsBuilt
    ? Boolean(selectedSong && selectedSong.file)
    : Boolean(selectedSong && selectedDifficulty && (selectedSong.file || selectedSong.path || selectedSong.youtubeVideoId));

  /* Handlers */
  const handleTabChange = useCallback((tab: SongTab) => {
    setActiveTab(tab);
    setSelectedSongId(null);
    setSelectedDifficulty(null);
  }, []);

  const playDemo = useCallback(async (song: SongEntry) => {
    // Stop any existing demo
    if (demoTimeoutRef.current) {
      clearTimeout(demoTimeoutRef.current);
      demoTimeoutRef.current = null;
    }
    demoAudioEngineRef.current?.stop();
    demoAudioEngineRef.current?.dispose();
    demoAudioEngineRef.current = null;
    setDemoPlayingSongId(null);

    try {
      // Create new demo engine
      const demoEngine = new AudioEngine({ volume: 0.3 }); // Lower volume for demo
      demoAudioEngineRef.current = demoEngine;

      // Load the song (skip demo for video files)
      if (song.file) {
        if (song.file.type.startsWith('video/')) {
          // Skip audio demo for video files
          return;
        }
        await demoEngine.load(song.file);
      } else if (song.path) {
        const response = await fetch(song.path);
        if (!response.ok) return;
        const blob = await response.blob();
        const file = new File([blob], song.path.split('/').pop() ?? 'song.mp3', { type: blob.type || 'audio/mpeg' });
        await demoEngine.load(file);
      } else {
        return; // No audio source
      }

      // Seek to a good demo position (random between 20% and 80% of song duration)
      const duration = demoEngine.getDuration();
      // Store duration (rounded seconds) for UI sorting/display
      try { setSongDurations((prev) => ({ ...prev, [song.id]: Math.round(duration) })); } catch {}
      const minPosition = duration * 0.2;
      const maxPosition = duration * 0.8;
      const demoStart = minPosition + Math.random() * (maxPosition - minPosition);
      demoEngine.seek(demoStart);

      // Set playing state
      setDemoPlayingSongId(song.id);

      // Play for 15 seconds
      await demoEngine.play();

      // Stop after 15 seconds
      demoTimeoutRef.current = setTimeout(() => {
        demoEngine.stop();
        demoEngine.dispose();
        demoAudioEngineRef.current = null;
        demoTimeoutRef.current = null;
        setDemoPlayingSongId(null);
      }, 15000);

    } catch (error) {
      console.error('Failed to play demo:', error);
      demoAudioEngineRef.current?.dispose();
      demoAudioEngineRef.current = null;
      setDemoPlayingSongId(null);
    }
  }, []);

  const handleSongSelect = useCallback((song: SongEntry) => {
    setSelectedSongId(song.id);
    setSelectedDifficulty(null);
    // Play demo
    playDemo(song);
    try {
      const next = { ...(lastPlayedMap || {}) };
      next[song.id] = Date.now();
      setLastPlayedMap(next);
      localStorage.setItem('rhythm_last_played', JSON.stringify(next));
    } catch {}
  }, [playDemo, lastPlayedMap]);

  const addPersonalFiles = useCallback((files: File[]) => {
    const mediaFiles = files.filter((file) => file.type.startsWith('audio/') || file.type.startsWith('video/'));
    if (!mediaFiles.length) return;

    const mapped: SongEntry[] = mediaFiles.map((file) => ({
      id: `personal-${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${file.name}`,
      name: fileNameToTitle(file.name),
      source: 'personal' as const,
      file,
    }));

    setPersonalSongs((prev) => [...mapped, ...prev]);
    setActiveTab('personal');
    setSelectedSongId(mapped[0].id);
    setSelectedDifficulty(null);
  }, []);

  const handleUploadFiles = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    addPersonalFiles(files);
    event.currentTarget.value = '';
  }, [addPersonalFiles]);

  const handleDropUpload = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
    const droppedFiles = Array.from(event.dataTransfer.files ?? []);
    addPersonalFiles(droppedFiles);
  }, [addPersonalFiles]);

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  }, [isDragOver]);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleStartGame = useCallback(async () => {
    if (!selectedSong) return;

    // Built map — use onStartBuiltMap instead
    if (selectedIsBuilt && selectedSong.file && onStartBuiltMap) {
      const builtNotes = builtNotesLookup.get(selectedSong.id);
      if (builtNotes) {
        onStartBuiltMap(selectedSong.file, builtNotes, selectedSong.id, selectedSong.name);
        return;
      }
    }

    if (!selectedDifficulty) return;

    // Determine playback rate and mods object
    const rate = modType === 'none' ? 1 : modValue;
    const mods = {
      auto: autoModEnabled,
      speedMod: modType === 'speed' ? modValue : undefined,
    } as const;

    // Handle personal songs with File objects
    if (selectedSong.file) {
      onStartGame(selectedSong.file, selectedDifficulty, selectedSong.id, selectedSong.name, rate, mods);
      return;
    }

    // Handle personal YouTube songs (saved from YouTube tab)
    if (selectedSong.youtubeVideoId) {
      onStartGame(
        new Blob(), // dummy blob — YouTubeAudioEngine handles audio
        selectedDifficulty,
        selectedSong.id,
        selectedSong.name,
        rate,
        mods,
        undefined,
        selectedSong.youtubeVideoId
      );
      return;
    }

    // Handle built-in songs with paths
    if (selectedSong.path) {
      try {
        const response = await fetch(selectedSong.path);
        if (!response.ok) {
          console.error('Failed to load song:', selectedSong.name);
          return;
        }
        const blob = await response.blob();
        const file = new File([blob], selectedSong.path.split('/').pop() ?? 'song.mp3', { type: blob.type || 'audio/mpeg' });
        onStartGame(file, selectedDifficulty, selectedSong.id, selectedSong.name, rate, mods);
      } catch (error) {
        console.error('Error loading song:', error);
      }
    }
  }, [onStartGame, onStartBuiltMap, selectedDifficulty, selectedSong, selectedIsBuilt, builtNotesLookup, autoModEnabled, modType, modValue]);

  const handleRenamePersonalSong = useCallback((songId: string) => {
    setPersonalSongs((prev) => {
      const target = prev.find((song) => song.id === songId);
      if (!target) return prev;

      const nextName = window.prompt('Rename song', target.name);
      if (!nextName) return prev;

      const trimmed = nextName.trim();
      if (!trimmed || trimmed === target.name) return prev;

      return prev.map((song) => (song.id === songId ? { ...song, name: trimmed } : song));
    });
  }, []);

  const handleRemovePersonalSong = useCallback((songId: string) => {
    setPersonalSongs((prev) => {
      const exists = prev.some((song) => song.id === songId);
      if (!exists) return prev;
      return prev.filter((song) => song.id !== songId);
    });

    if (selectedSongId === songId) {
      setSelectedSongId(null);
      setSelectedDifficulty(null);
    }
  }, [selectedSongId]);

  const handleDeleteBuiltMap = useCallback(async (songId: string) => {
    const confirmMsg = 'Are you sure you want to delete this map permanently? This cannot be undone.';
    if (!window.confirm(confirmMsg)) return;

    try {
      await deleteBuilderMap(songId);
      // Remove from built maps state
      setBuiltMaps((prev) => prev.filter((m) => m.id !== songId));
      // Also remove any personal song entries with same id
      setPersonalSongs((prev) => prev.filter((s) => s.id !== songId));

      if (selectedSongId === songId) {
        setSelectedSongId(null);
        setSelectedDifficulty(null);
      }
    } catch (err) {
      console.error('Failed to delete built map:', err);
      alert('Failed to delete map. See console for details.');
    }
  }, [selectedSongId]);

  /* ── Render ────────────────────────────────────────────────────────── */
  return (
    <div className={`menu-root ${menuLightMode ? 'menu-root--light' : ''} flex min-h-screen w-full flex-col bg-game-bg px-6 py-6 md:px-10 lg:px-16`}>

      {/* ── Top bar: site name + tabs + settings ── */}
      <nav className="mb-10 flex flex-wrap items-center gap-4">
        <h1
          className="mr-6 text-xl font-bold tracking-tight text-white cursor-pointer"
          role="button"
          tabIndex={0}
          onClick={() => {
            // If this component is visible, clicking the title should refresh
            // the page so the app returns to the menu / reloads state.
            try {
              window.location.reload();
            } catch (err) {
              // Fallback: set location.href
              window.location.href = window.location.href;
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              window.location.reload();
            }
          }}
        >
          Rhythm&nbsp;Ai
        </h1>

        {TAB_OPTIONS.map((tab) => {
          const isActive = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-white text-black'
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-3">
          <label
            htmlFor="personal-upload"
            className="cursor-pointer rounded-md border border-gray-600 px-3 py-1.5 text-sm text-gray-300 transition hover:border-white hover:text-white"
          >
            ＋ Upload
            <input
              id="personal-upload"
              type="file"
              accept="audio/*,video/*"
              multiple
              onChange={handleUploadFiles}
              className="hidden"
              aria-label="Upload personal songs or videos"
            />
          </label>

          {(import.meta as any).env.DEV && (
            <>
              <button
                onClick={() => setShowShop((s) => !s)}
                className="rounded-md border border-yellow-500 bg-yellow-500/10 px-3 py-1.5 text-sm font-medium text-yellow-300 transition hover:bg-yellow-500/20 hover:text-yellow-200"
              >
                🛒 Shop
              </button>
              {showShop && <ShopModal onClose={() => setShowShop(false)} />}
            </>
          )}

          {onOpenBuilder && (
            <button
              onClick={onOpenBuilder}
              className="rounded-md border border-blue-500 bg-blue-500/10 px-3 py-1.5 text-sm font-semibold text-blue-400 transition hover:bg-blue-500/20 hover:text-blue-300"
            >
              🛠 Map Builder
            </button>
          )}

          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="rounded-md border border-gray-600 px-3 py-1.5 text-sm text-gray-300 transition hover:border-white hover:text-white"
            >
              ⚙️ Settings
            </button>
          )}
        </div>
      </nav>

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDropUpload}
        className={`mb-6 rounded-xl border-2 border-dashed px-4 py-4 text-sm transition ${
          isDragOver
            ? 'border-sky-300 bg-sky-500/20 text-white'
            : 'border-gray-600 bg-game-panel/40 text-gray-300'
        }`}
      >
        Drag and drop an audio file here to upload into Personal. Then choose difficulty and Start to let AI analyze and create the beatmap.
      </div>

      {/* ── Main area: songs LEFT ↔ difficulty RIGHT ── */}
      <div className="flex flex-1 gap-10 lg:gap-20">

        {/* ── LEFT: Song list ── */}
        <section className="flex-1" style={{ overflow: 'visible' }}>
          <div className="mb-5 flex items-center gap-4">
            <h2 className="text-lg font-semibold text-white">Songs</h2>
            <select
              value={songFilter}
              onChange={(e) => setSongFilter(e.target.value as any)}
              className="rounded-md px-2 py-1 text-sm bg-game-panel/40 text-white"
              aria-label="Sort songs"
            >
              <option value="alphabetic">Alphabetic</option>
              <option value="lastPlayed">Last Played</option>
              <option value="longest">Longest</option>
              <option value="shortest">Shortest</option>
            </select>
          </div>

          {activeTab === 'youtube' ? (
            <div className="flex flex-col items-center justify-start gap-6 w-full">
              <div className="flex gap-2">
                <input value={ytQuery} onChange={(e) => setYtQuery(e.target.value)} placeholder="Search YouTube for songs..." className="rounded-md px-3 py-2 w-96 bg-game-panel/40 text-white" />
                <button onClick={() => searchYouTube()} className="rounded-md bg-sky-500 px-3 py-2">Search</button>
              </div>

              <div style={{ width: '100%', maxWidth: 760 }}>
                <div className="text-sm text-gray-300">Search will open results on YouTube in a new tab (no in-page search due to CORS).</div>
                <div className="mt-4 p-4 rounded-md bg-game-panel/30">
                  <div className="mb-2 text-sm text-gray-300">Or paste a YouTube link to auto-generate a beatmap (heuristic demo).</div>
                  <div className="flex gap-2">
                    <input value={analyzeUrl} onChange={(e) => setAnalyzeUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." className="rounded-md px-3 py-2 w-96 bg-game-panel/40 text-white" />
                    <button onClick={() => analyzeYouTube()} disabled={analyzeLoading} className="rounded-md bg-emerald-500 px-3 py-2 text-black">{analyzeLoading ? 'Analyzing…' : 'Analyze'}</button>
                  </div>
                  {analyzeResult && (
                    <div className="mt-3 text-sm text-gray-200">
                      <div><strong>Title:</strong> {analyzeResult.title}</div>
                      <div><strong>Duration:</strong> {Math.floor(analyzeResult.durationSeconds/60)}:{String(analyzeResult.durationSeconds%60).padStart(2,'0')}</div>
                      <div><strong>Estimated BPM:</strong> {analyzeResult.bpm}</div>
                      <div className="mt-2">Generated notes: {Array.isArray(analyzeResult.notes) ? analyzeResult.notes.length : 0}</div>

                      {/* Difficulty selector for YouTube songs */}
                      <div className="mt-3">
                        <div className="mb-1 text-xs text-gray-400 font-semibold uppercase tracking-wide">Difficulty</div>
                        <div className="flex gap-2 flex-wrap">
                          {DIFFICULTIES.map((d) => (
                            <button
                              key={d.value}
                              onClick={() => setYtDifficulty(d.value)}
                              className={`rounded-md px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
                                ytDifficulty === d.value
                                  ? `${d.color} text-white border-2 border-white shadow-[0_0_8px_rgba(255,255,255,0.3)]`
                                  : 'bg-game-panel/60 text-gray-300 border border-gray-600 hover:border-white hover:text-white'
                              }`}
                            >
                              {d.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      
                      <div className="flex gap-2 mt-4">
                        <button 
                          onClick={() => handlePlayYouTube()} 
                          disabled={playLoading}
                          className="flex-1 rounded-md bg-sky-500 px-4 py-2 font-bold text-white hover:bg-sky-400 disabled:opacity-50"
                        >
                          {playLoading ? 'Loading Audio...' : `▶ Play (${ytDifficulty.charAt(0).toUpperCase() + ytDifficulty.slice(1)})`}
                        </button>
                        <button
                          onClick={() => handleSaveYouTubeToPersonal()}
                          className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition"
                        >
                          💾 Save to Personal
                        </button>
                        <a className="rounded-md bg-game-panel/50 px-3 py-2 text-sm text-blue-300 underline" href={URL.createObjectURL(new Blob([JSON.stringify(analyzeResult, null, 2)], { type: 'application/json' }))} download={`beatmap-${analyzeResult.videoId}.json`}>JSON</a>
                      </div>
                    </div>
                  )}
                </div>
                <ul className="mt-4 space-y-3">
                  {/* Placeholder: results are available via Piped search page */}
                </ul>
              </div>

              {/* Server-side generation removed: user will open Piped page to download audio and import manually */}
            </div>
          ) : activeTab === 'multiplayer' ? (
            <div className="flex items-center justify-center h-full min-h-[400px]">
              <MultiplayerPane />
            </div>
          ) : activeTab === 'yt-mp3' ? (
            <div className="flex flex-col items-center justify-center h-full min-h-[400px] text-center">
              <p className="text-lg text-white mb-6 font-semibold">How to download a YouTube video:</p>
              <ol className="text-sm text-gray-300 list-decimal list-inside space-y-3 max-w-md">
                <li>Copy YouTube link</li>
                <li>Open <a href="https://cnvmp3.com/v51" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline hover:text-blue-300">https://cnvmp3.com/v51</a></li>
                <li>Paste YouTube link</li>
                <li>Select MP3 and 320kbps</li>
              </ol>
            </div>
          ) : (
            <div className="song-list flex flex-col gap-4 overflow-y-auto overflow-x-visible pr-8" style={{ maxHeight: '70vh' }}>
              {sortedSongs.length === 0 ? (
                <p className="text-sm text-gray-500">No songs in this tab yet.</p>
              ) : (
                sortedSongs.map((song) => (
                  <div key={song.id} className="relative max-w-[320px] w-full">
                    <button
                      onClick={() => handleSongSelect(song)}
                      className={`song-card ${song.id === selectedSongId ? 'song-card--selected' : ''} group relative rounded-xl border-2 bg-white px-5 py-5 text-left text-black shadow-sm w-full hover:shadow-lg hover:z-10`}
                      style={{ minHeight: '80px', background: song.id === 'b22' ? '#000' : undefined, color: song.id === 'b22' ? '#fff' : undefined }}
                      aria-pressed={song.id === selectedSongId}
                    >
                      <span className="block text-base font-black leading-tight pr-20" style={{ fontFamily: 'Comic Sans MS, Chalkboard SE, Comic Neue, cursive', color: 'inherit' }}>{song.name}</span>
                      <div className="mt-2 flex items-center gap-2 flex-wrap">
                        {(builtSongIds?.has(song.id)) && <span className="built-badge">Built</span>}
                        {demoPlayingSongId === song.id && <span className="demo-badge">▶️ DEMO</span>}
                        {(() => {
                          const record = bestRecords[song.id];
                          const hardest = getHardestClearedDifficulty(record?.byDifficulty);
                          return hardest ? (
                            <span className={`inline-block rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${HARDEST_DIFFICULTY_STYLES[hardest]}`}>Hardest: {hardest}</span>
                          ) : null;
                        })()}
                      </div>

                      {/* duration display bottom-right */}
                      {typeof songDurations[song.id] === 'number' && (
                        <div className="absolute right-4 bottom-3 text-sm text-gray-600">
                          {Math.floor(songDurations[song.id] / 60)}:{String(songDurations[song.id] % 60).padStart(2, '0')}
                        </div>
                      )}
                    </button>

                    {song.source === 'personal' && (
                      <div className="absolute right-2 top-2 z-20 flex items-center gap-1">
                        <button type="button" onClick={(e)=>{e.stopPropagation(); handleRenamePersonalSong(song.id);}} className="rounded-md border border-gray-500 bg-black/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-white transition hover:border-white">Rename</button>
                        {(builtSongIds?.has(song.id) && builtMapLookup.get(song.id) && onEditBuiltMap) && (
                          <button type="button" onClick={(e)=>{e.stopPropagation(); onEditBuiltMap(builtMapLookup.get(song.id)!);}} className="rounded-md border border-blue-500/70 bg-black/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-blue-200 transition hover:border-blue-400 hover:text-blue-100">Edit</button>
                        )}
                        {(builtSongIds?.has(song.id) && builtMapLookup.get(song.id)) ? (
                          <button type="button" onClick={(e)=>{e.stopPropagation(); handleDeleteBuiltMap(song.id);}} className="rounded-md border border-red-500/70 bg-black/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-red-300 transition hover:border-red-400 hover:text-red-200">Delete</button>
                        ) : (
                          <button type="button" onClick={(e)=>{e.stopPropagation(); handleRemovePersonalSong(song.id);}} className="rounded-md border border-red-500/70 bg-black/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-red-300 transition hover:border-red-400 hover:text-red-200">Remove</button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* ── RIGHT: Difficulty + Start (only show when song selected) ── */}
        {selectedSongId && (
          <aside className="w-72 shrink-0" style={{ zIndex: 1 }}>
            <div className="flex items-center justify-between">
              <h2 className="mb-5 text-lg font-semibold text-white">Difficulty</h2>
              <div>
                <button
                  onClick={() => setShowMods((s) => !s)}
                  className="rounded-md border border-indigo-500 bg-indigo-500/10 px-3 py-1 text-sm text-indigo-200 hover:bg-indigo-500/20"
                >
                  Mods
                </button>
              </div>
            </div>
            {showMods && (
              <div className="mb-4 rounded-md border border-gray-600 bg-game-panel p-3">
                <div className="mb-2 text-sm text-gray-300 font-semibold">Mods</div>
                <div className="flex items-center gap-3 mb-3">
                  <label className="text-sm text-gray-200">Auto🤖</label>
                  <input type="checkbox" checked={autoModEnabled} onChange={() => setAutoModEnabled((s) => !s)} />
                </div>
                <div className="flex items-center gap-3 mb-2">
                  <label className="text-sm text-gray-200">None</label>
                  <input type="radio" name="mod" checked={modType === 'none'} onChange={() => { setModType('none'); setModValue(1); }} />
                  <label className="text-sm text-gray-200">Speed Up</label>
                  <input type="radio" name="mod" checked={modType === 'speed'} onChange={() => { setModType('speed'); setModValue(1.25); }} />
                  <label className="text-sm text-gray-200">Slow Down</label>
                  <input type="radio" name="mod" checked={modType === 'slow'} onChange={() => { setModType('slow'); setModValue(0.9); }} />
                </div>
                <div>
                  {modType === 'speed' && (
                    <div className="flex items-center gap-3">
                      <input type="range" min={1.1} max={20} step={0.01} value={modValue} onChange={(e) => setModValue(Number(e.target.value))} />
                      <div className="text-sm text-gray-300">{modValue.toFixed(2)}x</div>
                    </div>
                  )}
                  {modType === 'speed' && (
                    <div className="mt-2 flex items-center gap-2">
                      { [1, 2, 5, 10, 20].map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setModValue(v)}
                          className={`rounded px-2 py-1 text-sm ${modValue === v ? 'bg-indigo-600 text-white' : 'bg-black/30 text-gray-200'}`}
                        >
                          {v}x
                        </button>
                      )) }
                    </div>
                  )}
                  {modType === 'slow' && (
                    <div className="flex items-center gap-3">
                      <input type="range" min={0.1} max={0.9} step={0.01} value={modValue} onChange={(e) => setModValue(Number(e.target.value))} />
                      <div className="text-sm text-gray-300">{modValue.toFixed(2)}x</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-3">
              {DIFFICULTIES.map((d) => {
                const isActive = d.value === selectedDifficulty;
                const difficultyRecord = selectedSongRecord?.byDifficulty?.[d.value];
                return (
                  <div key={d.value}>
                    <button
                      onClick={() => setSelectedDifficulty(d.value)}
                      className={`
                        w-full rounded-xl border-2 px-5 py-4 text-left text-base font-bold uppercase tracking-wider text-white
                        transition-all duration-200 ease-out
                        hover:-translate-y-0.5 hover:shadow-md
                        ${isActive
                          ? `${d.color} border-white shadow-[0_0_12px_rgba(255,255,255,0.4)]`
                          : 'border-gray-600 bg-game-panel hover:border-white'}
                      `}
                      aria-pressed={isActive}
                    >
                      {d.label}
                    </button>
                    {difficultyRecord && (
                      <span className="mt-1 block px-1 text-xs text-gray-300 font-medium">
                        Best: {difficultyRecord.bestScore.toLocaleString()} · {difficultyRecord.bestAccuracy.toFixed(2)}%
                        <span style={{ marginLeft: 8 }} className="wl">
                          <span className="wl-win">W:{difficultyRecord.wins ?? 0}</span>
                          <span style={{ margin: '0 6px' }}>/</span>
                          <span className="wl-loss">L:{difficultyRecord.losses ?? 0}</span>
                        </span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={!canStart || isLoading}
              onClick={handleStartGame}
              className="mt-8 w-full rounded-xl bg-emerald-500 px-5 py-4 text-base font-bold uppercase tracking-wide text-black transition hover:bg-emerald-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Start game with selected song and difficulty"
              style={{ pointerEvents: (!canStart || isLoading) ? 'none' : 'auto' }}
            >
              {isLoading ? 'Analyzing…' : 'Start Game'}
            </button>
          </aside>
        )}
      </div>
    </div>
  );
};

SongSelect.displayName = 'SongSelect';
