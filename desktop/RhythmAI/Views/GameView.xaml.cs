using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using RhythmAI.Audio;
using RhythmAI.Engine;
using RhythmAI.Models;
using SkiaSharp;
using SkiaSharp.Views.Desktop;
using SkiaSharp.Views.WPF;

namespace RhythmAI.Views;

public partial class GameView : UserControl
{
    private readonly Song _song;
    private readonly GeneratedBeatmap _beatmap;
    private readonly Difficulty _difficulty;
    private readonly double _effectiveSpeed;

    private GameEngine _engine = new();
    private GameRenderer _renderer = new();
    private AudioPlayer _audioPlayer = new();
    private bool _disposed;

    public GameView(Song song, GeneratedBeatmap beatmap, Difficulty difficulty, double effectiveSpeed)
    {
        _song = song;
        _beatmap = beatmap;
        _difficulty = difficulty;
        _effectiveSpeed = effectiveSpeed;
        InitializeComponent();
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        Focus();

        // Configure engine from settings
        var settings = App.Settings.Settings;
        _engine.KeyBindings = settings.KeyBindings;
        _engine.ScrollSpeed = settings.ScrollSpeed;
        _engine.SpeedMultiplier = _effectiveSpeed;
        _engine.MissHealthDip = settings.MissHealthDip;

        // Health bar color
        try
        {
            var c = (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(settings.HealthBarColor);
            _renderer.HealthBarColor = new SKColor(c.R, c.G, c.B);
        }
        catch { }

        // Load audio
        _audioPlayer.Volume = (float)settings.MusicVolume;
        _audioPlayer.Load(_song.FilePath);

        // Load beatmap into engine
        _engine.LoadBeatmap(_beatmap, _audioPlayer);

        // Wire game end
        _engine.GameEnded += OnGameEnded;

        // Start game
        _engine.Start();

        // Attach render loop
        CompositionTarget.Rendering += OnRenderFrame;
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        Cleanup();
    }

    private void Cleanup()
    {
        if (_disposed) return;
        _disposed = true;
        CompositionTarget.Rendering -= OnRenderFrame;
        _engine.Stop();
        _audioPlayer.Stop();
        _audioPlayer.Dispose();
        _renderer.Dispose();
    }

    // ── Render Loop ──────────────────────────────────────────────────────
    private void OnRenderFrame(object? sender, EventArgs e)
    {
        if (_disposed) return;

        float w = (float)GameCanvas.ActualWidth;
        float h = (float)GameCanvas.ActualHeight;
        if (w <= 0 || h <= 0) return;

        _engine.Update(w, h);
        GameCanvas.InvalidateVisual();
    }

    private void GameCanvas_PaintSurface(object sender, SKPaintSurfaceEventArgs e)
    {
        var canvas = e.Surface.Canvas;
        float w = e.Info.Width;
        float h = e.Info.Height;
        _renderer.Render(canvas, w, h, _engine);
    }

    // ── Keyboard Input ───────────────────────────────────────────────────
    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (_disposed) return;

        string key = e.Key == Key.OemTilde ? "`" : e.Key.ToString();

        // Backtick instant retry
        if (key == "`" && App.Settings.Settings.BacktickRetryEnabled)
        {
            RestartGame();
            e.Handled = true;
            return;
        }

        // Space to pause/unpause
        if (e.Key == Key.Space)
        {
            _engine.TogglePause();
            e.Handled = true;
            return;
        }

        int lane = _engine.KeyToLane(key);
        if (lane >= 0)
        {
            _engine.OnKeyPress(lane);
            e.Handled = true;
        }
    }

    private void OnKeyUp(object sender, KeyEventArgs e)
    {
        if (_disposed) return;
        string key = e.Key.ToString();
        int lane = _engine.KeyToLane(key);
        if (lane >= 0)
        {
            _engine.OnKeyRelease(lane);
            e.Handled = true;
        }
    }

    // ── Escape handling (called from MainWindow) ─────────────────────────
    public void HandleEscape()
    {
        if (_engine.State == GameState.Playing)
        {
            _engine.Pause();
        }
        else if (_engine.State == GameState.Paused)
        {
            // Exit to song select
            Cleanup();
            App.Navigation.NavigateTo(new SongSelectView());
        }
    }

    // ── Restart ──────────────────────────────────────────────────────────
    private void RestartGame()
    {
        _audioPlayer.Stop();
        _engine.LoadBeatmap(_beatmap, _audioPlayer);
        _engine.Start();
    }

    // ── Game End ─────────────────────────────────────────────────────────
    private void OnGameEnded(GameResult result)
    {
        Dispatcher.Invoke(() =>
        {
            result.SongId = _song.Id;
            result.SongName = _song.DisplayName;
            result.Difficulty = _difficulty;

            // Award coins
            if (result.CoinsEarned > 0)
            {
                App.Cosmetics.Coins += result.CoinsEarned;
                App.SaveCosmetics();
            }

            Cleanup();
            App.Navigation.NavigateTo(new ResultsView(result, _song, _beatmap, _difficulty, _effectiveSpeed));
        });
    }
}
