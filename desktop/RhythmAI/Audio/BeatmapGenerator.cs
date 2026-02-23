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
        [Difficulty.Easy] = new(0.35, 0.6, 0.4, 1, 0.35, 3, 0.32, 0.55, 0.6),
        [Difficulty.Medium] = new(0.58, 0.3, 0.2, 2, 0.68, 4, 0.14, 0.68, 0.4),
        [Difficulty.Hard] = new(0.72, 0.22, 0.15, 2, 0.76, 4, 0.12, 0.72, 0.35),
        [Difficulty.Extreme] = new(0.74, 0.20, 0.14, 2, 0.80, 4, 0.10, 0.82, 0.3),
        [Difficulty.Deadly] = new(0.82, 0.16, 0.11, 3, 0.85, 4, 0.08, 0.90, 0.22),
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

        // 8. BPM-aware quantization
        double bpmGrid = detection.Bpm > 0 ? (60.0 / detection.Bpm) / 4.0 : 0;
        if (bpmGrid > 0)
            notes = Quantize(notes, bpmGrid);
        onProgress?.Invoke(80);

        // 9. Enforce minimum lane gaps
        notes = EnforceMinLaneGap(notes, profile.MinLaneGap);

        // 10. Sort
        notes = notes.OrderBy(n => n.Time).ThenBy(n => n.Lane).ToList();

        // 11. Apply hold notes for sustained regions
        notes = ApplyHolds(notes, profile, rng);
        onProgress?.Invoke(95);

        onProgress?.Invoke(100);

        return new GeneratedBeatmap
        {
            Notes = notes,
            Bpm = detection.Bpm,
            Duration = detection.Duration,
            Difficulty = difficulty,
            LaneCount = _laneCount,
        };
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

        // Score each active lane by band energy + recency penalty
        double bestScore = double.MinValue;
        int bestLane = laneOffset;

        for (int i = 0; i < activeLanes; i++)
        {
            int lane = laneOffset + i;
            double energy = lane < bandEnergies.Length && frameIndex < bandEnergies[lane].Length
                ? bandEnergies[lane][frameIndex]
                : 0;

            // Recency penalty: avoid clustering
            double recencyPenalty = 0;
            if (lastLaneTime[lane] > 0)
            {
                double timeSince = beat.Time - lastLaneTime[lane];
                if (timeSince < 2.0)
                    recencyPenalty = 0.3 * (1.0 - timeSince / 2.0);
            }

            // Add some deterministic randomness for variety
            double noise = rng.NextDouble() * 0.15;
            double score = energy - recencyPenalty + noise;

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
            if (strength < 0.6 || rng.NextDouble() > 0.3) continue;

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

            // Find next note in same lane
            var nextInLane = notes.Where(n => n.Lane == note.Lane && n.Time > note.Time)
                .OrderBy(n => n.Time).FirstOrDefault();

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
