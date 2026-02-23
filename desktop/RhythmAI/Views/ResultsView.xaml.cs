using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using RhythmAI.Models;

namespace RhythmAI.Views;

public partial class ResultsView : UserControl
{
    private readonly GameResult _result;
    private readonly Song _song;
    private readonly GeneratedBeatmap _beatmap;
    private readonly Difficulty _difficulty;
    private readonly double _effectiveSpeed;

    public ResultsView(GameResult result, Song song, GeneratedBeatmap beatmap,
                       Difficulty difficulty, double effectiveSpeed)
    {
        _result = result;
        _song = song;
        _beatmap = beatmap;
        _difficulty = difficulty;
        _effectiveSpeed = effectiveSpeed;
        InitializeComponent();
        Loaded += OnLoaded;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        SongTitle.Text = _result.SongName;
        DiffLabel.Text = $"{_difficulty} • {_result.SpeedMultiplier:F2}× speed";

        // Rank with colour
        RankText.Text = _result.Rank;
        try
        {
            var hex = RankSystem.GetRankColor(_result.Rank);
            RankText.Foreground = new SolidColorBrush(
                (Color)ColorConverter.ConvertFromString(hex));
        }
        catch { RankText.Foreground = Brushes.White; }

        ScoreText.Text = _result.Score.ToString("N0");
        AccuracyText.Text = $"{_result.Accuracy:F2}%";
        ComboText.Text = _result.MaxCombo.ToString();
        PerfectText.Text = _result.PerfectCount.ToString();
        GoodText.Text = _result.GoodCount.ToString();
        MissText.Text = _result.MissCount.ToString();
        CoinsText.Text = _result.CoinsEarned > 0 ? $"+{_result.CoinsEarned}" : "0";

        // Save score to Firestore (fire-and-forget)
        _ = SaveScoreAsync();
    }

    private async Task SaveScoreAsync()
    {
        try
        {
            if (App.Auth.IsAuthenticated)
                await App.Firestore.SaveScoreAsync(_result);
        }
        catch { /* silent */ }
    }

    private void Retry_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new GameView(_song, _beatmap, _difficulty, _effectiveSpeed));

    private void SongSelect_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new SongSelectView());

    private void Menu_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
