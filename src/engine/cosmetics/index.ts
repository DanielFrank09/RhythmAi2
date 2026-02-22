// ─────────────────────────────────────────────────────────────────────────────
// CosmeticsRenderer — Central cosmetics module
// ─────────────────────────────────────────────────────────────────────────────
//
//  Single entry-point that resolves ActiveCosmetics ids → render configs
//  and re-exports the typed registries.
//
//  Tree-shakeable: each skin's draw function lives in its own registry file.
//  Only the skins actually referenced are included by the bundler.
//
// ─────────────────────────────────────────────────────────────────────────────

import type { ActiveCosmetics, ResolvedCosmetics } from './types';
import { getBackgroundSkin, BACKGROUND_REGISTRY } from './backgrounds';
import { getHitTextSkin, HIT_TEXT_REGISTRY, drawHitFeedback } from './hitText';
import { getNoteTrailSkin, NOTE_TRAIL_REGISTRY, NoteTrailRenderer } from './noteTrail';
import { getHitZonePulseSkin, HIT_ZONE_PULSE_REGISTRY, HitZonePulseRenderer } from './hitZonePulse';

// ── Re-exports ───────────────────────────────────────────────────────────────

export {
  // Types
  type ActiveCosmetics,
  type ResolvedCosmetics,

  // Registries
  BACKGROUND_REGISTRY,
  HIT_TEXT_REGISTRY,
  NOTE_TRAIL_REGISTRY,
  HIT_ZONE_PULSE_REGISTRY,

  // Lookup helpers
  getBackgroundSkin,
  getHitTextSkin,
  getNoteTrailSkin,
  getHitZonePulseSkin,

  // Renderers
  drawHitFeedback,
  NoteTrailRenderer,
  HitZonePulseRenderer,
};

export type {
  BackgroundSkin,
  HitTextSkin,
  NoteTrailSkin,
  HitZonePulseSkin,
  HitTextEffect,
  TrailStyle,
  PulseType,
} from './types';

// ── Main resolver ────────────────────────────────────────────────────────────

/**
 * Resolve an `ActiveCosmetics` config (string ids) into concrete skin objects.
 * Safe to call every frame — lookups are O(1) hash-map reads with fallbacks.
 */
export function getCosmeticConfig(cosmetics: ActiveCosmetics): ResolvedCosmetics {
  return {
    background: getBackgroundSkin(cosmetics.background),
    hitText: getHitTextSkin(cosmetics.hitText),
    noteTrail: getNoteTrailSkin(cosmetics.noteTrail),
    hitZonePulse: getHitZonePulseSkin(cosmetics.hitZonePulse),
  };
}
