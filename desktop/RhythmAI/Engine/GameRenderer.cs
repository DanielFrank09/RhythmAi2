using RhythmAI.Models;
using SkiaSharp;

namespace RhythmAI.Engine;

/// <summary>
/// SkiaSharp-based renderer for the rhythm game.
/// Draws: background, highway, notes, hit zone, ALL HUD elements (health, score,
/// combo, multiplier, judgments, progress, speed indicator).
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
    private const float NoteWidth     = 60f;
    private const float NoteHeight    = 36f;
    private const float NoteRadius    = 8f;
    private const float HealthBarH    = 8f;

    // Pre-allocated paints
    private readonly SKPaint _fill  = new() { Style = SKPaintStyle.Fill, IsAntialias = true };
    private readonly SKPaint _text  = new() { IsAntialias = true, Typeface = SKTypeface.FromFamilyName("Segoe UI", SKFontStyle.Bold) };
    private readonly SKPaint _mono  = new() { IsAntialias = true, Typeface = SKTypeface.FromFamilyName("Cascadia Code", SKFontStyle.Bold) };
    private readonly SKPaint _line  = new() { Style = SKPaintStyle.Stroke, StrokeWidth = 1, IsAntialias = true };

    // Health bar color (user-selectable)
    public SKColor HealthBarColor { get; set; } = new(0x22, 0xC5, 0x5E);

    // Leaderboard data
    public List<LeaderboardEntry>? Leaderboard { get; set; }

    // Opponent data (multiplayer)
    public OpponentState? Opponent { get; set; }

    public void Render(SKCanvas canvas, float w, float h, GameEngine engine)
    {
        canvas.Clear(BgColor);

        int lanes = engine.LaneCount;
        float hwWidth = lanes * (NoteWidth + 40);
        float hwLeft = (w - hwWidth) / 2f;
        float laneW = hwWidth / lanes;
        float hitY = h - HitZoneOffset;

        // ── Background gradient
        DrawBackground(canvas, w, h);

        // ── Health bar (top, full width)
        DrawHealthBar(canvas, w, engine.Health);

        // ── Highway
        DrawHighway(canvas, hwLeft, hwWidth, laneW, lanes, h);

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
                float holdEndY = note.Y - (float)(note.HoldDuration * engine.EffectiveSpeed);
                DrawHoldTail(canvas, noteX, note.Y, holdEndY, note.Lane);
            }
            DrawNote(canvas, noteX, note.Y, note, engine.SongTime);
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

        // ── HUD: Score (top-left)
        DrawScore(canvas, engine.Score.State);

        // ── HUD: Multiplier badge (top-right)
        DrawMultiplier(canvas, w, engine.Score.State.Multiplier);

        // ── HUD: Speed indicator (below multiplier)
        DrawSpeedIndicator(canvas, w, engine.CurrentSpeedMapMult * engine.SpeedMultiplier);

        // ── HUD: Combo (centre above hit zone)
        DrawCombo(canvas, w, hitY, engine.Score.State);

        // ── HUD: Progress bar (very bottom)
        DrawProgressBar(canvas, w, h, engine.SongTime, engine.SongDuration);

        // ── HUD: Leaderboard panel (left side)
        if (Leaderboard != null && Leaderboard.Count > 0)
            DrawLeaderboard(canvas, h);

        // ── HUD: Opponent VS panel (right side)
        if (Opponent != null)
            DrawOpponentPanel(canvas, w, h);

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

    private void DrawHealthBar(SKCanvas canvas, float w, double health)
    {
        // Dark track
        _fill.Color = new SKColor(0x1F, 0x29, 0x37);
        canvas.DrawRect(0, 0, w, HealthBarH, _fill);

        // Coloured fill
        float fillW = (float)(w * Math.Clamp(health, 0, 1));
        _fill.Color = HealthBarColor;
        canvas.DrawRect(0, 0, fillW, HealthBarH, _fill);

        // Glow when health is high
        if (health > 0.7)
        {
            var glow = HealthBarColor.WithAlpha(40);
            _fill.Color = glow;
            canvas.DrawRect(0, HealthBarH, fillW, 4, _fill);
        }
    }

    // ── Highway ──────────────────────────────────────────────────────────

    private void DrawHighway(SKCanvas canvas, float left, float totalW,
        float laneW, int lanes, float h)
    {
        _fill.Color = new SKColor(0x10, 0x10, 0x18, 180);
        canvas.DrawRect(left, 0, totalW, h, _fill);

        _line.Color = new SKColor(255, 255, 255, 20);
        for (int i = 0; i <= lanes; i++)
        {
            float x = left + i * laneW;
            canvas.DrawLine(x, 0, x, h, _line);
        }
    }

    // ── Hit Zone ─────────────────────────────────────────────────────────

    private void DrawHitZone(SKCanvas canvas, float left, float totalW,
        float laneW, int lanes, float hitY)
    {
        for (int i = 0; i < lanes; i++)
        {
            float x = left + i * laneW;
            _fill.Color = LaneColors[i % LaneColors.Length].WithAlpha(60);
            canvas.DrawRect(x, hitY - 3, laneW, 6, _fill);
        }

        _line.Color = new SKColor(255, 255, 255, 120);
        _line.StrokeWidth = 2;
        canvas.DrawLine(left, hitY, left + totalW, hitY, _line);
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
        // 12px glow equivalent
        _fill.Color = c.WithAlpha(45);
        canvas.DrawRect(x, hitY - 60, laneW, 120, _fill);
    }

    // ── Note ─────────────────────────────────────────────────────────────

    private void DrawNote(SKCanvas canvas, float x, float y, ActiveNote note, double songTime)
    {
        if (y < -NoteHeight * 2 || y > 2000) return;

        var baseColor = LaneColors[note.Lane % LaneColors.Length];
        float alpha = 1f;

        if (note.State == NoteState.Hit)
        {
            double elapsed = songTime - note.JudgedAt;
            alpha = Math.Max(0f, 1f - (float)(elapsed / 0.3));
            if (alpha <= 0) return;
        }
        else if (note.State == NoteState.Missed)
        {
            alpha = 0.3f;
            baseColor = MissColor;
        }

        // Body
        _fill.Color = baseColor.WithAlpha((byte)(255 * alpha));
        var rect = new SKRect(x, y - NoteHeight / 2f, x + NoteWidth, y + NoteHeight / 2f);
        canvas.DrawRoundRect(rect, NoteRadius, NoteRadius, _fill);

        // Inner highlight
        _fill.Color = new SKColor(255, 255, 255, (byte)(60 * alpha));
        var inner = new SKRect(x + 3, y - NoteHeight / 2f + 3, x + NoteWidth - 3, y - 2);
        canvas.DrawRoundRect(inner, 4, 4, _fill);

        // Trail
        if (note.State == NoteState.Active)
        {
            _fill.Color = baseColor.WithAlpha(25);
            var trail = new SKRect(x + 4, y - NoteHeight * 1.5f, x + NoteWidth - 4, y - NoteHeight / 2f);
            canvas.DrawRoundRect(trail, 4, 4, _fill);
        }
    }

    // ── Hold Tail ────────────────────────────────────────────────────────

    private void DrawHoldTail(SKCanvas canvas, float x, float startY, float endY, int lane)
    {
        _fill.Color = LaneColors[lane % LaneColors.Length].WithAlpha(100);
        float tailW = NoteWidth * 0.6f;
        float tailX = x + (NoteWidth - tailW) / 2f;
        float top = Math.Min(startY, endY);
        float bottom = Math.Max(startY, endY);
        canvas.DrawRoundRect(new SKRect(tailX, top, tailX + tailW, bottom), 4, 4, _fill);
    }

    // ── Splash + Judgment Text ───────────────────────────────────────────

    private void DrawSplash(SKCanvas canvas, float cx, float cy, HitJudgment judgment, float progress)
    {
        float radius = 30 + progress * 40;
        byte alpha = (byte)(255 * (1 - progress));

        var color = judgment switch
        {
            HitJudgment.Perfect => PerfectColor.WithAlpha(alpha),
            HitJudgment.Good    => GoodColor.WithAlpha(alpha),
            _                   => MissColor.WithAlpha(alpha),
        };

        _fill.Color = color;
        canvas.DrawCircle(cx, cy, radius, _fill);

        // Judgment text — floats upward and fades over 0.3s
        string txt = judgment switch
        {
            HitJudgment.Perfect => "PERFECT",
            HitJudgment.Good    => "GOOD",
            _                   => "MISS",
        };
        _text.TextSize = 16 + progress * 4;
        _text.Color = color;
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText(txt, cx, cy - 30 - progress * 20, _text);
    }

    // ── HUD: Score ───────────────────────────────────────────────────────

    private void DrawScore(SKCanvas canvas, ScoreState state)
    {
        float y = HealthBarH + 30;
        _mono.TextSize = 36;
        _mono.Color = TextColor;
        _mono.TextAlign = SKTextAlign.Left;
        canvas.DrawText(state.Score.ToString("N0"), 24, y, _mono);

        _text.TextSize = 13;
        _text.Color = MutedText;
        _text.TextAlign = SKTextAlign.Left;
        canvas.DrawText("SCORE", 24, y + 18, _text);
    }

    // ── HUD: Multiplier Badge ────────────────────────────────────────────

    private void DrawMultiplier(SKCanvas canvas, float w, int mult)
    {
        float x = w - 24;
        float y = HealthBarH + 30;

        string txt = $"×{mult}";
        _mono.TextSize = 32;
        _mono.TextAlign = SKTextAlign.Right;
        _mono.Color = mult >= 6 ? AccentColor : TextColor;
        canvas.DrawText(txt, x, y, _mono);

        // Glow at max multiplier
        if (mult >= 6)
        {
            _fill.Color = AccentColor.WithAlpha(30);
            canvas.DrawRoundRect(new SKRect(x - 80, y - 30, x + 10, y + 10), 8, 8, _fill);
        }

        _text.TextSize = 12;
        _text.Color = MutedText;
        _text.TextAlign = SKTextAlign.Right;
        canvas.DrawText("MULTIPLIER", x, y + 16, _text);
    }

    // ── HUD: Speed Indicator ─────────────────────────────────────────────

    private void DrawSpeedIndicator(SKCanvas canvas, float w, double speed)
    {
        float x = w - 24;
        float y = HealthBarH + 78;

        _mono.TextSize = 18;
        _mono.Color = MutedText;
        _mono.TextAlign = SKTextAlign.Right;
        canvas.DrawText($"×{speed:F2}", x, y, _mono);

        _text.TextSize = 10;
        _text.Color = MutedText;
        _text.TextAlign = SKTextAlign.Right;
        canvas.DrawText("SPEED", x, y + 14, _text);
    }

    // ── HUD: Combo ───────────────────────────────────────────────────────

    private void DrawCombo(SKCanvas canvas, float w, float hitY, ScoreState state)
    {
        if (state.Combo < 5) return;

        float cx = w / 2f;
        float cy = hitY - 80;

        // Scale effect based on combo
        float scale = Math.Min(1.5f, 1f + state.Combo * 0.005f);
        _mono.TextSize = 42 * scale;
        _mono.TextAlign = SKTextAlign.Center;

        // Gradient-like from purple to gold
        float t = Math.Clamp((state.Combo - 5f) / 45f, 0, 1);
        byte r = (byte)(0xA7 + (0xF5 - 0xA7) * t);
        byte g = (byte)(0x8B + (0x9E - 0x8B) * t);
        byte b = (byte)(0xFA + (0x0B - 0xFA) * t);
        _mono.Color = new SKColor(r, g, (byte)Math.Max(0, (int)b));

        canvas.DrawText(state.Combo.ToString(), cx, cy, _mono);

        _text.TextSize = 14;
        _text.Color = MutedText;
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText("COMBO", cx, cy + 20, _text);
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
        _fill.Color = new SKColor(0, 0, 0, 150);
        canvas.DrawRect(0, 0, w, h, _fill);

        _text.TextSize = 48;
        _text.Color = TextColor;
        _text.TextAlign = SKTextAlign.Center;
        canvas.DrawText("PAUSED", w / 2, h / 2 - 20, _text);

        _text.TextSize = 18;
        _text.Color = MutedText;
        canvas.DrawText("Press ESC to resume", w / 2, h / 2 + 25, _text);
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
