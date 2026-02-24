namespace RhythmAI.Models;

// ── User profile (Firebase Auth) ─────────────────────────────────────────
public class UserProfile
{
    public string Uid { get; set; } = "";
    public string Email { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string PhotoUrl { get; set; } = "";
    public bool IsAnonymous { get; set; }
    public string IdToken { get; set; } = "";
    public string RefreshToken { get; set; } = "";
    public DateTime TokenExpiry { get; set; }
}

// ── Game settings (persisted locally) ────────────────────────────────────
public class GameSettings
{
    public string[] KeyBindings { get; set; } = { "D", "F", "J", "K" };
    public double MusicVolume { get; set; } = 0.7;
    public double SfxVolume { get; set; } = 0.8;
    public double ScrollSpeed { get; set; } = 550;
    public double SpeedMultiplier { get; set; } = 1.0;
    public int TargetFps { get; set; } = 100;
    public string WindowMode { get; set; } = "fullscreen";
    public string SongsDirectory { get; set; } = "";
    public Difficulty LastDifficulty { get; set; } = Difficulty.Medium;

    // Health bar
    public string HealthBarColor { get; set; } = "#22c55e";  // green default
    public bool MissHealthDip { get; set; } = true;

    // Toggles
    public bool GhostKeyEnabled { get; set; } = false;
    public bool BacktickRetryEnabled { get; set; } = false;
    public bool FullScreen { get; set; } = false;

    // Song play history (songId → last played UTC)
    public Dictionary<string, DateTime> LastPlayed { get; set; } = new();
}

// ── Cosmetic state (synced via Firestore) ────────────────────────────────
public class CosmeticState
{
    public int Coins { get; set; }
    public List<string> OwnedItems { get; set; } = new();
    public string ActiveBackground { get; set; } = "default";
    public string ActiveHitText { get; set; } = "default";
    public string ActiveNoteTrail { get; set; } = "default";
    public string ActiveHitZonePulse { get; set; } = "default";
}

// ── Shop item definition ─────────────────────────────────────────────────
public enum ShopCategory { Background, HitText, NoteTrail, HitZonePulse }

public record ShopItem(string Id, string Name, ShopCategory Category, int Price);

public static class ShopCatalog
{
    public static readonly ShopItem[] Items =
    {
        // Backgrounds
        new("bg_default",       "Default",        ShopCategory.Background,   0),
        new("bg_neon_city",     "Neon City",      ShopCategory.Background, 150),
        new("bg_deep_space",    "Deep Space",     ShopCategory.Background, 200),
        new("bg_cherry_blossom","Cherry Blossom", ShopCategory.Background, 175),
        new("bg_inferno",       "Inferno",        ShopCategory.Background, 250),
        new("bg_matrix_rain",   "Matrix Rain",    ShopCategory.Background, 300),

        // Hit Text Styles
        new("ht_default",    "Default",     ShopCategory.HitText,   0),
        new("ht_japanese",   "Japanese",    ShopCategory.HitText, 100),
        new("ht_flame",      "Flame Text",  ShopCategory.HitText, 200),
        new("ht_ice",        "Ice Crystal", ShopCategory.HitText, 175),
        new("ht_gold_foil",  "Gold Foil",   ShopCategory.HitText, 225),
        new("ht_glitch",     "Glitch",      ShopCategory.HitText, 250),

        // Note Trails
        new("nt_default",  "Default",   ShopCategory.NoteTrail,   0),
        new("nt_sparkle",  "Sparkle",   ShopCategory.NoteTrail, 125),
        new("nt_neon",     "Neon Glow", ShopCategory.NoteTrail, 150),
        new("nt_fire",     "Fire",      ShopCategory.NoteTrail, 200),
        new("nt_ghost",    "Ghost",     ShopCategory.NoteTrail, 175),
        new("nt_rainbow",  "Rainbow",   ShopCategory.NoteTrail, 300),

        // Hit Zone Pulse
        new("hz_default",   "Default",   ShopCategory.HitZonePulse,   0),
        new("hz_shockwave", "Shockwave", ShopCategory.HitZonePulse, 150),
        new("hz_ripple",    "Ripple",    ShopCategory.HitZonePulse, 125),
        new("hz_flash",     "Flash",     ShopCategory.HitZonePulse, 100),
        new("hz_bloom",     "Bloom",     ShopCategory.HitZonePulse, 200),
    };
}
