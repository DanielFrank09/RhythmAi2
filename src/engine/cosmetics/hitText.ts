// ─────────────────────────────────────────────────────────────────────────────
// Hit-Text Skin Registry
// ─────────────────────────────────────────────────────────────────────────────

import type { HitTextSkin } from './types';

export const HIT_TEXT_REGISTRY: Record<string, HitTextSkin> = {
  hit_default: {
    font: 'bold 16px monospace',
    color: '#ffffff',
    perfectColor: '#ffd700',
    goodColor: '#90ee90',
    effect: 'none',
  },
  ht_default: {
    font: 'bold 16px monospace',
    color: '#ffffff',
    perfectColor: '#ffd700',
    goodColor: '#90ee90',
    effect: 'none',
  },
  hit_pixel: {
    font: 'bold 14px "Courier New", monospace',
    color: '#00ff00',
    perfectColor: '#ffff00',
    goodColor: '#00ff00',
    effect: 'none',
  },
  hit_flame: {
    font: 'bold 18px Impact, sans-serif',
    color: '#ff6600',
    perfectColor: '#ffaa00',
    goodColor: '#ff4400',
    effect: 'glow',
  },
  hit_ice: {
    font: 'bold 16px "Trebuchet MS", sans-serif',
    color: '#88ccff',
    perfectColor: '#aaeeff',
    goodColor: '#6699cc',
    effect: 'shake',
  },
  hit_gold: {
    font: 'bold 18px Georgia, serif',
    color: '#ffd700',
    perfectColor: '#fff0a0',
    goodColor: '#ccaa00',
    effect: 'glow',
  },
  hit_glitch: {
    font: 'bold 16px monospace',
    color: '#ff00ff',
    perfectColor: '#00ffff',
    goodColor: '#ff00ff',
    effect: 'glitch',
  },
};

/** Get a hit-text skin by id, falling back to default. */
export function getHitTextSkin(id: string): HitTextSkin {
  return HIT_TEXT_REGISTRY[id] ?? HIT_TEXT_REGISTRY['hit_default'];
}

/**
 * Draw hit-feedback text on canvas, applying the skin's font/color/effect.
 *
 * @param ctx     Canvas context
 * @param text    "PERFECT" | "GOOD" | "MISS"
 * @param x       Center X
 * @param y       Center Y
 * @param alpha   Current opacity (0–1, from fade-out timer)
 * @param skin    Resolved hit-text skin
 * @param elapsed Seconds since the judgment (used for effects)
 */
export function drawHitFeedback(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  alpha: number,
  skin: HitTextSkin,
  elapsed: number,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = skin.font;

  const isPerfect = text === 'PERFECT';
  const color = isPerfect ? (skin.perfectColor ?? skin.color) : (skin.goodColor ?? skin.color);

  let drawX = x;
  let drawY = y;

  switch (skin.effect) {
    case 'glow': {
      ctx.shadowColor = color;
      ctx.shadowBlur = 12 + Math.sin(elapsed * 12) * 4;
      break;
    }
    case 'shake': {
      const intensity = Math.max(0, 1 - elapsed * 4) * 3;
      drawX += (Math.random() - 0.5) * intensity * 2;
      drawY += (Math.random() - 0.5) * intensity * 2;
      break;
    }
    case 'glitch': {
      // RGB split
      const offset = Math.max(0, 1 - elapsed * 3) * 3;
      ctx.fillStyle = `rgba(255, 0, 0, ${alpha * 0.6})`;
      ctx.fillText(text, drawX - offset, drawY);
      ctx.fillStyle = `rgba(0, 255, 255, ${alpha * 0.6})`;
      ctx.fillText(text, drawX + offset, drawY);
      // Main text on top
      break;
    }
    case 'none':
    default:
      break;
  }

  ctx.fillStyle = color;
  ctx.fillText(text, drawX, drawY);
  ctx.restore();
}
