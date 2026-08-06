using RhythmAI.Models;

namespace RhythmAI.Engine;

/// <summary>
/// Score engine — hit judgment, scoring, combo, accuracy tracking.
/// 
/// Points per note:
///   Tap PERFECT: 50 | Tap GOOD: 25 | Miss: −50
///   Short hold PERFECT: 75  | Short hold GOOD: 50
///   Medium hold PERFECT: 100 | Medium hold GOOD: 75
///   Long hold PERFECT: 125   | Long hold GOOD: 100
///
/// Combo multiplier:
///   0–4: ×1 | 5–9: ×2 | 10–19: ×3 | 20–29: ×4 | 30–49: ×5 | 50+: ×6
///   On miss: multiplier drops by 1 (min ×1), combo resets to 0.
///
/// Accuracy = (perfects + goods×0.5) / total × 100
/// </summary>
public class ScoreEngine
{
    private const int MissPenalty = -50;

    private static readonly (int combo, int mult)[] MultiplierThresholds =
    {
        (0, 1), (5, 2), (10, 3), (20, 4), (30, 5), (50, 6),
    };

    /// <summary>Combo counts that trigger the scale-pop/ring animation in GameRenderer.</summary>
    public static readonly int[] ComboMilestones = { 10, 25, 50, 100, 150, 200, 300, 500 };

    // Points by judgment and hold type
    private static int GetBasePoints(HitJudgment judgment, HoldDuration? holdType)
    {
        return (judgment, holdType) switch
        {
            (HitJudgment.Perfect, null)                    => 50,
            (HitJudgment.Good,    null)                    => 25,
            (HitJudgment.Perfect, HoldDuration.Short)      => 75,
            (HitJudgment.Good,    HoldDuration.Short)      => 50,
            (HitJudgment.Perfect, HoldDuration.Medium)     => 100,
            (HitJudgment.Good,    HoldDuration.Medium)     => 75,
            (HitJudgment.Perfect, HoldDuration.Long)       => 125,
            (HitJudgment.Good,    HoldDuration.Long)       => 100,
            _ => 0,
        };
    }

    private readonly HitWindow _hitWindow;
    public ScoreState State { get; private set; } = new();

    public ScoreEngine(HitWindow? hitWindow = null)
    {
        _hitWindow = hitWindow ?? new HitWindow();
    }

    public void Reset() => State = new ScoreState();

    /// <summary>
    /// Judge a hit attempt. timingError = playerHitTime − noteHitTime (seconds).
    /// Returns judgment or null if completely out of range.
    /// </summary>
    public HitJudgment? Judge(double timingError)
    {
        double abs = Math.Abs(timingError);
        if (abs <= _hitWindow.Perfect) return HitJudgment.Perfect;
        if (abs <= _hitWindow.Good) return HitJudgment.Good;
        return null; // outside window
    }

    /// <summary>Register a successful hit. Returns (points awarded, current multiplier).</summary>
    public (int points, int multiplier) RegisterHit(HitJudgment judgment, HoldDuration? holdType = null, double songTime = 0)
    {
        var s = State;
        s.Combo++;
        if (s.Combo > s.MaxCombo) s.MaxCombo = s.Combo;
        s.Multiplier = ComputeMultiplier(s.Combo);
        if (Array.IndexOf(ComboMilestones, s.Combo) >= 0) s.LastMilestoneTime = songTime;

        int basePoints = GetBasePoints(judgment, holdType);
        int points = basePoints * s.Multiplier;
        s.Score += points;

        if (judgment == HitJudgment.Perfect) s.PerfectCount++;
        else s.GoodCount++;

        UpdateAccuracy(s);
        return (points, s.Multiplier);
    }

    /// <summary>Register a miss. Multiplier drops by 1 (min 1), combo resets.</summary>
    public void RegisterMiss()
    {
        var s = State;
        s.Combo = 0;
        s.Multiplier = Math.Max(1, s.Multiplier - 1);
        s.Score = Math.Max(0, s.Score + MissPenalty);
        s.MissCount++;
        UpdateAccuracy(s);
    }

    /// <summary>Add bonus points (hold ticks, hold completion) without affecting combo or accuracy.</summary>
    public void AddBonusPoints(int points) => State.Score += points;

    private static int ComputeMultiplier(int combo)
    {
        int mult = 1;
        foreach (var (c, m) in MultiplierThresholds)
            if (combo >= c) mult = m;
        return mult;
    }

    /// <summary>Accuracy = (perfects + goods×0.5) / total × 100</summary>
    private static void UpdateAccuracy(ScoreState s)
    {
        int total = s.PerfectCount + s.GoodCount + s.MissCount;
        if (total == 0) { s.Accuracy = 100; return; }
        double weighted = s.PerfectCount + s.GoodCount * 0.5;
        s.Accuracy = Math.Round(weighted / total * 100.0, 2);
    }
}
