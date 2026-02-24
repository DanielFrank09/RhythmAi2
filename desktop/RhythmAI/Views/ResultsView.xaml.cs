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

        // ── Rank with colour ─────────────────────────────────────────────
        RankText.Text = _result.Rank;

        if (_result.Rank == "SSS")
        {
            // Gold gradient for SSS
            RankText.Foreground = (Brush)FindResource("SSSRankBrush");
        }
        else
        {
            try
            {
                var hex = RankSystem.GetRankColor(_result.Rank);
                RankText.Foreground = new SolidColorBrush(
                    (Color)ColorConverter.ConvertFromString(hex));
            }
            catch { RankText.Foreground = Brushes.White; }
        }

        // ── Headline stats ───────────────────────────────────────────────
        ScoreText.Text = _result.Score.ToString("N0");
        AccuracyText.Text = $"{_result.Accuracy:F2}%";

        // ── Grid stats ───────────────────────────────────────────────────
        ComboText.Text = _result.MaxCombo.ToString();
        PerfectText.Text = _result.PerfectCount.ToString();
        GoodText.Text = _result.GoodCount.ToString();
        MissText.Text = _result.MissCount.ToString();
        NotesText.Text = (_result.PerfectCount + _result.GoodCount + _result.MissCount).ToString();
        AccuracyStatText.Text = $"{_result.Accuracy:F1}%";

        // ── Full Combo banner ─────────────────────────────────────────────
        if (_result.MissCount == 0 && (_result.PerfectCount + _result.GoodCount) > 0)
            FullComboBanner.Visibility = Visibility.Visible;

        // ── Coins banner ─────────────────────────────────────────────────
        if (_result.CoinsEarned > 0)
        {
            CoinsBanner.Visibility = Visibility.Visible;
            CoinsBannerText.Text = $"+{_result.CoinsEarned} coins earned!";
        }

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

    private void Menu_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MenuView());
}
