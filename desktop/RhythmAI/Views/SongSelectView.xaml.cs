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
        [Difficulty.Hard]    = 0.96,
        [Difficulty.Extreme] = 1.08,
        [Difficulty.Deadly]  = 1.15,
    };

    private Difficulty _selectedDifficulty = Difficulty.Medium;
    private double _speedMultiplier = 1.0;
    private GeneratedBeatmap? _currentBeatmap;
    private AudioPlayer? _demoPlayer;
    private bool _isGenerating;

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

    // ── Song selection ───────────────────────────────────────────────────
    private void SongList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        _currentBeatmap = null;
        PlayBtn.IsEnabled = false;
        StopDemo();

        if (SongList.SelectedItem is Song song)
            StatusText.Text = $"Selected: {song.DisplayName}";
    }

    // ── Difficulty ───────────────────────────────────────────────────────
    private void Diff_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tagStr &&
            Enum.TryParse<Difficulty>(tagStr, out var diff))
        {
            _selectedDifficulty = diff;
            _currentBeatmap = null;
            PlayBtn.IsEnabled = false;
            App.Settings.Settings.LastDifficulty = diff;
            App.Settings.Save();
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

    // ── Play / Generate beatmap ──────────────────────────────────────────
    private async void Play_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song) return;

        if (_currentBeatmap != null)
        {
            LaunchGame(song, _currentBeatmap);
            return;
        }

        await GenerateAndPlay(song);
    }

    private async Task GenerateAndPlay(Song song)
    {
        if (_isGenerating) return;
        _isGenerating = true;
        PlayBtn.IsEnabled = false;
        GenProgress.Visibility = Visibility.Visible;
        GenProgress.Value = 0;
        StatusText.Text = "Generating beatmap...";
        StopDemo();

        try
        {
            var audioPlayer = new AudioPlayer();
            audioPlayer.Load(song.FilePath);
            var monoSamples = audioPlayer.GetMonoSamples();
            int sampleRate = 44100;

            var generator = new BeatmapGenerator();
            GeneratedBeatmap? beatmap = null;

            await Task.Run(() =>
            {
                beatmap = generator.Generate(monoSamples, sampleRate, _selectedDifficulty,
                    progress => Dispatcher.Invoke(() =>
                    {
                        GenProgress.Value = progress;
                        StatusText.Text = $"Generating beatmap... {progress}%";
                    }));
            });

            if (beatmap != null)
            {
                _currentBeatmap = beatmap;
                StatusText.Text = $"Ready — {beatmap.Notes.Count} notes, {beatmap.Bpm:F0} BPM";
                PlayBtn.IsEnabled = true;
                LaunchGame(song, beatmap);
            }
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Error: {ex.Message}";
        }
        finally
        {
            _isGenerating = false;
            GenProgress.Visibility = Visibility.Collapsed;
        }
    }

    private void LaunchGame(Song song, GeneratedBeatmap beatmap)
    {
        double effectiveSpeed = DifficultySpeedMult.GetValueOrDefault(_selectedDifficulty, 1.0) * _speedMultiplier;

        App.Settings.Settings.SpeedMultiplier = _speedMultiplier;
        App.Settings.Save();

        App.Navigation.NavigateTo(new GameView(song, beatmap, _selectedDifficulty, effectiveSpeed));
    }

    // ── Back ─────────────────────────────────────────────────────────────
    private void Back_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
