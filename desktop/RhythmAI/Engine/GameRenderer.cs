using RhythmAI.Models;
using SkiaSharp;
using System.Diagnostics;

namespace RhythmAI.Engine;

/// <summary>
/// SkiaSharp-based renderer for the rhythm game.
/// Draws: background, highway, notes, hit zone, ALL HUD elements (health, score,
/// combo, multiplier, judgments, progress, speed indicator, FPS).
/// </summary>
public class GameRenderer : IDisposable
{
    // ── Spec colours ─────────────────────────────────────────────────────
    private static readonly SKColor BgColor        = new(0x0B, 0x0F, 0x14);
    private static readonly SKColor PanelColor     = new(0x1F, 0x29, 0x37);
    private static readonly SKColor BorderColor    = new(0x37, 0x41, 0x51);
    private static readonly SKColor AccentColor    = new(0x38, 0xBD, 0xF8);
    private static readonly SKColor TextColor      = new(0xF8, 0xFA, 0xFC);
    private static readonly SKColor MutedText      = new(0x9C, 0xA3, 0xAF);

    private static readonly SKColor[] LaneColors =
    {
        new(0xE7, 0x4C, 0x3C), // red
        new(0x2E, 0xCC, 0x71), // green
        new(0x34, 0x98, 0xDB), // blue
        new(0xF1, 0xC4, 0x0F), // yellow
    };

    private static readonly SKColor PerfectColor = new(0xFF, 0xD7, 0x00);
    private static readonly SKColor GoodColor    = new(0x90, 0xEE, 0x90);
    private static readonly SKColor MissColor    = new(0x66, 0x66, 0x66);

    private const float HitZoneOffset = 150f;
    private const float NoteWidth     = 80f;   // fills ~90% of lane
    private const float NoteHeight    = 32f;   // taller rectangle, easier to hit
    private const float NoteRadius    = 7f;    // corner radius
    private const float HealthBarH    = 8f;

    // Pre-allocated paints
    private readonly SKPaint _fill  = new() { Style = SKPaintStyle.Fill, IsAntialias = true };
    private readonly SKPaint _text  = new() { IsAntialias = true, Typeface = SKTypeface.FromFamilyName("Segoe UI", SKFontStyle.Bold) };
    private readonly SKPaint _mono  = new() { IsAntialias = true, Typeface = SKTypeface.FromFamilyName("Cascadia Code", SKFontStyle.Bold) };
    private readonly SKPaint _line  = new() { Style = SKPaintStyle.Stroke, StrokeWidth = 1, IsAntialias = true };

    // Health bar base colour (user-selectable cosmetic — used at full health).
    // At low health the bar automatically shifts to yellow then red regardless of this setting.
    public SKColor HealthBarColor { get; set; } = new(0x22, 0xC5, 0x5E);

    // Leaderboard data
    public List<LeaderboardEntry>? Leaderboard { get; set; }

    // Opponent data (multiplayer)
    public OpponentState? Opponent { get; set; }

    // ── FPS counter ──────────────────────────────────────────────────────
    private readonly Stopwatch _fpsStopwatch = Stopwatch.StartNew();
    private int _frameCount;
    private double _fps;
    private long _lastFpsTick;

    public void Render(SKCanvas canvas, float w, float h, GameEngine engine)
    {
        // ── FPS calculation (updated once per second)
        _frameCount++;
        long now = _fpsStopwatch.ElapsedMilliseconds;
        if (now - _lastFpsTick >= 1000)
        {
            _fps = _frameCount * 1000.0 / (now - _lastFpsTick);
            _frameCount = 0;
            _lastFpsTick = now;
        }

        canvas.Clear(BgColor);

        int lanes = engine.LaneCount;
        float hwWidth = lanes * (NoteWidth + 40);
        float hwLeft = (w - hwWidth) / 2f;
        float laneW = hwWidth / lanes;
        float hitY = h - HitZoneOffset;

        // ── Background gradient
        DrawBackground(canvas, w, h);

        // ── Critical health vignette (drawn early so HUD sits on top)
        if (engine.Health < 0.30 && !engine.AutoPlay)
            DrawCriticalVignette(canvas, w, h, engine.Health);

        // ── Health bar (top, full width)
        DrawHealthBar(canvas, w, engine.Health);

        // ── Miss shake: brief punchy jolt on the play field only (not HUD/background)
        var (shakeX, shakeY) = GetMissShakeOffset(engine);
        canvas.Save();
        canvas.Translate(shakeX, shakeY);

        // ── Highway
        DrawHighway(canvas, hwLeft, hwWidth, laneW, lanes, h, engine.SongTime, engine.EffectiveSpeed);

        // ── Hit zone
        DrawHitZone(canvas, hwLeft, hwWidth, laneW, lanes, hitY);

        // ── Key labels
        DrawKeyLabels(canvas, hwLeft, laneW, lanes, hitY, engine.KeyBindings);

        // ── Lane press glow
        for (int i = 0; i < lanes; i++)
            if (engine.LanePressed[i])
                DrawLaneGlow(canvas, hwLeft + i * laneW, laneW, hitY, i);

        // ── Notes
        foreach (var note in engine.Notes)
        {
            float noteX = hwLeft + note.Lane * laneW + (laneW - NoteWidth) / 2f;
            if (note.HoldDuration > 0 && note.State == NoteState.Active)
            {
                if (note.IsBeingHeld)
                {
                    // Anchor tail base at hit zone; shrink tail as time passes
                    double remaining = (note.Time + note.HoldDuration) - engine.SongTime;
                    float holdTopY = hitY - (float)(remaining * engine.EffectiveSpeed);
                    DrawHoldTail(canvas, noteX, hitY, holdTopY, note.Lane);
                }
                else
                {
                    float holdEndY = note.Y - (float)(note.HoldDuration * engine.EffectiveSpeed);
                    DrawHoldTail(canvas, noteX, note.Y, holdEndY, note.Lane);
                    DrawNote(canvas, noteX, note.Y, note, engine.SongTime);
                }
            }
            else
            {
                DrawNote(canvas, noteX, note.Y, note, engine.SongTime);
            }
        }

        // ── Hit splashes + judgment text
        foreach (var splash in engine.Splashes)
        {
            float elapsed = (float)(engine.SongTime - splash.StartTime);
            if (elapsed < 0) elapsed = 0;
            float progress = elapsed / (float)splash.Duration;
            if (progress > 1) continue;
            float cx = hwLeft + splash.Lane * laneW + laneW / 2f;
            DrawSplash(canvas, cx, hitY, splash.Judgment, progress);
        }

        canvas.Restore();

        // ── HUD: Horizontal stat bar (score | combo | accuracy | multiplier)
        DrawHudBar(canvas, w, engine.Score.State, engine.CurrentSpeedMapMult * engine.SpeedMultiplier);

        // ── HUD: Combo pop (centre-screen, big animated number)
        DrawCombo(canvas, w, hitY, engine.Score.State, engine.SongTime);

        // ── HUD: Progress bar (very bottom)
        DrawProgressBar(canvas, w, h, engine.SongTime, engine.SongDuration);

        // ── HUD: Leaderboard panel (left side)
        if (Leaderboard != null && Leaderboard.Count > 0)
            DrawLeaderboard(canvas, h);

        // ── HUD: Opponent VS panel (right side)
        if (Opponent != null)
            DrawOpponentPanel(canvas, w, h);

        // ── HUD: FPS counter (bottom-left corner)
        DrawFps(canvas, h);

        // ── Pause overlay
        if (engine.State == GameState.Paused)
            DrawPauseOverlay(canvas, w, h);
    }

    // ── Background ───────────────────────────────────────────────────────

    private void DrawBackground(SKCanvas canvas, float w, float h)
    {
        using var shader = SKShader.CreateLinearGradient(
            new SKPoint(0, 0), new SKPoint(w, h),
            new[] { new SKColor(0x0B, 0x0F, 0x14), new SKColor(0x0A, 0x16, 0x28), BgColor },
            null, SKShaderTileMode.Clamp);
        _fill.Shader = shader;
        canvas.DrawRect(0, 0, w, h, _fill);
        _fill.Shader = null;
    }

    // ── Health Bar ───────────────────────────────────────────────────────
    //  Spec: top 0, full width, 8px, track rgba(255,255,255,0.12)
    //  Fill glow: box-shadow 0 0 18px + 0 0 30px, transition 120ms
    //  Color shifts: user color at full → yellow at 50% → red at 0%

    private void DrawHealthBar(SKCanvas canvas, float w, double health)
    {
        // Track: rgba(255,255,255,0.12)
        _fill.Color = new SKColor(0xFF, 0xFF, 0xFF, 31);
        canvas.DrawRect(0, 0, w, HealthBarH, _fill);

        float h01 = (float)Math.Clamp(health, 0, 1);
        float fillW = w * h01;
        SKColor barColor = GetHealthBarColor(h01);

        _fill.Color = barColor;
        canvas.DrawRect(0, 0, fillW, HealthBarH, _fill);

        // Glow below health bar
        if (fillW > 0)
        {
            _fill.Color = barColor.WithAlpha(50);
            canvas.DrawRect(0, HealthBarH, fillW, 6, _fill);
            _fill.Color = barColor.WithAlpha(20);
            canvas.DrawRect(0, HealthBarH + 6, fillW, 10, _fill);
        }
    }

    // Smooth health gradient: user colour → yellow → red
    private SKColor GetHealthBarColor(float health)
    {
        if (health >= 0.5f)
        {
            // Lerp from yellow to the user's chosen colour as health rises from 50% → 100%
            float t = (health - 0.5f) * 2f;
            return LerpColor(new SKColor(0xFA, 0xCC, 0x15), HealthBarColor, t);
        }
        else
        {
            // Lerp from red to yellow as health rises from 0% → 50%
            float t = health * 2f;
            return LerpColor(new SKColor(0xEF, 0x44, 0x44), new SKColor(0xFA, 0xCC, 0x15), t);
        }
    }

    private static SKColor LerpColor(SKColor a, SKColor b, float t)
    {
        t = Math.Clamp(t, 0f, 1f);
        return new SKColor(
            (byte)(a.Red   + (b.Red   - a.Red)   * t),
            (byte)(a.Green + (b.Green - a.Green) * t),
            (byte)(a.Blue  + (b.Blue  - a.Blue)  * t));
    }

    // ── Critical Health Vignette ─────────────────────────────────────────

    private void DrawCriticalVignette(SKCanvas canvas, float w, float h, double health)
    {
        // Intensity ramps from 0 at 30% health to 1 at 0% health
        float intensity = (float)((0.30 - health) / 0.30);
        // Pulse at ~1.5 Hz
        float pulse = (float)(0.55 + 0.45 * Math.Sin(_fpsStopwatch.ElapsedMilliseconds / 340.0));
        byte alpha = (byte)(110 * intensity * pulse);

        var red = new SKColor(0xEF, 0x44, 0x44);
        float edge = Math.Min(w, h) * 0.25f;

        DrawEdgeGlow(canvas, new SKPoint(0, 0), new SKPoint(0, edge),
                     red.WithAlpha(alpha), 0, 0, w, edge);
        DrawEdgeGlow(canvas, new SKPoint(0, h), new SKPoint(0, h - edge),
                     red.WithAlpha(alpha), 0, h - edge, w, edge);
        DrawEdgeGlow(canvas, new SKPoint(0, 0), new SKPoint(edge, 0),
                     red.WithAlpha(alpha), 0, 0, edge, h);
        DrawEdgeGlow(canvas, new SKPoint(w, 0), new SKPoint(w - edge, 0),
                     red.WithAlpha(alpha), w - edge, 0, edge, h);
    }

    private void DrawEdgeGlow(SKCanvas canvas,
        SKPoint from, SKPoint to, SKColor colour,
        float rx, float ry, float rw, float rh)
    {
        using var sh = SKShader.CreateLinearGradient(
            from, to,
            new[] { colour, SKColors.Transparent },
            null, SKShaderTileMode.Clamp);
        _fill.Shader = sh;
        canvas.DrawRect(rx, ry, rw, rh, _fill);
        _fill.Shader = null;
    }

    // ── Highway ──────────────────────────────────────────────────────────

    private void DrawHighway(SKCanvas canvas, float left, float totalW,
        float laneW, int lanes, float h, double songTime, double speed)
    {
        // Dark sleek neck background
        using var neckShader = SKShader.CreateLinearGradient(
            new SKPoint(left, 0), new SKPoint(left + totalW, 0),
            new[] { new SKColor(0x05, 0x05, 0x08, 220), new SKColor(0x15, 0x15, 0x20, 240), new SKColor(0x05, 0x05, 0x08, 220) },
            null, SKShaderTileMode.Clamp);
        _fill.Shader = neckShader;
        canvas.DrawRect(left, 0, totalW, h, _fill);
        _fill.Shader = null;

        // Neck borders
        _line.Color = new SKColor(255, 255, 255, 40);
        _line.StrokeWidth = 4;
        canvas.DrawLine(left, 0, left, h, _line);
        canvas.DrawLine(left + totalW, 0, left + totalW, h, _line);

        // Moving Frets
        _line.Color = new SKColor(255, 255, 255, 15);
        _line.StrokeWidth = 2;
        float fretSpacing = 200f;
        float offset = (float)((songTime * speed) % fretSpacing);
        for (float y = h + offset; y > -fretSpacing; y -= fretSpacing)
        {
            canvas.DrawLine(left, y, left + totalW, y, _line);
        }

        // Guitar Strings (center of each lane)
        _line.Color = new SKColor(200, 200, 220, 60);
        _line.StrokeWidth = 3;
        for (int i = 0; i < lanes; i++)
        {
            float cx = left + i * laneW + laneW / 2f;
            canvas.DrawLine(cx, 0, cx, h, _line);
        }
        _line.StrokeWidth = 1;
    }

    // ── Hit Zone ─────────────────────────────────────────────────────────

    private void DrawHitZone(SKCanvas canvas, float left, float totalW,
        float laneW, int lanes, float hitY)
    {
        // Thin strike line across whole highway
        _line.Color = new SKColor(255, 255, 255, 60);
        _line.StrokeWidth = 2;
        canvas.DrawLine(left, hitY, left + totalW, hitY, _line);
        _line.StrokeWidth = 1;

        // Rectangular receptors — mirror the note shape
        for (int i = 0; i < lanes; i++)
        {
            float rx = left + i * laneW + (laneW - NoteWidth) / 2f;
            var color = LaneColors[i % LaneColors.Length];

            // Outer glow border
            _line.Color = color.WithAlpha(90);
            _line.StrokeWidth = 3;
            var outerRect = new SKRect(rx - 4, hitY - NoteHeight / 2f - 4,
                                       rx + NoteWidth + 4, hitY + NoteHeight / 2f + 4);
            canvas.DrawRoundRect(outerRect, NoteRadius + 3, NoteRadius + 3, _line);

            // Dark fill
            _fill.Color = new SKColor(0, 0, 0, 160);
            canvas.DrawRoundRect(
                new SKRect(rx, hitY - NoteHeight / 2f, rx + NoteWidth, hitY + NoteHeight / 2f),
                NoteRadius, NoteRadius, _fill);

            // Subtle tinted fill
            _fill.Color = color.WithAlpha(35);
            canvas.DrawRoundRect(
                new SKRect(rx, hitY - NoteHeight / 2f, rx + NoteWidth, hitY + NoteHeight / 2f),
                NoteRadius, NoteRadius, _fill);
        }
        _line.StrokeWidth = 1;
    }

    // ── Key Labels ───────────────────────────────────────────────────────

    private void DrawKeyLabels(SKCanvas canvas, float left, float laneW,
        int lanes, float hitY, string[] bindings)
    {
        _text.TextSize = 20;
        _text.TextAlign = SKTextAlign.Center;
        _text.Color = MutedText;
        for (int i = 0; i < lanes && i < bindings.Length; i++)
        {
            float cx = left + i * laneW + laneW / 2f;
            canvas.DrawText(bindings[i].ToUpper(), cx, hitY + 35, _text);
        }
    }

    // ── Lane Glow ────────────────────────────────────────────────────────

    private void DrawLaneGlow(SKCanvas canvas, float x, float laneW, float hitY, int lane)
    {
        var c = LaneColors[lane % LaneColors.Length];
        // Gradient bloom from hit zone upward
        float noteX = x + (laneW - NoteWidth) / 2f;
        using var shader = SKShader.CreateLinearGradient(
            new SKPoint(noteX + NoteWidth / 2f, hitY + NoteHeight / 2f),
            new SKPoint(noteX + NoteWidth / 2f, hitY - 120),
            new[] { c.WithAlpha(80), c.WithAlpha(0) },
            null, SKShaderTileMode.Clamp);
        _fill.Shader = shader;
        canvas.DrawRect(x, hitY - 120, laneW, 130, _fill);
        _fill.Shader = null;

        // Bright flash on the receptor itself
        _fill.Color = c.WithAlpha(90);
        canvas.DrawRoundRect(
            new SKRect(noteX, hitY - NoteHeight / 2f, noteX + NoteWidth, hitY + NoteHeight / 2f),
            NoteRadius, NoteRadius, _fill);
    }

    // ── Note ─────────────────────────────────────────────────────────────

    private void DrawNote(SKCanvas canvas, float x, float y, ActiveNote note, double songTime)
    {
        if (y < -NoteHeight * 4 || y > 2000) return;
        // Skip head drawing for held notes — hold tail IS the visual
        if (note.IsBeingHeld) return;

        var baseColor = LaneColors[note.Lane % LaneColors.Length];
        float alpha = 1f;

        if (note.State == NoteState.Hit)
        {
            double elapsed = songTime - note.JudgedAt;
            alpha = Math.Max(0f, 1f - (float)(elapsed / 0.25));
            if (alpha <= 0) return;
        }
        else if (note.State == NoteState.Missed)
        {
            alpha = 0.3f;
            baseColor = MissColor;
        }

        var rect = new SKRect(x, y - NoteHeight / 2f, x + NoteWidth, y + NoteHeight / 2f);

        if (note.State == NoteState.Active)
        {
            // Outer glow halo
            _fill.Color = baseColor.WithAlpha(55);
            var glowRect = new SKRect(rect.Left - 5, rect.Top - 5, rect.Right + 5, rect.Bottom + 5);
            canvas.DrawRoundRect(glowRect, NoteRadius + 3, NoteRadius + 3, _fill);
        }

        // Main body
        _fill.Color = baseColor.WithAlpha((byte)(255 * alpha));
        canvas.DrawRoundRect(rect, NoteRadius, NoteRadius, _fill);

        // Bright top-edge highlight (gives a 3-D lit look)
        _fill.Color = new SKColor(255, 255, 255, (byte)(110 * alpha));
        var highlight = new SKRect(rect.Left + 4, rect.Top + 2, rect.Right - 4, rect.Top + NoteHeight * 0.4f);
        canvas.DrawRoundRect(highlight, NoteRadius - 2, NoteRadius - 2, _fill);
    }

    // ── Hold Tail ────────────────────────────────────────────────────────

    private void DrawHoldTail(SKCanvas canvas, float x, float startY, float endY, int lane)
    {
        var color = LaneColors[lane % LaneColors.Length];
        float top    = Math.Min(startY, endY);
        float bottom = Math.Max(startY, endY);

        // Wide outer glow (same width as the note)
        _fill.Color = color.WithAlpha(50);
        canvas.DrawRoundRect(
            new SKRect(x - 4, top, x + NoteWidth + 4, bottom),
            NoteRadius + 2, NoteRadius + 2, _fill);

        // Main body — full note width
        _fill.Color = color.WithAlpha(200);
        canvas.DrawRoundRect(
            new SKRect(x, top, x + NoteWidth, bottom),
            NoteRadius, NoteRadius, _fill);

        // Bright inner stripe (vertical centre)
        float stripeW = NoteWidth * 0.18f;
        float cx = x + NoteWidth / 2f;
        _fill.Color = new SKColor(255, 255, 255, 100);
        canvas.DrawRoundRect(
            new SKRect(cx - stripeW / 2f, top + 4, cx + stripeW / 2f, bottom - 4),
            3, 3, _fill);

        // Head cap rectangle at the top end
        var headRect = new SKRect(x, top - NoteHeight / 2f, x + NoteWidth, top + NoteHeight / 2f);
        _fill.Color = color;
        canvas.DrawRoundRect(headRect, NoteRadius, NoteRadius, _fill);
        _fill.Color = new SKColor(255, 255, 255, 120);
        var hl = new SKRect(headRect.Left + 4, headRect.Top + 2, headRect.Right - 4, headRect.Top + NoteHeight * 0.4f);
        canvas.DrawRoundRect(hl, NoteRadius - 2, NoteRadius - 2, _fill);
    }

    // ── Splash + Judgment Text ───────────────────────────────────────────

    private void DrawSplash(SKCanvas canvas, float cx, float cy, HitJudgment judgment, float progress)
    {
        byte alpha = (byte)(255 * (1 - progress));

        var baseColor = judgment switch
        {
            HitJudgment.Perfect => PerfectColor,
            HitJudgment.Good    => GoodColor,
            _                   => MissColor,
        };

        // ── Expanding ring
        float ringR = 18 + progress * 55f;
        _line.Color = baseColor.WithAlpha((byte)(180 * (1 - progress)));
        _line.StrokeWidth = 3 - progress * 2f;
        canvas.DrawCircle(cx, cy, ringR, _line);

        // ── Second faster ring (Perfect only)
        if (judgment == HitJudgment.Perfect)
        {
            float ring2R = 10 + progress * 80f;
            _line.Color = baseColor.WithAlpha((byte)(100 * (1 - progress)));
            _line.StrokeWidth = 1.5f;
            canvas.DrawCircle(cx, cy, ring2R, _line);
        }

        // ── Inner glow circle
        float glowR = 22 * (1 - progress * 0.8f);
        _fill.Color = baseColor.WithAlpha((byte)(120 * (1 - progress)));
        canvas.DrawCircle(cx, cy, glowR, _fill);

        // ── Burst particles (8 rays outward)
        if (judgment != HitJudgment.Miss)
        {
            int particles = judgment == HitJudgment.Perfect ? 10 : 6;
            float spread = 50 + progress * 30f;
            for (int p = 0; p < particles; p++)
            {
                double angle = (p * Math.PI * 2.0 / particles) + progress * 0.5;
                float px = cx + (float)(Math.Cos(angle) * spread * progress);
                float py = cy + (float)(Math.Sin(angle) * spread * progress);
                float pr = 3f * (1 - progress);
                _fill.Color = baseColor.WithAlpha((byte)(200 * (1 - progress)));
                canvas.DrawCircle(px, py, pr, _fill);
            }
        }

        // ── Judgment text — floats upward
        string txt = judgment switch
        {
            HitJudgment.Perfect => "PERFECT",
            HitJudgment.Good    => "GOOD",
            _                   => "MISS",
        };
        float textSize = judgment == HitJudgment.Perfect ? 18f + progress * 6f : 14f + progress * 4f;
        _text.TextSize = textSize;
        _text.Color = baseColor.WithAlpha(alpha);
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText(txt, cx, cy - 36 - progress * 30f, _text);
    }

    // ── HUD: Horizontal stat bar ─────────────────────────────────────────
    //  Layout (left → right):  SCORE | COMBO | ACCURACY | ×MULT | SPD
    //  Each tile: label (11px muted) above value (28-36px bold mono), fixed width

    private static readonly SKColor GoldColor   = new(0xFF, 0xD7, 0x00);
    private static readonly SKColor BlueColor   = new(0x34, 0x98, 0xDB);
    private static readonly SKColor CyanColor   = new(0x38, 0xBD, 0xF8);
    private static readonly SKColor OrangeColor = new(0xF3, 0x9C, 0x12);
    private static readonly SKColor PurpleColor = new(0xC0, 0x84, 0xFC);

    private void DrawHudBar(SKCanvas canvas, float w, ScoreState state, double speed)
    {
        const float barH       = 62f;
        const float topY       = 2f;   // sits just below the health bar gap
        const float padding    = 16f;
        const float tileW      = 120f;
        const float radius     = 8f;
        const float labelSize  = 10f;
        const float valueSize  = 26f;

        // Five tiles: SCORE, COMBO, ACCURACY, ×MULT, SPEED
        int tileCount = 5;
        float barW = tileW * tileCount + padding * 2f;
        float barX = (w - barW) / 2f;   // centred horizontally
        float barY = HealthBarH + topY;

        // Panel background
        _fill.Color = new SKColor(0x0A, 0x0A, 0x14, 210);
        canvas.DrawRoundRect(new SKRoundRect(new SKRect(barX, barY, barX + barW, barY + barH), radius), _fill);

        // Subtle inner border
        _line.Color = new SKColor(0xFF, 0xFF, 0xFF, 22);
        _line.StrokeWidth = 1;
        canvas.DrawRoundRect(new SKRoundRect(new SKRect(barX, barY, barX + barW, barY + barH), radius), _line);

        // Draw each tile
        DrawHudTile(canvas, barX + padding + tileW * 0f, barY, tileW, barH,
            "SCORE", state.Score.ToString("N0"), GoldColor, false);

        DrawHudTile(canvas, barX + padding + tileW * 1f, barY, tileW, barH,
            "COMBO", state.Combo.ToString(), BlueColor, false);

        DrawHudTile(canvas, barX + padding + tileW * 2f, barY, tileW, barH,
            "ACCURACY", $"{state.Accuracy:F1}%", CyanColor, false);

        bool isMax = state.Multiplier >= 6;
        DrawHudTile(canvas, barX + padding + tileW * 3f, barY, tileW, barH,
            "MULT", $"×{state.Multiplier}", isMax ? GoldColor : OrangeColor, isMax);

        DrawHudTile(canvas, barX + padding + tileW * 4f, barY, tileW, barH,
            "SPEED", $"×{speed:F2}", PurpleColor, false);

        // Thin separator lines between tiles
        _line.Color = new SKColor(0xFF, 0xFF, 0xFF, 18);
        _line.StrokeWidth = 1;
        for (int i = 1; i < tileCount; i++)
        {
            float sx = barX + padding + tileW * i;
            canvas.DrawLine(sx, barY + 8, sx, barY + barH - 8, _line);
        }
    }

    private void DrawHudTile(SKCanvas canvas, float x, float y, float w, float h,
                              string label, string value, SKColor colour, bool glow)
    {
        float cx = x + w / 2f;

        if (glow)
        {
            // Subtle warm glow behind max-multiplier tile
            _fill.Color = colour.WithAlpha(18);
            canvas.DrawRoundRect(new SKRoundRect(new SKRect(x + 4, y + 4, x + w - 4, y + h - 4), 6), _fill);
        }

        // Label (small, muted, centred)
        _text.TextSize = 10f;
        _text.Color = new SKColor(0xFF, 0xFF, 0xFF, 130);
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText(label, cx, y + 15f, _text);

        // Value (large, coloured, centred)
        _mono.TextSize = 26f;
        _mono.Color = colour;
        _mono.TextAlign = SKTextAlign.Center;
        canvas.DrawText(value, cx, y + 48f, _mono);
    }

    // ── Miss shake ─────────────────────────────────────────────────────
    // A short, sharp jolt on the play field when a note is missed — gives misses
    // real weight instead of the note just quietly turning grey.
    private const double MissShakeDuration = 0.15;

    private static (float x, float y) GetMissShakeOffset(GameEngine engine)
    {
        double latestMiss = double.NegativeInfinity;
        foreach (var s in engine.Splashes)
            if (s.Judgment == HitJudgment.Miss && s.StartTime > latestMiss) latestMiss = s.StartTime;

        double elapsed = engine.SongTime - latestMiss;
        if (elapsed < 0 || elapsed >= MissShakeDuration) return (0, 0);

        float t = (float)(1.0 - elapsed / MissShakeDuration); // 1 → 0
        float mag = 6f * t * t; // ease-out
        // Deterministic jitter direction per miss (derived from its timestamp) so it
        // doesn't look identical every time but stays stable across the shake's frames.
        float angle = (float)((latestMiss * 137.5) % (Math.PI * 2));
        return (MathF.Cos(angle) * mag, MathF.Sin(angle) * mag * 0.6f);
    }

    // ── HUD: Combo Display (centre-top, above hit zone) ──────────────────
    // Milestones (10, 25, 50, 100, 200…) trigger a scale-pulse pop.
    // Colour shifts: <10 white → blue → cyan → gold at ≥100.

    private const double MilestonePopDuration = 0.5;

    private void DrawCombo(SKCanvas canvas, float w, float hitY, ScoreState state, double songTime)
    {
        if (state.Combo < 2) return;

        // Centred horizontally, sitting below the HUD bar
        float cx = w / 2f;
        float cy = HealthBarH + 82f;

        // Colour by milestone tier
        SKColor comboColor = state.Combo >= 100 ? GoldColor
            : state.Combo >= 50               ? CyanColor
            : state.Combo >= 25               ? PurpleColor
            :                                   BlueColor;

        // Scale pop on milestone: scale 1.35 → 1.0, decaying over ~0.5s from the moment
        // the combo actually crossed the milestone (not just "combo happens to equal it").
        double milestoneElapsed = songTime - state.LastMilestoneTime;
        bool isMilestone = milestoneElapsed >= 0 && milestoneElapsed < MilestonePopDuration;
        float milestoneT = isMilestone ? (float)(milestoneElapsed / MilestonePopDuration) : 1f;
        float scale = isMilestone ? 1.35f - 0.35f * milestoneT : 1.0f;

        // Combo fire-glow behind number for high combos
        if (state.Combo >= 50)
        {
            float glowR = 28f * scale * (state.Combo >= 100 ? 1.3f : 1.0f);
            _fill.Color = comboColor.WithAlpha(20);
            canvas.DrawCircle(cx, cy - 14, glowR, _fill);
        }

        // Combo number
        _mono.TextSize = 38f * scale;
        _mono.TextAlign = SKTextAlign.Center;
        _mono.Color = comboColor;
        canvas.DrawText(state.Combo.ToString(), cx, cy, _mono);

        // "COMBO" label below
        _text.TextSize = 11f;
        _text.Color = new SKColor(0xFF, 0xFF, 0xFF, 180);
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText("COMBO", cx, cy + 16f, _text);

        // ── Full Combo badge — gold "FC" pill to the right of the COMBO label
        if (state.MissCount == 0 && state.TotalNotes > 0)
        {
            const float pillW = 28f, pillH = 15f;
            float fcX = cx + 34f;   // clear right edge of "COMBO" text
            float fcY = cy + 7f;    // vertically centred with "COMBO" label
            _fill.Color = GoldColor.WithAlpha(28);
            canvas.DrawRoundRect(new SKRect(fcX, fcY - pillH / 2f, fcX + pillW, fcY + pillH / 2f), 4, 4, _fill);
            _line.Color = GoldColor.WithAlpha(160);
            _line.StrokeWidth = 1f;
            canvas.DrawRoundRect(new SKRect(fcX, fcY - pillH / 2f, fcX + pillW, fcY + pillH / 2f), 4, 4, _line);
            _text.TextSize = 9.5f;
            _text.Color = GoldColor;
            _text.TextAlign = SKTextAlign.Center;
            canvas.DrawText("FC", fcX + pillW / 2f, fcY + 3.5f, _text);
        }

        // Milestone ring flash: expands outward and fades as the pop decays
        if (isMilestone)
        {
            byte alpha = (byte)(140 * (1f - milestoneT));
            _line.Color = comboColor.WithAlpha(alpha);
            _line.StrokeWidth = 2f;
            canvas.DrawCircle(cx, cy - 14, 38f + 14f * milestoneT, _line);
        }
    }

    // ── HUD: Progress Bar ────────────────────────────────────────────────

    private void DrawProgressBar(SKCanvas canvas, float w, float h, double current, double total)
    {
        if (total <= 0) return;
        float barH = 4;
        float y = h - barH;

        _fill.Color = PanelColor;
        canvas.DrawRect(0, y, w, barH, _fill);

        float progress = (float)(current / total);
        _fill.Color = AccentColor;
        canvas.DrawRect(0, y, w * progress, barH, _fill);
    }

    // ── HUD: Leaderboard Panel ───────────────────────────────────────────

    private void DrawLeaderboard(SKCanvas canvas, float h)
    {
        if (Leaderboard == null) return;
        float x = 16, y = HealthBarH + 70;

        _fill.Color = PanelColor.WithAlpha(200);
        canvas.DrawRoundRect(new SKRect(x, y, x + 200, y + 26 + Leaderboard.Count * 22), 8, 8, _fill);

        _text.TextSize = 12;
        _text.Color = AccentColor;
        _text.TextAlign = SKTextAlign.Left;
        canvas.DrawText("LEADERBOARD", x + 10, y + 18, _text);

        _text.TextSize = 11;
        for (int i = 0; i < Math.Min(5, Leaderboard.Count); i++)
        {
            var entry = Leaderboard[i];
            float ey = y + 38 + i * 22;
            _text.Color = MutedText;
            canvas.DrawText($"#{i + 1}", x + 10, ey, _text);
            _mono.TextSize = 11;
            _mono.Color = TextColor;
            _mono.TextAlign = SKTextAlign.Left;
            canvas.DrawText($"{entry.Score:N0}", x + 34, ey, _mono);
            _text.Color = MutedText;
            canvas.DrawText($"{entry.Accuracy:F1}%", x + 120, ey, _text);
            _text.Color = new SKColor(0xFF, 0xE0, 0x33);
            canvas.DrawText(entry.Rank, x + 170, ey, _text);
        }
    }

    // ── HUD: Opponent VS Panel ───────────────────────────────────────────

    private void DrawOpponentPanel(SKCanvas canvas, float w, float h)
    {
        if (Opponent == null) return;
        float panelW = 200, x = w - panelW - 16, y = HealthBarH + 100;

        _fill.Color = PanelColor.WithAlpha(200);
        canvas.DrawRoundRect(new SKRect(x, y, x + panelW, y + 100), 8, 8, _fill);

        _text.TextSize = 12;
        _text.Color = new SKColor(0xE7, 0x4C, 0x3C);
        _text.TextAlign = SKTextAlign.Left;
        canvas.DrawText("VS " + Opponent.Name, x + 10, y + 18, _text);

        _mono.TextSize = 20;
        _mono.Color = TextColor;
        _mono.TextAlign = SKTextAlign.Left;
        canvas.DrawText($"{Opponent.Score:N0}", x + 10, y + 46, _mono);

        _text.TextSize = 12;
        _text.Color = MutedText;
        canvas.DrawText($"Combo: {Opponent.Combo}", x + 10, y + 66, _text);
        canvas.DrawText($"Acc: {Opponent.Accuracy:F1}%", x + 10, y + 82, _text);
    }

    // ── Pause Overlay ────────────────────────────────────────────────────

    private void DrawPauseOverlay(SKCanvas canvas, float w, float h)
    {
        // Just dim the background — buttons are drawn by the WPF overlay panel
        _fill.Color = new SKColor(0, 0, 0, 120);
        canvas.DrawRect(0, 0, w, h, _fill);
    }

    // ── HUD: FPS counter (bottom-left corner) ───────────────────────────

    private void DrawFps(SKCanvas canvas, float h)
    {
        string fpsText = $"{_fps:F0} FPS";
        _mono.TextSize = 16;
        _mono.TextAlign = SKTextAlign.Left;
        _mono.Color = _fps >= 55 ? new SKColor(0x22, 0xC5, 0x5E, 170)  // green
                    : _fps >= 30 ? new SKColor(0xF1, 0xC4, 0x0F, 170)  // yellow
                    : new SKColor(0xE7, 0x4C, 0x3C, 170);              // red

        // Small dark pill background so the text is readable over any backdrop
        float textW = _mono.MeasureText(fpsText);
        const float padX = 8f, padY = 4f;
        const float bx = 16f;
        float by = h - 36f;
        _fill.Color = new SKColor(0x00, 0x00, 0x00, 110);
        canvas.DrawRoundRect(new SKRect(bx - padX, by - padY, bx + textW + padX, by + 16f + padY), 5, 5, _fill);

        canvas.DrawText(fpsText, bx, by + 14f, _mono);
    }

    public void Dispose()
    {
        _fill.Dispose();
        _text.Dispose();
        _mono.Dispose();
        _line.Dispose();
        GC.SuppressFinalize(this);
    }
}

// ── Supporting types for HUD data ────────────────────────────────────────

public class LeaderboardEntry
{
    public int Score { get; set; }
    public double Accuracy { get; set; }
    public string Rank { get; set; } = "";
}

public class OpponentState
{
    public string Name { get; set; } = "";
    public int Score { get; set; }
    public int Combo { get; set; }
    public double Accuracy { get; set; }
}

