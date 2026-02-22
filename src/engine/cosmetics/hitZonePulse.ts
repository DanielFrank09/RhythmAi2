// ─────────────────────────────────────────────────────────────────────────────
// HitZonePulse — Animated pulse effects at the hit zone on note hits
// ─────────────────────────────────────────────────────────────────────────────

import type { HitZonePulseSkin } from './types';

// ── Skin Registry ────────────────────────────────────────────────────────────

export const HIT_ZONE_PULSE_REGISTRY: Record<string, HitZonePulseSkin> = {
  hz_default: {
    type: 'flash',
    color: '#ffffff',
    duration: 0.25,
  },
  hz_shockwave: {
    type: 'shockwave',
    color: '#00ccff',
    duration: 0.45,
  },
  hz_ripple: {
    type: 'ripple',
    color: '#6688ff',
    duration: 0.55,
  },
  hz_flash: {
    type: 'flash',
    color: '#ffffff',
    duration: 0.2,
  },
  hz_bloom: {
    type: 'bloom',
    color: '#ffcc00',
    duration: 0.5,
  },
};

export function getHitZonePulseSkin(id: string): HitZonePulseSkin {
  return HIT_ZONE_PULSE_REGISTRY[id] ?? HIT_ZONE_PULSE_REGISTRY['hz_default'];
}

// ── Active Pulse Animation ───────────────────────────────────────────────────

interface ActivePulse {
  laneX: number;       // lane center X
  y: number;           // hit zone Y
  startTime: number;   // song time when triggered
  duration: number;
  skin: HitZonePulseSkin;
}

// ── HitZonePulseRenderer ─────────────────────────────────────────────────────

export class HitZonePulseRenderer {
  private activePulses: ActivePulse[] = [];

  /**
   * Trigger a new pulse animation.
   *
   * @param laneCenterX  Center X-position of the lane
   * @param hitZoneY     Y-position of the hit zone line
   * @param songTime     Current song time (seconds)
   * @param skin         Resolved pulse skin config
   */
  trigger(laneCenterX: number, hitZoneY: number, songTime: number, skin: HitZonePulseSkin): void {
    this.activePulses.push({
      laneX: laneCenterX,
      y: hitZoneY,
      startTime: songTime,
      duration: skin.duration,
      skin,
    });
  }

  /**
   * Draw all active pulses. Call once per frame after notes are drawn.
   *
   * @param ctx       Canvas 2D context
   * @param songTime  Current song time
   */
  draw(ctx: CanvasRenderingContext2D, songTime: number): void {
    // Prune expired
    this.activePulses = this.activePulses.filter(
      (p) => songTime - p.startTime < p.duration,
    );

    for (const pulse of this.activePulses) {
      const elapsed = songTime - pulse.startTime;
      const t = elapsed / pulse.duration; // 0→1

      switch (pulse.skin.type) {
        case 'shockwave':
          this.drawShockwave(ctx, pulse, t);
          break;
        case 'ripple':
          this.drawRipple(ctx, pulse, t);
          break;
        case 'bloom':
          this.drawBloom(ctx, pulse, t);
          break;
        case 'flash':
        default:
          this.drawFlash(ctx, pulse, t);
          break;
      }
    }
  }

  // ── Shockwave: Single expanding ring ────────────────────────────────────

  private drawShockwave(ctx: CanvasRenderingContext2D, pulse: ActivePulse, t: number): void {
    const radius = 10 + t * 60;
    const alpha = 1 - t;
    const lineWidth = Math.max(1, 3 * (1 - t));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = pulse.skin.color;
    ctx.lineWidth = lineWidth;
    ctx.shadowColor = pulse.skin.color;
    ctx.shadowBlur = 8 * (1 - t);

    ctx.beginPath();
    ctx.arc(pulse.laneX, pulse.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  // ── Ripple: Multiple concentric expanding rings ─────────────────────────

  private drawRipple(ctx: CanvasRenderingContext2D, pulse: ActivePulse, t: number): void {
    const ringCount = 3;

    ctx.save();

    for (let i = 0; i < ringCount; i++) {
      // Each ring is staggered by a fraction of t
      const delay = i * 0.15;
      const ringT = Math.max(0, t - delay) / (1 - delay); // normalize to 0→1
      if (ringT <= 0 || ringT >= 1) continue;

      const radius = 8 + ringT * 50;
      const alpha = (1 - ringT) * 0.7;
      const lineWidth = Math.max(0.5, 2 * (1 - ringT));

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = pulse.skin.color;
      ctx.lineWidth = lineWidth;

      ctx.beginPath();
      ctx.arc(pulse.laneX, pulse.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  // ── Flash: Quick bright circle that fades ───────────────────────────────

  private drawFlash(ctx: CanvasRenderingContext2D, pulse: ActivePulse, t: number): void {
    const alpha = (1 - t) * 0.8;
    const radius = 16 + t * 8;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pulse.skin.color;
    ctx.shadowColor = pulse.skin.color;
    ctx.shadowBlur = 20 * (1 - t);

    ctx.beginPath();
    ctx.arc(pulse.laneX, pulse.y, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // ── Bloom: Expanding soft glow ──────────────────────────────────────────

  private drawBloom(ctx: CanvasRenderingContext2D, pulse: ActivePulse, t: number): void {
    const radius = 15 + t * 45;
    const alpha = (1 - t * t) * 0.6; // ease-out fade

    ctx.save();
    ctx.globalAlpha = alpha;

    const gradient = ctx.createRadialGradient(
      pulse.laneX, pulse.y, 0,
      pulse.laneX, pulse.y, radius,
    );
    gradient.addColorStop(0, pulse.skin.color);
    gradient.addColorStop(0.4, pulse.skin.color + '80');
    gradient.addColorStop(1, 'transparent');

    ctx.fillStyle = gradient;
    ctx.fillRect(
      pulse.laneX - radius,
      pulse.y - radius,
      radius * 2,
      radius * 2,
    );

    ctx.restore();
  }

  /** Clear all active pulses (e.g. on song restart). */
  reset(): void {
    this.activePulses = [];
  }
}
