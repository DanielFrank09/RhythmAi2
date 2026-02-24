using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace RhythmAI.Audio;

/// <summary>
/// Audio playback engine using NAudio.
/// Provides precise timing for the game loop (like Web Audio's currentTime).
/// </summary>
public class AudioPlayer : IDisposable
{
    // ── Inner: Nearest-neighbour speed shifter (same WaveFormat, pitch-shifts with speed) ──────
    private sealed class SpeedShifterSampleProvider : ISampleProvider
    {
        private readonly ISampleProvider _source;
        private readonly float _speed;
        private float _frac = 0f; // carry fractional source position between calls

        public WaveFormat WaveFormat { get; }

        public SpeedShifterSampleProvider(ISampleProvider source, float speed)
        {
            _source = source;
            _speed  = speed;
            WaveFormat = source.WaveFormat;
        }

        public int Read(float[] buffer, int offset, int count)
        {
            if (Math.Abs(_speed - 1f) < 0.001f)
                return _source.Read(buffer, offset, count);

            int ch = WaveFormat.Channels;
            int outFrames = count / ch;
            if (outFrames == 0) return 0;

            // Source frames needed to fill outFrames output frames
            int srcFramesNeeded = (int)(_frac + (outFrames - 1) * _speed) + 2;
            var src = new float[srcFramesNeeded * ch];
            int got      = _source.Read(src, 0, src.Length);
            int gotFrames = got / ch;
            if (gotFrames == 0) return 0;

            int   written = 0;
            float pos     = _frac;
            while (written < outFrames)
            {
                int si = (int)pos;
                if (si >= gotFrames) break;
                for (int c = 0; c < ch; c++)
                    buffer[offset + written * ch + c] = src[si * ch + c];
                written++;
                pos += _speed;
            }

            // Carry fractional remainder into next call
            _frac = pos - MathF.Floor(pos / _speed + 0.5f) * _speed;
            if (_frac < 0) _frac = 0;
            return written * ch;
        }
    }
    private WaveOutEvent? _waveOut;
    private AudioFileReader? _reader;
    private VolumeSampleProvider? _volumeProvider;

    private bool _isPlaying;
    private bool _isPaused;
    private double _pausedPosition;

    // Speed multiplier (1.0 = normal, 2.0 = double speed + pitch up, etc.)
    private double _speedMultiplier = 1.0;

    // High-res timing
    private readonly System.Diagnostics.Stopwatch _stopwatch = new();
    private double _playStartPosition; // seconds into song when play() was called

    // NAudio WaveOutEvent buffers ~80ms ahead — subtract this so CurrentTime
    // tracks actual audio output rather than the buffer-fill time.
    private const double AudioLatencySeconds = 0.080;

    public bool IsPlaying => _isPlaying;
    public bool IsPaused => _isPaused;
    /// <summary>Duration of the song in game-time seconds (original length / speed multiplier).</summary>
    public double Duration => (_reader?.TotalTime.TotalSeconds ?? 0) / Math.Max(0.001, _speedMultiplier);
    public float Volume
    {
        get => _volumeProvider?.Volume ?? 1f;
        set { if (_volumeProvider != null) _volumeProvider.Volume = Math.Clamp(value, 0f, 1f); }
    }

    /// <summary>Precise current playback position in game-time seconds (audio-time × speed multiplier).</summary>
    public double CurrentTime
    {
        get
        {
            if (!_isPlaying) return _pausedPosition;
            double elapsed = _stopwatch.Elapsed.TotalSeconds - AudioLatencySeconds;
            return _playStartPosition + Math.Max(0, elapsed * _speedMultiplier);
        }
    }

    /// <summary>Load an audio file for playback at an optional speed multiplier (1.0 = normal).</summary>
    public void Load(string filePath, double speed = 1.0)
    {
        Dispose();
        _speedMultiplier = speed < 0.05 ? 1.0 : speed;
        _reader = new AudioFileReader(filePath);
        _volumeProvider = new VolumeSampleProvider(_reader) { Volume = 0.7f };
        _waveOut = new WaveOutEvent { DesiredLatency = 80 };

        ISampleProvider provider = Math.Abs(_speedMultiplier - 1.0) > 0.01
            ? new SpeedShifterSampleProvider(_volumeProvider, (float)_speedMultiplier)
            : (ISampleProvider)_volumeProvider;

        _waveOut.Init(provider);
        _waveOut.PlaybackStopped += OnPlaybackStopped;
        _pausedPosition = 0;
        _isPlaying = false;
        _isPaused = false;
    }

    /// <summary>Get the raw sample data (mono-mixed) for analysis.</summary>
    public float[] GetMonoSamples()
    {
        if (_reader == null) return Array.Empty<float>();

        var originalPos = _reader.Position;
        _reader.Position = 0;

        var channels = _reader.WaveFormat.Channels;
        var totalSamples = (int)(_reader.Length / (_reader.WaveFormat.BitsPerSample / 8));
        var buffer = new float[totalSamples];
        int read = _reader.Read(buffer, 0, totalSamples);

        _reader.Position = originalPos;

        // Mix to mono
        if (channels == 1) return buffer[..read];

        var monoLength = read / channels;
        var mono = new float[monoLength];
        for (int i = 0; i < monoLength; i++)
        {
            float sum = 0;
            for (int ch = 0; ch < channels; ch++)
                sum += buffer[i * channels + ch];
            mono[i] = sum / channels;
        }
        return mono;
    }

    public int SampleRate => _reader?.WaveFormat.SampleRate ?? 44100;

    public void Play()
    {
        if (_waveOut == null || _reader == null) return;
        if (_isPaused)
        {
            _playStartPosition = _pausedPosition;
            _isPaused = false;
        }
        else
        {
            _reader.Position = 0;
            _playStartPosition = 0;
        }

        _waveOut.Play();
        _stopwatch.Restart();
        _isPlaying = true;
    }

    public void Pause()
    {
        if (!_isPlaying) return;
        _waveOut?.Pause();
        _pausedPosition = CurrentTime;
        _stopwatch.Stop();
        _isPlaying = false;
        _isPaused = true;
    }

    public void Resume()
    {
        if (!_isPaused) return;
        _playStartPosition = _pausedPosition;
        _waveOut?.Play();
        _stopwatch.Restart();
        _isPlaying = true;
        _isPaused = false;
    }

    public void Stop()
    {
        _waveOut?.Stop();
        _stopwatch.Stop();
        _isPlaying = false;
        _isPaused = false;
        _pausedPosition = 0;
        if (_reader != null) _reader.Position = 0;
    }

    public void Seek(double seconds)
    {
        if (_reader == null) return;
        var pos = (long)(seconds * _reader.WaveFormat.AverageBytesPerSecond);
        pos = Math.Clamp(pos, 0, _reader.Length);
        // Align to block boundary
        pos -= pos % _reader.WaveFormat.BlockAlign;
        _reader.Position = pos;
        _playStartPosition = seconds;
        _pausedPosition = seconds;
        if (_isPlaying) _stopwatch.Restart();
    }

    private void OnPlaybackStopped(object? sender, StoppedEventArgs e)
    {
        _stopwatch.Stop();
        _isPlaying = false;
        _isPaused = false;
    }

    public void Dispose()
    {
        _waveOut?.Stop();
        _waveOut?.Dispose();
        _reader?.Dispose();
        _waveOut = null;
        _reader = null;
        _volumeProvider = null;
        _isPlaying = false;
        _isPaused = false;
        GC.SuppressFinalize(this);
    }
}
