using RhythmAI.Models;

namespace RhythmAI.Audio;

/// <summary>
/// Generates playable note sequences from audio analysis.
/// Port of the TypeScript BeatmapGenerator.
/// </summary>
public class BeatmapGenerator
{
    private readonly int _laneCount;
    private readonly int[] _bandBoundaries;

    // ── Difficulty profiles (matching TypeScript) ──────────────────────────
    private record DifficultyProfile(
        double Sensitivity, double MinLaneGap, double MinGlobalGap,
        int MaxChordSize, double DensityFactor, int ActiveLanes,
        double StrengthFloor, double HoldFraction, double MinSustainDuration);

    private static readonly Dictionary<Difficulty, DifficultyProfile> Profiles = new()
    {
        //                         Sens   LaneGap  GlobGap  Chord  Density  Lanes  Floor  Hold   MinSust
        [Difficulty.Easy]    = new(0.25,  0.60,    0.45,    1,     0.28,    3,     0.38,  0.35,  0.8),
        [Difficulty.Medium]  = new(0.40,  0.40,    0.30,    1,     0.48,    4,     0.22,  0.45,  0.5),
        // Hard: eighth-note feel — musical phrases with breathing gaps; slightly more
        // dense than before so it stays engaging.  Vocal pass adds melody tracking.
        // Density 0.36 keeps strong+medium beats; StrengthFloor 0.30 passes more onsets;
        // lane/global gap tightened so runs feel snappy without being spammy.
        [Difficulty.Hard]    = new(0.55,  0.42,    0.32,    1,     0.36,    4,     0.30,  0.50,  0.4),
        [Difficulty.Extreme] = new(0.66,  0.20,    0.15,    2,     0.72,    4,     0.12,  0.65,  0.32),
        [Difficulty.Deadly]  = new(0.78,  0.14,    0.10,    3,     0.88,    4,     0.08,  0.82,  0.25),
    };

    public BeatmapGenerator(int laneCount = 4)
    {
        _laneCount = laneCount;
        // Default 4-lane band boundaries
        _bandBoundaries = laneCount == 4
            ? new[] { 0, 250, 2000, 6000, 22050 }
            : BuildEqualBands(laneCount, 22050);
    }

    /// <summary>Generate a beatmap from mono audio samples.</summary>
    public GeneratedBeatmap Generate(float[] monoSamples, int sampleRate, Difficulty difficulty,
        Action<int>? onProgress = null)
    {
        var profile = Profiles[difficulty];
        onProgress?.Invoke(5);

        // 1. Beat detection
        var detector = new BeatDetector(
            sensitivity: profile.Sensitivity,
            minOnsetGap: profile.MinGlobalGap);
        var detection = detector.Detect(monoSamples, sampleRate);
        onProgress?.Invoke(25);

        // 2. Filter by strength floor
        var beats = detection.Beats.Where(b => b.Strength >= profile.StrengthFloor).ToList();
        onProgress?.Invoke(30);

        // 3. Density scaling
        beats = ApplyDensity(beats, profile.DensityFactor);
        onProgress?.Invoke(40);

        // 4. Compute per-band energy for lane assignment
        var bandEnergies = ComputeBandEnergies(monoSamples, sampleRate);
        onProgress?.Invoke(50);

        // 5. Deterministic seed from audio
        uint seed = HashSamples(monoSamples);
        var rng = new SeededRng(seed);

        // 6. Assign lanes
        int activeLanes = Math.Min(profile.ActiveLanes, _laneCount);
        int laneOffset = (_laneCount - activeLanes) / 2;
        var lastLaneTime = new double[_laneCount];

        var notes = new List<BeatmapNote>();
        foreach (var beat in beats)
        {
            int lane = AssignLane(beat, bandEnergies, sampleRate, activeLanes, laneOffset, rng, lastLaneTime);
            notes.Add(new BeatmapNote { Time = beat.Time, Lane = lane });
            lastLaneTime[lane] = beat.Time;
        }
        onProgress?.Invoke(60);

        // 7. Expand to chords for harder difficulties
        if (profile.MaxChordSize > 1)
            notes = ExpandChords(notes, beats, profile, activeLanes, laneOffset, rng);
        onProgress?.Invoke(70);

        // 8. BPM-aware quantization + phase alignment
        double beatLen = detection.Bpm > 0 ? 60.0 / detection.Bpm : 0;
        double bpmGrid = beatLen / 4.0; // 16th-note grid
        if (bpmGrid > 0)
        {
            double phase = EstimateBeatPhase(notes, beatLen);
            notes = QuantizeToGrid(notes, bpmGrid, phase);
        }
        onProgress?.Invoke(75);

        // 8b. Grid fill — add notes on strong beat-grid positions missing from detection
        if (bpmGrid > 0 && detection.Bpm > 0)
            notes = GridFill(notes, detection, monoSamples, sampleRate, profile,
                             activeLanes, laneOffset, rng, difficulty);
        onProgress?.Invoke(80);

        // 8c. Vocal/lyric note pass — adds notes where the mid-frequency band
        //     (250-2000 Hz, vocal range) is clearly more prominent than the bass band.
        //     This makes the beatmap follow lyrics/melody, not just drums.
        notes = AddVocalNotes(notes, bandEnergies, sampleRate, profile, difficulty,
                              activeLanes, laneOffset, rng);
        onProgress?.Invoke(82);

        // 9. Enforce minimum lane gaps
        notes = EnforceMinLaneGap(notes, profile.MinLaneGap);

        // 10. Sort
        notes = notes.OrderBy(n => n.Time).ThenBy(n => n.Lane).ToList();

        // 10b. Apply pattern shaping for Hard+ (stairs, rolls, alternating)
        if (difficulty >= Difficulty.Hard)
            notes = ApplyPatterns(notes, detection.Bpm, activeLanes, laneOffset, rng);

        // 10c. Soft intro ramp — thin the first couple seconds so the player eases
        // into the song instead of getting hit with full density on note one.
        notes = ApplyIntroRamp(notes, difficulty);

        // 11. Apply hold notes for sustained regions
        notes = ApplyHolds(notes, profile, rng);
        onProgress?.Invoke(90);

        // 12. Generate dynamic speed map (audio-reactive up to 1.35x)
        var speedMap = GenerateSpeedMap(bandEnergies, sampleRate, detection.Bpm);
        onProgress?.Invoke(95);

        onProgress?.Invoke(100);

        return new GeneratedBeatmap
        {
            Notes = notes,
            SpeedMap = speedMap,
            Bpm = detection.Bpm,
            Duration = detection.Duration,
            Difficulty = difficulty,
            LaneCount = _laneCount,
        };
    }

    // ── Dynamic Speed Map ────────────────────────────────────────────────────

    private List<SpeedMapEntry> GenerateSpeedMap(float[][] bandEnergies, int sampleRate, double bpm)
    {
        var speedMap = new List<SpeedMapEntry>();
        if (bandEnergies.Length == 0 || bandEnergies[0].Length == 0)
        {
            speedMap.Add(new SpeedMapEntry { Time = 0, Multiplier = 1.0 });
            return speedMap;
        }

        int numFrames = bandEnergies[0].Length;
        double frameDuration = 512.0 / sampleRate;
        
        // Calculate total energy per frame
        var totalEnergy = new double[numFrames];
        double maxEnergy = 0;
        for (int f = 0; f < numFrames; f++)
        {
            double sum = 0;
            for (int b = 0; b < bandEnergies.Length; b++)
                sum += bandEnergies[b][f];
            totalEnergy[f] = sum;
            if (sum > maxEnergy) maxEnergy = sum;
        }

        // Smooth energy over a ~1 second window to avoid jitter
        int windowSize = (int)(1.0 / frameDuration);
        var smoothedEnergy = new double[numFrames];
        for (int f = 0; f < numFrames; f++)
        {
            double sum = 0;
            int count = 0;
            for (int w = -windowSize / 2; w <= windowSize / 2; w++)
            {
                int idx = f + w;
                if (idx >= 0 && idx < numFrames)
                {
                    sum += totalEnergy[idx];
                    count++;
                }
            }
            smoothedEnergy[f] = sum / count;
        }

        // Normalize and map to 1.0 - 1.35
        // Add a small BPM factor (e.g., 150 BPM adds 0.05 to the base)
        double bpmFactor = Math.Clamp((bpm - 100) / 200.0 * 0.1, 0, 0.1);
        
        double currentMult = 1.0;
        speedMap.Add(new SpeedMapEntry { Time = 0, Multiplier = 1.0 });

        for (int f = 0; f < numFrames; f += windowSize / 2) // Sample every ~0.5s
        {
            double time = f * frameDuration;
            double normalized = maxEnergy > 0 ? smoothedEnergy[f] / maxEnergy : 0;
            
            // Map normalized energy (0 to 1) to a speed boost (0 to 0.35)
            // We use a curve so it only speeds up during intense parts
            double boost = Math.Pow(normalized, 1.5) * 0.35;
            
            double targetMult = 1.0 + boost + bpmFactor;
            targetMult = Math.Clamp(targetMult, 1.0, 1.35);

            // Only add entry if it changed significantly
            if (Math.Abs(targetMult - currentMult) > 0.02)
            {
                speedMap.Add(new SpeedMapEntry { Time = time, Multiplier = Math.Round(targetMult, 2) });
                currentMult = targetMult;
            }
        }

        return speedMap;
    }

    // ── Lane assignment ─────────────────────────────────────────────────────

    private int AssignLane(DetectedBeat beat, float[][] bandEnergies, int sampleRate,
        int activeLanes, int laneOffset, SeededRng rng, double[] lastLaneTime)
    {
        // Find the time-frame index for this beat
        int frameIndex = Math.Min(
            (int)(beat.Time * sampleRate / 512),
            bandEnergies[0].Length - 1);
        frameIndex = Math.Max(0, frameIndex);

        // Find the most recently used lane
        int lastLane = laneOffset;
        double maxLastTime = -1;
        for (int i = 0; i < activeLanes; i++)
        {
            int lane = laneOffset + i;
            if (lastLaneTime[lane] > maxLastTime)
            {
                maxLastTime = lastLaneTime[lane];
                lastLane = lane;
            }
        }

        double timeSinceLast = beat.Time - maxLastTime;
        bool isFastStream = timeSinceLast > 0 && timeSinceLast < 0.25;

        // ── Normalise per-lane energy so no single band dominates ───────────
        // Each lane's raw energy is normalised against the sum so all lanes
        // start with equal footing. This prevents bass lanes (0-1) from always
        // winning simply because low-frequency energy is higher.
        double energySum = 0;
        var rawEnergies = new double[activeLanes];
        for (int i = 0; i < activeLanes; i++)
        {
            int lane = laneOffset + i;
            double e = lane < bandEnergies.Length && frameIndex < bandEnergies[lane].Length
                ? bandEnergies[lane][frameIndex]
                : 0;
            rawEnergies[i] = e;
            energySum += e;
        }
        var normEnergies = new double[activeLanes];
        for (int i = 0; i < activeLanes; i++)
            normEnergies[i] = energySum > 0 ? rawEnergies[i] / energySum : 1.0 / activeLanes;

        // ── lane-usage balance: track how often each lane has been used ──────
        // Penalise over-used lanes to force even spread across all columns.
        var usageCounts = new int[activeLanes];
        for (int i = 0; i < activeLanes; i++)
        {
            int lane = laneOffset + i;
            // Count lane as "recently" used (softer than global)
            usageCounts[i] = lastLaneTime[lane] > 0 ? 1 : 0;
            // Add extra weight if the lane was used very recently
            if (lastLaneTime[lane] > 0 && beat.Time - lastLaneTime[lane] < 1.0)
                usageCounts[i]++;
        }
        int maxUsage = usageCounts.Max();
        int minUsage = usageCounts.Min();

        // Score each active lane
        double bestScore = double.MinValue;
        int bestLane = laneOffset;

        for (int i = 0; i < activeLanes; i++)
        {
            int lane = laneOffset + i;

            // Base score: normalised energy (0..1 range, equal-weighted across lanes)
            double score = normEnergies[i] * 0.4;

            // Balance bonus: heavily favour under-used lanes
            if (maxUsage > minUsage)
            {
                double balanceFactor = (double)(maxUsage - usageCounts[i]) / (maxUsage - minUsage);
                score += balanceFactor * 0.45; // dominant influence
            }

            // Pattern logic for "addictive" gameplay
            if (isFastStream)
            {
                // Favour adjacent lanes for fast streams (stairs/rolls)
                int dist = Math.Abs(lane - lastLane);
                if (dist == 1) score += 0.3;
                else if (dist == 0) score -= 0.8;
                else score -= 0.2;
            }
            else
            {
                if (lane == lastLane) score -= 0.3;
                if (lastLaneTime[lane] > 0)
                {
                    double timeSince = beat.Time - lastLaneTime[lane];
                    if (timeSince < 0.8)
                        score -= 0.25 * (1.0 - timeSince / 0.8);
                }
            }

            // Deterministic noise for variety
            score += rng.NextDouble() * 0.12;

            if (score > bestScore) { bestScore = score; bestLane = lane; }
        }

        return bestLane;
    }

    // ── Chords ───────────────────────────────────────────────────────────────

    private List<BeatmapNote> ExpandChords(List<BeatmapNote> notes, List<DetectedBeat> beats,
        DifficultyProfile profile, int activeLanes, int laneOffset, SeededRng rng)
    {
        var result = new List<BeatmapNote>(notes);
        var beatMap = beats.ToDictionary(b => b.Time, b => b.Strength);

        for (int i = 0; i < notes.Count; i++)
        {
            var note = notes[i];
            if (!beatMap.TryGetValue(note.Time, out double strength)) continue;

            // Only strong beats get chords
            if (strength < 0.5 || rng.NextDouble() > 0.4) continue;

            // Add one extra note in a different lane
            int extraLane;
            do { extraLane = laneOffset + rng.Next(activeLanes); }
            while (extraLane == note.Lane);

            // Check not already taken
            if (result.Any(n => Math.Abs(n.Time - note.Time) < 0.01 && n.Lane == extraLane))
                continue;

            result.Add(new BeatmapNote { Time = note.Time, Lane = extraLane });
        }

        return result;
    }

    // ── Quantization ─────────────────────────────────────────────────────────

    private static List<BeatmapNote> Quantize(List<BeatmapNote> notes, double gridSize)
    {
        foreach (var note in notes)
            note.Time = Math.Round(note.Time / gridSize) * gridSize;
        return notes;
    }

    // ── Phase alignment ────────────────────────────────────────────────────
    // Find the beat-grid phase offset that best aligns notes to the quarter-note grid.
    private static double EstimateBeatPhase(List<BeatmapNote> notes, double beatLen)
    {
        if (notes.Count == 0 || beatLen <= 0) return 0;
        // Try phase offsets in small increments and pick the one that minimises total error
        double bestPhase = 0, bestError = double.MaxValue;
        int steps = 64;
        for (int s = 0; s < steps; s++)
        {
            double phase = s * beatLen / steps;
            double err = 0;
            foreach (var n in notes)
            {
                double t = n.Time - phase;
                double gridPos = Math.Round(t / (beatLen / 4.0)) * (beatLen / 4.0) + phase;
                err += Math.Abs(n.Time - gridPos);
            }
            if (err < bestError) { bestError = err; bestPhase = phase; }
        }
        return bestPhase;
    }

    private static List<BeatmapNote> QuantizeToGrid(List<BeatmapNote> notes, double grid, double phase)
    {
        foreach (var n in notes)
        {
            double shifted = n.Time - phase;
            n.Time = Math.Round(shifted / grid) * grid + phase;
            n.Time = Math.Max(0, n.Time);
        }
        return notes;
    }

    // ── BPM Grid Fill ────────────────────────────────────────────────────
    // Ensures every musically important beat-grid position has a note when energy
    // is above threshold.  Significantly improves sync-to-song feel.
    private List<BeatmapNote> GridFill(List<BeatmapNote> notes, BeatDetectionResult detection,
        float[] monoSamples, int sampleRate, DifficultyProfile profile,
        int activeLanes, int laneOffset, SeededRng rng, Difficulty difficulty)
    {
        double beatLen  = 60.0 / detection.Bpm;
        double grid8th  = beatLen / 2.0;  // 8th notes — beats that MUST feel right
        double grid16th = beatLen / 4.0;  // 16th notes for Extreme+
        // Hard uses 8th-note grid (same as Medium) so it feels musical, not spammy.
        // Only Extreme and Deadly get the denser 16th-note fill.
        double fillGrid = difficulty >= Difficulty.Extreme ? grid16th : grid8th;

        double duration = detection.Duration;
        double phase    = EstimateBeatPhase(notes, beatLen);

        // Pre-index existing notes by time bucket
        double bucket = fillGrid * 0.45; // within 45% of a grid slot = "covered"
        var covered = new HashSet<long>();
        foreach (var n in notes)
            covered.Add((long)Math.Round(n.Time / fillGrid));

        // Compute RMS energy per small window for threshold
        int hopSize = 256;
        int numFrames = Math.Max(1, monoSamples.Length / hopSize);
        var rmsEnergy = new double[numFrames];
        for (int f = 0; f < numFrames; f++)
        {
            double sum = 0;
            int start = f * hopSize;
            int end = Math.Min(start + hopSize, monoSamples.Length);
            for (int i = start; i < end; i++) sum += monoSamples[i] * monoSamples[i];
            rmsEnergy[f] = Math.Sqrt(sum / (end - start));
        }
        // Global mean for threshold
        // Hard uses a moderate threshold (0.68) — catches strong on-beat moments
        // without flooding the lane.  Extreme/Deadly get the dense 16th-note fill.
        double meanRms = rmsEnergy.Average();
        double threshold = difficulty == Difficulty.Hard  ? meanRms * 0.68
                         : difficulty >= Difficulty.Extreme ? meanRms * 0.50
                         : meanRms * 0.70;

        var newNotes = new List<BeatmapNote>();
        // Walk every grid slot
        double t = phase;
        if (t > fillGrid) t -= Math.Floor(t / fillGrid) * fillGrid;
        while (t > 0.05) t -= fillGrid; // rewind to near start

        while (t < duration - fillGrid)
        {
            long slot = (long)Math.Round(t / fillGrid);
            if (!covered.Contains(slot))
            {
                // Check local energy
                int frame = (int)(t * sampleRate / hopSize);
                frame = Math.Clamp(frame, 0, numFrames - 1);
                double energy = rmsEnergy[frame];

                // Quarter-note slots always get notes if energy > low threshold
                bool isQuarter = Math.Abs(((t - phase) % beatLen + beatLen) % beatLen) < fillGrid * 0.5;
                bool isOnBeat  = isQuarter ||
                    Math.Abs(((t - phase) % (beatLen / 2.0) + beatLen) % (beatLen / 2.0)) < fillGrid * 0.5;

                // Hard uses 1.2x so fill only appears at ~0.82x the mean RMS —
                // musical on-beat positions without spam.
                double energyMult = difficulty == Difficulty.Hard ? 1.2 : (isOnBeat ? 0.6 : 1.0);
                double energyThresh = threshold * energyMult;
                if (energy >= energyThresh)
                {
                    int lane = laneOffset + rng.Next(activeLanes);
                    newNotes.Add(new BeatmapNote { Time = Math.Max(0, t), Lane = lane });
                    covered.Add(slot);
                }
            }
            t += fillGrid;
        }

        notes.AddRange(newNotes);
        return notes;
    }

    // ── Pattern shaping ───────────────────────────────────────────────────
    // Reshapes sequences of notes into musically satisfying patterns with
    // deliberate breathing gaps so the player can read and react.
    private static List<BeatmapNote> ApplyPatterns(List<BeatmapNote> notes, double bpm,
        int activeLanes, int laneOffset, SeededRng rng)
    {
        if (notes.Count < 4 || bpm <= 0) return notes;

        double beatLen   = 60.0 / bpm;
        double streamGap = beatLen / 3.0; // anything tighter than ~1/3 beat = a stream

        // Sort first
        notes = notes.OrderBy(n => n.Time).ToList();

        int i = 0;
        while (i < notes.Count)
        {
            // Find the end of a stream (consecutive notes with gap < streamGap)
            int streamStart = i;
            int streamEnd   = i;
            while (streamEnd + 1 < notes.Count &&
                   notes[streamEnd + 1].Time - notes[streamEnd].Time <= streamGap)
                streamEnd++;

            int len = streamEnd - streamStart + 1;
            if (len >= 4)
            {
                // Cap long runs before a forced rest so the player gets a natural break.
                // The cap itself varies (6-10 notes) rather than a fixed 8 — a variable-ratio
                // break point reads as more organic and keeps runs from feeling mechanical.
                int maxRunBeforeRest = 6 + rng.Next(5);
                int runEnd = Math.Min(streamEnd, streamStart + maxRunBeforeRest - 1);

                int patChoice = rng.Next(8); // patterns 0-7
                ApplyStreamPattern(notes, streamStart, runEnd, activeLanes, laneOffset, patChoice);

                // If there were more notes after the cap, leave a gap by skipping them
                // (they'll be picked up as their own stream in the next iteration)
                i = runEnd + 1;
            }
            else
            {
                i = streamEnd + 1;
            }
        }

        return notes;
    }

    private static void ApplyStreamPattern(List<BeatmapNote> notes, int start, int end,
        int activeLanes, int laneOffset, int pattern)
    {
        int len = end - start + 1;
        switch (pattern)
        {
            case 0: // Staircase up → down (0 1 2 3 2 1 0 1 2 …)
            {
                int dir = 1; int lane = laneOffset;
                for (int i = start; i <= end; i++)
                {
                    notes[i].Lane = lane;
                    lane += dir;
                    if (lane >= laneOffset + activeLanes) { lane = laneOffset + activeLanes - 2; dir = -1; }
                    if (lane <  laneOffset)               { lane = laneOffset + 1;               dir =  1; }
                }
                break;
            }
            case 1: // Roll: alternating pairs (0 1 0 1…) or (2 3 2 3…)
            {
                int baseL = laneOffset + (activeLanes > 2 ? rng2(activeLanes - 1) : 0);
                baseL = Math.Clamp(baseL, laneOffset, laneOffset + activeLanes - 2);
                for (int i = start; i <= end; i++)
                    notes[i].Lane = baseL + (i - start) % 2;
                break;
            }
            case 2: // Jump stream: alternating wide (0 3 0 3…)
            {
                int lo = laneOffset, hi = laneOffset + activeLanes - 1;
                for (int i = start; i <= end; i++)
                    notes[i].Lane = ((i - start) % 2 == 0) ? lo : hi;
                break;
            }
            case 3: // Gallop: (0 0 1) repeat — quick double then adjacent
            {
                for (int i = start; i <= end; i++)
                {
                    int pos = (i - start) % 3;
                    int anchor = laneOffset + ((i - start) / 3) % activeLanes;
                    int adj    = laneOffset + (((i - start) / 3) + 1) % activeLanes;
                    notes[i].Lane = pos < 2 ? anchor : adj;
                }
                break;
            }
            case 4: // Trill: rapid two-lane alternation (any adjacent pair)
            {
                int tLane = laneOffset + rng2(Math.Max(1, activeLanes - 1));
                tLane = Math.Clamp(tLane, laneOffset, laneOffset + activeLanes - 2);
                for (int i = start; i <= end; i++)
                    notes[i].Lane = tLane + (i - start) % 2;
                break;
            }
            case 5: // Cascade: 0 1 2 3 0 1 2 3
            {
                for (int i = start; i <= end; i++)
                    notes[i].Lane = laneOffset + (i - start) % activeLanes;
                break;
            }
            case 6: // Zigzag-skip: 0 2 1 3 0 2 1 3 — wide then narrow, crosses centre
            {
                // Creates satisfying left-right crossing feel without being a simple stair
                int[] skip = { 0, 2, 1, 3 };
                for (int i = start; i <= end; i++)
                    notes[i].Lane = laneOffset + skip[(i - start) % Math.Min(4, activeLanes)];
                break;
            }
            case 7: // Syncopated cross: 0 3 1 2 0 3 1 2 — outer pair then inner pair
            {
                // Big jump followed by a tighter pair — feels like a satisfying "catch"
                int[] cross = { 0, activeLanes - 1, 1, activeLanes - 2 };
                for (int i = start; i <= end; i++)
                    notes[i].Lane = laneOffset + Math.Clamp(cross[(i - start) % 4], 0, activeLanes - 1);
                break;
            }
            default: // Fallback to staircase
            {
                int dir = 1; int lane = laneOffset;
                for (int i = start; i <= end; i++)
                {
                    notes[i].Lane = lane;
                    lane += dir;
                    if (lane >= laneOffset + activeLanes) { lane = laneOffset + activeLanes - 2; dir = -1; }
                    if (lane <  laneOffset)               { lane = laneOffset + 1;               dir =  1; }
                }
                break;
            }
        }
    }

    // ── Intro ramp ─────────────────────────────────────────────────────────
    // Thins the opening seconds of the map so the player has a moment to read
    // the highway and lock into the rhythm before density ramps up to normal.
    // Easy is already sparse enough on its own, so it's left untouched.
    private const double IntroRampWindow = 2.5;

    private static List<BeatmapNote> ApplyIntroRamp(List<BeatmapNote> notes, Difficulty difficulty)
    {
        if (difficulty == Difficulty.Easy || notes.Count < 6) return notes;

        var sorted = notes.OrderBy(n => n.Time).ToList();
        var kept = new List<BeatmapNote>(sorted.Count);
        var seenPerLane = new Dictionary<int, int>();

        foreach (var n in sorted)
        {
            if (n.Time >= IntroRampWindow) { kept.Add(n); continue; }

            int seen = seenPerLane.TryGetValue(n.Lane, out var c) ? c : 0;
            seenPerLane[n.Lane] = seen + 1;
            if (seen % 2 == 0) kept.Add(n); // keep every other note per lane within the ramp
        }

        return kept;
    }

    // rng2 helper (static, uses a global cheap rng to avoid needing the SeededRng instance)
    private static int _rng2State = 42;
    private static int rng2(int max)
    {
        if (max <= 0) return 0;
        _rng2State = _rng2State * 1664525 + 1013904223;
        return Math.Abs(_rng2State) % max;
    }

    // ── Vocal / Lyric Note Detection ─────────────────────────────────────────
    // Adds notes at times where the vocal frequency band (250-2000 Hz, band 1)
    // is clearly more prominent than the bass band (0-250 Hz, band 0).
    // This makes the beatmap track melody/lyrics rather than only drums.
    private List<BeatmapNote> AddVocalNotes(List<BeatmapNote> notes, float[][] bandEnergies,
        int sampleRate, DifficultyProfile profile, Difficulty difficulty,
        int activeLanes, int laneOffset, SeededRng rng)
    {
        if (bandEnergies.Length < 2) return notes;

        var vocalBand = bandEnergies[Math.Min(1, bandEnergies.Length - 1)]; // 250-2000 Hz
        var bassBand  = bandEnergies[0];                                    // 0-250 Hz
        int numFrames = vocalBand.Length;
        if (numFrames < 8) return notes;

        const double frameHop = 512.0;
        double frameDur = frameHop / sampleRate;

        // Compute vocal-prominence ratio: how dominant is mid-freq vs bass per frame
        double eps = 1e-9;
        var vocalRatio = new double[numFrames];
        double sumRatio = 0;
        for (int f = 0; f < numFrames; f++)
        {
            vocalRatio[f] = vocalBand[f] / (bassBand[f] + (float)eps);
            sumRatio += vocalRatio[f];
        }
        double meanRatio = sumRatio / numFrames;

        // Smooth ratio over ~0.08 s to remove transient spikes
        int smoothW = Math.Max(1, (int)(0.08 / frameDur));
        var smoothed = new double[numFrames];
        for (int f = 0; f < numFrames; f++)
        {
            double s = 0; int cnt = 0;
            for (int w = -smoothW; w <= smoothW; w++)
            {
                int idx = f + w;
                if (idx >= 0 && idx < numFrames) { s += vocalRatio[idx]; cnt++; }
            }
            smoothed[f] = s / cnt;
        }

        // Minimum gap between vocal-derived notes (wider on easier difficulties)
        // Hard gets 0.35 s — tight enough to track melody phrases, loose enough to breathe.
        double minGap = difficulty <= Difficulty.Medium ? 0.48
                      : difficulty == Difficulty.Hard   ? 0.35
                      : 0.26;

        // Index existing note slots so we never double-up
        var covered = new HashSet<long>();
        foreach (var n in notes)
            covered.Add((long)Math.Round(n.Time / minGap));

        var newNotes = new List<BeatmapNote>();

        for (int f = 2; f < numFrames - 2; f++)
        {
            // Must be a clear local peak in smoothed vocal ratio
            if (smoothed[f] < smoothed[f - 1] || smoothed[f] < smoothed[f + 1]) continue;

            // Vocal must be clearly more prominent than the running average.
            // Hard uses 1.85x — catches verse/chorus phrases, not just loud shouts.
            // Extreme+ stays at 2.4x since it already has dense beat coverage.
            double ratioThreshold = difficulty == Difficulty.Hard ? 1.85 : 2.4;
            if (smoothed[f] < meanRatio * ratioThreshold) continue;

            double t = f * frameDur;
            long slot = (long)Math.Round(t / minGap);
            if (covered.Contains(slot)) continue;

            // Hard: spread vocal notes across all lanes for interesting cross-patterns.
            // Easier modes keep them inner (1-2) so they don't collide with drum-bass lanes.
            int innerIdx;
            if (difficulty == Difficulty.Hard)
            {
                // Alternate between outer and inner lanes for a melodic staircase feel:
                // use note index to ping-pong: 0→lane1, 1→lane2, 2→lane3, 3→lane0 …
                int noteNum = newNotes.Count;
                int[] vocalLaneOrder = { 1, 2, 3, 0 }; // inner-first, then outer
                innerIdx = vocalLaneOrder[noteNum % 4] % activeLanes;
            }
            else
            {
                innerIdx = activeLanes > 2 ? 1 + rng.Next(Math.Min(2, activeLanes - 1)) : rng.Next(activeLanes);
            }
            int lane = Math.Clamp(laneOffset + innerIdx, laneOffset, laneOffset + activeLanes - 1);

            newNotes.Add(new BeatmapNote { Time = Math.Max(0, t), Lane = lane });
            covered.Add(slot);
        }

        notes.AddRange(newNotes);
        return notes;
    }

    // ── Minimum lane gap enforcement ─────────────────────────────────────────

    private static List<BeatmapNote> EnforceMinLaneGap(List<BeatmapNote> notes, double minGap)
    {
        var sorted = notes.OrderBy(n => n.Time).ThenBy(n => n.Lane).ToList();
        var lastTime = new Dictionary<int, double>();
        var result = new List<BeatmapNote>();

        foreach (var note in sorted)
        {
            if (lastTime.TryGetValue(note.Lane, out double last) && note.Time - last < minGap)
                continue;
            result.Add(note);
            lastTime[note.Lane] = note.Time;
        }

        return result;
    }

    // ── Density scaling ──────────────────────────────────────────────────────

    private static List<DetectedBeat> ApplyDensity(List<DetectedBeat> beats, double factor)
    {
        if (factor >= 1.0) return beats;

        // Sort by strength descending, keep top fraction
        var sorted = beats.OrderByDescending(b => b.Strength).ToList();
        int keepCount = Math.Max(1, (int)(sorted.Count * factor));
        var kept = sorted.Take(keepCount).OrderBy(b => b.Time).ToList();
        return kept;
    }

    // ── Hold notes ───────────────────────────────────────────────────────────

    private static List<BeatmapNote> ApplyHolds(List<BeatmapNote> notes,
        DifficultyProfile profile, SeededRng rng)
    {
        int holdCount = (int)(notes.Count * profile.HoldFraction * 0.15);
        var candidates = notes.Where((_, i) => i > 0 && i < notes.Count - 1).ToList();

        for (int h = 0; h < holdCount && candidates.Count > 0; h++)
        {
            int idx = rng.Next(candidates.Count);
            var note = candidates[idx];

            // Find the neighboring notes in the same lane
            var nextInLane = notes.Where(n => n.Lane == note.Lane && n.Time > note.Time)
                .OrderBy(n => n.Time).FirstOrDefault();
            var prevInLane = notes.Where(n => n.Lane == note.Lane && n.Time < note.Time)
                .OrderByDescending(n => n.Time).FirstOrDefault();

            // Never chain a hold directly onto another hold in the same lane — the
            // player needs a plain tap to release/re-grab between sustains, otherwise
            // it reads as one long "hold inside a hold".
            if (nextInLane?.HoldType != null || prevInLane?.HoldType != null)
            {
                candidates.RemoveAt(idx);
                continue;
            }

            double maxDuration = nextInLane != null
                ? Math.Min(nextInLane.Time - note.Time - 0.1, 2.0)
                : 1.5;

            if (maxDuration < profile.MinSustainDuration) { candidates.RemoveAt(idx); continue; }

            double duration = profile.MinSustainDuration +
                rng.NextDouble() * (maxDuration - profile.MinSustainDuration);

            note.HoldDuration = duration;
            note.HoldType = duration switch
            {
                < 0.5 => Models.HoldDuration.Short,
                < 1.0 => Models.HoldDuration.Medium,
                _ => Models.HoldDuration.Long,
            };

            candidates.RemoveAt(idx);
        }

        return notes;
    }

    // ── Band energy computation ──────────────────────────────────────────────

    private float[][] ComputeBandEnergies(float[] samples, int sampleRate)
    {
        int fftSize = 1024;
        int hopSize = 512;
        int numFrames = Math.Max(1, (samples.Length - fftSize) / hopSize + 1);

        var energies = new float[_laneCount][];
        for (int b = 0; b < _laneCount; b++)
            energies[b] = new float[numFrames];

        var window = new float[fftSize];
        for (int i = 0; i < fftSize; i++)
            window[i] = (float)(0.5 * (1 - Math.Cos(2 * Math.PI * i / (fftSize - 1))));

        for (int frame = 0; frame < numFrames; frame++)
        {
            int offset = frame * hopSize;
            var real = new float[fftSize];
            var imag = new float[fftSize];
            for (int i = 0; i < fftSize; i++)
            {
                int idx = offset + i;
                real[i] = (idx < samples.Length ? samples[idx] : 0) * window[i];
            }

            FFTInPlace(real, imag);

            // Sum energy per band
            int binCount = fftSize / 2;
            for (int bin = 0; bin < binCount; bin++)
            {
                double freq = (double)bin * sampleRate / fftSize;
                float mag = MathF.Sqrt(real[bin] * real[bin] + imag[bin] * imag[bin]);

                for (int b = 0; b < _laneCount; b++)
                {
                    if (freq >= _bandBoundaries[b] && freq < _bandBoundaries[b + 1])
                    {
                        energies[b][frame] += mag;
                        break;
                    }
                }
            }
        }

        return energies;
    }

    // ── Utilities ────────────────────────────────────────────────────────────

    private static uint HashSamples(float[] samples)
    {
        uint hash = 5381;
        int step = Math.Max(1, samples.Length / 512);
        for (int i = 0; i < samples.Length; i += step)
        {
            uint bits = BitConverter.SingleToUInt32Bits(samples[i]);
            hash = ((hash << 5) + hash) ^ bits;
        }
        return hash;
    }

    private static int[] BuildEqualBands(int lanes, int nyquist)
    {
        var bands = new int[lanes + 1];
        bands[0] = 0;
        double logMin = Math.Log2(60);
        double logMax = Math.Log2(nyquist);
        for (int i = 1; i <= lanes; i++)
            bands[i] = (int)Math.Round(Math.Pow(2, logMin + (logMax - logMin) * ((double)i / lanes)));
        return bands;
    }

    private static void FFTInPlace(float[] real, float[] imag)
    {
        int N = real.Length;
        if (N <= 1) return;
        int j = 0;
        for (int i = 0; i < N; i++)
        {
            if (i < j) { (real[i], real[j]) = (real[j], real[i]); (imag[i], imag[j]) = (imag[j], imag[i]); }
            int m = N >> 1;
            while (m >= 1 && j >= m) { j -= m; m >>= 1; }
            j += m;
        }
        for (int size = 2; size <= N; size <<= 1)
        {
            int half = size >> 1;
            double angle = -2 * Math.PI / size;
            for (int i = 0; i < N; i += size)
                for (int k = 0; k < half; k++)
                {
                    float twR = (float)Math.Cos(angle * k), twI = (float)Math.Sin(angle * k);
                    int e = i + k, o = i + k + half;
                    float tR = twR * real[o] - twI * imag[o], tI = twR * imag[o] + twI * real[o];
                    real[o] = real[e] - tR; imag[o] = imag[e] - tI;
                    real[e] += tR; imag[e] += tI;
                }
        }
    }
}

/// <summary>Deterministic seeded PRNG (matching the TypeScript version).</summary>
public class SeededRng
{
    private uint _state;
    public SeededRng(uint seed) => _state = seed == 0 ? 1 : seed;

    public uint NextUInt()
    {
        _state ^= _state << 13;
        _state ^= _state >> 17;
        _state ^= _state << 5;
        return _state;
    }

    public double NextDouble() => (NextUInt() & 0x7FFFFFFF) / (double)0x7FFFFFFF;
    public int Next(int max) => (int)(NextDouble() * max);
}
