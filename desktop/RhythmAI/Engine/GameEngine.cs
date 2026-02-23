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
    public double ScrollSpeed { get; set; } = 550;
    public double SpeedMultiplier { get; set; } = 1.0;
    public HitWindow HitWindow { get; set; } = new();
    public string[] KeyBindings { get; set; } = { "D", "F", "J", "K" };
    public double MissThreshold { get; set; } = 0.40;
    public double SpawnLeadTime { get; set; } = 3.0;
    public double HitFadeDuration { get; set; } = 0.3;

    // Health bar config
    public bool MissHealthDip { get; set; } = true;
    private const double HealthDrainPerSec = 0.02;
    private const double MissHealthPenalty = 0.12;
    private const double GoodHealthHeal = 0.04;
    private const double PerfectHealthHeal = 0.08;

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

    public void TogglePause()
    {
        if (State == GameState.Playing) Pause();
        else if (State == GameState.Paused) Start();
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

        // Update speed map multiplier
        UpdateSpeedMap(songTime);

        // Passive health drain
        Health = Math.Max(0, Health - HealthDrainPerSec * dt);
        if (Health <= 0)
        {
            EndGame(false);
            return false;
        }

        // Spawn notes
        SpawnNotes(songTime, canvasHeight);

        // Update note positions
        UpdateNotes(songTime, canvasHeight);

        // Check for misses
        CheckMisses(songTime);

        // Clean up splashes
        Splashes.RemoveAll(s => s.IsExpired(songTime));

        // Check for end of song
        if (duration > 0 && songTime >= duration - 0.5 &&
            Notes.All(n => n.State != NoteState.Active))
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
                closest.State = NoteState.Hit;
                closest.Judgment = judgment.Value;
                closest.JudgedAt = songTime;

                var (points, _) = Score.RegisterHit(judgment.Value, closest.HoldType);

                // Health
                if (judgment.Value == HitJudgment.Perfect)
                    Health = Math.Min(1.0, Health + PerfectHealthHeal);
                else
                    Health = Math.Min(1.0, Health + GoodHealthHeal);

                Splashes.Add(new HitSplash
                {
                    Lane = lane,
                    Judgment = judgment.Value,
                    StartTime = songTime,
                });
                NoteHit?.Invoke(closest, judgment.Value, points);
            }
        }
    }

    public void OnKeyRelease(int lane)
    {
        if (lane < 0 || lane >= LaneCount) return;
        LanePressed[lane] = false;
    }

    public int KeyToLane(string key)
    {
        for (int i = 0; i < KeyBindings.Length; i++)
            if (string.Equals(KeyBindings[i], key, StringComparison.OrdinalIgnoreCase))
                return i;
        return -1;
    }

    // ── Internals ────────────────────────────────────────────────────────

    private void UpdateSpeedMap(double songTime)
    {
        if (_speedMap.Count == 0) { CurrentSpeedMapMult = 1.0; return; }
        double mult = 1.0;
        foreach (var entry in _speedMap)
        {
            if (songTime >= entry.Time) mult = entry.Multiplier;
            else break;
        }
        CurrentSpeedMapMult = mult;
    }

    public double EffectiveSpeed => ScrollSpeed * CurrentSpeedMapMult;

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

        foreach (var note in Notes)
        {
            double timeDiff = note.Time - songTime;
            note.Y = (float)(hitZoneY - timeDiff * speed);
        }
    }

    private void CheckMisses(double songTime)
    {
        foreach (var note in Notes)
        {
            if (note.State != NoteState.Active) continue;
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
