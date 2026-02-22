// ─────────────────────────────────────────────────────────────────────────────
// YouTubeAudioEngine – Wraps YouTube IFrame Player API to match the interface
// that GameEngine expects from AudioEngine.
//
// Strategy:
//   The YouTube IFrame Player handles all audio playback (works from any IP).
//   This class provides getCurrentTime(), play(), pause(), etc. matching
//   the same API surface that GameEngine/App.tsx consume from AudioEngine.
//
//   Since we can't access the raw audio data (cross-origin iframe), beatmap
//   analysis is done via heuristic generation rather than actual PCM analysis.
// ─────────────────────────────────────────────────────────────────────────────

import { EventEmitter } from './EventEmitter';
import {
  AudioEngineState,
  AudioEngineEvent,
  type AudioEngineEventMap,
  type AudioTimingSnapshot,
} from './types';

declare global {
  interface Window {
    YT: any;
    __ytApiReady: Promise<void>;
    onYouTubeIframeAPIReady: (() => void) | undefined;
  }
}

/** Lazily loads the YouTube IFrame API on first use */
let ytLoadPromise: Promise<void> | null = null;
function ensureYTApiLoaded(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytLoadPromise) return ytLoadPromise;
  ytLoadPromise = new Promise<void>((resolve) => {
    window.__ytApiReady = new Promise<void>((res) => {
      window.onYouTubeIframeAPIReady = () => { res(); resolve(); };
    });
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytLoadPromise;
}

export class YouTubeAudioEngine extends EventEmitter<AudioEngineEventMap> {
  private state: AudioEngineState = AudioEngineState.UNLOADED;
  private player: any = null;
  private containerEl: HTMLDivElement | null = null;
  private volume = 1;
  private playbackRate = 1;
  private duration = 0;
  private videoId = '';
  private audioOffset = 0;
  private timingRafId: number | null = null;
  private endedCheckInterval: ReturnType<typeof setInterval> | null = null;
  private audioContext: AudioContext | null = null;

  constructor(config: { audioOffset?: number; volume?: number; playbackRate?: number } = {}) {
    super();
    this.audioOffset = config.audioOffset ?? 0;
    this.volume = config.volume ?? 1;
    this.playbackRate = config.playbackRate ?? 1;
  }

  getState(): AudioEngineState {
    return this.state;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  setPlaybackRate(rate: number): void {
    this.playbackRate = Math.max(0.25, Math.min(2, rate));
    if (this.player?.setPlaybackRate) {
      this.player.setPlaybackRate(this.playbackRate);
    }
  }

  /**
   * Load a YouTube video by ID. Creates a hidden IFrame player.
   */
  async load(videoId: string): Promise<void> {
    this.videoId = videoId;
    this.setState(AudioEngineState.LOADING);

    // Wait for YT API to be ready (lazy-loaded on first use)
    await ensureYTApiLoaded();

    if (!window.YT?.Player) {
      throw new Error('YouTube IFrame API not loaded');
    }

    // Create a hidden container for the player
    this.containerEl = document.createElement('div');
    this.containerEl.id = `yt-player-${Date.now()}`;
    this.containerEl.style.position = 'fixed';
    this.containerEl.style.top = '-9999px';
    this.containerEl.style.left = '-9999px';
    this.containerEl.style.width = '1px';
    this.containerEl.style.height = '1px';
    this.containerEl.style.opacity = '0';
    this.containerEl.style.pointerEvents = 'none';
    document.body.appendChild(this.containerEl);

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('YouTube player load timed out'));
      }, 15000);

      this.player = new window.YT.Player(this.containerEl!.id, {
        width: '1',
        height: '1',
        videoId: this.videoId,
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          showinfo: 0,
          // Play audio only (no video rendering)
          playsinline: 1,
        },
        events: {
          onReady: (event: any) => {
            clearTimeout(timeout);
            this.duration = event.target.getDuration() || 0;
            event.target.setVolume(this.volume * 100);
            event.target.setPlaybackRate(this.playbackRate);

            // Create a minimal AudioContext for GameEngine compatibility
            if (!this.audioContext) {
              this.audioContext = new AudioContext();
            }

            this.setState(AudioEngineState.READY);
            this.emit(AudioEngineEvent.LOADED, {
              duration: this.duration,
              sampleRate: 44100,
              channels: 2,
            });
            resolve();
          },
          onStateChange: (event: any) => {
            // YT.PlayerState: ENDED=0, PLAYING=1, PAUSED=2, BUFFERING=3, CUED=5
            if (event.data === 0) {
              // Video ended
              this.stopTimingUpdates();
              this.emit(AudioEngineEvent.ENDED, undefined as any);
            }
          },
          onError: (event: any) => {
            clearTimeout(timeout);
            console.error('YouTube player error:', event.data);
            this.setState(AudioEngineState.ERROR);
            this.emit(AudioEngineEvent.ERROR, {
              message: `YouTube player error: ${event.data}`,
              error: event,
            });
            reject(new Error(`YouTube player error code: ${event.data}`));
          },
        },
      });
    });
  }

  async play(): Promise<void> {
    if (!this.player?.playVideo) return;
    
    // Resume AudioContext if suspended (for browser autoplay policy)
    if (this.audioContext?.state === 'suspended') {
      await this.audioContext.resume();
    }
    
    this.player.playVideo();
    this.player.setPlaybackRate(this.playbackRate);
    this.setState(AudioEngineState.PLAYING);
    this.startTimingUpdates();
  }

  pause(): void {
    if (!this.player?.pauseVideo) return;
    this.player.pauseVideo();
    this.stopTimingUpdates();
    this.setState(AudioEngineState.PAUSED);
  }

  stop(): void {
    if (!this.player?.stopVideo) return;
    this.player.stopVideo();
    this.stopTimingUpdates();
    this.setState(AudioEngineState.STOPPED);
  }

  getCurrentTime(): number {
    if (!this.player?.getCurrentTime) return 0;
    const raw = this.player.getCurrentTime() + this.audioOffset;
    return Math.max(0, Math.min(raw, this.getDuration()));
  }

  getDuration(): number {
    if (this.player?.getDuration) {
      const d = this.player.getDuration();
      if (d > 0) this.duration = d;
    }
    return this.duration;
  }

  getAudioBuffer(): AudioBuffer | null {
    // No raw audio buffer available from YouTube
    // Return a silent buffer so callers don't crash
    if (this.audioContext && this.duration > 0) {
      try {
        const sampleRate = this.audioContext.sampleRate || 44100;
        const length = Math.ceil(this.duration * sampleRate);
        // Cap at 30 minutes to avoid memory issues
        const cappedLength = Math.min(length, 30 * 60 * sampleRate);
        return this.audioContext.createBuffer(1, cappedLength, sampleRate);
      } catch {
        return null;
      }
    }
    return null;
  }

  getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.player?.setVolume) {
      this.player.setVolume(this.volume * 100);
    }
  }

  getAudioOffset(): number {
    return this.audioOffset;
  }

  setAudioOffset(offset: number): void {
    this.audioOffset = offset;
  }

  seek(time: number): void {
    if (!this.player?.seekTo) return;
    const clamped = Math.max(0, Math.min(time, this.getDuration()));
    this.player.seekTo(clamped, true);
  }

  getTimingSnapshot(): AudioTimingSnapshot {
    return {
      currentTime: this.getCurrentTime(),
      duration: this.getDuration(),
      isPlaying: this.state === AudioEngineState.PLAYING,
      contextTime: this.audioContext?.currentTime ?? 0,
    };
  }

  async dispose(): Promise<void> {
    this.stopTimingUpdates();

    if (this.player?.destroy) {
      try { this.player.destroy(); } catch {}
    }
    this.player = null;

    if (this.containerEl?.parentNode) {
      this.containerEl.parentNode.removeChild(this.containerEl);
    }
    this.containerEl = null;

    if (this.audioContext) {
      try {
        if (this.audioContext.state !== 'closed') {
          await this.audioContext.close();
        }
      } catch {}
      this.audioContext = null;
    }

    this.duration = 0;
    this.removeAllListeners();
    this.setState(AudioEngineState.UNLOADED);
  }

  // ── Internal ──────────────────────────────────────────────────────────

  private setState(next: AudioEngineState): void {
    const prev = this.state;
    if (prev === next) return;
    this.state = next;
    this.emit(AudioEngineEvent.STATE_CHANGE, { prev, next });
  }

  private startTimingUpdates(): void {
    this.stopTimingUpdates();
    const tick = () => {
      if (this.state === AudioEngineState.PLAYING) {
        this.emit(AudioEngineEvent.TIME_UPDATE, {
          currentTime: this.getCurrentTime(),
          duration: this.getDuration(),
        });
        this.timingRafId = requestAnimationFrame(tick);
      }
    };
    this.timingRafId = requestAnimationFrame(tick);
  }

  private stopTimingUpdates(): void {
    if (this.timingRafId !== null) {
      cancelAnimationFrame(this.timingRafId);
      this.timingRafId = null;
    }
    if (this.endedCheckInterval !== null) {
      clearInterval(this.endedCheckInterval);
      this.endedCheckInterval = null;
    }
  }
}
