using RhythmAI.Models;

namespace RhythmAI.Engine;

/// <summary>Note lifecycle state during gameplay.</summary>
public enum NoteState { Active, Hit, Missed }

/// <summary>A live note on the highway.</summary>
public class ActiveNote
{
    public int Id { get; set; }
    public double Time { get; set; }
    public int Lane { get; set; }
    public double HoldDuration { get; set; }
    public HoldDuration? HoldType { get; set; }

    public NoteState State { get; set; } = NoteState.Active;
    public float Y { get; set; }
    public HitJudgment? Judgment { get; set; }
    public double JudgedAt { get; set; }
    public bool IsBeingHeld { get; set; }     // key still held on a hold note
    public bool HoldCompleted { get; set; }   // hold released after reaching end
    public double HoldHitTime { get; set; }   // songTime when hold head was pressed
    public double HoldTickNext { get; set; }  // next time to award hold-tick bonus
    public bool IsHold => HoldDuration > 0.05;
}

/// <summary>A visual splash effect when a note is hit or missed.</summary>
public class HitSplash
{
    public int Lane { get; set; }
    public HitJudgment Judgment { get; set; }
    public double StartTime { get; set; }
    public double Duration { get; set; } = 0.4;
    public bool IsExpired(double now) => now - StartTime > Duration;
}
