using System.Net.WebSockets;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace RhythmAI.Multiplayer;

/// <summary>
/// WebSocket-based multiplayer client.
/// Connects to the existing Node.js signaling server.
/// </summary>
public class MultiplayerClient : IDisposable
{
    private ClientWebSocket? _ws;
    private CancellationTokenSource? _cts;
    private string? _serverUrl;
    private string? _roomId;
    private string? _playerId;

    public bool IsConnected => _ws?.State == WebSocketState.Open;
    public string? RoomId => _roomId;
    public string? PlayerId => _playerId;

    // Events
    public event Action? Connected;
    public event Action<string>? Disconnected;
    public event Action<string, JObject>? MessageReceived;
    public event Action<string, JObject>? PlayerJoined;
    public event Action<string>? PlayerLeft;
    public event Action<string, int, int, double>? OpponentScoreUpdate;
    public event Action<string, JObject>? OpponentGameOver;

    public async Task ConnectAsync(string serverUrl, string playerId)
    {
        _serverUrl = serverUrl;
        _playerId = playerId;
        _cts = new CancellationTokenSource();

        _ws = new ClientWebSocket();
        try
        {
            await _ws.ConnectAsync(new Uri(serverUrl), _cts.Token);
            Connected?.Invoke();

            // Start receiving messages
            _ = Task.Run(() => ReceiveLoop(_cts.Token));
        }
        catch (Exception ex)
        {
            Disconnected?.Invoke(ex.Message);
        }
    }

    public async Task CreateRoomAsync()
    {
        await SendAsync("create_room", new { playerId = _playerId });
    }

    public async Task JoinRoomAsync(string roomId)
    {
        _roomId = roomId;
        await SendAsync("join_room", new { roomId, playerId = _playerId });
    }

    public async Task SendScoreUpdateAsync(int score, int combo, double accuracy)
    {
        await SendAsync("score_update", new
        {
            roomId = _roomId,
            playerId = _playerId,
            score,
            combo,
            accuracy,
        });
    }

    public async Task SendGameOverAsync(JObject result)
    {
        await SendAsync("game_over", new
        {
            roomId = _roomId,
            playerId = _playerId,
            result,
        });
    }

    public async Task SendSongSelectionAsync(string songId, string difficulty)
    {
        await SendAsync("song_select", new
        {
            roomId = _roomId,
            playerId = _playerId,
            songId,
            difficulty,
        });
    }

    public async Task LeaveRoomAsync()
    {
        if (_roomId != null)
            await SendAsync("leave_room", new { roomId = _roomId, playerId = _playerId });
        _roomId = null;
    }

    private async Task SendAsync(string type, object data)
    {
        if (_ws?.State != WebSocketState.Open) return;

        var message = JsonConvert.SerializeObject(new { type, data });
        var bytes = Encoding.UTF8.GetBytes(message);
        await _ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true,
            _cts?.Token ?? CancellationToken.None);
    }

    private async Task ReceiveLoop(CancellationToken ct)
    {
        var buffer = new byte[4096];
        var sb = new StringBuilder();

        try
        {
            while (!ct.IsCancellationRequested && _ws?.State == WebSocketState.Open)
            {
                sb.Clear();
                WebSocketReceiveResult result;
                do
                {
                    result = await _ws.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                    sb.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                } while (!result.EndOfMessage);

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    Disconnected?.Invoke("Server closed connection");
                    return;
                }

                HandleMessage(sb.ToString());
            }
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException ex)
        {
            Disconnected?.Invoke(ex.Message);
        }
    }

    private void HandleMessage(string json)
    {
        try
        {
            var msg = JObject.Parse(json);
            string? type = msg["type"]?.ToString();
            var data = msg["data"] as JObject ?? new JObject();

            switch (type)
            {
                case "room_created":
                    _roomId = data["roomId"]?.ToString();
                    MessageReceived?.Invoke(type, data);
                    break;

                case "player_joined":
                    PlayerJoined?.Invoke(
                        data["playerId"]?.ToString() ?? "",
                        data);
                    break;

                case "player_left":
                    PlayerLeft?.Invoke(data["playerId"]?.ToString() ?? "");
                    break;

                case "score_update":
                    OpponentScoreUpdate?.Invoke(
                        data["playerId"]?.ToString() ?? "",
                        data["score"]?.ToObject<int>() ?? 0,
                        data["combo"]?.ToObject<int>() ?? 0,
                        data["accuracy"]?.ToObject<double>() ?? 0);
                    break;

                case "game_over":
                    OpponentGameOver?.Invoke(
                        data["playerId"]?.ToString() ?? "",
                        data["result"] as JObject ?? new JObject());
                    break;

                default:
                    MessageReceived?.Invoke(type ?? "unknown", data);
                    break;
            }
        }
        catch { /* malformed message, ignore */ }
    }

    public async Task DisconnectAsync()
    {
        _cts?.Cancel();
        if (_ws?.State == WebSocketState.Open)
        {
            try
            {
                await _ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "Client disconnect",
                    CancellationToken.None);
            }
            catch { }
        }
    }

    public void Dispose()
    {
        try { _cts?.Cancel(); } catch { }
        _ws?.Dispose();
        _cts?.Dispose();
        _cts = null;
    }
}
