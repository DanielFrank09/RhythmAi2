namespace RhythmAI.Models;

public enum Difficulty { Easy, Medium, Hard, Extreme, Deadly }

public enum HoldDuration { Short, Medium, Long }

/// <summary>A single note in a generated beatmap.</summary>
public class BeatmapNote
{
    public double Time { get; set; }
    public int Lane { get; set; }
    public double HoldDuration { get; set; }
    public HoldDuration? HoldType { get; set; }
}

/// <summary>Full output from the beatmap generator.</summary>
public class GeneratedBeatmap
{
    public List<BeatmapNote> Notes { get; set; } = new();
    public double Bpm { get; set; }
    public double Duration { get; set; }
    public Difficulty Difficulty { get; set; }
    public int LaneCount { get; set; } = 4;
    public List<SpeedMapEntry> SpeedMap { get; set; } = new();
}

public class SpeedMapEntry
{
    public double Time { get; set; }
    public double Multiplier { get; set; }
}

public class DetectedBeat
{
    public double Time { get; set; }
    public double Strength { get; set; }
}

public class BeatDetectionResult
{
    public List<DetectedBeat> Beats { get; set; } = new();
    public double Bpm { get; set; }
    public double Duration { get; set; }
}
