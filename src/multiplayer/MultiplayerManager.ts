// ─────────────────────────────────────────────────────────────────────────────
// MultiplayerManager – WebRTC peer-to-peer multiplayer via Firebase RTDB
// ─────────────────────────────────────────────────────────────────────────────
//
//  Provides:
//    • Room creation (host generates a 6-char code, waits for guest)
//    • Room joining (guest enters code, connects to host)
//    • Real-time score syncing during gameplay
//    • Song metadata exchange so guest knows what to load
//    • Game start / finish coordination
//
//  Uses Firebase Realtime Database for signaling (SDP + ICE exchange)
//  and raw RTCPeerConnection + RTCDataChannel for P2P data.
//
//  Strategy: Unidirectional — guest reads host's SDP offer from Firebase,
//  writes its answer back. ICE candidates are exchanged via Firebase.
//  Once the WebRTC data channel opens, all game traffic flows P2P.
//
// ─────────────────────────────────────────────────────────────────────────────

import type { Difficulty } from '../beatmap/BeatmapGenerator';
import { dbPut, dbPost, dbGet, dbDelete, dbListen } from './FirebaseSignaling';

// ── Types ────────────────────────────────────────────────────────────────────

export type MultiplayerRole = 'host' | 'guest';

export type LobbyState =
  | 'idle'
  | 'creating'       // host: room created, waiting for guest
  | 'joining'        // guest: connecting to host
  | 'waiting-song'   // guest connected, waiting for host to pick a song
  | 'waiting-guest-ready' // host sent song info, waiting for guest to load
  | 'ready'          // both players ready, waiting for host to start
  | 'countdown'      // 3-2-1 countdown before play
  | 'playing'        // game in progress
  | 'finished';      // both finished, showing results

export interface SongInfo {
  songName: string;
  difficulty: Difficulty;
  /** File size in bytes — guest can verify they loaded the right file. */
  fileSize: number;
}

export interface PlayerScore {
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  judgments: { perfect: number; good: number; miss: number };
}

/** Messages sent over the data channel. */
type Message =
  | { type: 'song-info'; data: SongInfo }
  | { type: 'guest-ready' }
  | { type: 'start-game' }
  | { type: 'score-update'; data: PlayerScore }
  | { type: 'game-over'; data: PlayerScore }
  | { type: 'ping' }
  | { type: 'pong' };

export type MultiplayerEvent =
  | { kind: 'state-change'; state: LobbyState }
  | { kind: 'opponent-connected' }
  | { kind: 'opponent-disconnected' }
  | { kind: 'song-info'; data: SongInfo }
  | { kind: 'guest-ready' }
  | { kind: 'start-game' }
  | { kind: 'opponent-score'; data: PlayerScore }
  | { kind: 'opponent-finished'; data: PlayerScore }
  | { kind: 'error'; message: string };

type EventHandler = (event: MultiplayerEvent) => void;

// ── ICE Configuration ────────────────────────────────────────────────────────

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    // ── TURN relay (uncomment & add credentials for symmetric-NAT support) ──
    // Free TURN: sign up at https://www.metered.ca/stun-turn, then paste:
    // {
    //   urls: ['turn:a.relay.metered.ca:80', 'turns:a.relay.metered.ca:443'],
    //   username: 'YOUR_KEY',
    //   credential: 'YOUR_KEY',
    // },
  ],
  iceCandidatePoolSize: 4,
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/** Attach ICE/connection state logging to an RTCPeerConnection */
function monitorPC(pc: RTCPeerConnection, label: string): void {
  console.log(`[MP] ${label} PC created — signaling: ${pc.signalingState} | ICE: ${pc.iceConnectionState} | gathering: ${pc.iceGatheringState}`);
  pc.addEventListener('signalingstatechange', () =>
    console.log(`[MP] ${label} Signaling →`, pc.signalingState));
  pc.addEventListener('iceconnectionstatechange', () =>
    console.log(`[MP] ${label} ICE connection →`, pc.iceConnectionState));
  pc.addEventListener('icegatheringstatechange', () =>
    console.log(`[MP] ${label} ICE gathering →`, pc.iceGatheringState));
  pc.addEventListener('connectionstatechange', () =>
    console.log(`[MP] ${label} Connection →`, pc.connectionState));
  pc.addEventListener('icecandidate', (e: RTCPeerConnectionIceEvent) => {
    if (e.candidate) {
      console.log(`[MP] ${label} ICE candidate:`, e.candidate.type, e.candidate.protocol, e.candidate.address);
    } else {
      console.log(`[MP] ${label} ICE candidates complete (null sentinel)`);
    }
  });
}

// ── Manager ──────────────────────────────────────────────────────────────────

export class MultiplayerManager {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private eventSources: EventSource[] = [];
  private role: MultiplayerRole = 'host';
  private roomCode = '';
  private lobbyState: LobbyState = 'idle';
  private listeners: EventHandler[] = [];
  private scoreInterval: ReturnType<typeof setInterval> | null = null;
  private latestScore: PlayerScore | null = null;
  private opponentScore: PlayerScore | null = null;
  private hasFinished = false;
  private opponentFinished = false;
  private joinRoomResolve: (() => void) | null = null;
  private joinRoomTimeout: ReturnType<typeof setTimeout> | null = null;
  private handshakeComplete = false;
  private pingRetryTimer: ReturnType<typeof setInterval> | null = null;

  // ── Public getters ─────────────────────────────────────────────────────

  getRoomCode(): string { return this.roomCode; }
  getRole(): MultiplayerRole { return this.role; }
  getState(): LobbyState { return this.lobbyState; }
  getOpponentScore(): PlayerScore | null { return this.opponentScore; }
  isConnected(): boolean { return this.dc?.readyState === 'open'; }

  // ── Event system ───────────────────────────────────────────────────────

  on(handler: EventHandler): () => void {
    this.listeners.push(handler);
    return () => {
      this.listeners = this.listeners.filter(h => h !== handler);
    };
  }

  private emit(event: MultiplayerEvent): void {
    for (const handler of this.listeners) {
      try { handler(event); } catch (e) { console.error('[MP] Event handler error:', e); }
    }
  }

  private setState(state: LobbyState): void {
    this.lobbyState = state;
    this.emit({ kind: 'state-change', state });
  }

  // ── Create Game (host) ─────────────────────────────────────────────────

  async createRoom(): Promise<string> {
    console.log('[MP] createRoom: Starting');
    this.cleanup();
    this.role = 'host';
    this.roomCode = generateRoomCode();
    this.handshakeComplete = false;
    this.setState('creating');

    const code = this.roomCode;
    const roomPath = `rooms/${code}`;

    try {
      // Check for collision (unlikely with 6 chars from 31-char alphabet)
      const existing = await dbGet(`${roomPath}/createdAt`);
      if (existing) {
        console.log('[MP] createRoom: Code collision, regenerating');
        this.roomCode = generateRoomCode();
        return this.createRoom();
      }

      // Create RTCPeerConnection
      const pc = new RTCPeerConnection(ICE_CONFIG);
      this.pc = pc;
      monitorPC(pc, 'HOST');

      // Create data channel (host creates, guest receives via ondatachannel)
      const dc = pc.createDataChannel('game', { ordered: true });
      this.dc = dc;

      // Data channel opened = connection established
      dc.onopen = () => {
        console.log('[MP] HOST: ✓ Data channel opened');
        this.attachDataChannelHandlers(dc);
        this.send({ type: 'ping' });
        // Retry ping every 2s until pong received (handles race with guest setup)
        this.pingRetryTimer = setInterval(() => {
          if (this.handshakeComplete || this.dc?.readyState !== 'open') {
            if (this.pingRetryTimer) { clearInterval(this.pingRetryTimer); this.pingRetryTimer = null; }
            return;
          }
          console.log('[MP] HOST: Retrying ping...');
          this.send({ type: 'ping' });
        }, 2000);
      };
      dc.onclose = () => {
        console.log('[MP] HOST: Data channel closed');
        this.emit({ kind: 'opponent-disconnected' });
        if (this.lobbyState !== 'finished') this.setState('idle');
      };
      dc.onerror = (e) => {
        console.error('[MP] HOST: Data channel error:', e);
      };

      // Write ICE candidates to Firebase as they're discovered
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          dbPost(`${roomPath}/host/candidates`, e.candidate.toJSON()).catch(err =>
            console.warn('[MP] HOST: Failed to write ICE candidate:', err));
        }
      };

      // Handle ICE failure
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          console.error('[MP] HOST: ICE connection failed');
          this.emit({ kind: 'error', message: 'Connection failed. The guest may be behind a strict firewall.' });
        }
      };

      // Create SDP offer
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      console.log('[MP] HOST: SDP offer created');

      // Write offer + timestamp to Firebase
      await dbPut(`${roomPath}/host/offer`, { type: offer.type, sdp: offer.sdp });
      await dbPut(`${roomPath}/createdAt`, Date.now());
      console.log('[MP] HOST: Offer written to Firebase, room code:', code);

      // Listen for guest's answer + candidates via SSE
      let answerSet = false;
      const es = dbListen(`${roomPath}/guest`, (_eventType, dataPath, data) => {
        if (!data || pc.signalingState === 'closed') return;

        // Initial snapshot (path "/") — may contain answer + candidates if guest already joined
        if (dataPath === '/') {
          const d = data as Record<string, unknown>;
          if (d?.answer && !answerSet) {
            answerSet = true;
            console.log('[MP] HOST: Got guest answer (initial snapshot)');
            pc.setRemoteDescription(new RTCSessionDescription(d.answer as RTCSessionDescriptionInit))
              .catch(err => console.error('[MP] HOST: setRemoteDescription error:', err));
          }
          if (d?.candidates) {
            const cands = d.candidates as Record<string, RTCIceCandidateInit>;
            Object.values(cands).forEach(c => {
              pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            });
            console.log(`[MP] HOST: Added ${Object.keys(cands).length} guest ICE candidates (initial)`);
          }
          return;
        }

        // Incremental: guest wrote their answer
        if (dataPath === '/answer' && !answerSet) {
          answerSet = true;
          console.log('[MP] HOST: Got guest answer (incremental)');
          pc.setRemoteDescription(new RTCSessionDescription(data as RTCSessionDescriptionInit))
            .catch(err => console.error('[MP] HOST: setRemoteDescription error:', err));
        }

        // Incremental: new guest ICE candidate
        if (dataPath.startsWith('/candidates/')) {
          pc.addIceCandidate(new RTCIceCandidate(data as RTCIceCandidateInit)).catch(() => {});
        }
      });
      this.eventSources.push(es);

      console.log('[MP] HOST: Room ready, waiting for guest. Code:', code);
      return code;

    } catch (err) {
      console.error('[MP] createRoom error:', err);
      this.emit({ kind: 'error', message: `Failed to create room: ${(err as Error).message}` });
      throw err;
    }
  }

  // ── Join Game (guest) ──────────────────────────────────────────────────

  async joinRoom(code: string): Promise<void> {
    console.log('[MP] joinRoom: Starting with code:', code);
    this.cleanup();
    this.role = 'guest';
    this.roomCode = code.toUpperCase().trim();
    this.handshakeComplete = false;
    this.setState('joining');

    const roomPath = `rooms/${this.roomCode}`;

    return new Promise<void>(async (resolve, reject) => {
      let settled = false;

      const settle = (success: boolean, err?: Error) => {
        if (settled) return;
        settled = true;
        if (overallTimeout) { clearTimeout(overallTimeout); }
        if (this.joinRoomTimeout) { clearTimeout(this.joinRoomTimeout); this.joinRoomTimeout = null; }
        this.joinRoomResolve = null;
        if (success) resolve(); else reject(err ?? new Error('Join failed'));
      };

      this.joinRoomResolve = () => settle(true);

      // Overall timeout: 60 seconds
      const overallTimeout = setTimeout(() => {
        if (!settled) {
          console.error('[MP] GUEST: Overall timeout (60s)');
          this.emit({ kind: 'error', message: 'Could not connect after 60 seconds. The host may be offline or behind a strict firewall.' });
          settle(false, new Error('Overall join timeout'));
        }
      }, 60000);

      try {
        // Read host's SDP offer from Firebase
        console.log('[MP] GUEST: Reading host offer from Firebase...');
        const offer = await dbGet<{ type: string; sdp: string }>(`${roomPath}/host/offer`);
        if (!offer || !offer.sdp) {
          this.emit({ kind: 'error', message: 'Room not found. Check the code.' });
          settle(false, new Error('Room not found'));
          return;
        }
        console.log('[MP] GUEST: Got host offer');

        // Create RTCPeerConnection
        const pc = new RTCPeerConnection(ICE_CONFIG);
        this.pc = pc;
        monitorPC(pc, 'GUEST');

        // Guest receives data channel from host
        pc.ondatachannel = (event) => {
          console.log('[MP] GUEST: Received data channel from host');
          const dc = event.channel;
          this.dc = dc;

          // Set message handler IMMEDIATELY (before onopen) so we don't miss messages
          this.attachDataChannelHandlers(dc);

          const onOpen = () => {
            console.log('[MP] GUEST: ✓ Data channel opened, waiting for ping...');
            // Start handshake timeout
            this.joinRoomTimeout = setTimeout(() => {
              if (!this.handshakeComplete && !settled) {
                console.error('[MP] GUEST: Handshake timeout (no ping from host in 15s)');
                this.emit({ kind: 'error', message: 'Host did not respond. Try again.' });
                settle(false, new Error('Handshake timeout'));
              }
            }, 15000);
          };

          if (dc.readyState === 'open') {
            onOpen();
          } else {
            dc.onopen = onOpen;
          }

          dc.onclose = () => {
            console.log('[MP] GUEST: Data channel closed');
            this.emit({ kind: 'opponent-disconnected' });
            if (this.lobbyState !== 'finished') this.setState('idle');
          };
          dc.onerror = (e) => {
            console.error('[MP] GUEST: Data channel error:', e);
          };
        };

        // Write ICE candidates to Firebase
        pc.onicecandidate = (e) => {
          if (e.candidate) {
            dbPost(`${roomPath}/guest/candidates`, e.candidate.toJSON()).catch(err =>
              console.warn('[MP] GUEST: Failed to write ICE candidate:', err));
          }
        };

        // Handle ICE failure
        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState === 'failed') {
            console.error('[MP] GUEST: ICE connection failed');
            this.emit({ kind: 'error', message: 'Connection failed. You may be behind a strict firewall.' });
            settle(false, new Error('ICE connection failed'));
          }
        };

        // Set host's offer as remote description
        await pc.setRemoteDescription(new RTCSessionDescription(offer as RTCSessionDescriptionInit));
        console.log('[MP] GUEST: Remote description set');

        // Create and set SDP answer
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        console.log('[MP] GUEST: SDP answer created');

        // Write answer to Firebase
        await dbPut(`${roomPath}/guest/answer`, { type: answer.type, sdp: answer.sdp });
        console.log('[MP] GUEST: Answer written to Firebase');

        // Listen for host's ICE candidates via SSE
        let initialProcessed = false;
        const es = dbListen(`${roomPath}/host/candidates`, (_eventType, dataPath, data) => {
          if (!data || pc.signalingState === 'closed') return;

          // Initial snapshot — all existing host candidates
          if (dataPath === '/' && !initialProcessed) {
            initialProcessed = true;
            if (data && typeof data === 'object') {
              const cands = data as Record<string, RTCIceCandidateInit>;
              Object.values(cands).forEach(c => {
                pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              });
              console.log(`[MP] GUEST: Added ${Object.keys(cands).length} host ICE candidates (initial)`);
            }
            return;
          }

          // Skip null initial snapshot
          if (dataPath === '/' && data === null) {
            initialProcessed = true;
            return;
          }

          // Incremental: new host ICE candidate
          if (data && dataPath !== '/') {
            pc.addIceCandidate(new RTCIceCandidate(data as RTCIceCandidateInit)).catch(() => {});
          }
        });
        this.eventSources.push(es);

        console.log('[MP] GUEST: Listening for host ICE candidates, waiting for connection...');

      } catch (err) {
        console.error('[MP] joinRoom error:', err);
        this.emit({ kind: 'error', message: `Failed to join room: ${(err as Error).message}` });
        settle(false, err as Error);
      }
    });
  }

  // ── Data channel ───────────────────────────────────────────────────────

  private attachDataChannelHandlers(dc: RTCDataChannel): void {
    console.log('[MP] attachDataChannelHandlers (role:', this.role + ')');
    dc.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as Message;
        this.handleMessage(msg);
      } catch (err) {
        console.warn('[MP] Failed to parse message:', err);
      }
    };
  }

  private handleMessage(msg: Message): void {
    switch (msg.type) {
      case 'song-info':
        this.emit({ kind: 'song-info', data: msg.data });
        this.setState('waiting-guest-ready');
        break;

      case 'guest-ready':
        this.emit({ kind: 'guest-ready' });
        this.setState('ready');
        break;

      case 'start-game':
        this.emit({ kind: 'start-game' });
        this.setState('playing');
        break;

      case 'score-update':
        this.opponentScore = msg.data;
        this.emit({ kind: 'opponent-score', data: msg.data });
        break;

      case 'game-over':
        this.opponentScore = msg.data;
        this.opponentFinished = true;
        this.emit({ kind: 'opponent-finished', data: msg.data });
        if (this.hasFinished) {
          this.setState('finished');
        }
        break;

      case 'ping':
        console.log('[MP] Received ping (role:', this.role, 'state:', this.lobbyState + ')');
        this.send({ type: 'pong' });
        if (this.role === 'guest' && this.lobbyState === 'joining') {
          console.log('[MP] ✓ Guest handshake complete!');
          this.handshakeComplete = true;
          if (this.joinRoomResolve) {
            this.joinRoomResolve();
          }
          this.emit({ kind: 'opponent-connected' });
          this.setState('waiting-song');
        }
        break;

      case 'pong':
        console.log('[MP] Received pong (role:', this.role, 'state:', this.lobbyState + ')');
        if (this.role === 'host' && this.lobbyState === 'creating') {
          console.log('[MP] ✓ Host handshake complete!');
          this.handshakeComplete = true;
          if (this.pingRetryTimer) { clearInterval(this.pingRetryTimer); this.pingRetryTimer = null; }
          this.emit({ kind: 'opponent-connected' });
          this.setState('waiting-song');
        }
        break;
    }
  }

  private send(msg: Message): void {
    if (this.dc?.readyState === 'open') {
      this.dc.send(JSON.stringify(msg));
    } else {
      console.warn('[MP] send: DC not open, dropping message:', msg.type);
    }
  }

  // ── Host actions ───────────────────────────────────────────────────────

  /** Host sends song metadata so guest knows what to load. */
  sendSongInfo(info: SongInfo): void {
    this.send({ type: 'song-info', data: info });
    this.setState('waiting-guest-ready');
  }

  /** Host signals game start (3-2-1 countdown then play). */
  startGame(): void {
    this.hasFinished = false;
    this.opponentFinished = false;
    this.opponentScore = null;
    this.send({ type: 'start-game' });
    this.setState('countdown');
  }

  // ── Guest actions ──────────────────────────────────────────────────────

  /** Guest signals they've loaded the song and are ready. */
  sendGuestReady(): void {
    this.send({ type: 'guest-ready' });
    this.setState('ready');
  }

  // ── Gameplay ───────────────────────────────────────────────────────────

  /** Start sending score updates at a regular interval. */
  startScoreSync(): void {
    this.setState('playing');
    this.stopScoreSync();
    this.scoreInterval = setInterval(() => {
      if (this.latestScore) {
        this.send({ type: 'score-update', data: this.latestScore });
      }
    }, 200); // 5 times per second
  }

  /** Update the latest score (called from game loop). */
  updateScore(score: PlayerScore): void {
    this.latestScore = score;
  }

  /** Signal that this player has finished the song. */
  finishGame(finalScore: PlayerScore): void {
    this.latestScore = finalScore;
    this.hasFinished = true;
    this.stopScoreSync();
    this.send({ type: 'game-over', data: finalScore });

    if (this.opponentFinished) {
      this.setState('finished');
    }
  }

  private stopScoreSync(): void {
    if (this.scoreInterval) {
      clearInterval(this.scoreInterval);
      this.scoreInterval = null;
    }
  }

  // ── Cleanup ────────────────────────────────────────────────────────────

  cleanup(): void {
    this.stopScoreSync();

    // Stop ping retry
    if (this.pingRetryTimer) {
      clearInterval(this.pingRetryTimer);
      this.pingRetryTimer = null;
    }

    // Close SSE listeners
    for (const es of this.eventSources) {
      try { es.close(); } catch { /* ignore */ }
    }
    this.eventSources = [];

    // Close data channel
    if (this.dc) {
      try { this.dc.close(); } catch { /* ignore */ }
      this.dc = null;
    }

    // Close peer connection
    if (this.pc) {
      try { this.pc.close(); } catch { /* ignore */ }
      this.pc = null;
    }

    // Delete room from Firebase (fire-and-forget)
    if (this.roomCode) {
      dbDelete(`rooms/${this.roomCode}`).catch(() => {});
    }

    this.roomCode = '';
    this.latestScore = null;
    this.opponentScore = null;
    this.hasFinished = false;
    this.opponentFinished = false;
    this.handshakeComplete = false;
    if (this.joinRoomTimeout) {
      clearTimeout(this.joinRoomTimeout);
      this.joinRoomTimeout = null;
    }
    this.joinRoomResolve = null;
    this.setState('idle');
  }
}
