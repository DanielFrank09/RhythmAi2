// -----------------------------------------------------------------------------
// MultiplayerManager - Pure Firebase RTDB multiplayer (no WebRTC)
// -----------------------------------------------------------------------------
//
// All communication happens via Firebase Realtime Database REST API.
// Host writes messages to rooms/{CODE}/hostMsg/{pushId}
// Guest writes messages to rooms/{CODE}/guestMsg/{pushId}
// Each side polls the other's message path every 300ms.
//
// This bypasses ALL NAT/firewall/STUN/TURN issues entirely.
// -----------------------------------------------------------------------------

import type { Difficulty } from '../beatmap/BeatmapGenerator';
import { dbPut, dbPost, dbGet, dbDelete } from './FirebaseSignaling';

// -- Types --------------------------------------------------------------------

export type MultiplayerRole = 'host' | 'guest';

export type LobbyState =
  | 'idle'
  | 'creating'
  | 'joining'
  | 'waiting-song'
  | 'waiting-guest-ready'
  | 'ready'
  | 'countdown'
  | 'playing'
  | 'finished';

export interface SongInfo {
  songName: string;
  difficulty: Difficulty;
  fileSize: number;
  isCustom?: boolean;       // true if host uploaded a custom song
  customSongKey?: string;   // Firebase path key for the custom song data
}

export interface PlayerScore {
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  judgments: { perfect: number; good: number; miss: number };
}

interface Envelope {
  t: string;       // message type
  d?: unknown;     // payload data
  ts: number;      // timestamp
}

export type MultiplayerEvent =
  | { kind: 'state-change'; state: LobbyState }
  | { kind: 'opponent-connected' }
  | { kind: 'opponent-disconnected' }
  | { kind: 'song-info'; data: SongInfo }
  | { kind: 'guest-ready' }
  | { kind: 'start-game'; startAt: number }   // startAt = absolute timestamp both sides use
  | { kind: 'opponent-score'; data: PlayerScore }
  | { kind: 'opponent-finished'; data: PlayerScore }
  | { kind: 'error'; message: string };

type EventHandler = (event: MultiplayerEvent) => void;

const POLL_MS = 400;           // poll interval for incoming messages
const HEARTBEAT_MS = 2000;     // heartbeat interval
const HEARTBEAT_TIMEOUT = 8000; // consider disconnected after this

// -- Helpers ------------------------------------------------------------------

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

// -- Manager ------------------------------------------------------------------

export class MultiplayerManager {
  private role: MultiplayerRole = 'host';
  private roomCode = '';
  private lobbyState: LobbyState = 'idle';
  private listeners: EventHandler[] = [];

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private scoreInterval: ReturnType<typeof setInterval> | null = null;

  private latestScore: PlayerScore | null = null;
  private opponentScore: PlayerScore | null = null;
  private hasFinished = false;
  private opponentFinished = false;

  private seenKeys = new Set<string>();
  private connected = false;
  private lastOpponentHeartbeat = 0;

  getRoomCode(): string { return this.roomCode; }
  getRole(): MultiplayerRole { return this.role; }
  getState(): LobbyState { return this.lobbyState; }
  getOpponentScore(): PlayerScore | null { return this.opponentScore; }
  isConnected(): boolean { return this.connected; }

  on(handler: EventHandler): () => void {
    this.listeners.push(handler);
    return () => { this.listeners = this.listeners.filter(h => h !== handler); };
  }

  private emit(event: MultiplayerEvent): void {
    for (const h of this.listeners) {
      try { h(event); } catch (e) { console.error('[MP] listener error:', e); }
    }
  }

  private setState(state: LobbyState): void {
    this.lobbyState = state;
    this.emit({ kind: 'state-change', state });
  }

  // Path helpers
  private get roomPath(): string { return `rooms/${this.roomCode}`; }
  private get myMsgPath(): string { return `${this.roomPath}/${this.role === 'host' ? 'hostMsg' : 'guestMsg'}`; }
  private get theirMsgPath(): string { return `${this.roomPath}/${this.role === 'host' ? 'guestMsg' : 'hostMsg'}`; }

  // -- Send a message via Firebase --------------------------------------------

  private async fbSend(type: string, data?: unknown): Promise<void> {
    const env: Envelope = { t: type, ts: Date.now() };
    if (data !== undefined) env.d = data;
    try {
      await dbPost(this.myMsgPath, env);
    } catch (err) {
      console.error('[MP] fbSend error:', err);
    }
  }

  // -- Poll for incoming messages ---------------------------------------------

  private startPolling(): void {
    this.stopPolling();
    console.log('[MP] Starting message polling');
    this.pollTimer = setInterval(() => this.pollMessages(), POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
  }

  private async pollMessages(): Promise<void> {
    try {
      const data = await dbGet<Record<string, Envelope>>(this.theirMsgPath);
      if (!data) return;

      // Sort by Firebase push key (chronological)
      const entries = Object.entries(data).sort(([a], [b]) => a.localeCompare(b));

      for (const [key, env] of entries) {
        if (this.seenKeys.has(key)) continue;
        this.seenKeys.add(key);
        this.handleMessage(env);
      }
    } catch {
      // Network blip  just retry next interval
    }
  }

  // -- Handle incoming message ------------------------------------------------

  private handleMessage(env: Envelope): void {
    const { t, d } = env;
    switch (t) {
      case 'join':
        console.log('[MP] Opponent joined!');
        this.connected = true;
        this.lastOpponentHeartbeat = Date.now();
        this.emit({ kind: 'opponent-connected' });
        // Host: respond with ack
        if (this.role === 'host') {
          this.fbSend('ack');
          this.setState('waiting-song');
        }
        break;

      case 'ack':
        console.log('[MP] Connection acknowledged!');
        this.connected = true;
        this.lastOpponentHeartbeat = Date.now();
        if (this.role === 'guest' && this.lobbyState === 'joining') {
          this.emit({ kind: 'opponent-connected' });
          this.setState('waiting-song');
        }
        break;

      case 'hb': // heartbeat
        this.lastOpponentHeartbeat = Date.now();
        break;

      case 'song-info':
        this.emit({ kind: 'song-info', data: d as SongInfo });
        this.setState('waiting-guest-ready');
        break;

      case 'guest-ready':
        this.emit({ kind: 'guest-ready' });
        this.setState('ready');
        break;

      case 'start-game': {
        const startAt = (d as { startAt?: number })?.startAt ?? (Date.now() + 1000);
        console.log('[MP] start-game received, startAt:', startAt, '(in', startAt - Date.now(), 'ms)');
        this.emit({ kind: 'start-game', startAt });
        this.setState('playing');
        break;
      }

      case 'score':
        this.opponentScore = d as PlayerScore;
        this.emit({ kind: 'opponent-score', data: d as PlayerScore });
        break;

      case 'game-over':
        this.opponentScore = d as PlayerScore;
        this.opponentFinished = true;
        this.emit({ kind: 'opponent-finished', data: d as PlayerScore });
        if (this.hasFinished) this.setState('finished');
        break;
    }
  }

  // -- Heartbeat --------------------------------------------------------------

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastOpponentHeartbeat = Date.now();
    this.heartbeatTimer = setInterval(() => {
      this.fbSend('hb');
      // Check if opponent is still alive
      if (this.connected && Date.now() - this.lastOpponentHeartbeat > HEARTBEAT_TIMEOUT) {
        console.warn('[MP] Opponent heartbeat timeout');
        this.connected = false;
        this.emit({ kind: 'opponent-disconnected' });
      }
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }

  // -- Create Room (host) -----------------------------------------------------

  async createRoom(): Promise<string> {
    console.log('[MP] createRoom: Starting');
    this.cleanup();
    this.role = 'host';
    this.roomCode = generateRoomCode();
    this.setState('creating');

    const roomPath = this.roomPath;

    try {
      // Collision check
      const existing = await dbGet(`${roomPath}/createdAt`);
      if (existing) {
        console.log('[MP] Room code collision, retrying...');
        this.roomCode = generateRoomCode();
        return this.createRoom();
      }

      // Create room
      await dbPut(`${roomPath}/createdAt`, Date.now());
      await dbPut(`${roomPath}/host/present`, true);
      console.log('[MP] HOST: Room created:', this.roomCode);

      // Start polling for guest messages
      this.startPolling();
      this.startHeartbeat();

      return this.roomCode;
    } catch (err) {
      console.error('[MP] createRoom error:', err);
      this.emit({ kind: 'error', message: `Failed to create room: ${(err as Error).message}` });
      throw err;
    }
  }

  // -- Join Room (guest) ------------------------------------------------------

  async joinRoom(code: string): Promise<void> {
    console.log('[MP] joinRoom: code:', code);
    this.cleanup();
    this.role = 'guest';
    this.roomCode = code.toUpperCase().trim();
    this.setState('joining');

    const roomPath = this.roomPath;

    try {
      // Check room exists
      console.log('[MP] GUEST: checking room...');
      const created = await dbGet(`${roomPath}/createdAt`);
      if (!created) {
        this.emit({ kind: 'error', message: 'Room not found. Check the code.' });
        throw new Error('Room not found');
      }

      const hostPresent = await dbGet(`${roomPath}/host/present`);
      if (!hostPresent) {
        this.emit({ kind: 'error', message: 'Room exists but host is not present.' });
        throw new Error('Host not present');
      }

      console.log('[MP] GUEST: Room found, joining...');
      await dbPut(`${roomPath}/guest/present`, true);

      // Start polling + heartbeat
      this.startPolling();
      this.startHeartbeat();

      // Send join message to host
      await this.fbSend('join');
      console.log('[MP] GUEST: join message sent, waiting for ack...');

      // Wait for ack (up to 30s)
      return new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          if (!this.connected) {
            this.emit({ kind: 'error', message: 'Host did not respond in 30s.' });
            reject(new Error('Join timeout'));
          }
        }, 30000);

        // Check connected state periodically
        const check = setInterval(() => {
          if (this.connected) {
            clearInterval(check);
            clearTimeout(timeout);
            console.log('[MP] GUEST: Connected!');
            resolve();
          }
        }, 200);
      });
    } catch (err) {
      console.error('[MP] joinRoom error:', err);
      if ((err as Error).message !== 'Room not found' && (err as Error).message !== 'Host not present') {
        this.emit({ kind: 'error', message: `Failed to join: ${(err as Error).message}` });
      }
      throw err;
    }
  }

  // -- Host actions -----------------------------------------------------------

  sendSongInfo(info: SongInfo): void {
    this.fbSend('song-info', info);
    this.setState('waiting-guest-ready');
  }

  /** Start game with a coordinated timestamp so both sides begin at the same moment. */
  startGame(): number {
    this.hasFinished = false;
    this.opponentFinished = false;
    this.opponentScore = null;
    // Give both sides 4s to load audio before starting playback
    const startAt = Date.now() + 4000;
    this.fbSend('start-game', { startAt });
    this.setState('countdown');
    return startAt;
  }

  // -- Guest actions ----------------------------------------------------------

  sendGuestReady(): void {
    this.fbSend('guest-ready');
    this.setState('ready');
  }

  // -- Gameplay ---------------------------------------------------------------

  startScoreSync(): void {
    this.setState('playing');
    this.stopScoreSync();
    this.scoreInterval = setInterval(() => {
      if (this.latestScore) this.fbSend('score', this.latestScore);
    }, 500); // every 500ms to reduce Firebase load
  }

  updateScore(score: PlayerScore): void {
    this.latestScore = score;
  }

  finishGame(finalScore: PlayerScore): void {
    this.latestScore = finalScore;
    this.hasFinished = true;
    this.stopScoreSync();
    this.fbSend('game-over', finalScore);
    if (this.opponentFinished) this.setState('finished');
  }

  private stopScoreSync(): void {
    if (this.scoreInterval) { clearInterval(this.scoreInterval); this.scoreInterval = null; }
  }

  // -- Custom song upload (host stores file as base64 in Firebase) -----------

  async uploadCustomSong(file: File): Promise<string> {
    console.log('[MP] Uploading custom song:', file.name, 'size:', file.size);
    if (file.size > 8 * 1024 * 1024) {
      throw new Error('Song file too large (max 8MB). Use a smaller file.');
    }
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
    const key = `customSong_${Date.now()}`;
    await dbPut(`${this.roomPath}/${key}`, base64);
    console.log('[MP] Custom song uploaded, key:', key);
    return key;
  }

  async downloadCustomSong(key: string): Promise<File> {
    console.log('[MP] Downloading custom song, key:', key);
    const base64 = await dbGet<string>(`${this.roomPath}/${key}`);
    if (!base64) throw new Error('Custom song not found in room');
    const res = await fetch(base64);
    const blob = await res.blob();
    return new File([blob], 'custom_song.mp3', { type: blob.type || 'audio/mpeg' });
  }

  // -- Cleanup ----------------------------------------------------------------

  cleanup(): void {
    this.stopScoreSync();
    this.stopPolling();
    this.stopHeartbeat();
    if (this.roomCode) { dbDelete(`rooms/${this.roomCode}`).catch(() => {}); }
    this.roomCode = '';
    this.latestScore = null;
    this.opponentScore = null;
    this.hasFinished = false;
    this.opponentFinished = false;
    this.connected = false;
    this.seenKeys.clear();
    this.lastOpponentHeartbeat = 0;
    this.setState('idle');
  }
}
