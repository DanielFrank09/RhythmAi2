using System.IO;
using Newtonsoft.Json;

namespace RhythmAI.Firebase;

/// <summary>Firebase configuration loaded from appsettings.json.</summary>
public class FirebaseConfig
{
    public string ApiKey { get; set; } = "";
    public string AuthDomain { get; set; } = "";
    public string DatabaseUrl { get; set; } = "";
    public string ProjectId { get; set; } = "";
    public string StorageBucket { get; set; } = "";
    public string MessagingSenderId { get; set; } = "";
    public string AppId { get; set; } = "";
    public string MeasurementId { get; set; } = "";
    public string GoogleClientId { get; set; } = "";
    public string GoogleClientSecret { get; set; } = "";

    public bool IsValid => !string.IsNullOrEmpty(ApiKey) && !string.IsNullOrEmpty(ProjectId);

    public static FirebaseConfig Load()
    {
        var configPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json");
        if (!File.Exists(configPath))
        {
            // Try alongside the exe
            configPath = Path.Combine(
                Path.GetDirectoryName(Environment.ProcessPath ?? "") ?? "",
                "appsettings.json");
        }

        if (!File.Exists(configPath))
        {
            System.Diagnostics.Debug.WriteLine("appsettings.json not found — running in offline mode.");
            return new FirebaseConfig();
        }

        try
        {
            var json = File.ReadAllText(configPath);
            var root = Newtonsoft.Json.Linq.JObject.Parse(json);
            var fb = root["Firebase"];
            if (fb == null) return new FirebaseConfig();

            return new FirebaseConfig
            {
                ApiKey = fb["ApiKey"]?.ToString() ?? "",
                AuthDomain = fb["AuthDomain"]?.ToString() ?? "",
                DatabaseUrl = fb["DatabaseUrl"]?.ToString() ?? "",
                ProjectId = fb["ProjectId"]?.ToString() ?? "",
                StorageBucket = fb["StorageBucket"]?.ToString() ?? "",
                MessagingSenderId = fb["MessagingSenderId"]?.ToString() ?? "",
                AppId = fb["AppId"]?.ToString() ?? "",
                MeasurementId = fb["MeasurementId"]?.ToString() ?? "",
                GoogleClientId = fb["GoogleClientId"]?.ToString() ?? "",
                GoogleClientSecret = fb["GoogleClientSecret"]?.ToString() ?? "",
            };
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Failed to load Firebase config: {ex.Message}");
            return new FirebaseConfig();
        }
    }
}
