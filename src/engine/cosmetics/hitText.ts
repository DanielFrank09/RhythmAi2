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
  hit_japanese: {
    font: 'bold 48px "Yu Mincho", "MS Mincho", serif',
    color: '#ffffff',
    perfectColor: '#ffffff',
    goodColor: '#ffffff',
    missColor: '#ffffff',
    glowColor: '#ffffff',
    perfectGlowColor: '#0088ff',
    goodGlowColor: '#00ff00',
    missGlowColor: '#ff0000',
    effect: 'glow',
    textOverride: {
      perfect: '完',
      good: '良',
      miss: '逸',
    }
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

const imageCache = new Map<string, HTMLImageElement>();

function getCachedImage(src: string): HTMLImageElement {
  if (!imageCache.has(src)) {
    const img = new Image();
    img.src = src;
    imageCache.set(src, img);
  }
  return imageCache.get(src)!;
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

  let color = skin.color;
  if (text === 'PERFECT') color = skin.perfectColor ?? skin.color;
  else if (text === 'GOOD') color = skin.goodColor ?? skin.color;
  else if (text === 'MISS') color = skin.missColor ?? skin.color;

  let glowColor = skin.glowColor ?? color;
  if (text === 'PERFECT') glowColor = skin.perfectGlowColor ?? skin.glowColor ?? color;
  else if (text === 'GOOD') glowColor = skin.goodGlowColor ?? skin.glowColor ?? color;
  else if (text === 'MISS') glowColor = skin.missGlowColor ?? skin.glowColor ?? color;

  let drawText = text;
  if (skin.textOverride) {
    if (text === 'PERFECT') drawText = skin.textOverride.perfect;
    else if (text === 'GOOD') drawText = skin.textOverride.good;
    else if (text === 'MISS') drawText = skin.textOverride.miss;
  }

  let drawX = x;
  let drawY = y;

  switch (skin.effect) {
    case 'image': {
      if (skin.images) {
        let imgSrc = skin.images.miss;
        if (text === 'PERFECT') imgSrc = skin.images.perfect;
        else if (text === 'GOOD') imgSrc = skin.images.good;

        const img = getCachedImage(imgSrc);
        if (img.complete && img.naturalWidth > 0) {
          // Add blue glow for perfect hits
          if (text === 'PERFECT') {
            ctx.shadowColor = '#0088ff';
            ctx.shadowBlur = 15 + Math.sin(elapsed * 10) * 5;
          }
          
          // Scale image down slightly, center it
          const scale = 0.5;
          const w = img.naturalWidth * scale;
          const h = img.naturalHeight * scale;
          ctx.drawImage(img, drawX - w / 2, drawY - h / 2, w, h);
        }
      }
      ctx.restore();
      return; // Skip text drawing
    }
    case 'glow': {
      ctx.shadowColor = glowColor;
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
      ctx.fillText(drawText, drawX - offset, drawY);
      ctx.fillStyle = `rgba(0, 255, 255, ${alpha * 0.6})`;
      ctx.fillText(drawText, drawX + offset, drawY);
      // Main text on top
      break;
    }
    case 'none':
    default:
      break;
  }

  ctx.fillStyle = color;
  ctx.fillText(drawText, drawX, drawY);
  ctx.restore();
}
