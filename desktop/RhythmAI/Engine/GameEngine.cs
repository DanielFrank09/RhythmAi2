using RhythmAI.Audio;
using RhythmAI.Models;

namespace RhythmAI.Engine;

/// <summary>Game state machine.</summary>
public enum GameState { Idle, Loading, Ready, Playing, Paused, GameOver }

/// <summary>
/// Central game orchestrator.
/// Owns the game loop, note spawning, hit detection, health, and score engine.
/// </summary>
public class GameEngine
{
    // ── Configuration ────────────────────────────────────────────────────
    public int LaneCount { get; set; } = 4;
    public double ScrollSpeed { get; set; } = 1100;
    public double SpeedMultiplier { get; set; } = 1.0;
    public HitWindow HitWindow { get; set; } = new();
    public string[] KeyBindings { get; set; } = { "D", "F", "J", "K" };
    public double MissThreshold { get; set; } = 0.50;
    public double SpawnLeadTime { get; set; } = 3.0;
    public double HitFadeDuration { get; set; } = 0.3;
    public bool AutoPlay { get; set; }

    // Health bar config
    public bool MissHealthDip { get; set; } = true;
    private const double HealthDrainPerSec = 0.012;
    private const double MissHealthPenalty  = 0.08;
    private const double GoodHealthDip      = MissHealthPenalty / 3.0;
    private const double PerfectHealthHeal  = 0.10;

    // ── State ────────────────────────────────────────────────────────────
    public GameState State { get; private set; } = GameState.Idle;
    public ScoreEngine Score { get; } = new();
    public List<ActiveNote> Notes { get; } = new();
    public List<HitSplash> Splashes { get; } = new();
    public bool[] LanePressed { get; private set; } = new bool[4];
    public double Health { get; private set; } = 1.0;
    public double SongTime { get; private set; }
    public double SongDuration { get; private set; }

    // Speed map (dynamic speed from audio energy)
    public double CurrentSpeedMapMult { get; private set; } = 1.0;
    private double _targetSpeedMapMult = 1.0;
    private List<SpeedMapEntry> _speedMap = new();

    private List<BeatmapNote> _beatmapNotes = new();
    private int _nextNoteIndex;
    private int _noteIdCounter;
    private AudioPlayer? _audioPlayer;
    private double _lastUpdateTime = -1;

    // Events
    public event Action<GameState>? StateChanged;
    public event Action<ActiveNote, HitJudgment, int>? NoteHit;
    public event Action<ActiveNote>? NoteMissed;
    public event Action<ScoreState>? ScoreUpdated;
    public event Action<GameResult>? GameEnded;

    // ── Initialise ───────────────────────────────────────────────────────

    public void LoadBeatmap(GeneratedBeatmap beatmap, AudioPlayer audioPlayer)
    {
        _beatmapNotes = beatmap.Notes;
        _speedMap = beatmap.SpeedMap;
        _audioPlayer = audioPlayer;
        LaneCount = beatmap.LaneCount;
        LanePressed = new bool[LaneCount];
        _nextNoteIndex = 0;
        _noteIdCounter = 0;
        _lastUpdateTime = -1;
        CurrentSpeedMapMult = 1.0;
        _targetSpeedMapMult = 1.0;
        Health = 1.0;
        Score.Reset();
        Notes.Clear();
        Splashes.Clear();
        SongDuration = beatmap.Duration;
        SetState(GameState.Ready);
    }

    public void Start()
    {
        if (State != GameState.Ready && State != GameState.Paused) return;
        if (State == GameState.Paused)
        {
            _audioPlayer?.Resume();
            SetState(GameState.Playing);
            return;
        }
        _audioPlayer?.Play();
        SetState(GameState.Playing);
    }

    public void Pause()
    {
        if (State != GameState.Playing) return;
        _audioPlayer?.Pause();
        SetState(GameState.Paused);
    }

    public void Resume()
    {
        if (State != GameState.Paused) return;
        _audioPlayer?.Resume();
        SetState(GameState.Playing);
    }

    public void TogglePause()
    {
        if (State == GameState.Playing) Pause();
        else if (State == GameState.Paused) Resume();
    }

    public void Stop()
    {
        _audioPlayer?.Stop();
        SetState(GameState.Idle);
    }

    // ── Game Loop ────────────────────────────────────────────────────────

    public bool Update(double canvasWidth, double canvasHeight)
    {
        if (State != GameState.Playing) return State != GameState.GameOver;

        double songTime = _audioPlayer?.CurrentTime ?? 0;
        double duration = _audioPlayer?.Duration ?? 0;
        SongTime = songTime;
        SongDuration = duration;

        // Delta time for health drain
        double dt = _lastUpdateTime >= 0 ? Math.Max(0, songTime - _lastUpdateTime) : 0;
        _lastUpdateTime = songTime;

        // Update speed map multiplier (smooth transition)
        UpdateSpeedMap(songTime, dt);

        // Passive health drain (disabled in auto-play)
        if (!AutoPlay)
        {
            Health = Math.Max(0, Health - HealthDrainPerSec * dt);
            if (Health <= 0)
            {
                EndGame(false);
                return false;
            }
        }

        // Spawn notes
        SpawnNotes(songTime, canvasHeight);

        // Update note positions
        UpdateNotes(songTime, canvasHeight);

        // Auto-play: hit notes automatically
        if (AutoPlay) AutoHitNotes(songTime);

        // Tick hold-note bonuses and auto-complete held notes that reach their end
        TickHolds(songTime);

        // Check for misses (disabled in auto-play)
        if (!AutoPlay) CheckMisses(songTime);

        // Clean up splashes
        Splashes.RemoveAll(s => s.IsExpired(songTime));

        // Check for end of song
        if (duration > 0 && songTime >= duration - 0.5 &&
            _nextNoteIndex >= _beatmapNotes.Count &&
            !Notes.Exists(n => n.State == NoteState.Active))
        {
            EndGame(true);
        }

        ScoreUpdated?.Invoke(Score.State);
        return true;
    }

    // ── Input ────────────────────────────────────────────────────────────

    public void OnKeyPress(int lane)
    {
        if (State != GameState.Playing) return;
        if (lane < 0 || lane >= LaneCount) return;
        LanePressed[lane] = true;

        double songTime = _audioPlayer?.CurrentTime ?? 0;

        // Find the closest active note in this lane within the hit window
        ActiveNote? closest = null;
        double closestError = double.MaxValue;

        foreach (var note in Notes)
        {
            if (note.State != NoteState.Active || note.Lane != lane) continue;
            double error = songTime - note.Time;
            double absError = Math.Abs(error);
            if (absError < closestError && absError <= HitWindow.Good)
            {
                closest = note;
                closestError = absError;
            }
        }

        if (closest != null)
        {
            var judgment = Score.Judge(songTime - closest.Time);
            if (judgment.HasValue)
            {
                closest.Judgment = judgment.Value;
                closest.JudgedAt = songTime;

                if (closest.IsHold)
                {
                    // Hold note: mark it as being held — keep rendering the tail
                    closest.State = NoteState.Active;
                    closest.IsBeingHeld = true;
                    closest.HoldHitTime = songTime;
                    closest.HoldTickNext = songTime + 0.25; // first bonus tick in 250ms
                }
                else
                {
                    // Tap note: immediately complete
                    closest.State = NoteState.Hit;
                }

                var (points, _) = Score.RegisterHit(judgment.Value, closest.HoldType, songTime);

                if (judgment.Value == HitJudgment.Perfect)
                    Health = Math.Min(1.0, Health + PerfectHealthHeal);
                else
                    Health = Math.Max(0, Health - GoodHealthDip); // Good = small drain

                Splashes.Add(new HitSplash
                {
                    Lane = lane,
                    Judgment = judgment.Value,
                    StartTime = songTime,
                    Duration = closest.IsHold ? 0.2 : 0.4,
                });
                NoteHit?.Invoke(closest, judgment.Value, points);
            }
        }
    }

    public void OnKeyRelease(int lane)
    {
        if (lane < 0 || lane >= LaneCount) return;
        LanePressed[lane] = false;

        double songTime = _audioPlayer?.CurrentTime ?? 0;

        // Complete or fail any hold notes in this lane
        foreach (var note in Notes)
        {
            if (!note.IsBeingHeld || note.Lane != lane) continue;
            note.IsBeingHeld = false;

            double holdEnd = note.Time + note.HoldDuration;
            double completion = Math.Clamp((songTime - note.HoldHitTime) / note.HoldDuration, 0, 1);

            if (completion >= 0.85)
            {
                // Good enough — give completion bonus and mark done
                note.State = NoteState.Hit;
                note.HoldCompleted = true;
                note.JudgedAt = songTime;
                int bonus = (int)(GetHoldBonus(note.HoldType) * completion * Score.State.Multiplier);
                Score.AddBonusPoints(bonus);
                Health = Math.Min(1.0, Health + PerfectHealthHeal * 0.5);
                Splashes.Add(new HitSplash { Lane = lane, Judgment = HitJudgment.Perfect, StartTime = songTime });
            }
            else
            {
                // Released too early — penalise like a miss
                note.State = NoteState.Missed;
                note.JudgedAt = songTime;
                Score.RegisterMiss();
                if (MissHealthDip) Health = Math.Max(0, Health - MissHealthPenalty);
                Splashes.Add(new HitSplash { Lane = lane, Judgment = HitJudgment.Miss, StartTime = songTime });
            }
        }
    }

    private static int GetHoldBonus(HoldDuration? holdType) => holdType switch
    {
        Models.HoldDuration.Short  => 30,
        Models.HoldDuration.Medium => 60,
        Models.HoldDuration.Long   => 100,
        _ => 20,
    };

    public int KeyToLane(string key)
    {
        for (int i = 0; i < KeyBindings.Length; i++)
            if (string.Equals(KeyBindings[i], key, StringComparison.OrdinalIgnoreCase))
                return i;
        return -1;
    }

    private void TickHolds(double songTime)
    {
        foreach (var note in Notes)
        {
            if (!note.IsBeingHeld) continue;

            double holdEnd = note.Time + note.HoldDuration;

            // Award periodic tick bonuses every 250 ms while held
            if (songTime >= note.HoldTickNext)
            {
                int tick = (int)(10 * Score.State.Multiplier);
                Score.AddBonusPoints(tick);
                note.HoldTickNext = songTime + 0.25;
                // Show a small perfect splash to give feedback
                Splashes.Add(new HitSplash
                {
                    Lane = note.Lane,
                    Judgment = HitJudgment.Perfect,
                    StartTime = songTime,
                    Duration = 0.18,
                });
            }

            // Auto-complete when note naturally reaches its end
            if (songTime >= holdEnd)
            {
                note.IsBeingHeld = false;
                note.State = NoteState.Hit;
                note.HoldCompleted = true;
                note.JudgedAt = songTime;
                int bonus = GetHoldBonus(note.HoldType) * Score.State.Multiplier;
                Score.AddBonusPoints(bonus);
                Health = Math.Min(1.0, Health + PerfectHealthHeal);
                Splashes.Add(new HitSplash { Lane = note.Lane, Judgment = HitJudgment.Perfect, StartTime = songTime });
            }
        }
    }

    // ── Auto-Play ──────────────────────────────────────────────────────

    private void AutoHitNotes(double songTime)
    {
        foreach (var note in Notes)
        {
            if (note.State != NoteState.Active) continue;
            if (note.IsBeingHeld) continue;

            // Auto-hit when the note reaches its target time (within a small window)
            double timeDiff = songTime - note.Time;
            if (timeDiff >= -0.02 && timeDiff <= 0.05)
            {
                note.Judgment = HitJudgment.Perfect;
                note.JudgedAt = songTime;

                if (note.IsHold)
                {
                    note.IsBeingHeld = true;
                    note.HoldHitTime = songTime;
                    note.HoldTickNext = songTime + 0.25;
                    LanePressed[note.Lane] = true;
                }
                else
                {
                    note.State = NoteState.Hit;
                }

                Score.RegisterHit(HitJudgment.Perfect, note.HoldType, songTime);
                Health = Math.Min(1.0, Health + PerfectHealthHeal);

                Splashes.Add(new HitSplash
                {
                    Lane = note.Lane,
                    Judgment = HitJudgment.Perfect,
                    StartTime = songTime,
                    Duration = note.IsHold ? 0.2 : 0.4,
                });
            }
        }
    }

    // ── Internals ────────────────────────────────────────────────────────

    private void UpdateSpeedMap(double songTime, double dt)
    {
        // Determine target multiplier from pre-computed speed map
        double target = 1.0;
        if (_speedMap.Count > 0)
        {
            foreach (var entry in _speedMap)
            {
                if (songTime >= entry.Time) target = entry.Multiplier;
                else break;
            }
        }
        _targetSpeedMapMult = target;

        // Exponential smoothing: tau ≈ 0.35 s — fast enough to be reactive,
        // slow enough to eliminate the snap-stutter when speed changes occur.
        if (dt > 0)
        {
            double alpha = 1.0 - Math.Exp(-dt / 0.35);
            CurrentSpeedMapMult += alpha * (target - CurrentSpeedMapMult);
        }
        else
        {
            CurrentSpeedMapMult = target;
        }
    }

    // EffectiveSpeed factors in the user/difficulty multiplier AND the audio-reactive map.
    public double EffectiveSpeed => ScrollSpeed * SpeedMultiplier * CurrentSpeedMapMult;

    private void SpawnNotes(double songTime, double canvasHeight)
    {
        while (_nextNoteIndex < _beatmapNotes.Count)
        {
            var bn = _beatmapNotes[_nextNoteIndex];
            if (bn.Time - songTime > SpawnLeadTime) break;

            Notes.Add(new ActiveNote
            {
                Id = _noteIdCounter++,
                Time = bn.Time,
                Lane = bn.Lane,
                HoldDuration = bn.HoldDuration,
                HoldType = bn.HoldType,
                State = NoteState.Active,
            });
            _nextNoteIndex++;
        }
    }

    private void UpdateNotes(double songTime, double canvasHeight)
    {
        double hitZoneY = canvasHeight - 150;
        double speed = EffectiveSpeed;

        for (int i = 0; i < Notes.Count; i++)
        {
            var note = Notes[i];
            double timeDiff = note.Time - songTime;
            note.Y = (float)(hitZoneY - timeDiff * speed);
        }
    }

    private void CheckMisses(double songTime)
    {
        foreach (var note in Notes)
        {
            if (note.State != NoteState.Active) continue;
            if (note.IsBeingHeld) continue;   // player is holding this — never auto-miss it
            if (songTime - note.Time > MissThreshold)
            {
                note.State = NoteState.Missed;
                note.Judgment = HitJudgment.Miss;
                note.JudgedAt = songTime;
                Score.RegisterMiss();

                // Health penalty
                if (MissHealthDip)
                    Health = Math.Max(0, Health - MissHealthPenalty);

                Splashes.Add(new HitSplash
                {
                    Lane = note.Lane,
                    Judgment = HitJudgment.Miss,
                    StartTime = songTime,
                });
                NoteMissed?.Invoke(note);
            }
        }

        // Remove notes that have been off screen for a while
        Notes.RemoveAll(n =>
            (n.State == NoteState.Hit && songTime - n.JudgedAt > HitFadeDuration * 2) ||
            (n.State == NoteState.Missed && songTime - n.JudgedAt > 1.0));
    }

    private void EndGame(bool completed)
    {
        _audioPlayer?.Stop();
        SetState(GameState.GameOver);

        var s = Score.State;
        var result = new GameResult
        {
            Score = s.Score,
            MaxCombo = s.MaxCombo,
            Accuracy = s.Accuracy,
            PerfectCount = s.PerfectCount,
            GoodCount = s.GoodCount,
            MissCount = s.MissCount,
            Rank = RankSystem.CalculateRank(s.Accuracy),
            Completed = completed,
            SongDuration = SongDuration,
            SpeedMultiplier = SpeedMultiplier,
            PlayedAt = DateTime.UtcNow,
            AutoPlay = AutoPlay,
        };

        // Coin calculation
        result.CoinsEarned = CoinCalculator.Calculate(result);

        GameEnded?.Invoke(result);
    }

    private void SetState(GameState newState)
    {
        if (State == newState) return;
        State = newState;
        StateChanged?.Invoke(newState);
    }
}
