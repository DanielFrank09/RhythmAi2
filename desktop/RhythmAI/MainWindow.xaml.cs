using System.Windows;
using System.Windows.Input;
using RhythmAI.Services;
using RhythmAI.Views;

namespace RhythmAI;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        App.Navigation.ContentHost = ContentHost;
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        App.Navigation.NavigateTo(new MenuView());
    }

    // ── Title bar buttons ────────────────────────────────────────────────
    private void Minimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;

    private void Maximize_Click(object sender, RoutedEventArgs e) =>
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    // ── Window-level key handling ────────────────────────────────────────
    private void Window_KeyDown(object sender, KeyEventArgs e)
    {
        // Escape: if in a game view, pass through; otherwise exit
        if (e.Key == Key.Escape)
        {
            var content = ContentHost.Content;
            if (content is GameView gameView)
            {
                gameView.HandleEscape();
                e.Handled = true;
                return;
            }

            // Outside of game: go back to menu or quit
            if (content is MenuView)
            {
                Application.Current.Shutdown();
            }
            else
            {
                App.Navigation.NavigateTo(new MenuView());
            }
            e.Handled = true;
        }
    }

    // ── Window mode switching ────────────────────────────────────────────
    public void SetWindowMode(string mode)
    {
        switch (mode.ToLower())
        {
            case "fullscreen":
                WindowStyle = WindowStyle.None;
                WindowState = WindowState.Maximized;
                break;
            case "borderless":
                WindowStyle = WindowStyle.None;
                WindowState = WindowState.Normal;
                Width = SystemParameters.PrimaryScreenWidth;
                Height = SystemParameters.PrimaryScreenHeight;
                Left = 0; Top = 0;
                break;
            default: // "windowed"
                WindowStyle = WindowStyle.None; // keep custom title bar
                WindowState = WindowState.Normal;
                break;
        }
    }
}
