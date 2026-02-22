// ─────────────────────────────────────────────────────────────────────────────
// Cosmetics Type Definitions
// ─────────────────────────────────────────────────────────────────────────────

// ── ActiveCosmetics (canonical definition) ───────────────────────────────────

export interface ActiveCosmetics {
  background: string;
  hitText: string;
  noteTrail: string;
  hitZonePulse: string;
}

// ── Background Registry ──────────────────────────────────────────────────────

export interface BackgroundSkin {
  /** CSS value for menu/React layer (e.g. gradient, solid color) */
  cssBackground: string;
  /** Canvas draw function for gameplay. Called first each frame. */
  canvasDraw: (ctx: CanvasRenderingContext2D, w: number, h: number, frame: number) => void;
}

// ── Hit Text Registry ────────────────────────────────────────────────────────

export type HitTextEffect = 'none' | 'glow' | 'shake' | 'glitch' | 'image';

export interface HitTextSkin {
  font: string;
  color: string;
  perfectColor?: string;
  goodColor?: string;
  missColor?: string;
  glowColor?: string;
  perfectGlowColor?: string;
  goodGlowColor?: string;
  missGlowColor?: string;
  effect: HitTextEffect;
  images?: {
    perfect: string;
    good: string;
    miss: string;
  };
  textOverride?: {
    perfect: string;
    good: string;
    miss: string;
  };
}

// ── Note Trail Registry ──────────────────────────────────────────────────────

export type TrailStyle = 'none' | 'sparkle' | 'neon' | 'fire' | 'ghost' | 'rainbow';

export interface NoteTrailSkin {
  style: TrailStyle;
  /** Base color (can be overridden per-lane). When 'rainbow', cycles hue. */
  color: string;
  /** Number of ghost positions to draw (1–8). */
  ghostCount: number;
  /** Opacity curve: 'linear' fades evenly, 'exponential' drops fast. */
  opacityCurve: 'linear' | 'exponential';
}

// ── Hit Zone Pulse Registry ──────────────────────────────────────────────────

export type PulseType = 'flash' | 'shockwave' | 'ripple' | 'bloom';

export interface HitZonePulseSkin {
  type: PulseType;
  /** Base color of the pulse animation. */
  color: string;
  /** Duration in seconds. */
  duration: number;
}

// ── Resolved config (all 4 skins for the current frame) ─────────────────────

export interface ResolvedCosmetics {
  background: BackgroundSkin;
  hitText: HitTextSkin;
  noteTrail: NoteTrailSkin;
  hitZonePulse: HitZonePulseSkin;
}
