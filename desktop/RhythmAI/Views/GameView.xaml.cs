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
    private readonly bool _autoPlay;
    private readonly double _audioSpeed;

    private GameEngine _engine = new();
    private GameRenderer _renderer = new();
    private AudioPlayer _audioPlayer = new();
    private bool _disposed;

    public GameView(Song song, GeneratedBeatmap beatmap, Difficulty difficulty, double effectiveSpeed, bool autoPlay = false, double audioSpeed = 1.0)
    {
        _song = song;
        _beatmap = beatmap;
        _difficulty = difficulty;
        _effectiveSpeed = effectiveSpeed;
        _autoPlay = autoPlay;
        _audioSpeed = audioSpeed;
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
        _engine.AutoPlay = _autoPlay;

        // Health bar color
        try
        {
            var c = (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(settings.HealthBarColor);
            _renderer.HealthBarColor = new SKColor(c.R, c.G, c.B);
        }
        catch { }

        // Load audio (with speed multiplier — applies both visual and audio speed)
        _audioPlayer.Volume = (float)settings.MusicVolume;
        _audioPlayer.Load(_song.FilePath, _audioSpeed);

        // Initialise volume sliders
        MusicVolumeSlider.Value = settings.MusicVolume;
        SfxVolumeSlider.Value = settings.SfxVolume;
        MusicVolLabel.Text = $"{(int)(settings.MusicVolume * 100)}%";
        SfxVolLabel.Text = $"{(int)(settings.SfxVolume * 100)}%";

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
            OnRestart(null, null);
            e.Handled = true;
            return;
        }

        // F11 — toggle fullscreen
        if (e.Key == Key.F11)
        {
            ToggleFullScreenWindow();
            e.Handled = true;
            return;
        }

        // Space or Escape to pause
        if (e.Key == Key.Space)
        {
            TogglePause();
            e.Handled = true;
            return;
        }

        if (e.Key == Key.Escape)
        {
            if (_engine.State == GameState.Paused)
                OnReturnToMenu(null, null);
            else
                TogglePause();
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
        if (_engine.State == GameState.Paused)
            OnReturnToMenu(null, null);
        else
            TogglePause();
    }

    // ── Pause helpers ────────────────────────────────────────────────────
    private void TogglePause()
    {
        _engine.TogglePause();
        PauseOverlay.Visibility = _engine.State == GameState.Paused
            ? Visibility.Visible : Visibility.Collapsed;
    }

    private void OnResume(object? sender, RoutedEventArgs? e)
    {
        if (_engine.State != GameState.Paused) return;
        _engine.Resume();
        PauseOverlay.Visibility = Visibility.Collapsed;
    }

    private void OnRestart(object? sender, RoutedEventArgs? e)
    {
        PauseOverlay.Visibility = Visibility.Collapsed;
        RestartGame();
    }

    private void OnReturnToMenu(object? sender, RoutedEventArgs? e)
    {
        Cleanup();
        App.Navigation.NavigateTo(new MenuView());
    }

    // ── Restart ──────────────────────────────────────────────────────────
    private void RestartGame()
    {
        if (_disposed) return;

        // Recreate AudioPlayer to avoid NAudio state corruption after Stop()
        _audioPlayer.Stop();
        _audioPlayer.Dispose();
        _audioPlayer = new AudioPlayer();
        _audioPlayer.Volume = (float)App.Settings.Settings.MusicVolume;
        _audioPlayer.Load(_song.FilePath, _audioSpeed);

        _engine.LoadBeatmap(_beatmap, _audioPlayer);
        _engine.Start();
    }

    // ── Volume Controls ─────────────────────────────────────────────────
    private void MusicVolume_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_disposed || _audioPlayer == null) return;
        double vol = MusicVolumeSlider.Value;
        _audioPlayer.Volume = (float)vol;
        if (MusicVolLabel != null) MusicVolLabel.Text = $"{(int)(vol * 100)}%";
    }

    private void SfxVolume_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_disposed) return;
        double vol = SfxVolumeSlider.Value;
        if (SfxVolLabel != null) SfxVolLabel.Text = $"{(int)(vol * 100)}%";
        // SFX volume is used by the engine's sound effects (if any)
    }

    // ── Fullscreen Toggle (F11) ──────────────────────────────────────────
    private static void ToggleFullScreenWindow()
    {
        var win = Application.Current.MainWindow;
        if (win == null) return;

        bool isFullscreen = win.WindowStyle == WindowStyle.None
                            && win.WindowState == WindowState.Maximized;
        if (!isFullscreen)
        {
            win.WindowState = WindowState.Normal;
            win.WindowStyle = WindowStyle.None;
            win.ResizeMode  = ResizeMode.NoResize;
            win.WindowState = WindowState.Maximized;
            App.Settings.Settings.FullScreen = true;
        }
        else
        {
            win.ResizeMode  = ResizeMode.CanResize;
            win.WindowStyle = WindowStyle.SingleBorderWindow;
            win.WindowState = WindowState.Normal;
            App.Settings.Settings.FullScreen = false;
        }
        App.Settings.Save();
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
