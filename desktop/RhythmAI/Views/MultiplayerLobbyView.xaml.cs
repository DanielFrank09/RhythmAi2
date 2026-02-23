using System.Windows;
using System.Windows.Controls;
using Newtonsoft.Json.Linq;
using RhythmAI.Multiplayer;

namespace RhythmAI.Views;

public partial class MultiplayerLobbyView : UserControl
{
    private MultiplayerClient? _client;

    public MultiplayerLobbyView()
    {
        InitializeComponent();
        Unloaded += (_, _) => _client?.Dispose();
    }

    private string GetPlayerId()
        => App.Auth.CurrentUser?.Uid ?? Guid.NewGuid().ToString("N")[..8];

    private async void Create_Click(object sender, RoutedEventArgs e)
    {
        StatusText.Text = "Creating room...";
        try
        {
            _client = new MultiplayerClient();
            _client.MessageReceived += OnMessage;
            _client.PlayerJoined += OnPlayerJoined;
            await _client.ConnectAsync("wss://rhythm-ai-signaling.onrender.com", GetPlayerId());
            await _client.CreateRoomAsync();
            StatusText.Text = "Room created! Waiting for room code...";
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Error: {ex.Message}";
        }
    }

    private void OnMessage(string type, JObject data)
    {
        Dispatcher.Invoke(() =>
        {
            if (type == "room_created")
            {
                var code = data["roomId"]?.ToString() ?? "";
                RoomCodeDisplay.Text = code;
                RoomCodePanel.Visibility = Visibility.Visible;
                StatusText.Text = "Room created! Share the code with your friend.";
            }
        });
    }

    private void OnPlayerJoined(string playerId, JObject data)
    {
        Dispatcher.Invoke(() =>
        {
            StatusText.Text = $"Player {playerId} joined! Select a song to start.";
            App.Navigation.NavigateTo(new SongSelectView());
        });
    }

    private async void Join_Click(object sender, RoutedEventArgs e)
    {
        var code = RoomCodeInput.Text.Trim();
        if (string.IsNullOrEmpty(code))
        {
            StatusText.Text = "Please enter a room code.";
            return;
        }

        StatusText.Text = "Joining room...";
        try
        {
            _client = new MultiplayerClient();
            await _client.ConnectAsync("wss://rhythm-ai-signaling.onrender.com", GetPlayerId());
            await _client.JoinRoomAsync(code);
            StatusText.Text = "Joined! Waiting for host to start...";
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Error: {ex.Message}";
        }
    }

    private void Back_Click(object sender, RoutedEventArgs e)
    {
        _client?.Dispose();
        App.Navigation.NavigateTo(new MenuView());
    }
}
