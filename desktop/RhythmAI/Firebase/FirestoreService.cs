using System.Net.Http;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RhythmAI.Models;

namespace RhythmAI.Firebase;

/// <summary>
/// Firestore REST API client for cloud score sync.
/// Matches the TypeScript scoreSync.ts functionality.
/// </summary>
public class FirestoreService
{
    private readonly string _projectId;
    private readonly FirebaseAuthService _auth;
    private readonly HttpClient _http = new();

    private string BaseUrl => $"https://firestore.googleapis.com/v1/projects/{_projectId}/databases/(default)/documents";

    public FirestoreService(string projectId, FirebaseAuthService auth)
    {
        _projectId = projectId;
        _auth = auth;
    }

    /// <summary>Save a game result to Firestore.</summary>
    public async Task SaveScoreAsync(GameResult result)
    {
        if (!_auth.IsAuthenticated) return;
        string token = await _auth.GetValidTokenAsync();
        string uid = _auth.CurrentUser!.Uid;

        string url = $"{BaseUrl}/users/{uid}/scores";
        var doc = new
        {
            fields = new
            {
                songId = new { stringValue = result.SongId },
                songName = new { stringValue = result.SongName },
                difficulty = new { stringValue = result.Difficulty.ToString().ToLower() },
                score = new { integerValue = result.Score.ToString() },
                maxCombo = new { integerValue = result.MaxCombo.ToString() },
                accuracy = new { doubleValue = result.Accuracy },
                perfectCount = new { integerValue = result.PerfectCount.ToString() },
                goodCount = new { integerValue = result.GoodCount.ToString() },
                missCount = new { integerValue = result.MissCount.ToString() },
                rank = new { stringValue = result.Rank },
                playedAt = new { timestampValue = result.PlayedAt.ToString("o") },
            }
        };

        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = new StringContent(JsonConvert.SerializeObject(doc), Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);

        await _http.SendAsync(request);
    }

    /// <summary>Fetch all scores for the current user.</summary>
    public async Task<List<GameResult>> FetchScoresAsync()
    {
        if (!_auth.IsAuthenticated) return new List<GameResult>();
        string token = await _auth.GetValidTokenAsync();
        string uid = _auth.CurrentUser!.Uid;

        string url = $"{BaseUrl}/users/{uid}/scores";
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);

        var response = await _http.SendAsync(request);
        if (!response.IsSuccessStatusCode) return new List<GameResult>();

        var body = await response.Content.ReadAsStringAsync();
        var json = JObject.Parse(body);
        var documents = json["documents"]?.ToObject<JArray>() ?? new JArray();

        return documents.Select(doc =>
        {
            var fields = doc["fields"]!;
            return new GameResult
            {
                SongId = fields["songId"]?["stringValue"]?.ToString() ?? "",
                SongName = fields["songName"]?["stringValue"]?.ToString() ?? "",
                Difficulty = Enum.TryParse<Difficulty>(fields["difficulty"]?["stringValue"]?.ToString(), true, out var d) ? d : Difficulty.Medium,
                Score = int.TryParse(fields["score"]?["integerValue"]?.ToString(), out var s) ? s : 0,
                MaxCombo = int.TryParse(fields["maxCombo"]?["integerValue"]?.ToString(), out var mc) ? mc : 0,
                Accuracy = double.TryParse(fields["accuracy"]?["doubleValue"]?.ToString(), out var a) ? a : 0,
                PerfectCount = int.TryParse(fields["perfectCount"]?["integerValue"]?.ToString(), out var pc) ? pc : 0,
                GoodCount = int.TryParse(fields["goodCount"]?["integerValue"]?.ToString(), out var gc) ? gc : 0,
                MissCount = int.TryParse(fields["missCount"]?["integerValue"]?.ToString(), out var msc) ? msc : 0,
                Rank = fields["rank"]?["stringValue"]?.ToString() ?? "D",
            };
        }).ToList();
    }
}
