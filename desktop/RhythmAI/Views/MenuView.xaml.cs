using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using Microsoft.Win32;
using RhythmAI.Audio;
using RhythmAI.Models;

namespace RhythmAI.Views;

public partial class MenuView : UserControl
{
    // Difficulty → scroll-speed multiplier
    private static readonly Dictionary<Difficulty, double> DifficultySpeedMult = new()
    {
        [Difficulty.Easy]    = 0.85,
        [Difficulty.Medium]  = 0.95,
        [Difficulty.Hard]    = 1.60,
        [Difficulty.Extreme] = 1.55,
        [Difficulty.Deadly]  = 1.75,
    };

    private Difficulty _selectedDifficulty = Difficulty.Medium;
    private double _speedMultiplier = 1.0;
    private bool _autoPlay;
    private string _currentSort = "Alpha"; // "Alpha" | "Recent" | "Duration"
    private GeneratedBeatmap? _currentBeatmap;
    private AudioPlayer? _demoPlayer;
    private bool _isGenerating;
    private Song? _lastGeneratedSong;
    private Difficulty _lastGeneratedDifficulty;
    private string _currentTab = "BuiltIn";

    public MenuView()
    {
        InitializeComponent();
        Loaded += OnLoaded;
        Unloaded += OnUnloaded;
    }

    // ── Lifecycle ────────────────────────────────────────────────────────

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Focus();

        // Restore last difficulty
        _selectedDifficulty = App.Settings.Settings.LastDifficulty;
        SetDifficultyRadio(_selectedDifficulty);

        // Set account display
        UpdateAccountDisplay();

        // Load songs
        await App.SongLibrary.ScanAsync();
        FilterSongList();
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        StopDemo();
    }

    private void UpdateAccountDisplay()
    {
        try
        {
            var user = App.Auth?.CurrentUser;
            if (user != null)
            {
                string name = user.DisplayName ?? user.Email ?? "Player";
                AccountLetter.Text = name.Length > 0 ? name[..1].ToUpper() : "?";
                AccountName.Text = name;
                AccountEmail.Text = user.Email ?? "";
            }
            else
            {
                AccountLetter.Text = "?";
                AccountName.Text = "Not signed in";
                AccountEmail.Text = "";
            }
        }
        catch
        {
            AccountLetter.Text = "?";
            AccountName.Text = "Player";
            AccountEmail.Text = "";
        }
    }

    // ── Sort ──────────────────────────────────────────────────

    private void Sort_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tag)
        {
            _currentSort = tag;
            FilterSongList();
        }
    }

    // ── Tab Switching ────────────────────────────────────────────────────

    private void Tab_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tag)
        {
            _currentTab = tag;

            if (tag == "Multiplayer")
            {
                App.Navigation.NavigateTo(new MultiplayerLobbyView());
                return;
            }

            FilterSongList();
        }
    }

    private void FilterSongList()
    {
        var songs = App.SongLibrary.Songs;

        // Songs to permanently hide from built-in list
        var excludedBuiltIn = new[] { "epstein", "hail the omega tree", "picasso mix", "tel aviv" };

        var filtered = _currentTab switch
        {
            "BuiltIn"  => songs.Where(s => s.IsBuiltIn && !excludedBuiltIn.Any(ex => s.DisplayName.Contains(ex, StringComparison.OrdinalIgnoreCase))).ToList(),
            "Personal" => songs.Where(s => !s.IsBuiltIn).ToList(),
            "YouTube"  => new List<Song>(),
            _          => songs.ToList(),
        };

        // Apply sort
        filtered = _currentSort switch
        {
            "Recent"   => filtered.OrderByDescending(s =>
                              App.Settings.Settings.LastPlayed.TryGetValue(s.Id, out var dt) ? dt : DateTime.MinValue
                          ).ToList(),
            "Duration" => filtered.OrderBy(s => s.Duration).ToList(),
            _          => filtered.OrderBy(s => s.DisplayName, StringComparer.OrdinalIgnoreCase).ToList(),
        };

        SongList.ItemsSource = filtered;
        SongCountRun.Text = $" ({filtered.Count})";
    }

    // ── Song Selection ───────────────────────────────────────────────────

    private async void SongList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        _currentBeatmap = null;
        PlayBtn.IsEnabled = false;
        StopDemo();

        if (SongList.SelectedItem is Song song)
        {
            PreviewSongName.Text = song.DisplayName;
            PopupSongName.Text = song.DisplayName;
            StatusText.Text = "Generating beatmap...";
            RightPanel.Visibility = System.Windows.Visibility.Visible;
            await GenerateBeatmap(song);
        }
        else
        {
            PreviewSongName.Text = "No song selected";
            StatusText.Text = "Select a song to begin";
            RightPanel.Visibility = System.Windows.Visibility.Collapsed;
        }
    }

    private void ClosePopup_Click(object sender, RoutedEventArgs e)
    {
        SongList.SelectedItem = null;
        RightPanel.Visibility = System.Windows.Visibility.Collapsed;
    }

    private void PopupBackdrop_Click(object sender, MouseButtonEventArgs e)
    {
        ClosePopup_Click(sender, e);
    }

    // ── Difficulty ───────────────────────────────────────────────────────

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

            if (SongList.SelectedItem is Song song)
            {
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

    // ── Mods ─────────────────────────────────────────────────────────────

    private void AutoMod_Click(object sender, RoutedEventArgs e)
    {
        _autoPlay = AutoModToggle.IsChecked == true;
    }

    private void SpeedUp_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (SpeedUpLabel == null) return;
        double val = Math.Round(SpeedUpSlider.Value, 1);
        SpeedUpLabel.Text = $"{val}x";

        // If speed up is > 1, the effective multiplier is the speed-up value
        // Reset slow-down to max when speeding up
        if (val > 1.0 && SlowDownSlider != null)
        {
            SlowDownSlider.Value = 0.99;
        }

        RecalcSpeedMultiplier();
    }

    private void SlowDown_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (SlowDownLabel == null) return;
        double val = Math.Round(SlowDownSlider.Value, 2);
        SlowDownLabel.Text = $"{val:F2}x";

        // If slowing down, reset speed-up to 1
        if (val < 0.99 && SpeedUpSlider != null)
        {
            SpeedUpSlider.Value = 1.0;
        }

        RecalcSpeedMultiplier();
    }

    private void RecalcSpeedMultiplier()
    {
        double up = SpeedUpSlider?.Value ?? 1.0;
        double down = SlowDownSlider?.Value ?? 1.0;

        if (up > 1.01)
            _speedMultiplier = up;
        else if (down < 0.98)
            _speedMultiplier = down;
        else
            _speedMultiplier = 1.0;
    }

    // ── Import Songs ─────────────────────────────────────────────────────

    private async void Import_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Title = "Import Songs",
            Filter = "Audio Files|*.mp3;*.wav;*.ogg;*.flac;*.m4a;*.aac;*.wma|All Files|*.*",
            Multiselect = true,
        };
        if (dlg.ShowDialog() != true) return;

        int count = await App.SongLibrary.ImportAsync(dlg.FileNames);
        FilterSongList();
    }

    // ── Personal Song Actions (right-click) ──────────────────────────────

    private async void RenameSong_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song || song.IsBuiltIn) return;

        string? newName = ShowInputDialog("Rename Song", song.DisplayName);
        if (newName == null || newName.Trim() == song.DisplayName) return;

        bool ok = await App.SongLibrary.RenameAsync(song, newName.Trim());
        if (!ok)
        {
            MessageBox.Show("Could not rename song. A file with that name may already exist.",
                "Rename Failed", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        FilterSongList();
    }

    private async void DeleteSong_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song || song.IsBuiltIn) return;

        var result = MessageBox.Show(
            $"Delete \"{song.DisplayName}\"?\nThis will permanently remove the file from your library.",
            "Delete Song", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (result != MessageBoxResult.Yes) return;

        await App.SongLibrary.DeleteAsync(song);
        FilterSongList();
    }

    /// <summary>Minimal WPF input dialog — returns null if cancelled.</summary>
    private string? ShowInputDialog(string title, string defaultValue)
    {
        var dialog = new System.Windows.Window
        {
            Title = title,
            Width = 360,
            Height = 140,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Owner = Application.Current.MainWindow,
            ResizeMode = ResizeMode.NoResize,
            Background = new System.Windows.Media.SolidColorBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#111827")),
        };

        var tb = new TextBox
        {
            Text = defaultValue,
            Margin = new Thickness(14, 14, 14, 10),
            FontSize = 14,
            Padding = new Thickness(8, 6, 8, 6),
            Foreground = System.Windows.Media.Brushes.White,
            Background = new System.Windows.Media.SolidColorBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#1f2937")),
            BorderBrush = new System.Windows.Media.SolidColorBrush(
                (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString("#374151")),
            CaretBrush = System.Windows.Media.Brushes.White,
            SelectionStart = 0,
            SelectionLength = defaultValue.Length,
        };

        var ok = new Button { Content = "OK", Width = 80, Margin = new Thickness(0, 0, 8, 0), IsDefault = true };
        var cancel = new Button { Content = "Cancel", Width = 80, IsCancel = true };

        string? result = null;
        ok.Click += (_, _) => { result = tb.Text; dialog.DialogResult = true; };

        var btnRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(14, 0, 14, 14),
        };
        btnRow.Children.Add(ok);
        btnRow.Children.Add(cancel);

        var panel = new StackPanel();
        panel.Children.Add(tb);
        panel.Children.Add(btnRow);
        dialog.Content = panel;

        dialog.ShowDialog();
        return result;
    }

    // ── Account ──────────────────────────────────────────────────────────

    private void Account_Click(object sender, RoutedEventArgs e)
    {        // If not signed in, go to login screen
        if (App.Auth?.CurrentUser == null)
        {
            App.Navigation.NavigateTo(new LoginView());
            return;
        }        AccountPopup.IsOpen = !AccountPopup.IsOpen;
    }

    private async void SignOut_Click(object sender, RoutedEventArgs e)
    {
        AccountPopup.IsOpen = false;
        try
        {
            App.Auth?.SignOut();
            UpdateAccountDisplay();
        }
        catch { }
    }

    // ── Demo Preview ─────────────────────────────────────────────────────

    private void Demo_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song) return;

        if (_demoPlayer != null)
        {
            StopDemo();
            return;
        }

        try
        {
            _demoPlayer = new AudioPlayer();
            _demoPlayer.Volume = (float)App.Settings.Settings.MusicVolume;
            _demoPlayer.Load(song.FilePath);

            double startAt = _demoPlayer.Duration * 0.3;
            _demoPlayer.Play();
            _demoPlayer.Seek(startAt);

            StatusText.Text = "Playing preview...";

            var timer = new System.Windows.Threading.DispatcherTimer
            {
                Interval = TimeSpan.FromSeconds(10)
            };
            timer.Tick += (_, _) =>
            {
                timer.Stop();
                StopDemo();
            };
            timer.Start();
        }
        catch
        {
            StopDemo();
        }
    }

    private void StopDemo_Click(object sender, RoutedEventArgs e)
    {
        StopDemo();
    }

    private void StopDemo()
    {
        _demoPlayer?.Stop();
        _demoPlayer?.Dispose();
        _demoPlayer = null;
        if (StatusText != null)
            StatusText.Text = _currentBeatmap != null ? "Ready to play" : "Select a song to begin";
    }

    // ── Generate Beatmap ─────────────────────────────────────────────────

    private async Task GenerateBeatmap(Song song)
    {
        if (_isGenerating) return;

        if (_currentBeatmap != null && _lastGeneratedSong?.Id == song.Id &&
            _lastGeneratedDifficulty == _selectedDifficulty)
        {
            PlayBtn.IsEnabled = true;
            StatusText.Text = "Ready to play";
            return;
        }

        _isGenerating = true;
        PlayBtn.IsEnabled = false;
        UpdatePlayBtnText("GENERATING...");
        StatusText.Text = "Analyzing audio...";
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
                        UpdatePlayBtnText($"GENERATING... {progress}%");
                    }));
            });

            if (beatmap != null && beatmap.Notes.Count > 0)
            {
                _currentBeatmap = beatmap;
                _lastGeneratedSong = song;
                _lastGeneratedDifficulty = _selectedDifficulty;
                PlayBtn.IsEnabled = true;
                UpdatePlayBtnText("\u25b6  START GAME");
                StatusText.Text = $"Ready \u2014 {beatmap.Notes.Count} notes";
            }
            else
            {
                UpdatePlayBtnText("NO BEATS DETECTED");
                StatusText.Text = "Could not detect beats in this song";
            }
        }
        catch
        {
            UpdatePlayBtnText("ERROR");
            StatusText.Text = "Error generating beatmap";
        }
        finally
        {
            _isGenerating = false;
        }
    }

    private void UpdatePlayBtnText(string text)
    {
        // The play button content is inside a ControlTemplate with PlayBtnText TextBlock
        var tb = FindPlayBtnText();
        if (tb != null) tb.Text = text;
    }

    private System.Windows.Controls.TextBlock? FindPlayBtnText()
    {
        try
        {
            var template = PlayBtn.Template;
            return template?.FindName("PlayBtnText", PlayBtn) as System.Windows.Controls.TextBlock;
        }
        catch { return null; }
    }

    // ── Play — launch game ───────────────────────────────────────────────

    private void Play_Click(object sender, RoutedEventArgs e)
    {
        if (SongList.SelectedItem is not Song song) return;
        if (_currentBeatmap == null) return;

        double effectiveSpeed = DifficultySpeedMult.GetValueOrDefault(_selectedDifficulty, 1.0) * _speedMultiplier;

        App.Settings.Settings.SpeedMultiplier = _speedMultiplier;
        // Record last played time
        App.Settings.Settings.LastPlayed[song.Id] = DateTime.UtcNow;
        App.Settings.Save();

        StopDemo();
        App.Navigation.NavigateTo(new GameView(song, _currentBeatmap, _selectedDifficulty, effectiveSpeed, _autoPlay, _speedMultiplier));
    }

    // ── Navigation ───────────────────────────────────────────────────────

    private void Settings_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new SettingsView());

    private void Shop_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new ShopView());

    private void Menu_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            Application.Current.Shutdown();
            e.Handled = true;
        }
    }
}
