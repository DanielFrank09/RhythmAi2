using NAudio.Wave;
using NAudio.Wave.SampleProviders;

namespace RhythmAI.Audio;

/// <summary>
/// Audio playback engine using NAudio.
/// Provides precise timing for the game loop (like Web Audio's currentTime).
/// </summary>
public class AudioPlayer : IDisposable
{
    private WaveOutEvent? _waveOut;
    private AudioFileReader? _reader;
    private VolumeSampleProvider? _volumeProvider;

    private bool _isPlaying;
    private bool _isPaused;
    private double _pausedPosition;

    // High-res timing
    private readonly System.Diagnostics.Stopwatch _stopwatch = new();
    private double _playStartPosition; // seconds into song when play() was called

    public bool IsPlaying => _isPlaying;
    public bool IsPaused => _isPaused;
    public double Duration => _reader?.TotalTime.TotalSeconds ?? 0;
    public float Volume
    {
        get => _volumeProvider?.Volume ?? 1f;
        set { if (_volumeProvider != null) _volumeProvider.Volume = Math.Clamp(value, 0f, 1f); }
    }

    /// <summary>Precise current playback position in seconds.</summary>
    public double CurrentTime
    {
        get
        {
            if (!_isPlaying) return _pausedPosition;
            return _playStartPosition + _stopwatch.Elapsed.TotalSeconds;
        }
    }

    /// <summary>Load an audio file for playback.</summary>
    public void Load(string filePath)
    {
        Dispose();
        _reader = new AudioFileReader(filePath);
        _volumeProvider = new VolumeSampleProvider(_reader) { Volume = 0.7f };
        _waveOut = new WaveOutEvent { DesiredLatency = 80 };
        _waveOut.Init(_volumeProvider);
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
