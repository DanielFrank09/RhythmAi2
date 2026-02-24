using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using RhythmAI.Audio;
using RhythmAI.Models;

namespace RhythmAI.Views;

public partial class SongSelectView : UserControl
{
    // Difficulty → scroll-speed multiplier from spec
    private static readonly Dictionary<Difficulty, double> DifficultySpeedMult = new()
    {
        [Difficulty.Easy]    = 0.85,
        [Difficulty.Medium]  = 0.95,
        [Difficulty.Hard]    = 1.35,
        [Difficulty.Extreme] = 1.55,
        [Difficulty.Deadly]  = 1.75,
    };

    private Difficulty _selectedDifficulty = Difficulty.Medium;
    private double _speedMultiplier = 1.0;
    private GeneratedBeatmap? _currentBeatmap;
    private AudioPlayer? _demoPlayer;
    private bool _isGenerating;
    private Song? _lastGeneratedSong;
    private Difficulty _lastGeneratedDifficulty;

    public SongSelectView()
    {
        InitializeComponent();
        Loaded += OnLoaded;
        Unloaded += OnUnloaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        // Restore last difficulty
        _selectedDifficulty = App.Settings.Settings.LastDifficulty;
        SetDifficultyRadio(_selectedDifficulty);
        SpeedSlider.Value = App.Settings.Settings.SpeedMultiplier;

        await App.SongLibrary.ScanAsync();
        SongList.ItemsSource = App.SongLibrary.Songs;

        if (App.SongLibrary.Songs.Count == 0)
            StatusText.Text = "No songs found — click Import Songs to add audio files.";
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        StopDemo();
    }

    // ── Song selection — auto-generate beatmap ──────────────────────────
    private async void SongList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        _currentBeatmap = null;
        PlayBtn.IsEnabled = false;
        StopDemo();

        if (SongList.SelectedItem is Song song)
        {
            StatusText.Text = $"Selected: {song.DisplayName} — generating beatmap...";
            await GenerateBeatmap(song);
        }
    }

    // ── Difficulty — re-generate if song selected ────────────────────────
    private async void Diff_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tagStr &&
            Enum.TryParse<Difficulty>(tagStr, out var diff))
        {
            _selectedDifficulty = diff;
            _currentBeatmap = null;
            PlayBtn.IsEnabled = false;
            App.Settings.Settings.LastDifficulty = diff;
            App.Settings.Save();

            // Re-generate for current song
            if (SongList.SelectedItem is Song song)
            {
                StatusText.Text = $"Regenerating for {diff}...";
                await GenerateBeatmap(song);
            }
        }
    }

    private void SetDifficultyRadio(Difficulty d)
    {
        DiffEasy.IsChecked    = d == Difficulty.Easy;
        DiffMedium.IsChecked  = d == Difficulty.Medium;
        DiffHard.IsChecked    = d == Difficulty.Hard;
        DiffExtreme.IsChecked = d == Difficulty.Extreme;
        DiffDeadly.IsChecked  = d == Difficulty.Deadly;
    }

    // ── Speed slider ─────────────────────────────────────────────────────
    private void Speed_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        _speedMultiplier = Math.Round(SpeedSlider.Value, 2);
        if (SpeedLabel != null) SpeedLabel.Text = $"{_speedMultiplier:F2}×";
    }

    // ── Import ───────────────────────────────────────────────────────────
    private async void Import_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Title = "Import Songs",
            Filter = "Audio Files|*.mp3;*.wav;*.ogg;*.flac;*.m4a;*.aac;*.wma|All Files|*.*",
            Multiselect = true,
        };
        if (dlg.ShowDialog() != true) return;

        StatusText.Text = "Importing...";
        int count = await App.SongLibrary.ImportAsync(dlg.FileNames);
        SongList.ItemsSource = null;
        SongList.ItemsSource = App.SongLibrary.Songs;
        StatusText.Text = $"Imported {count} song(s).";
    }

    // ── Demo preview ─────────────────────────────────────────────────────
    private void Demo_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song) return;

        if (_demoPlayer != null)
        {
            StopDemo();
            DemoBtn.Content = "▶ Demo";
            return;
        }

        try
        {
            _demoPlayer = new AudioPlayer();
            _demoPlayer.Volume = (float)App.Settings.Settings.MusicVolume;
            _demoPlayer.Load(song.FilePath);

            // Start at 30% of the song for a representative preview
            double startAt = _demoPlayer.Duration * 0.3;
            _demoPlayer.Play();
            _demoPlayer.Seek(startAt);

            DemoBtn.Content = "⏹ Stop";

            // Auto-stop after 10 seconds
            var timer = new System.Windows.Threading.DispatcherTimer
            {
                Interval = TimeSpan.FromSeconds(10)
            };
            timer.Tick += (_, _) =>
            {
                timer.Stop();
                StopDemo();
                DemoBtn.Content = "▶ Demo";
            };
            timer.Start();
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Demo error: {ex.Message}";
            StopDemo();
        }
    }

    private void StopDemo()
    {
        _demoPlayer?.Stop();
        _demoPlayer?.Dispose();
        _demoPlayer = null;
    }

    // ── Generate beatmap (called on song select or difficulty change) ────
    private async Task GenerateBeatmap(Song song)
    {
        if (_isGenerating) return;

        // Skip if already generated for same song+difficulty
        if (_currentBeatmap != null && _lastGeneratedSong?.Id == song.Id && _lastGeneratedDifficulty == _selectedDifficulty)
        {
            PlayBtn.IsEnabled = true;
            return;
        }

        _isGenerating = true;
        PlayBtn.IsEnabled = false;
        GenProgress.Visibility = Visibility.Visible;
        GenProgress.Value = 0;
        StopDemo();

        try
        {
            var audioPlayer = new AudioPlayer();
            audioPlayer.Load(song.FilePath);
            var monoSamples = audioPlayer.GetMonoSamples();
            int sampleRate = audioPlayer.SampleRate;
            audioPlayer.Dispose();

            var generator = new BeatmapGenerator();
            GeneratedBeatmap? beatmap = null;

            await Task.Run(() =>
            {
                beatmap = generator.Generate(monoSamples, sampleRate, _selectedDifficulty,
                    progress => Dispatcher.Invoke(() =>
                    {
                        GenProgress.Value = progress;
                        StatusText.Text = $"Analyzing audio... {progress}%";
                    }));
            });

            if (beatmap != null && beatmap.Notes.Count > 0)
            {
                _currentBeatmap = beatmap;
                _lastGeneratedSong = song;
                _lastGeneratedDifficulty = _selectedDifficulty;
                StatusText.Text = $"Ready! {beatmap.Notes.Count} notes • {beatmap.Bpm:F0} BPM — Click Start Game";
                PlayBtn.IsEnabled = true;
            }
            else
            {
                StatusText.Text = "No beats detected in this file. Try a different song or difficulty.";
            }
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Error analyzing audio: {ex.Message}";
        }
        finally
        {
            _isGenerating = false;
            GenProgress.Visibility = Visibility.Collapsed;
        }
    }

    // ── Play — launch game with existing beatmap ─────────────────────────
    private void Play_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song) return;
        if (_currentBeatmap == null) return;

        LaunchGame(song, _currentBeatmap);
    }

    private void LaunchGame(Song song, GeneratedBeatmap beatmap)
    {
        double effectiveSpeed = DifficultySpeedMult.GetValueOrDefault(_selectedDifficulty, 1.0) * _speedMultiplier;

        App.Settings.Settings.SpeedMultiplier = _speedMultiplier;
        App.Settings.Save();

        StopDemo();
        App.Navigation.NavigateTo(new GameView(song, beatmap, _selectedDifficulty, effectiveSpeed));
    }

    // ── Back ─────────────────────────────────────────────────────────────
    private void Back_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
