using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using RhythmAI.Models;

namespace RhythmAI.Firebase;

/// <summary>
/// Firebase Authentication via REST API.
/// Supports email/password sign-up/sign-in and Google OAuth (via system browser).
/// </summary>
public class FirebaseAuthService
{
    private readonly string _apiKey;
    private readonly string _authDomain;
    private readonly string _projectId;
    private readonly string _googleClientId;
    private readonly string _googleClientSecret;
    private readonly HttpClient _http = new();

    private UserProfile? _currentUser;
    public UserProfile? CurrentUser => _currentUser;
    public bool IsAuthenticated => _currentUser != null;

    public event Action<UserProfile?>? AuthStateChanged;

    public FirebaseAuthService(string apiKey, string authDomain, string projectId, string googleClientId = "", string googleClientSecret = "")
    {
        _apiKey = apiKey;
        _authDomain = authDomain;
        _projectId = projectId;
        _googleClientId = googleClientId;
        _googleClientSecret = googleClientSecret;
    }

    // ── Email/Password Sign Up ──────────────────────────────────────────

    public async Task<UserProfile> SignUpWithEmailAsync(string email, string password, string displayName)
    {
        var url = $"https://identitytoolkit.googleapis.com/v1/accounts:signUp?key={_apiKey}";
        var body = new { email, password, returnSecureToken = true };
        var response = await PostJsonAsync(url, body);

        string idToken = response["idToken"]!.ToString();
        string refreshToken = response["refreshToken"]!.ToString();
        string uid = response["localId"]!.ToString();
        int expiresIn = int.Parse(response["expiresIn"]!.ToString());

        // Update display name
        await UpdateProfileAsync(idToken, displayName);

        _currentUser = new UserProfile
        {
            Uid = uid,
            Email = email,
            DisplayName = displayName,
            IdToken = idToken,
            RefreshToken = refreshToken,
            TokenExpiry = DateTime.UtcNow.AddSeconds(expiresIn),
        };

        SaveSession();
        AuthStateChanged?.Invoke(_currentUser);
        return _currentUser;
    }

    // ── Email/Password Sign In ──────────────────────────────────────────

    public async Task<UserProfile> SignInWithEmailAsync(string email, string password)
    {
        var url = $"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={_apiKey}";
        var body = new { email, password, returnSecureToken = true };
        var response = await PostJsonAsync(url, body);

        _currentUser = new UserProfile
        {
            Uid = response["localId"]!.ToString(),
            Email = response["email"]!.ToString(),
            DisplayName = response["displayName"]?.ToString() ?? "",
            IdToken = response["idToken"]!.ToString(),
            RefreshToken = response["refreshToken"]!.ToString(),
            TokenExpiry = DateTime.UtcNow.AddSeconds(int.Parse(response["expiresIn"]!.ToString())),
        };

        SaveSession();
        AuthStateChanged?.Invoke(_currentUser);
        return _currentUser;
    }

    // ── Google OAuth (system browser + local loopback → Firebase code passthrough) ──
    //
    // Flow: We collect the authorization code via loopback listener, then pass it
    // DIRECTLY to Firebase's signInWithIdp endpoint.  Firebase internally holds the
    // Web Client secret and handles the code→token exchange with Google itself.
    // This works regardless of which GCP project the app's OAuth client belongs to,
    // because Firebase only ever sees its own Web Client credentials.

    public async Task<UserProfile> SignInWithGoogleAsync()
    {
        if (string.IsNullOrEmpty(_googleClientId))
            throw new FirebaseAuthException("Google Client ID is not configured in appsettings.json.");

        string state       = Guid.NewGuid().ToString("N");
        int    port        = FindAvailablePort();
        string redirectUri = $"http://127.0.0.1:{port}/callback";

        // Build auth URL — NO PKCE.  We hand the code to Firebase, and Firebase
        // exchanges it using its own secret; it cannot also provide a code_verifier.
        string authUrl =
            "https://accounts.google.com/o/oauth2/v2/auth" +
            $"?client_id={Uri.EscapeDataString(_googleClientId)}" +
            $"&redirect_uri={Uri.EscapeDataString(redirectUri)}" +
            "&response_type=code" +
            "&scope=openid%20email%20profile" +
            $"&state={state}" +
            "&access_type=offline" +
            "&prompt=select_account";

        // Start local listener BEFORE opening browser
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();

        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
        {
            FileName = authUrl,
            UseShellExecute = true,
        });

        // Wait up to 3 minutes
        using var cts = new System.Threading.CancellationTokenSource(TimeSpan.FromMinutes(3));
        HttpListenerContext context;
        try
        {
            context = await listener.GetContextAsync().WaitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            throw new FirebaseAuthException("Google sign-in timed out (3 minutes).");
        }

        const string successHtml =
            "<html><head><meta charset=\"utf-8\"></head>" +
            "<body style='font-family:Segoe UI,sans-serif;text-align:center;padding:60px;" +
            "background:#0A0A0F;color:white'>" +
            "<h2 style='color:#A78BFA'>&#10003; Signed in successfully!</h2>" +
            "<p style='color:#94A3B8'>You can close this tab and return to Rhythm AI.</p>" +
            "</body></html>";
        var buf = Encoding.UTF8.GetBytes(successHtml);
        context.Response.ContentType     = "text/html";
        context.Response.ContentLength64 = buf.Length;
        await context.Response.OutputStream.WriteAsync(buf);
        context.Response.Close();
        listener.Stop();

        var query         = ParseQueryString(context.Request.Url?.Query ?? "");
        string? code          = query.GetValueOrDefault("code");
        string? returnedState = query.GetValueOrDefault("state");
        string? error         = query.GetValueOrDefault("error");

        if (!string.IsNullOrEmpty(error))
            throw new FirebaseAuthException($"Google denied sign-in: {error}");
        if (string.IsNullOrEmpty(code))
            throw new FirebaseAuthException("No authorization code received from Google.");
        if (returnedState != state)
            throw new FirebaseAuthException("OAuth state mismatch — possible CSRF.");

        // Hand the code to Firebase — Firebase exchanges it using its own internal
        // Web Client credentials, so no client_secret is needed in this app.
        return await FirebaseSignInWithCodeAsync(code, redirectUri);
    }

    private async Task<UserProfile> FirebaseSignInWithCodeAsync(string code, string redirectUri)
    {
        var url = $"https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key={_apiKey}";

        // postBody: pass code + providerId — Firebase handles the token exchange internally
        var requestBody = new JObject
        {
            ["postBody"]            = $"code={Uri.EscapeDataString(code)}&providerId=google.com",
            ["requestUri"]          = redirectUri,
            ["returnIdpCredential"] = true,
            ["returnSecureToken"]   = true,
        };

        var response = await PostJsonAsync(url, requestBody);

        _currentUser = new UserProfile
        {
            Uid          = response["localId"]!.ToString(),
            Email        = response["email"]?.ToString() ?? "",
            DisplayName  = response["displayName"]?.ToString() ?? response["fullName"]?.ToString() ?? "Player",
            IdToken      = response["idToken"]!.ToString(),
            RefreshToken = response["refreshToken"]!.ToString(),
            TokenExpiry  = DateTime.UtcNow.AddSeconds(int.Parse(response["expiresIn"]!.ToString())),
            PhotoUrl     = response["photoUrl"]?.ToString() ?? "",
        };

        SaveSession();
        AuthStateChanged?.Invoke(_currentUser);
        return _currentUser;
    }

    /// <summary>Minimal query-string parser (avoids System.Web dependency).</summary>
    private static Dictionary<string, string> ParseQueryString(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrWhiteSpace(query)) return result;
        foreach (var pair in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            int idx = pair.IndexOf('=');
            if (idx >= 0)
                result[Uri.UnescapeDataString(pair[..idx])] = Uri.UnescapeDataString(pair[(idx + 1)..]);
            else
                result[Uri.UnescapeDataString(pair)] = "";
        }
        return result;
    }

    // ── Password Reset ──────────────────────────────────────────────────

    public async Task SendPasswordResetAsync(string email)
    {
        var url = $"https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key={_apiKey}";
        var body = new { requestType = "PASSWORD_RESET", email };
        await PostJsonAsync(url, body);
    }

    // ── Sign Out ────────────────────────────────────────────────────────

    public void SignOut()
    {
        _currentUser = null;
        DeleteSession();
        AuthStateChanged?.Invoke(null);
    }

    // ── Token Refresh ───────────────────────────────────────────────────

    public async Task<string> GetValidTokenAsync()
    {
        if (_currentUser == null) throw new InvalidOperationException("Not authenticated");

        if (DateTime.UtcNow < _currentUser.TokenExpiry.AddMinutes(-5))
            return _currentUser.IdToken;

        // Refresh the token
        var url = $"https://securetoken.googleapis.com/v1/token?key={_apiKey}";
        var body = new { grant_type = "refresh_token", refresh_token = _currentUser.RefreshToken };
        var response = await PostJsonAsync(url, body);

        _currentUser.IdToken = response["id_token"]!.ToString();
        _currentUser.RefreshToken = response["refresh_token"]!.ToString();
        _currentUser.TokenExpiry = DateTime.UtcNow.AddSeconds(
            int.Parse(response["expires_in"]!.ToString()));

        SaveSession();
        return _currentUser.IdToken;
    }

    // ── Update Profile ──────────────────────────────────────────────────

    private async Task UpdateProfileAsync(string idToken, string displayName)
    {
        var url = $"https://identitytoolkit.googleapis.com/v1/accounts:update?key={_apiKey}";
        var body = new { idToken, displayName, returnSecureToken = false };
        await PostJsonAsync(url, body);
    }

    // ── Session Persistence ─────────────────────────────────────────────

    private static readonly string SessionPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "RhythmAI", "session.json");

    private void SaveSession()
    {
        if (_currentUser == null) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(SessionPath)!);
            File.WriteAllText(SessionPath, JsonConvert.SerializeObject(_currentUser));
        }
        catch { /* non-critical */ }
    }

    public bool TryRestoreSession()
    {
        try
        {
            if (!File.Exists(SessionPath)) return false;
            var json = File.ReadAllText(SessionPath);
            var user = JsonConvert.DeserializeObject<UserProfile>(json);
            if (user != null && !string.IsNullOrEmpty(user.RefreshToken))
            {
                _currentUser = user;
                AuthStateChanged?.Invoke(_currentUser);
                return true;
            }
        }
        catch { /* session corrupt, ignore */ }
        return false;
    }

    private static void DeleteSession()
    {
        try { if (File.Exists(SessionPath)) File.Delete(SessionPath); }
        catch { /* ignore */ }
    }

    // ── HTTP Helpers ────────────────────────────────────────────────────

    private async Task<JObject> PostJsonAsync(string url, object body)
    {
        var json = JsonConvert.SerializeObject(body);
        var content = new StringContent(json, Encoding.UTF8, "application/json");
        var response = await _http.PostAsync(url, content);
        var responseBody = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
        {
            var error = JObject.Parse(responseBody);
            var message = error["error"]?["message"]?.ToString() ?? "Unknown error";
            throw new FirebaseAuthException(message);
        }

        return JObject.Parse(responseBody);
    }

    private static int FindAvailablePort()
    {
        var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        int port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }
}

public class FirebaseAuthException : Exception
{
    public FirebaseAuthException(string message) : base(message) { }
}
