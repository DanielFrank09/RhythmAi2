namespace RhythmAI.Models;

// ── Hit judgment quality ─────────────────────────────────────────────────
public enum HitJudgment { Perfect, Good, Miss }

// ── Timing windows (±seconds) ────────────────────────────────────────────
public class HitWindow
{
    /// <summary>±100 ms — generous window for perfect hits</summary>
    public double Perfect { get; set; } = 0.100;
    /// <summary>±180 ms — wide enough to feel fair</summary>
    public double Good { get; set; } = 0.180;
}

// ── Live score state during gameplay ─────────────────────────────────────
public class ScoreState
{
    public int Score { get; set; }
    public int Combo { get; set; }
    public int MaxCombo { get; set; }
    public int Multiplier { get; set; } = 1;
    public int PerfectCount { get; set; }
    public int GoodCount { get; set; }
    public int MissCount { get; set; }
    public double Accuracy { get; set; } = 100.0;

    /// <summary>SongTime at which Combo last crossed a milestone (see ScoreEngine.ComboMilestones).
    /// Drives the decaying scale-pop/ring animation in GameRenderer.DrawCombo.</summary>
    public double LastMilestoneTime { get; set; } = -10;

    public int TotalHits => PerfectCount + GoodCount;
    public int TotalNotes => TotalHits + MissCount;
}

// ── Final result saved after a game ──────────────────────────────────────
public class GameResult
{
    public string SongId { get; set; } = "";
    public string SongName { get; set; } = "";
    public Difficulty Difficulty { get; set; }
    public double SpeedMultiplier { get; set; } = 1.0;
    public int Score { get; set; }
    public int MaxCombo { get; set; }
    public double Accuracy { get; set; }
    public int PerfectCount { get; set; }
    public int GoodCount { get; set; }
    public int MissCount { get; set; }
    public string Rank { get; set; } = "D";
    public int CoinsEarned { get; set; }
    public double SongDuration { get; set; }
    public bool AutoPlay { get; set; }
    public bool Completed { get; set; }
    public DateTime PlayedAt { get; set; } = DateTime.UtcNow;
}

// ── Rank system ──────────────────────────────────────────────────────────
//  SSS=100%, S≥97%, A+≥93%, A≥88%, B≥80%, C≥70%, D≥60%, F<60%
public static class RankSystem
{
    public record RankInfo(string Name, string Hex, double MinAccuracy);

    public static readonly RankInfo[] Ranks =
    {
        new("SSS", "#ffd700", 100.0),
        new("S",   "#ffe033", 97.0),
        new("A+",  "#2ecc71", 93.0),
        new("A",   "#27ae60", 88.0),
        new("B",   "#3498db", 80.0),
        new("C",   "#e67e22", 70.0),
        new("D",   "#e74c3c", 60.0),
        new("F",   "#8b0000", 0.0),
    };

    public static string CalculateRank(double accuracy)
    {
        foreach (var r in Ranks)
            if (accuracy >= r.MinAccuracy) return r.Name;
        return "F";
    }

    public static string GetRankColor(string rank)
    {
        foreach (var r in Ranks)
            if (r.Name == rank) return r.Hex;
        return "#8b0000";
    }
}

// ── Credit / coin formula ────────────────────────────────────────────────
public static class CoinCalculator
{
    private static readonly Dictionary<Difficulty, double> DifficultyMultipliers = new()
    {
        [Difficulty.Easy]    = 0.6,
        [Difficulty.Medium]  = 0.8,
        [Difficulty.Hard]    = 2.0,
        [Difficulty.Extreme] = 3.0,
        [Difficulty.Deadly]  = 4.0,
    };

    /// <summary>
    /// Calculate coins earned from a run.
    /// Returns 0 if: autoplay active, song under 30s, or run not completed.
    /// </summary>
    public static int Calculate(GameResult result)
    {
        if (result.AutoPlay || result.SongDuration < 30 || !result.Completed)
            return 0;

        // Score component (0–3 base)
        double scoreBase = result.Score switch
        {
            >= 500_000 => 3.0,
            >= 200_000 => 2.0,
            >= 50_000  => 1.0,
            _          => 0.5,
        };

        // × (accuracy% / 100)
        double accFactor = result.Accuracy / 100.0;

        // × difficulty multiplier
        double diffMult = DifficultyMultipliers.GetValueOrDefault(result.Difficulty, 0.8);

        // + duration bonus
        double durationBonus = result.SongDuration > 240 ? 2.0 :
                               result.SongDuration > 120 ? 1.0 : 0.0;

        double coins = scoreBase * accFactor * diffMult + durationBonus;

        // × 3 for first-time completion (caller handles this)
        // We'll return the base; caller can multiply

        return Math.Clamp((int)Math.Ceiling(coins), 1, 10);
    }
}
