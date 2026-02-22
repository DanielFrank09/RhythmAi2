// ─────────────────────────────────────────────────────────────────────────────
// Background Skin Implementations
// ─────────────────────────────────────────────────────────────────────────────

import type { BackgroundSkin } from './types';

// ── Matrix Rain State (module-scoped, lazy-initialized) ──────────────────────

interface MatrixColumn {
  chars: string[];
  y: number;
  speed: number;
  charSize: number;
}

let matrixColumns: MatrixColumn[] | null = null;
let matrixLastW = 0;
let matrixLastH = 0;

const MATRIX_CHARS = 'アイウエオカキクケコサシスセソタチツテト0123456789ABCDEF';

function initMatrixColumns(w: number, h: number): MatrixColumn[] {
  const charSize = 14;
  const cols = Math.ceil(w / charSize);
  const result: MatrixColumn[] = [];
  for (let i = 0; i < cols; i++) {
    const colChars: string[] = [];
    const len = Math.floor(Math.random() * 15) + 8;
    for (let j = 0; j < len; j++) {
      colChars.push(MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)]);
    }
    result.push({
      chars: colChars,
      y: Math.random() * h * 2 - h, // stagger start positions
      speed: 40 + Math.random() * 120,
      charSize,
    });
  }
  return result;
}

function drawMatrixRain(ctx: CanvasRenderingContext2D, w: number, h: number, _frame: number): void {
  // Re-initialize columns if canvas size changed
  if (!matrixColumns || w !== matrixLastW || h !== matrixLastH) {
    matrixColumns = initMatrixColumns(w, h);
    matrixLastW = w;
    matrixLastH = h;
  }

  // Dark background with slight transparency for trail effect
  ctx.fillStyle = '#000a00';
  ctx.fillRect(0, 0, w, h);

  const dt = 1 / 60; // assume ~60fps per tick

  for (let i = 0; i < matrixColumns.length; i++) {
    const col = matrixColumns[i];
    const x = i * col.charSize;
    col.y += col.speed * dt;

    // Reset column when fully off screen
    if (col.y - col.chars.length * col.charSize > h) {
      col.y = -col.chars.length * col.charSize;
      col.speed = 40 + Math.random() * 120;
      // Randomize some chars
      for (let j = 0; j < col.chars.length; j++) {
        if (Math.random() < 0.3) {
          col.chars[j] = MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)];
        }
      }
    }

    ctx.font = `${col.charSize}px monospace`;
    for (let j = 0; j < col.chars.length; j++) {
      const cy = col.y + j * col.charSize;
      if (cy < -col.charSize || cy > h + col.charSize) continue;

      // Head char is bright white-green, tail fades
      const distFromHead = j / col.chars.length;
      if (j === 0) {
        ctx.fillStyle = '#ffffff';
      } else if (distFromHead < 0.15) {
        ctx.fillStyle = '#80ff80';
      } else {
        const alpha = Math.max(0.05, 1 - distFromHead * 1.2);
        ctx.fillStyle = `rgba(0, 255, 70, ${alpha})`;
      }

      // Occasional random char mutation for flicker
      if (Math.random() < 0.002) {
        col.chars[j] = MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)];
      }

      ctx.fillText(col.chars[j], x, cy);
    }
  }

  // Vignette overlay for depth
  const gradient = ctx.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, h * 0.9);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
}

// ── Registry ─────────────────────────────────────────────────────────────────

export const BACKGROUND_REGISTRY: Record<string, BackgroundSkin> = {
  bg_default: {
    cssBackground: 'linear-gradient(135deg, #1a0533 0%, #0a1628 50%, #0a0a0f 100%)',
    canvasDraw: (ctx, w, h, _frame) => {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#1a0533');
      grad.addColorStop(0.5, '#0a1628');
      grad.addColorStop(1, '#0a0a0f');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    },
  },

  bg_neon_city: {
    cssBackground: 'linear-gradient(180deg, #0b0020 0%, #1a0040 40%, #ff006630 80%, #0b0020 100%)',
    canvasDraw: (ctx, w, h, frame) => {
      // Dark sky
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, '#0b0020');
      skyGrad.addColorStop(0.4, '#1a0040');
      skyGrad.addColorStop(0.7, '#200040');
      skyGrad.addColorStop(1, '#0b0020');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Horizon glow
      const glowY = h * 0.72;
      ctx.save();
      ctx.globalAlpha = 0.3 + Math.sin(frame * 0.02) * 0.1;
      const horizon = ctx.createRadialGradient(w / 2, glowY, 0, w / 2, glowY, w * 0.5);
      horizon.addColorStop(0, '#ff006650');
      horizon.addColorStop(0.5, '#ff006620');
      horizon.addColorStop(1, 'transparent');
      ctx.fillStyle = horizon;
      ctx.fillRect(0, glowY - h * 0.3, w, h * 0.6);
      ctx.restore();

      // Simplified building silhouettes
      ctx.fillStyle = '#05001080';
      const buildingCount = 12;
      for (let i = 0; i < buildingCount; i++) {
        const bx = (w / buildingCount) * i;
        const bw = w / buildingCount - 2;
        const bh = 40 + ((i * 37 + 13) % 80);
        ctx.fillRect(bx, glowY - bh, bw, bh + h * 0.3);
      }
    },
  },

  bg_deep_space: {
    cssBackground: 'radial-gradient(ellipse at 30% 20%, #0d0030 0%, #000010 50%, #000000 100%)',
    canvasDraw: (ctx, w, h, frame) => {
      ctx.fillStyle = '#000008';
      ctx.fillRect(0, 0, w, h);

      // Nebula glow
      ctx.save();
      const nebX = w * 0.3 + Math.sin(frame * 0.005) * 30;
      const nebY = h * 0.25 + Math.cos(frame * 0.003) * 20;
      const neb = ctx.createRadialGradient(nebX, nebY, 0, nebX, nebY, w * 0.35);
      neb.addColorStop(0, 'rgba(80, 0, 160, 0.15)');
      neb.addColorStop(0.5, 'rgba(30, 0, 80, 0.08)');
      neb.addColorStop(1, 'transparent');
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      // Stars (deterministic from frame seed)
      ctx.fillStyle = '#ffffff';
      const starSeed = 42;
      for (let i = 0; i < 80; i++) {
        const sx = ((i * 2654435761 + starSeed) % w);
        const sy = ((i * 340573321 + starSeed) % h);
        const twinkle = Math.sin(frame * 0.03 + i * 1.7) * 0.5 + 0.5;
        ctx.globalAlpha = 0.3 + twinkle * 0.7;
        const size = (i % 3 === 0) ? 2 : 1;
        ctx.fillRect(sx, sy, size, size);
      }
      ctx.globalAlpha = 1;
    },
  },

  bg_cherry_blossom: {
    cssBackground: 'linear-gradient(180deg, #2d1b35 0%, #4a2040 30%, #331833 70%, #1a0e1a 100%)',
    canvasDraw: (ctx, w, h, frame) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#2d1b35');
      grad.addColorStop(0.3, '#4a2040');
      grad.addColorStop(0.7, '#331833');
      grad.addColorStop(1, '#1a0e1a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Falling petals
      ctx.save();
      for (let i = 0; i < 25; i++) {
        const seed = i * 7919;
        const px = ((seed * 2654435761) % w + frame * (0.3 + (i % 5) * 0.1) * (i % 2 === 0 ? 1 : -0.3)) % (w + 40) - 20;
        const py = ((seed * 340573321) % h + frame * (0.8 + (i % 3) * 0.4)) % (h + 40) - 20;
        const rot = frame * 0.02 + i;
        const size = 3 + (i % 4);

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.fillStyle = `rgba(255, ${160 + (i % 60)}, ${180 + (i % 40)}, ${0.3 + (i % 4) * 0.1})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, size, size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    },
  },

  bg_inferno: {
    cssBackground: 'linear-gradient(180deg, #1a0000 0%, #330000 30%, #4a1500 60%, #1a0000 100%)',
    canvasDraw: (ctx, w, h, frame) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#1a0000');
      grad.addColorStop(0.3, '#330000');
      grad.addColorStop(0.6, '#4a1500');
      grad.addColorStop(1, '#1a0000');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Fire glow from bottom
      const fireGlow = ctx.createLinearGradient(0, h, 0, h * 0.5);
      fireGlow.addColorStop(0, `rgba(255, 80, 0, ${0.15 + Math.sin(frame * 0.05) * 0.05})`);
      fireGlow.addColorStop(0.5, 'rgba(255, 40, 0, 0.05)');
      fireGlow.addColorStop(1, 'transparent');
      ctx.fillStyle = fireGlow;
      ctx.fillRect(0, 0, w, h);

      // Embers
      ctx.save();
      for (let i = 0; i < 30; i++) {
        const seed = i * 3571;
        const ex = ((seed * 2654435761) % w + Math.sin(frame * 0.02 + i) * 15) % w;
        const ey = h - ((seed * 340573321 + frame * (1.5 + (i % 4) * 0.5)) % (h * 1.2));
        const alpha = Math.max(0, 0.8 - ((h - ey) / h) * 1.2);
        const size = 1 + (i % 3);
        ctx.fillStyle = `rgba(255, ${120 + (i % 80)}, 0, ${alpha})`;
        ctx.fillRect(ex, ey, size, size);
      }
      ctx.restore();
    },
  },

  bg_matrix: {
    cssBackground: 'linear-gradient(180deg, #000a00 0%, #001a00 50%, #000a00 100%)',
    canvasDraw: drawMatrixRain,
  },
};

/** Get a background skin by id, falling back to default. */
export function getBackgroundSkin(id: string): BackgroundSkin {
  return BACKGROUND_REGISTRY[id] ?? BACKGROUND_REGISTRY['bg_default'];
}
