using System.Windows;
using System.Windows.Controls;

namespace RhythmAI.Views;

public partial class MenuView : UserControl
{
    public MenuView()
    {
        InitializeComponent();
        Loaded += OnLoaded;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        CoinDisplay.Text = App.Cosmetics.Coins.ToString();
        AuthStatus.Text = App.Auth.IsAuthenticated
            ? $"Signed in as {App.Auth.CurrentUser?.DisplayName ?? App.Auth.CurrentUser?.Email ?? "Player"}"
            : "Not signed in";
    }

    private void Play_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new SongSelectView());

    private void Shop_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new ShopView());

    private void Multiplayer_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new MultiplayerLobbyView());

    private void Settings_Click(object sender, RoutedEventArgs e)
        => App.Navigation.NavigateTo(new SettingsView());

    private void Exit_Click(object sender, RoutedEventArgs e)
        => Application.Current.Shutdown();
}
