using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;

namespace RhythmAI.Views;

public partial class SettingsView : UserControl
{
    public SettingsView()
    {
        InitializeComponent();
        Loaded += OnLoaded;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        var s = App.Settings.Settings;

        // Keys
        Key1.Text = s.KeyBindings.Length > 0 ? s.KeyBindings[0] : "D";
        Key2.Text = s.KeyBindings.Length > 1 ? s.KeyBindings[1] : "F";
        Key3.Text = s.KeyBindings.Length > 2 ? s.KeyBindings[2] : "J";
        Key4.Text = s.KeyBindings.Length > 3 ? s.KeyBindings[3] : "K";

        // Audio
        MusicVolume.Value = s.MusicVolume;
        SfxVolume.Value = s.SfxVolume;
        MusicVolLabel.Text = $"{(int)(s.MusicVolume * 100)}%";
        SfxVolLabel.Text = $"{(int)(s.SfxVolume * 100)}%";

        // Gameplay
        TargetFps.Value = s.TargetFps;
        FpsLabel.Text = s.TargetFps.ToString();
        MissHealthDip.IsChecked = s.MissHealthDip;
        GhostKey.IsChecked = s.GhostKeyEnabled;
        BacktickRetry.IsChecked = s.BacktickRetryEnabled;

        // Health bar colour
        SetHealthColorRadio(s.HealthBarColor);
    }

    private void SetHealthColorRadio(string hex)
    {
        HcGreen.IsChecked  = hex == "#22c55e";
        HcBlue.IsChecked   = hex == "#3b82f6";
        HcPurple.IsChecked = hex == "#a855f7";
        HcRed.IsChecked    = hex == "#ef4444";
        HcWhite.IsChecked  = hex == "#f8fafc";
        // Default to green if none match
        if (!HcGreen.IsChecked!.Value && !HcBlue.IsChecked!.Value &&
            !HcPurple.IsChecked!.Value && !HcRed.IsChecked!.Value && !HcWhite.IsChecked!.Value)
            HcGreen.IsChecked = true;
    }

    private void HealthColor_Click(object sender, RoutedEventArgs e) { }

    private void Volume_Changed(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (MusicVolLabel != null) MusicVolLabel.Text = $"{(int)(MusicVolume.Value * 100)}%";
        if (SfxVolLabel != null) SfxVolLabel.Text = $"{(int)(SfxVolume.Value * 100)}%";
        if (FpsLabel != null) FpsLabel.Text = ((int)TargetFps.Value).ToString();
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var s = App.Settings.Settings;

        s.KeyBindings = new[]
        {
            Key1.Text.Trim().ToUpper(),
            Key2.Text.Trim().ToUpper(),
            Key3.Text.Trim().ToUpper(),
            Key4.Text.Trim().ToUpper(),
        };

        s.MusicVolume = MusicVolume.Value;
        s.SfxVolume = SfxVolume.Value;
        s.TargetFps = (int)TargetFps.Value;
        s.MissHealthDip = MissHealthDip.IsChecked == true;
        s.GhostKeyEnabled = GhostKey.IsChecked == true;
        s.BacktickRetryEnabled = BacktickRetry.IsChecked == true;

        // Health bar colour
        string healthHex = "#22c55e";
        if (HcBlue.IsChecked == true) healthHex = "#3b82f6";
        else if (HcPurple.IsChecked == true) healthHex = "#a855f7";
        else if (HcRed.IsChecked == true) healthHex = "#ef4444";
        else if (HcWhite.IsChecked == true) healthHex = "#f8fafc";
        s.HealthBarColor = healthHex;

        App.Settings.Save();

        // Visual feedback
        MessageBox.Show("Settings saved!", "RhythmAI",
            MessageBoxButton.OK, MessageBoxImage.Information);
    }

    private void Back_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
