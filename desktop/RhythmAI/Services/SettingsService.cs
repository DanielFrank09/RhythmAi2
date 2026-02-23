using System.IO;
using Newtonsoft.Json;
using RhythmAI.Models;

namespace RhythmAI.Services;

/// <summary>Persists and loads game settings to/from JSON file in AppData.</summary>
public class SettingsService
{
    private static readonly string SettingsDir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "RhythmAI");
    private static readonly string SettingsPath = Path.Combine(SettingsDir, "settings.json");

    private GameSettings _settings = new();

    public GameSettings Settings => _settings;

    public SettingsService()
    {
        Directory.CreateDirectory(SettingsDir);
        Load();
    }

    public void Load()
    {
        try
        {
            if (File.Exists(SettingsPath))
            {
                var json = File.ReadAllText(SettingsPath);
                _settings = JsonConvert.DeserializeObject<GameSettings>(json) ?? new GameSettings();
            }
        }
        catch { _settings = new GameSettings(); }

        // Default songs directory
        if (string.IsNullOrEmpty(_settings.SongsDirectory))
        {
            _settings.SongsDirectory = Path.Combine(SettingsDir, "songs");
            Directory.CreateDirectory(_settings.SongsDirectory);
        }
    }

    public void Save()
    {
        try
        {
            var json = JsonConvert.SerializeObject(_settings, Formatting.Indented);
            File.WriteAllText(SettingsPath, json);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"Failed to save settings: {ex.Message}");
        }
    }

    public string GetDataDirectory() => SettingsDir;
}
