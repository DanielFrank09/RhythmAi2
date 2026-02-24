using System.IO;
using System.Windows;
using Newtonsoft.Json;
using RhythmAI.Firebase;
using RhythmAI.Models;
using RhythmAI.Services;

namespace RhythmAI;

public partial class App : Application
{
    // ── Shared Services ──────────────────────────────────────────────────
    public static FirebaseConfig FirebaseConfig { get; private set; } = null!;
    public static FirebaseAuthService Auth { get; private set; } = null!;
    public static FirestoreService Firestore { get; private set; } = null!;
    public static SettingsService Settings { get; private set; } = null!;
    public static SongLibraryService SongLibrary { get; private set; } = null!;
    public static NavigationService Navigation { get; } = new();
    public static CosmeticState Cosmetics { get; set; } = new();

    private static readonly string CosmeticPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "RhythmAI", "cosmetics.json");

    private void App_OnStartup(object sender, StartupEventArgs e)
    {
        FirebaseConfig = FirebaseConfig.Load();

        Auth = new FirebaseAuthService(
            FirebaseConfig.ApiKey,
            FirebaseConfig.AuthDomain,
            FirebaseConfig.ProjectId,
            FirebaseConfig.GoogleClientId,
            FirebaseConfig.GoogleClientSecret);

        Firestore = new FirestoreService(FirebaseConfig.ProjectId, Auth);
        Settings = new SettingsService();
        SongLibrary = new SongLibraryService(Settings);
        LoadCosmetics();

        Auth.TryRestoreSession();

        var mainWindow = new MainWindow();
        mainWindow.Show();

        // Apply saved fullscreen preference (manual size covers taskbar)
        if (Settings.Settings.FullScreen)
        {
            mainWindow.WindowStyle = WindowStyle.None;
            mainWindow.ResizeMode  = ResizeMode.NoResize;
            mainWindow.Topmost     = true;
            mainWindow.Left        = 0;
            mainWindow.Top         = 0;
            mainWindow.Width       = SystemParameters.PrimaryScreenWidth;
            mainWindow.Height      = SystemParameters.PrimaryScreenHeight;
        }
    }

    public static void LoadCosmetics()
    {
        try
        {
            if (File.Exists(CosmeticPath))
                Cosmetics = JsonConvert.DeserializeObject<CosmeticState>(
                    File.ReadAllText(CosmeticPath)) ?? new CosmeticState();
        }
        catch { Cosmetics = new CosmeticState(); }
    }

    public static void SaveCosmetics()
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(CosmeticPath)!);
            File.WriteAllText(CosmeticPath, JsonConvert.SerializeObject(Cosmetics, Formatting.Indented));
        }
        catch { }
    }
}


