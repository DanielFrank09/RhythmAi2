import { useCallback, useMemo, useState, useEffect, useRef, type ChangeEvent, type DragEvent } from 'react';
import { useIsMobile } from '../../hooks/useIsMobile'; // MOBILE: responsive breakpoint
import type { Difficulty, BeatmapNote } from '../../beatmap/BeatmapGenerator';
import { getRank } from '../../engine/RankSystem';
import { loadBuilderMaps, deleteBuilderMap, type BuiltMapData } from './builderStorage';
import ShopModal from './ShopModal';
import { useFirestoreProfile } from '../../hooks/useFirestoreProfile';
import { getBackgroundSkin } from '../../engine/cosmetics';
import { AudioEngine } from '../../audio/AudioEngine';
import { MultiplayerManager, type MultiplayerEvent, type MultiplayerSongInfo } from '../../multiplayer/MultiplayerManager';
import { CiShop } from 'react-icons/ci';
import { isElectron as isElectronEnv } from '../../lib/localSongLibrary';
import { computeSongId } from '../../lib/songId';

/* ── Song source tab type ─────────────────────────────────────────────── */
type SongTab = 'builtin' | 'personal' | 'youtube' | 'multiplayer' | 'old-website';

interface SongEntry {
  id: string;
  name: string;
  source: SongTab;
  path?: string;
  file?: File;
  youtubeVideoId?: string;
  songId?: string;           // djb2-based deterministic ID for multiplayer matching
  duration?: number;         // audio duration in seconds
}

interface PersonalSongRecord {
  id: string;
  name: string;
  file?: File;
  youtubeVideoId?: string;
  songId?: string;
  duration?: number;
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
          songId: record.songId,
          duration: record.duration,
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
        store.put({ id: song.id, name: song.name, file: song.file, youtubeVideoId: song.youtubeVideoId, songId: song.songId, duration: song.duration } satisfies PersonalSongRecord);
      }
    });

    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

/** Helper: get audio duration from a File via the Audio element. */
function getAudioDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.addEventListener('loadedmetadata', () => {
      const dur = audio.duration;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) ? dur : 0);
    });
    audio.addEventListener('error', () => {
      URL.revokeObjectURL(url);
      reject(new Error('Cannot read audio duration'));
    });
    audio.src = url;
  });
}

/**
 * Search IndexedDB personal songs for one whose songId matches.
 * Falls back to name matching if songId is not yet populated.
 */
async function checkLocalLibraryForSongId(targetSongId: string, targetName: string): Promise<SongEntry | null> {
  const songs = await loadPersonalSongsFromDb();
  // Primary: exact songId match
  const byId = songs.find(s => s.songId && s.songId === targetSongId);
  if (byId) return byId;
  // Fallback: name match (for songs stored before songId was added)
  const byName = songs.find(s => s.name === targetName);
  return byName ?? null;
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
  { id: 'b24', name: 'ROSÉ & Bruno Mars - APT.', source: 'builtin', path: '/music/ROSÉ & Bruno Mars - APT. 0.mp3' },
];



const TAB_OPTIONS: { id: SongTab; label: string }[] = [
  { id: 'builtin', label: 'Built In' },
  { id: 'personal', label: 'Personal' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'multiplayer', label: 'Multiplayer' },
  { id: 'old-website', label: 'Old Website' },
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
  onStartBuiltMap?: (file: File, notes: import('../../beatmap/BeatmapGenerator').BeatmapNote[], songId: string, songName: string, speedMap?: Array<{ time: number; multiplier: number }>) => void;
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
  /** Shared MultiplayerManager instance from App */
  mpManager?: MultiplayerManager;
  /** Callback when multiplayer game should start (host & guest) */
  onMultiplayerStart?: (songPathOrFile: string | File, songName: string, difficulty: Difficulty, role: 'host' | 'guest', startAt?: number) => void;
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
export const SongSelect = ({ onStartGame, onStartBuiltMap, onEditBuiltMap, menuLightMode = false, isLoading, bestRecords, builtSongIds, onOpenSettings, onOpenBuilder, mpManager, onMultiplayerStart }: SongSelectProps) => {
  // MOBILE: returns true when viewport width < 768px
  const isMobile = useIsMobile();
  const { balance, ownedItems, activeCosmetics, purchaseItem, equipItem } = useFirestoreProfile();
  const [activeTab, setActiveTab] = useState<SongTab>('builtin');
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty | null>(null);
  const difficultyPanelRef = useRef<HTMLElement>(null); // MOBILE: scroll difficulty panel into view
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
  

  // --- Multiplayer pane component (PeerJS-based) ---
  function MultiplayerPane() {
    const [lobbyState, setLobbyState] = useState<string>(mpManager?.getState() ?? 'idle');
    const [roomCode, setRoomCode] = useState<string>(mpManager?.getRoomCode() ?? '');
    const [pin, setPin] = useState('');
    const [displayName, setDisplayName] = useState<string>(() => {
      try { return localStorage.getItem('mp_display_name') || ''; } catch { return ''; }
    });
    const [opponentName, setOpponentName] = useState<string>('');
    const [error, setError] = useState<string | null>(null);
    const [connecting, setConnecting] = useState(false);
    const [chosenSongId, setChosenSongId] = useState<string | null>(null);
    const [mpDifficulty, setMpDifficulty] = useState<Difficulty>('medium');
    const [opponentConnected, setOpponentConnected] = useState(false);
    const [customMpFile, setCustomMpFile] = useState<File | null>(null);
    const [guestSongInfo, setGuestSongInfo] = useState<MultiplayerSongInfo | null>(null);
    const [guestSongMissing, setGuestSongMissing] = useState(false);
    const [toast, setToast] = useState<string | null>(null);

    const showToast = (msg: string, ms = 3000) => {
      setToast(msg);
      window.setTimeout(() => setToast(null), ms);
    };

    const font = { fontFamily: 'Comic Sans MS, Comic Sans, cursive' };

    // Subscribe to MultiplayerManager events
    useEffect(() => {
      if (!mpManager) return;
      const unsub = mpManager.on((event: MultiplayerEvent) => {
        setLobbyState(mpManager.getState());
        setRoomCode(mpManager.getRoomCode());

        if (event.kind === 'opponent-connected') {
          setOpponentConnected(true);
          setConnecting(false);
          showToast('Opponent connected!');
        }
        if (event.kind === 'opponent-disconnected') {
          setOpponentConnected(false);
          setOpponentName('');
          showToast('Opponent disconnected');
        }
        if (event.kind === 'song-info') {
          // Guest received song metadata from host (no audio bytes)
          const info = event.data;
          setGuestSongInfo(info);
          setGuestSongMissing(false);

          if (info.isBuiltIn) {
            // Built-in song — guest has it too
            mpManager.sendGuestReady();
          } else {
            // Custom song — check local library by songId (with name fallback)
            checkLocalLibraryForSongId(info.songId, info.songName).then(match => {
              if (match) {
                mpManager.sendGuestReady();
              } else {
                setGuestSongMissing(true);
                // Don't send guest-ready — game is blocked
              }
            }).catch(() => {
              setGuestSongMissing(true);
            });
          }
        }
        if (event.kind === 'start-game') {
          // Guest: host started the game — trigger game start
          if (guestSongInfo && onMultiplayerStart) {
            const { startAt } = event;
            if (guestSongInfo.isBuiltIn && guestSongInfo.builtInPath) {
              // Built-in song — load by path
              const builtIn = BUILT_IN_SONGS.find(s => s.path === guestSongInfo.builtInPath);
              if (builtIn?.path) {
                onMultiplayerStart(builtIn.path, builtIn.name, guestSongInfo.difficulty, 'guest', startAt);
              }
            } else {
              // Custom song — find in guest's personal songs by songId (with name fallback)
              checkLocalLibraryForSongId(guestSongInfo.songId, guestSongInfo.songName).then(match => {
                if (match?.file) {
                  onMultiplayerStart(match.file, match.name, guestSongInfo.difficulty, 'guest', startAt);
                } else if (match?.youtubeVideoId) {
                  setError('Cannot play this custom song — YouTube songs must be added to your library first.');
                } else {
                  setError('Song not found in your library.');
                }
              }).catch(() => {
                setError('Failed to load personal songs.');
              });
            }
          }
        }
        if (event.kind === 'error') {
          setError(event.message);
          setConnecting(false);
        }
        if (event.kind === 'state-change') {
          setLobbyState(event.state);
        }
      });
      return unsub;
    }, [mpManager, guestSongInfo, onMultiplayerStart]);

    const handleHost = async () => {
      if (!mpManager) return;
      try {
        localStorage.setItem('mp_display_name', displayName);
      } catch {}
      setError(null);
      setConnecting(true);
      try {
        const code = await mpManager.createRoom();
        setRoomCode(code);
        setLobbyState(mpManager.getState());
        setConnecting(false);
      } catch (e) {
        setError((e as Error).message);
        setConnecting(false);
      }
    };

    const handleJoin = async () => {
      if (!mpManager) return;
      const code = pin.trim().toUpperCase();
      if (!code) { setError('Enter a room code'); return; }
      try {
        localStorage.setItem('mp_display_name', displayName);
      } catch {}
      setError(null);
      setConnecting(true);
      try {
        await mpManager.joinRoom(code);
        setRoomCode(code);
        setOpponentConnected(true);
        setLobbyState(mpManager.getState());
        setConnecting(false);
      } catch (e) {
        setError((e as Error).message);
        setConnecting(false);
      }
    };

    const handleLeave = () => {
      mpManager?.cleanup();
      setLobbyState('idle');
      setRoomCode('');
      setOpponentConnected(false);
      setOpponentName('');
      setGuestSongInfo(null);
      setGuestSongMissing(false);
      setChosenSongId(null);
    };

    const handleHostStart = async () => {
      if (!mpManager) return;

      // Custom / personal song path (metadata only — NO upload)
      if (customMpFile) {
        try {
          setConnecting(true);
          // Get audio duration for songId computation
          const duration = await new Promise<number>((resolve, reject) => {
            const audio = new Audio();
            audio.addEventListener('loadedmetadata', () => resolve(audio.duration));
            audio.addEventListener('error', () => reject(new Error('Cannot read audio duration')));
            audio.src = URL.createObjectURL(customMpFile);
          });
          const songName = customMpFile.name.replace(/\.[^.]+$/, '');
          const songId = computeSongId(customMpFile.name, duration);

          mpManager.sendSongInfo({
            songName,
            songId,
            difficulty: mpDifficulty,
            duration: Math.round(duration),
            isBuiltIn: false,
          });
          await new Promise(r => setTimeout(r, 600));
          const startAt = mpManager.startGame();
          setConnecting(false);
          if (onMultiplayerStart) {
            onMultiplayerStart(customMpFile, songName, mpDifficulty, 'host', startAt);
          }
        } catch (err) {
          setConnecting(false);
          setError((err as Error).message);
        }
        return;
      }

      // Built-in song path
      if (!chosenSongId) return;
      const song = BUILT_IN_SONGS.find(s => s.id === chosenSongId);
      if (!song?.path) return;

      mpManager.sendSongInfo({
        songName: song.name,
        songId: song.id,        // built-in songs use their static ID
        difficulty: mpDifficulty,
        duration: 0,            // not needed for built-in matching
        isBuiltIn: true,
        builtInPath: song.path,
      });

      await new Promise(r => setTimeout(r, 600));
      const startAt = mpManager.startGame();

      if (onMultiplayerStart) {
        onMultiplayerStart(song.path, song.name, mpDifficulty, 'host', startAt);
      }
    };

    const isHost = mpManager?.getRole() === 'host';
    const isInLobby = lobbyState === 'creating' || lobbyState === 'waiting-song' || lobbyState === 'waiting-guest-ready' || lobbyState === 'ready';
    const isGuestInLobby = lobbyState === 'waiting-song' || lobbyState === 'waiting-guest-ready' || lobbyState === 'ready';

    // ── LOBBY VIEW (both host and guest see this after connecting) ──
    if (isInLobby || isGuestInLobby) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24, width: '100%', ...font }}>
          {/* Room code banner */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ background: '#fff', color: '#000', padding: '10px 24px', fontSize: 22, fontWeight: 700, borderRadius: 10, letterSpacing: 3 }}>
                {roomCode}
              </div>
              <button onClick={() => {
                try { navigator.clipboard.writeText(roomCode); showToast('Code copied!'); } catch {}
              }} style={{ padding: '8px 14px', borderRadius: 8, background: '#333', color: '#fff', ...font }}>Copy</button>
            </div>
            <button onClick={handleLeave} style={{ padding: '8px 16px', borderRadius: 8, background: '#ef4444', color: '#fff', ...font }}>Leave</button>
          </div>

          {/* Players */}
          <div style={{ display: 'flex', gap: 16 }}>
            <div style={{ flex: 1, background: '#22c55e', color: '#000', padding: '16px 24px', borderRadius: 12, fontSize: 18, fontWeight: 700 }}>
              {isHost ? '👑 ' : ''}{displayName || 'Player 1'} {isHost ? '(Host)' : '(You)'}
            </div>
            <div style={{ flex: 1, background: opponentConnected ? '#3b82f6' : '#333', color: opponentConnected ? '#fff' : '#666', padding: '16px 24px', borderRadius: 12, fontSize: 18, fontWeight: 700 }}>
              {opponentConnected ? (isHost ? `${opponentName || 'Player 2'} (Guest)` : `${opponentName || 'Host'}`) : 'Waiting for opponent...'}
            </div>
          </div>

          {/* Song selection (host only) or song info (guest) */}
          {isHost ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Choose a song:</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
                {BUILT_IN_SONGS.map(song => (
                  <button
                    key={song.id}
                    onClick={() => { setChosenSongId(song.id); setCustomMpFile(null); }}
                    style={{
                      padding: '10px 16px',
                      borderRadius: 10,
                      border: chosenSongId === song.id && !customMpFile ? '2px solid #22c55e' : '2px solid #444',
                      background: chosenSongId === song.id && !customMpFile ? '#22c55e' : '#1a1a2e',
                      color: chosenSongId === song.id && !customMpFile ? '#000' : '#fff',
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      ...font,
                    }}
                  >
                    {song.name}
                  </button>
                ))}
              </div>

              {/* Custom song upload */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <label style={{
                  padding: '10px 20px', borderRadius: 10, background: customMpFile ? '#8b5cf6' : '#374151',
                  color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer', ...font,
                }}>
                  {customMpFile ? `✓ ${customMpFile.name}` : '📁 Use Custom Song (MP3)'}
                  <input
                    type="file"
                    accept="audio/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) { setCustomMpFile(f); setChosenSongId(null); }
                    }}
                  />
                </label>
                {customMpFile && (
                  <button onClick={() => setCustomMpFile(null)} style={{ padding: '6px 12px', borderRadius: 8, background: '#ef4444', color: '#fff', fontSize: 12, ...font }}>Remove</button>
                )}
              </div>

              {/* Difficulty picker */}
              <div style={{ display: 'flex', gap: 8 }}>
                {(['easy', 'medium', 'hard', 'extreme', 'deadly'] as Difficulty[]).map(d => (
                  <button
                    key={d}
                    onClick={() => setMpDifficulty(d)}
                    style={{
                      padding: '8px 16px',
                      borderRadius: 8,
                      background: mpDifficulty === d ? '#000' : '#fff',
                      color: mpDifficulty === d ? '#fff' : '#000',
                      fontWeight: 700,
                      ...font,
                    }}
                  >
                    {d}
                  </button>
                ))}
              </div>

              {/* Start button */}
              <button
                onClick={handleHostStart}
                disabled={(!chosenSongId && !customMpFile) || !opponentConnected || connecting}
                style={{
                  padding: '16px 40px',
                  borderRadius: 999,
                  background: ((!chosenSongId && !customMpFile) || !opponentConnected || connecting) ? '#555' : '#22c55e',
                  color: ((!chosenSongId && !customMpFile) || !opponentConnected || connecting) ? '#999' : '#000',
                  fontSize: 22,
                  fontWeight: 700,
                  cursor: ((!chosenSongId && !customMpFile) || !opponentConnected || connecting) ? 'not-allowed' : 'pointer',
                  ...font,
                }}
              >
                {!opponentConnected ? 'Waiting for opponent...' : connecting ? 'Starting...' : (!chosenSongId && !customMpFile) ? 'Pick a song' : 'Start Game'}
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              {guestSongInfo ? (
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: guestSongMissing ? '#ef4444' : '#22c55e' }}>Song: {guestSongInfo.songName}</div>
                  <div style={{ fontSize: 16, color: '#fff', marginTop: 4 }}>Difficulty: {guestSongInfo.difficulty}</div>
                  {guestSongMissing ? (
                    <div style={{ marginTop: 12, padding: '12px 20px', background: '#7f1d1d', borderRadius: 10, color: '#fca5a5', fontSize: 14, lineHeight: 1.5 }}>
                      <strong>You don't have this song.</strong><br />
                      Ask the host to pick a built-in song, or add <em>"{guestSongInfo.songName}"</em> to your Personal songs tab before playing.
                    </div>
                  ) : (
                    <div style={{ fontSize: 14, color: '#aaa', marginTop: 8 }}>Waiting for host to start...</div>
                  )}
                </div>
              ) : (
                <div style={{ fontSize: 16, color: '#aaa' }}>Waiting for host to pick a song...</div>
              )}
            </div>
          )}

          {error && <div style={{ color: '#ef4444', fontSize: 14 }}>{error}</div>}
          {toast && (
            <div style={{ position: 'fixed', bottom: 20, right: 20, background: '#111827', color: '#fff', padding: '10px 14px', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.4)', ...font }}>
              {toast}
            </div>
          )}
        </div>
      );
    }

    // ── INITIAL VIEW (host/join selection) ──
    return (
      // MOBILE: stretch alignment so inputs+buttons fill the pane width on narrow screens
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMobile ? 'stretch' : 'center', gap: 18, width: '100%', ...font }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMobile ? 'stretch' : 'center', gap: 8 }}>
          {/* MOBILE: full-width display-name input (capped at 360px on desktop) */}
          <input
            placeholder="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            style={{ width: 'min(360px, 100%)', height: 44, fontSize: 16, textAlign: 'center', borderRadius: 8, border: '1px solid #0b1220', padding: '6px 10px', color: '#000000', ...font }}
          />
          <div style={{ fontSize: 13, color: '#e6f0fb', opacity: 0.9 }}>{displayName ? `Name: ${displayName}` : 'Set display name'}</div>
          {/* MOBILE: 44px min-height touch target, full-width on mobile */}
          <button
            onClick={handleHost}
            disabled={connecting}
            className="btn"
            style={{ background: '#dbeffc', color: '#071124', padding: '14px 72px', fontSize: 22, borderRadius: 12, minHeight: 44, width: isMobile ? '100%' : undefined, ...font, opacity: connecting ? 0.6 : 1 }}
          >
            {connecting ? 'Creating...' : 'Host'}
          </button>
        </div>

        {/* MOBILE: divider spans full width (capped at 360px on desktop) */}
        <div style={{ width: 'min(360px, 100%)', height: 2, background: '#333', margin: '4px 0' }} />

        {/* MOBILE: full-width room-code input */}
        <input
          placeholder="Enter Room Code"
          value={pin}
          onChange={(e) => setPin(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === 'Enter') handleJoin(); }}
          style={{ width: 'min(360px, 100%)', height: 56, fontSize: 20, textAlign: 'center', borderRadius: 12, border: '1px solid #0b1220', background: '#ffffff', color: '#071124', letterSpacing: 3, ...font }}
        />
        {/* MOBILE: 44px min-height touch target, full-width on mobile */}
        <button
          onClick={handleJoin}
          disabled={connecting}
          className="btn"
          style={{ background: '#dbeffc', color: '#071124', padding: '14px 52px', fontSize: 18, borderRadius: 12, minHeight: 44, width: isMobile ? '100%' : undefined, ...font, opacity: connecting ? 0.6 : 1 }}
        >
          {connecting ? 'Joining...' : 'Join'}
        </button>

        {error && <div style={{ color: '#ef4444', fontSize: 14, marginTop: 4 }}>{error}</div>}
        {toast && (
          <div style={{ position: 'fixed', bottom: 20, right: 20, background: '#111827', color: '#fff', padding: '10px 14px', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.4)', ...font }}>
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

      // App.tsx will generate a proper difficulty-scaled beatmap using
      // YouTubeBeatmapGenerator after the YouTube player loads and
      // provides the actual song duration. We just pass the video ID.
      onStartGame(
        new Blob(), // dummy blob — YouTubeAudioEngine handles audio
        ytDifficulty,
        `yt-${videoId || analyzeResult.videoId}`,
        analyzeResult.title || 'YouTube Song',
        1,
        { auto: autoModEnabled },
        undefined, // notes generated in App.tsx with actual duration
        videoId || analyzeResult.videoId, // YouTube video ID triggers IFrame Player
        undefined, // speed map generated in App.tsx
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
    // Extract video id for use as seed and reference
    let vid = 'unknown';
    try {
      const m = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/) || url.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
      if (m && m[1]) vid = m[1];
    } catch {}

    // Note: Actual beatmap generation now happens in App.tsx using
    // YouTubeBeatmapGenerator after the YouTube player loads and we
    // know the real song duration. This function only provides
    // metadata for the UI preview. Empty notes/speedMap are fine here
    // since they'll be replaced with properly generated ones.
    return {
      videoId: vid,
      title: videoTitle || `YouTube Song (${vid})`,
      durationSeconds: 210,
      bpm: 120,
      notes: [] as any[],
      speedMap: [] as Array<{ time: number; multiplier: number }>,
    };
  }

  

  // Demo playback
  const demoAudioEngineRef = useRef<AudioEngine | null>(null);
  const demoTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [demoPlayingSongId, setDemoPlayingSongId] = useState<string | null>(null);
  const [demoIsPaused, setDemoIsPaused] = useState(false);
  const [showShop, setShowShop] = useState(false);
  const [showMods, setShowMods] = useState(false);
  const [modType, setModType] = useState<'none' | 'speed' | 'slow'>('none');
  const [modValue, setModValue] = useState<number>(1);
  // Auto mod toggle: when enabled, the engine will auto-play this song
  const [autoModEnabled, setAutoModEnabled] = useState<boolean>(false);

  // Load personal songs from IndexedDB (web) or filesystem (Electron) on mount
  useEffect(() => {
    if (isElectronEnv()) {
      // Electron: load from local filesystem
      const api = (window as any).electronAPI;
      if (api?.listLocalSongs) {
        api.listLocalSongs().then((localSongs: any[]) => {
          const mapped: SongEntry[] = localSongs.map((s: any) => ({
            id: `local-${s.filename}`,
            name: s.name,
            source: 'personal' as const,
            path: `local-song://${encodeURIComponent(s.path)}`,
          }));
          setPersonalSongs(mapped);
        }).catch((err: unknown) => console.error('Failed to load local songs', err));
      }
    } else {
      loadPersonalSongsFromDb()
        .then((songsFromDb) => setPersonalSongs(songsFromDb))
        .catch((error) => console.error('Failed to load personal songs from IndexedDB', error));
    }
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

  // Save personal songs to IndexedDB whenever they change (web only — Electron uses filesystem)
  useEffect(() => {
    if (isElectronEnv()) return; // Electron songs are managed by the filesystem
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

  const builtSpeedMapLookup = useMemo<Map<string, Array<{ time: number; multiplier: number }>>>(() => {
    const map = new Map<string, Array<{ time: number; multiplier: number }>>();
    builtMaps.forEach((m) => { if (m.speedMap?.length) map.set(m.id, m.speedMap); });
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
    return [];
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

  const showsSongList = activeTab === 'builtin' || activeTab === 'personal';

  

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
    if (tab === 'old-website') {
      window.open('/old/', '_blank', 'noopener,noreferrer');
      return;
    }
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
    setDemoIsPaused(false);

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
        setDemoIsPaused(false);
      }, 15000);

    } catch (error) {
      console.error('Failed to play demo:', error);
      demoAudioEngineRef.current?.dispose();
      demoAudioEngineRef.current = null;
      setDemoPlayingSongId(null);
      setDemoIsPaused(false);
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
    // MOBILE: scroll difficulty panel into view after React re-renders the aside
    requestAnimationFrame(() => {
      difficultyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, [playDemo, lastPlayedMap]);

  const addPersonalFiles = useCallback(async (files: File[]) => {
    const mediaFiles = files.filter((file) => file.type.startsWith('audio/') || file.type.startsWith('video/'));
    if (!mediaFiles.length) return;

    // Electron: import to local filesystem and reload the list
    if (isElectronEnv()) {
      const api = (window as any).electronAPI;
      // We can't pass File objects to Electron IPC, so write them directly
      // For now, use the import dialog approach or drag-drop paths
      // The File objects from the browser file picker don't have full paths,
      // so we add them as personal songs with file objects (same as web mode)
      const dupes = mediaFiles.filter((file) =>
        personalSongs.some((s) => s.name === fileNameToTitle(file.name))
      );
      const unique = mediaFiles.filter((file) =>
        !personalSongs.some((s) => s.name === fileNameToTitle(file.name))
      );

      if (dupes.length > 0) {
        const dupeNames = dupes.map((f) => `"${fileNameToTitle(f.name)}"`).join(', ');
        alert(`You already have ${dupeNames} in your songs.`);
      }
      if (!unique.length) return;

      const mapped: SongEntry[] = await Promise.all(
        unique.map(async (file) => {
          let duration = 0;
          let songId: string | undefined;
          try {
            duration = await getAudioDuration(file);
            songId = computeSongId(file.name, duration);
          } catch { /* duration/songId stay default */ }
          return {
            id: `personal-${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${file.name}`,
            name: fileNameToTitle(file.name),
            source: 'personal' as const,
            file,
            songId,
            duration,
          };
        })
      );
      setPersonalSongs((prev) => [...mapped, ...prev]);
      setActiveTab('personal');
      setSelectedSongId(mapped[0].id);
      setSelectedDifficulty(null);

      // Also try to refresh from filesystem if songs were imported via Electron dialog
      if (api?.listLocalSongs) {
        api.listLocalSongs().then((localSongs: any[]) => {
          const fsSongs: SongEntry[] = localSongs.map((s: any) => ({
            id: `local-${s.filename}`,
            name: s.name,
            source: 'personal' as const,
            path: `local-song://${encodeURIComponent(s.path)}`,
          }));
          setPersonalSongs((prev) => {
            // Merge: keep file-based entries that aren't yet on disk, add all fs entries
            const fsIds = new Set(fsSongs.map(s => s.id));
            const fileOnly = prev.filter(s => s.file && !fsIds.has(s.id));
            return [...fsSongs, ...fileOnly];
          });
        }).catch(() => {});
      }
      return;
    }

    // Web: original behavior
    // Check for duplicates by matching filename against existing personal song files
    const dupes = mediaFiles.filter((file) =>
      personalSongs.some((s) => s.file?.name === file.name)
    );
    const unique = mediaFiles.filter((file) =>
      !personalSongs.some((s) => s.file?.name === file.name)
    );

    if (dupes.length > 0) {
      const dupeNames = dupes.map((f) => `"${fileNameToTitle(f.name)}"`).join(', ');
      alert(`You already have ${dupeNames} in your personal songs.`);
    }

    if (!unique.length) return;

    // Compute songId + duration for each file (for multiplayer matching)
    const mapped: SongEntry[] = await Promise.all(
      unique.map(async (file) => {
        let duration = 0;
        let songId: string | undefined;
        try {
          duration = await getAudioDuration(file);
          songId = computeSongId(file.name, duration);
        } catch { /* duration/songId stay default */ }
        return {
          id: `personal-${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${file.name}`,
          name: fileNameToTitle(file.name),
          source: 'personal' as const,
          file,
          songId,
          duration,
        };
      })
    );

    setPersonalSongs((prev) => [...mapped, ...prev]);
    setActiveTab('personal');
    setSelectedSongId(mapped[0].id);
    setSelectedDifficulty(null);
  }, [personalSongs]);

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
        onStartBuiltMap(selectedSong.file, builtNotes, selectedSong.id, selectedSong.name, builtSpeedMapLookup.get(selectedSong.id));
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
        // Electron local songs: read via IPC
        if (isElectronEnv() && selectedSong.path.startsWith('local-song://')) {
          const api = (window as any).electronAPI;
          const decoded = decodeURIComponent(selectedSong.path.replace('local-song://', ''));
          const arrayBuffer: ArrayBuffer = await api.readAudioFile(decoded);
          const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
          const file = new File([blob], decoded.split(/[\\/]/).pop() ?? 'song.mp3', { type: 'audio/mpeg' });
          onStartGame(file, selectedDifficulty, selectedSong.id, selectedSong.name, rate, mods);
          return;
        }
        // Electron built-in songs: /music/ paths don't resolve correctly from file:// origin
        // so we read them via IPC from the app's bundled dist/music/ directory
        if (isElectronEnv() && selectedSong.path.startsWith('/music/')) {
          const api = (window as any).electronAPI;
          const arrayBuffer: ArrayBuffer = await api.readBuiltinAudio(selectedSong.path);
          const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
          const filename = selectedSong.path.split('/').pop() ?? 'song.mp3';
          const file = new File([blob], filename, { type: 'audio/mpeg' });
          onStartGame(file, selectedDifficulty, selectedSong.id, selectedSong.name, rate, mods);
          return;
        }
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
  }, [onStartGame, onStartBuiltMap, selectedDifficulty, selectedSong, selectedIsBuilt, builtNotesLookup, builtSpeedMapLookup, autoModEnabled, modType, modValue]);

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
    // MOBILE: tighter horizontal padding on small screens
    <div
      className={`menu-root ${menuLightMode ? 'menu-root--light' : ''} flex min-h-screen w-full flex-col px-3 py-4 sm:px-6 sm:py-6 md:px-10 lg:px-16 overflow-y-auto`}
      style={{ background: getBackgroundSkin(activeCosmetics.background).cssBackground }}
    >

      {/* ── Top bar ────────────────────────────────────────────────────── */}
      {/*
        MOBILE: two-row nav layout
          Row 1 (flex row): title on the left, icon-only buttons on the right
          Row 2: horizontally-scrollable pill tab bar
        Desktop (sm+): single flex-wrap row — title, tabs inline, full text buttons on right
      */}
      <nav className="mb-4 flex flex-col gap-2 sm:mb-10 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">

        {/* Row 1 on mobile: title + icon-only action buttons */}
        <div className="flex items-center gap-2">
          {/* MOBILE: shrink title font to base; desktop keeps xl */}
          <h1
            className="font-bold tracking-tight text-white cursor-pointer text-base sm:text-xl sm:mr-6"
            role="button"
            tabIndex={0}
            onClick={() => {
              try { window.location.reload(); } catch (err) { window.location.href = window.location.href; }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); window.location.reload(); }
            }}
          >
            Rhythm&nbsp;Ai
          </h1>

          {/* MOBILE: icon-only buttons (44×44 touch targets) — hidden on sm+ */}
          <div className="ml-auto flex items-center gap-2 sm:hidden">
            {/* MOBILE: Upload icon button */}
            <label
              htmlFor="personal-upload-mobile"
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md border border-gray-600 text-base text-gray-300 hover:border-white hover:text-white"
              aria-label="Upload song"
            >
              ＋
              <input
                id="personal-upload-mobile"
                type="file"
                accept="audio/*,video/*"
                multiple
                onChange={handleUploadFiles}
                className="hidden"
                aria-label="Upload personal songs or videos"
              />
            </label>

            <>
              {/* MOBILE: Shop icon button */}
              <button
                onClick={() => setShowShop((s) => !s)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-purple-500 bg-purple-500/10 text-xl text-purple-300"
                aria-label="Shop"
              ><CiShop /></button>
              {showShop && (
                <ShopModal
                  isOpen={showShop}
                  onClose={() => setShowShop(false)}
                  balance={balance}
                  ownedItems={ownedItems}
                  activeCosmetics={activeCosmetics}
                  onPurchase={purchaseItem}
                  onEquip={equipItem}
                />
              )}
            </>

            {onOpenBuilder && (
              // MOBILE: Map Builder icon button
              <button
                onClick={onOpenBuilder}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-blue-500 bg-blue-500/10 text-base text-blue-400"
                aria-label="Map Builder"
              >🛠</button>
            )}

            {onOpenSettings && (
              // MOBILE: Settings icon button
              <button
                onClick={onOpenSettings}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-gray-600 text-base text-gray-300 hover:border-white hover:text-white"
                aria-label="Settings"
              >⚙️</button>
            )}
          </div>
        </div>

        {/* MOBILE: horizontally-scrollable tab bar (row 2). On sm+, tabs render inline in the nav row via sm:contents. */}
        <div className="flex overflow-x-auto gap-1 pb-0.5 sm:contents">
          {TAB_OPTIONS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                // MOBILE: shrink-0 + whitespace-nowrap prevent wrapping; min-h-[44px] for tap target
                className={`shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors min-h-[44px] sm:min-h-0 sm:px-3 sm:py-1.5 ${
                  isActive
                    ? 'bg-white text-black'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* DESKTOP: full-text upload + shop + builder + settings — hidden on mobile */}
        <div className="ml-auto hidden items-center gap-3 sm:flex">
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

          <>
            <button
              onClick={() => setShowShop((s) => !s)}
              className="flex items-center gap-2 rounded-md border border-purple-500 bg-purple-500/10 px-3 py-1.5 text-sm font-medium text-purple-300 transition hover:bg-purple-500/20 hover:text-purple-200"
            >
              <CiShop className="text-lg" /> Shop
            </button>
            {showShop && (
              <ShopModal
                isOpen={showShop}
                onClose={() => setShowShop(false)}
                balance={balance}
                ownedItems={ownedItems}
                activeCosmetics={activeCosmetics}
                onPurchase={purchaseItem}
                onEquip={equipItem}
              />
            )}
          </>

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

      {/* Drag-drop zone — full width on all screens */}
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

      {/* ── Main area ──────────────────────────────────────────────────── */}
      {/*
        MOBILE: flex-col so song list is full width above difficulty picker.
        Desktop (sm+): flex-row so difficulty picker sits as a right sidebar.
      */}
      <div className="flex flex-1 flex-col gap-6 sm:flex-row sm:gap-10 lg:gap-20">

        {/* ── LEFT / TOP: Song list ── */}
        <section className="flex-1" style={{ overflow: 'visible' }}>
          {showsSongList && (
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
          )}

          {activeTab === 'youtube' ? (
            // MOBILE: YouTube tab — full-width stacked layout
            <div className="flex flex-col items-start justify-start gap-6 w-full">
              {/* MOBILE: search input above button (stacked), both full-width */}
              <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  value={ytQuery}
                  onChange={(e) => setYtQuery(e.target.value)}
                  placeholder="Search YouTube for songs..."
                  // MOBILE: full width, 44px touch height
                  className="w-full rounded-md px-3 py-2 bg-game-panel/40 text-white min-h-[44px]"
                />
                <button
                  onClick={() => searchYouTube()}
                  // MOBILE: full width, 44px touch height
                  className="w-full rounded-md bg-sky-500 px-3 py-2 font-medium min-h-[44px] sm:w-auto"
                >Search</button>
              </div>

              <div style={{ width: '100%', maxWidth: 760 }}>
                <div className="text-sm text-gray-300">Search will open results on YouTube in a new tab (no in-page search due to CORS).</div>
                <div className="mt-4 p-4 rounded-md bg-game-panel/30">
                  <div className="mb-2 text-sm text-gray-300">Or paste a YouTube link to auto-generate a beatmap (heuristic demo).</div>
                  {/* MOBILE: analyze input above button (stacked), both full-width */}
                  <div className="flex w-full flex-col gap-2 sm:flex-row">
                    <input
                      value={analyzeUrl}
                      onChange={(e) => setAnalyzeUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      // MOBILE: full width, 44px touch height
                      className="w-full rounded-md px-3 py-2 bg-game-panel/40 text-white min-h-[44px]"
                    />
                    <button
                      onClick={() => analyzeYouTube()}
                      disabled={analyzeLoading}
                      // MOBILE: full width, 44px touch height
                      className="w-full rounded-md bg-emerald-500 px-3 py-2 text-black min-h-[44px] sm:w-auto"
                    >{analyzeLoading ? 'Analyzing…' : 'Analyze'}</button>
                  </div>
                  {analyzeResult && (
                    <div className="mt-3 text-sm text-gray-200">
                      <div><strong>Title:</strong> {analyzeResult.title}</div>
                      <div><strong>Duration:</strong> {Math.floor(analyzeResult.durationSeconds/60)}:{String(analyzeResult.durationSeconds%60).padStart(2,'0')}</div>
                      <div><strong>Estimated BPM:</strong> {analyzeResult.bpm}</div>
                      <div className="mt-2">Generated notes: {Array.isArray(analyzeResult.notes) ? analyzeResult.notes.length : 0}</div>

                      <div className="mt-3">
                        <div className="mb-1 text-xs text-gray-400 font-semibold uppercase tracking-wide">Difficulty</div>
                        {/* MOBILE: flex-wrap lets the 5 difficulty buttons flow into 2 rows (3+2) */}
                        <div className="flex gap-2 flex-wrap">
                          {DIFFICULTIES.map((d) => (
                            <button
                              key={d.value}
                              onClick={() => setYtDifficulty(d.value)}
                              // MOBILE: 44px touch height
                              className={`min-h-[44px] sm:min-h-0 rounded-md px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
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

                      {/* MOBILE: action buttons stack vertically, all full-width */}
                      <div className="flex flex-col gap-2 mt-4 sm:flex-row">
                        <button
                          onClick={() => handlePlayYouTube()}
                          disabled={playLoading}
                          // MOBILE: full width, 44px touch height
                          className="w-full rounded-md bg-sky-500 px-4 py-2 font-bold text-white hover:bg-sky-400 disabled:opacity-50 min-h-[44px]"
                        >
                          {playLoading ? 'Loading Audio...' : `▶ Play (${ytDifficulty.charAt(0).toUpperCase() + ytDifficulty.slice(1)})`}
                        </button>
                        <button
                          onClick={() => handleSaveYouTubeToPersonal()}
                          // MOBILE: full width, 44px touch height
                          className="w-full rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500 transition min-h-[44px] sm:w-auto"
                        >
                          💾 Save to Personal
                        </button>
                        <a
                          className="flex items-center justify-center rounded-md bg-game-panel/50 px-3 py-2 text-sm text-blue-300 underline min-h-[44px]"
                          href={URL.createObjectURL(new Blob([JSON.stringify(analyzeResult, null, 2)], { type: 'application/json' }))}
                          download={`beatmap-${analyzeResult.videoId}.json`}
                        >JSON</a>
                      </div>
                    </div>
                  )}
                </div>
                <ul className="mt-4 space-y-3">
                  {/* Placeholder: results are available via Piped search page */}
                </ul>
              </div>
            </div>
          ) : activeTab === 'multiplayer' ? (
            <div className="flex items-center justify-center h-full min-h-[400px]">
              <MultiplayerPane />
            </div>
          ) : (
            // MOBILE: cap song list at 40vh so difficulty panel is visible below; desktop keeps 70vh
            <div className="song-list flex flex-col gap-4 overflow-y-auto pr-2 sm:pr-8" style={{ maxHeight: isMobile ? '40vh' : '70vh', paddingLeft: 8, marginLeft: -8, paddingRight: 8, clipPath: 'none' }}>
              {sortedSongs.length === 0 ? (
                <p className="text-sm text-gray-500">No songs in this tab yet.</p>
              ) : (
                sortedSongs.map((song) => {
                  // Precompute rank info for glow + badge
                  const _record = bestRecords[song.id];
                  const _hardest = getHardestClearedDifficulty(_record?.byDifficulty);
                  const _hardestAccuracy = _hardest != null ? _record?.byDifficulty?.[_hardest]?.bestAccuracy : undefined;
                  const _hardestRank = _hardestAccuracy !== undefined ? getRank(_hardestAccuracy) : null;
                  const _GLOW_RANKS = new Set(['A', 'A+', 'S', 'SSS']);
                  const _showGlow = _hardestRank != null && _GLOW_RANKS.has(_hardestRank.rank);

                  return (
                  // MOBILE: full width card; sm+ restores the 320px cap
                  <div key={song.id} className="relative w-full sm:max-w-[320px]">
                    <button
                      onClick={() => handleSongSelect(song)}
                      className={`song-card ${song.id === selectedSongId ? 'song-card--selected' : ''} group relative rounded-xl border-2 bg-white px-5 py-5 text-left text-black shadow-sm w-full hover:shadow-lg hover:z-10`}
                      style={{
                        minHeight: '80px',
                        background: song.id === 'b22' ? '#000' : undefined,
                        color: song.id === 'b22' ? '#fff' : undefined,
                        ...(_showGlow ? {
                          border: `4px solid ${_hardestRank!.color}`,
                        } : {}),
                      }}
                      aria-pressed={song.id === selectedSongId}
                    >
                      <span className="block text-base font-black leading-tight pr-20" style={{ fontFamily: 'Comic Sans MS, Chalkboard SE, Comic Neue, cursive', color: 'inherit' }}>{song.name}</span>
                      <div className="mt-2 flex items-center gap-2 flex-wrap">
                        {(builtSongIds?.has(song.id)) && <span className="built-badge">Built</span>}
                        {demoPlayingSongId === song.id && <span className="demo-badge">▶️ DEMO</span>}
                        {_hardest && (
                          <>
                            <span className={`inline-block rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${HARDEST_DIFFICULTY_STYLES[_hardest]}`}>Hardest: {_hardest}</span>
                            {_hardestRank && (
                              <span
                                style={{
                                  color: _hardestRank.color,
                                  fontWeight: 900,
                                  fontSize: '13px',
                                  lineHeight: 1,
                                  letterSpacing: '0.05em',
                                  ...(_hardestRank.rank === 'SSS' ? { background: _hardestRank.gradient, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' } : {}),
                                }}
                              >
                                {_hardestRank.rank}
                              </span>
                            )}
                          </>
                        )}
                      </div>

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
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* ── RIGHT / BOTTOM: Difficulty + Start ── */}
        {/*
          MOBILE: full-width panel below the song list.
          Desktop (sm+): fixed 288px sidebar on the right.
        */}
        {selectedSongId && (
          <aside ref={difficultyPanelRef} className="w-full sm:w-72 sm:shrink-0" style={{ zIndex: 1 }}>
            <div className="flex items-center justify-between">
              <h2 className="mb-5 text-lg font-semibold text-white">Difficulty</h2>
              <div>
                <button
                  onClick={() => setShowMods((s) => !s)}
                  // MOBILE: 44px touch target
                  className="rounded-md border border-indigo-500 bg-indigo-500/10 px-3 py-1 text-sm text-indigo-200 hover:bg-indigo-500/20 min-h-[44px] sm:min-h-0"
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

            {/*
              MOBILE: difficulty buttons are already in a flex-col, so each is a full-width
              row with min-h-[44px] for comfortable touch.
            */}
            <div className="flex flex-col gap-3">
              {DIFFICULTIES.map((d) => {
                const isActive = d.value === selectedDifficulty;
                const difficultyRecord = selectedSongRecord?.byDifficulty?.[d.value];
                return (
                  <div key={d.value}>
                    <button
                      onClick={() => setSelectedDifficulty(d.value)}
                      // MOBILE: 44px touch target
                      className={`
                        w-full rounded-xl border-2 px-5 py-4 text-left text-base font-bold uppercase tracking-wider text-white
                        transition-all duration-200 ease-out min-h-[44px]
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

            {/* MOBILE: 44px touch target on the Start Game button */}
            <button
              type="button"
              disabled={!canStart || isLoading}
              onClick={handleStartGame}
              className="mt-8 w-full rounded-xl bg-emerald-500 px-5 py-4 text-base font-bold uppercase tracking-wide text-black transition hover:bg-emerald-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 min-h-[44px]"
              aria-label="Start game with selected song and difficulty"
              style={{ pointerEvents: (!canStart || isLoading) ? 'none' : 'auto' }}
            >
              {isLoading ? 'Analyzing…' : 'Start Game'}
            </button>
          </aside>
        )}
      </div>

      {/* Demo Music Controls */}
      {demoPlayingSongId && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-3 rounded-full bg-black/80 px-4 py-2 backdrop-blur-md border border-white/20 shadow-lg">
          <div className="flex flex-col">
            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Preview Playing</span>
            <span className="text-xs text-white font-medium truncate max-w-[150px] sm:max-w-[200px]">
              {songs.find(s => s.id === demoPlayingSongId)?.name || 'Unknown Song'}
            </span>
          </div>
          <div className="flex items-center gap-1 ml-2">
            <button
              onClick={() => {
                if (demoIsPaused) {
                  demoAudioEngineRef.current?.play();
                  setDemoIsPaused(false);
                  if (demoTimeoutRef.current) clearTimeout(demoTimeoutRef.current);
                  demoTimeoutRef.current = setTimeout(() => {
                    demoAudioEngineRef.current?.stop();
                    demoAudioEngineRef.current?.dispose();
                    demoAudioEngineRef.current = null;
                    setDemoPlayingSongId(null);
                    setDemoIsPaused(false);
                  }, 15000);
                } else {
                  demoAudioEngineRef.current?.pause();
                  setDemoIsPaused(true);
                  if (demoTimeoutRef.current) {
                    clearTimeout(demoTimeoutRef.current);
                    demoTimeoutRef.current = null;
                  }
                }
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black hover:bg-gray-200 transition-colors"
              aria-label={demoIsPaused ? "Play preview" : "Pause preview"}
            >
              {demoIsPaused ? '▶' : '⏸'}
            </button>
            <button
              onClick={() => {
                if (demoTimeoutRef.current) {
                  clearTimeout(demoTimeoutRef.current);
                  demoTimeoutRef.current = null;
                }
                demoAudioEngineRef.current?.stop();
                demoAudioEngineRef.current?.dispose();
                demoAudioEngineRef.current = null;
                setDemoPlayingSongId(null);
                setDemoIsPaused(false);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500/80 text-white hover:bg-red-500 transition-colors text-xs"
              aria-label="Stop preview"
            >
              ⏹
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

SongSelect.displayName = 'SongSelect';
