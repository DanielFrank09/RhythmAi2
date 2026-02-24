using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;

namespace RhythmAI.Views;

public partial class SettingsView : UserControl
{
    private readonly string[] _defaultKeys = { "D", "F", "J", "K" };
    private readonly Button[] _keyButtons = new Button[4];
    private int _recordingIndex = -1; // -1 = not recording

    public SettingsView()
    {
        InitializeComponent();
        Loaded += OnLoaded;
    }

    // ── Lifecycle ────────────────────────────────────────────────────────

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        _keyButtons[0] = KeyBtn0;
        _keyButtons[1] = KeyBtn1;
        _keyButtons[2] = KeyBtn2;
        _keyButtons[3] = KeyBtn3;

        var s = App.Settings.Settings;

        // FPS
        SetFpsRadio(s.TargetFps);

        // Keys
        for (int i = 0; i < 4; i++)
        {
            string key = s.KeyBindings.Length > i ? s.KeyBindings[i] : _defaultKeys[i];
            _keyButtons[i].Content = key;
        }

        // Audio
        MusicVolume.Value = s.MusicVolume;
        SfxVolume.Value = s.SfxVolume;
        MusicVolLabel.Text = $"{(int)(s.MusicVolume * 100)}%";
        SfxVolLabel.Text = $"{(int)(s.SfxVolume * 100)}%";

        // Toggles
        ToggleMissHealth.IsChecked = s.MissHealthDip;
        ToggleGhostKey.IsChecked = s.GhostKeyEnabled;
        ToggleBacktick.IsChecked = s.BacktickRetryEnabled;
        ToggleFullScreen.IsChecked = s.FullScreen;

        // Health bar colour
        SetHealthColorRadio(s.HealthBarColor);

        // Focus for key input
        Focus();
    }

    // ── FPS ──────────────────────────────────────────────────────────────

    private void SetFpsRadio(int fps)
    {
        Fps60.IsChecked = fps == 60;
        Fps100.IsChecked = fps == 100;
        Fps120.IsChecked = fps == 120;
        Fps144.IsChecked = fps == 144;
        FpsUnlimited.IsChecked = fps <= 0 || (fps != 60 && fps != 100 && fps != 120 && fps != 144);
    }

    private void Fps_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string tagStr && int.TryParse(tagStr, out int fps))
        {
            App.Settings.Settings.TargetFps = fps;
            SaveSettings();
        }
    }

    // ── Key Bindings ─────────────────────────────────────────────────────

    private void KeyBtn_Click(object sender, RoutedEventArgs e)
    {
        if (sender is Button btn && btn.Tag is string tagStr && int.TryParse(tagStr, out int idx))
        {
            // Enter recording mode
            _recordingIndex = idx;
            btn.Content = "Press key...";
            btn.FontSize = 11;
            Focus(); // Ensure we receive key events
        }
    }

    private void Settings_KeyDown(object sender, KeyEventArgs e)
    {
        if (_recordingIndex >= 0 && _recordingIndex < 4)
        {
            // Record the key
            string keyName = e.Key == Key.System ? e.SystemKey.ToString() : e.Key.ToString();
            keyName = keyName.ToUpper();

            _keyButtons[_recordingIndex].Content = keyName;
            _keyButtons[_recordingIndex].FontSize = 16;

            // Save
            var bindings = App.Settings.Settings.KeyBindings;
            if (bindings.Length < 4) bindings = new string[4];
            bindings[_recordingIndex] = keyName;
            App.Settings.Settings.KeyBindings = bindings;
            SaveSettings();

            _recordingIndex = -1;
            e.Handled = true;
            return;
        }

        // ESC to close
        if (e.Key == Key.Escape)
        {
            Close_Click(sender, e);
            e.Handled = true;
        }
    }

    private void ResetKeys_Click(object sender, RoutedEventArgs e)
    {
        App.Settings.Settings.KeyBindings = new[] { "D", "F", "J", "K" };
        for (int i = 0; i < 4; i++)
        {
            _keyButtons[i].Content = _defaultKeys[i];
            _keyButtons[i].FontSize = 16;
        }
        SaveSettings();
    }

    // ── Volume ───────────────────────────────────────────────────────────

    private void Volume_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (MusicVolLabel == null || SfxVolLabel == null) return;

        MusicVolLabel.Text = $"{(int)(MusicVolume.Value * 100)}%";
        SfxVolLabel.Text = $"{(int)(SfxVolume.Value * 100)}%";

        App.Settings.Settings.MusicVolume = MusicVolume.Value;
        App.Settings.Settings.SfxVolume = SfxVolume.Value;
        SaveSettings();
    }

    // ── Toggles ──────────────────────────────────────────────────────────

    private void Toggle_Click(object sender, RoutedEventArgs e)
    {
        App.Settings.Settings.MissHealthDip = ToggleMissHealth.IsChecked == true;
        App.Settings.Settings.GhostKeyEnabled = ToggleGhostKey.IsChecked == true;
        App.Settings.Settings.BacktickRetryEnabled = ToggleBacktick.IsChecked == true;
        SaveSettings();
    }

    private void FullScreen_Click(object sender, RoutedEventArgs e)
    {
        bool fullScreen = ToggleFullScreen.IsChecked == true;
        App.Settings.Settings.FullScreen = fullScreen;
        SaveSettings();
        ApplyFullScreen(fullScreen);
    }

    internal static void ApplyFullScreen(bool fullScreen)
    {
        var win = Application.Current.MainWindow;
        if (win == null) return;
        if (fullScreen)
        {
            // Manual size to full primary screen dimensions so the window
            // covers the taskbar completely (WindowState.Maximized respects
            // the work area and leaves the taskbar visible on some systems).
            win.WindowState = WindowState.Normal;
            win.WindowStyle = WindowStyle.None;
            win.ResizeMode  = ResizeMode.NoResize;
            win.Topmost     = true;
            win.Left        = 0;
            win.Top         = 0;
            win.Width       = SystemParameters.PrimaryScreenWidth;
            win.Height      = SystemParameters.PrimaryScreenHeight;
        }
        else
        {
            win.Topmost     = false;
            win.WindowStyle = WindowStyle.SingleBorderWindow;
            win.ResizeMode  = ResizeMode.CanResize;
            win.WindowState = WindowState.Normal;
            // Restore a reasonable windowed size, centred on screen
            win.Width  = 1280;
            win.Height = 800;
            win.Left   = (SystemParameters.PrimaryScreenWidth  - win.Width)  / 2;
            win.Top    = (SystemParameters.PrimaryScreenHeight - win.Height) / 2;
        }
    }

    // ── Health Bar Colour ────────────────────────────────────────────────

    private void SetHealthColorRadio(string hex)
    {
        HcGreen.IsChecked = hex == "#22c55e";
        HcRed.IsChecked = hex == "#ef4444";
        HcBlue.IsChecked = hex == "#3b82f6";
        HcYellow.IsChecked = hex == "#eab308";
        HcWhite.IsChecked = hex == "#f8fafc";

        // Default to green if none match
        if (!HcGreen.IsChecked!.Value && !HcRed.IsChecked!.Value &&
            !HcBlue.IsChecked!.Value && !HcYellow.IsChecked!.Value && !HcWhite.IsChecked!.Value)
            HcGreen.IsChecked = true;
    }

    private void HealthColor_Click(object sender, RoutedEventArgs e)
    {
        if (sender is RadioButton rb && rb.Tag is string hex)
        {
            App.Settings.Settings.HealthBarColor = hex;
            SaveSettings();
        }
    }

    // ── Close / Overlay ──────────────────────────────────────────────────

    private void Overlay_MouseDown(object sender, MouseButtonEventArgs e)
    {
        // Clicked outside the panel — close settings
        Close_Click(sender, e);
    }

    private void Panel_MouseDown(object sender, MouseButtonEventArgs e)
    {
        // Don't propagate clicks on the panel to the overlay
        e.Handled = true;
    }

    private void Close_Click(object sender, RoutedEventArgs e)
    {
        SaveSettings();
        App.Navigation.NavigateTo(new MenuView());
    }

    // ── Save ─────────────────────────────────────────────────────────────

    private void SaveSettings() => App.Settings.Save();
}
