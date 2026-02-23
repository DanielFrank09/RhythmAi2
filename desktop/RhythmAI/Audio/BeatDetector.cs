using RhythmAI.Models;

namespace RhythmAI.Audio;

/// <summary>
/// Offline beat/onset detection using spectral flux analysis.
/// Direct port of the TypeScript BeatDetector.
/// </summary>
public class BeatDetector
{
    private readonly int _fftSize;
    private readonly int _hopSize;
    private readonly double _thresholdMultiplier;
    private readonly int _thresholdWindowSize;
    private readonly double _minOnsetGap;
    private readonly double _sensitivity;

    public BeatDetector(
        int fftSize = 1024,
        int hopSize = 512,
        double thresholdMultiplier = 1.4,
        int thresholdWindowSize = 10,
        double minOnsetGap = 0.08,
        double sensitivity = 0.55)
    {
        _fftSize = fftSize;
        _hopSize = hopSize;
        _thresholdMultiplier = thresholdMultiplier;
        _thresholdWindowSize = thresholdWindowSize;
        _minOnsetGap = minOnsetGap;
        _sensitivity = sensitivity;
    }

    /// <summary>Analyse mono audio samples and return detected beats + BPM.</summary>
    public BeatDetectionResult Detect(float[] monoSamples, int sampleRate)
    {
        // 1. Compute spectral flux
        var flux = ComputeSpectralFlux(monoSamples);

        // 2. Pick peaks via adaptive threshold
        var rawOnsets = PickPeaks(flux, sampleRate);

        // 3. Enforce minimum onset gap
        var beats = EnforceMinGap(rawOnsets);

        // 4. Estimate BPM
        double bpm = EstimateBPM(beats);

        return new BeatDetectionResult
        {
            Beats = beats,
            Bpm = bpm,
            Duration = (double)monoSamples.Length / sampleRate,
        };
    }

    private float[] ComputeSpectralFlux(float[] samples)
    {
        int numFrames = Math.Max(0, (samples.Length - _fftSize) / _hopSize + 1);
        var flux = new float[numFrames];

        // Hann window
        var window = new float[_fftSize];
        for (int i = 0; i < _fftSize; i++)
            window[i] = (float)(0.5 * (1 - Math.Cos(2 * Math.PI * i / (_fftSize - 1))));

        int binCount = _fftSize / 2;
        var prevMagnitudes = new float[binCount];

        for (int frame = 0; frame < numFrames; frame++)
        {
            int offset = frame * _hopSize;

            var real = new float[_fftSize];
            var imag = new float[_fftSize];
            for (int i = 0; i < _fftSize; i++)
            {
                int idx = offset + i;
                real[i] = (idx < samples.Length ? samples[idx] : 0f) * window[i];
            }

            // In-place FFT
            FFT(real, imag);

            // Magnitude spectrum
            var magnitudes = new float[binCount];
            for (int i = 0; i < binCount; i++)
                magnitudes[i] = MathF.Sqrt(real[i] * real[i] + imag[i] * imag[i]);

            // Spectral flux (half-wave rectified)
            float fluxValue = 0;
            for (int i = 0; i < binCount; i++)
            {
                float diff = magnitudes[i] - prevMagnitudes[i];
                if (diff > 0) fluxValue += diff;
            }
            flux[frame] = fluxValue;

            Array.Copy(magnitudes, prevMagnitudes, binCount);
        }

        return flux;
    }

    private List<DetectedBeat> PickPeaks(float[] flux, int sampleRate)
    {
        var beats = new List<DetectedBeat>();
        double adjustedMultiplier = _thresholdMultiplier * (2 - _sensitivity * 1.5);

        float maxFlux = 0;
        foreach (var f in flux)
            if (f > maxFlux) maxFlux = f;
        if (maxFlux == 0) return beats;

        for (int i = 1; i < flux.Length - 1; i++)
        {
            int windowStart = Math.Max(0, i - _thresholdWindowSize);
            int windowEnd = Math.Min(flux.Length - 1, i + _thresholdWindowSize);
            float localSum = 0;
            for (int j = windowStart; j <= windowEnd; j++)
                localSum += flux[j];
            float localMean = localSum / (windowEnd - windowStart + 1);
            float threshold = (float)(localMean * adjustedMultiplier);

            if (flux[i] > threshold && flux[i] > flux[i - 1] && flux[i] > flux[i + 1])
            {
                double time = (double)(i * _hopSize) / sampleRate;
                double strength = flux[i] / maxFlux;
                beats.Add(new DetectedBeat { Time = time, Strength = strength });
            }
        }

        return beats;
    }

    private List<DetectedBeat> EnforceMinGap(List<DetectedBeat> beats)
    {
        if (beats.Count == 0) return beats;
        var filtered = new List<DetectedBeat> { beats[0] };
        for (int i = 1; i < beats.Count; i++)
        {
            double gap = beats[i].Time - filtered[^1].Time;
            if (gap >= _minOnsetGap)
                filtered.Add(beats[i]);
            else if (beats[i].Strength > filtered[^1].Strength)
                filtered[^1] = beats[i];
        }
        return filtered;
    }

    private static double EstimateBPM(List<DetectedBeat> beats)
    {
        if (beats.Count < 4) return 120;

        var bpmCounts = new Dictionary<int, int>();
        for (int i = 1; i < beats.Count; i++)
        {
            double interval = beats[i].Time - beats[i - 1].Time;
            if (interval <= 0) continue;
            int bpm = (int)Math.Round(60.0 / interval);
            if (bpm is >= 60 and <= 240)
            {
                int rounded = (int)(Math.Round(bpm / 2.0) * 2);
                bpmCounts.TryGetValue(rounded, out int count);
                bpmCounts[rounded] = count + 1;
            }
        }

        int bestBPM = 120, bestCount = 0;
        foreach (var (bpm, count) in bpmCounts)
        {
            if (count > bestCount) { bestBPM = bpm; bestCount = count; }
        }
        return bestBPM;
    }

    /// <summary>Radix-2 Cooley–Tukey in-place FFT.</summary>
    private static void FFT(float[] real, float[] imag)
    {
        int N = real.Length;
        if (N <= 1) return;

        // Bit-reversal permutation
        int j = 0;
        for (int i = 0; i < N; i++)
        {
            if (i < j)
            {
                (real[i], real[j]) = (real[j], real[i]);
                (imag[i], imag[j]) = (imag[j], imag[i]);
            }
            int m = N >> 1;
            while (m >= 1 && j >= m) { j -= m; m >>= 1; }
            j += m;
        }

        // Butterfly operations
        for (int size = 2; size <= N; size <<= 1)
        {
            int halfSize = size >> 1;
            double angle = -2 * Math.PI / size;
            for (int i = 0; i < N; i += size)
            {
                for (int k = 0; k < halfSize; k++)
                {
                    float twR = (float)Math.Cos(angle * k);
                    float twI = (float)Math.Sin(angle * k);
                    int evenIdx = i + k;
                    int oddIdx = i + k + halfSize;
                    float tR = twR * real[oddIdx] - twI * imag[oddIdx];
                    float tI = twR * imag[oddIdx] + twI * real[oddIdx];
                    real[oddIdx] = real[evenIdx] - tR;
                    imag[oddIdx] = imag[evenIdx] - tI;
                    real[evenIdx] += tR;
                    imag[evenIdx] += tI;
                }
            }
        }
    }
}
