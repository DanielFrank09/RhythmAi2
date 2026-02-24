using System.IO;
using NAudio.Wave;
using RhythmAI.Models;

namespace RhythmAI.Services;

/// <summary>Scans a directory for audio files and manages the song library.</summary>
public class SongLibraryService
{
    private static readonly HashSet<string> AudioExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac", ".wma"
    };

    private readonly SettingsService _settings;
    private List<Song> _songs = new();

    public IReadOnlyList<Song> Songs => _songs;

    public SongLibraryService(SettingsService settings)
    {
        _settings = settings;
    }

    /// <summary>Returns the built-in songs directory (music/ folder next to the executable).</summary>
    public static string GetBuiltInMusicDir()
    {
        // Look for a 'music' folder next to the .exe, then walk up two levels (debug builds)
        var baseDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(baseDir, "music"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "..", "music")),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "music")),
        };
        return candidates.FirstOrDefault(Directory.Exists) ?? Path.Combine(baseDir, "music");
    }

    /// <summary>Scan the songs directory and refresh the library.</summary>
    public async Task ScanAsync()
    {
        await Task.Run(() =>
        {
            var allSongs = new List<Song>();

            // ── Built-in songs ──────────────────────────────────────────
            var builtInDir = GetBuiltInMusicDir();
            if (Directory.Exists(builtInDir))
            {
                var builtInFiles = Directory.GetFiles(builtInDir, "*.*", SearchOption.TopDirectoryOnly)
                    .Where(f => AudioExtensions.Contains(Path.GetExtension(f)));

                foreach (var f in builtInFiles)
                {
                    var info = new FileInfo(f);
                    var name = Path.GetFileNameWithoutExtension(f);
                    allSongs.Add(new Song
                    {
                        Id = ComputeSongId(name),
                        Name = name,
                        FilePath = f,
                        FileName = info.Name,
                        FileSize = info.Length,
                        LastModified = info.LastWriteTimeUtc,
                        IsBuiltIn = true,
                        Duration = GetDuration(f),
                    });
                }
            }

            // ── Personal songs ─────────────────────────────────────────
            var personalDir = _settings.Settings.SongsDirectory;
            if (!Directory.Exists(personalDir))
                Directory.CreateDirectory(personalDir);

            var personalFiles = Directory.GetFiles(personalDir, "*.*", SearchOption.TopDirectoryOnly)
                .Where(f => AudioExtensions.Contains(Path.GetExtension(f)));

            foreach (var f in personalFiles)
            {
                var info = new FileInfo(f);
                var name = Path.GetFileNameWithoutExtension(f);
                allSongs.Add(new Song
                {
                    Id = ComputeSongId(name),
                    Name = name,
                    FilePath = f,
                    FileName = info.Name,
                    FileSize = info.Length,
                    LastModified = info.LastWriteTimeUtc,
                    IsBuiltIn = false,
                    Duration = GetDuration(f),
                });
            }

            _songs = allSongs.OrderBy(s => s.Name).ToList();
        });
    }

    /// <summary>Import songs by copying files into the library folder.</summary>
    public async Task<int> ImportAsync(string[] filePaths)
    {
        int imported = 0;
        var dir = _settings.Settings.SongsDirectory;
        Directory.CreateDirectory(dir);

        await Task.Run(() =>
        {
            foreach (var src in filePaths)
            {
                if (!AudioExtensions.Contains(Path.GetExtension(src))) continue;
                var dest = Path.Combine(dir, Path.GetFileName(src));
                if (!File.Exists(dest))
                {
                    File.Copy(src, dest);
                    imported++;
                }
            }
        });

        await ScanAsync();
        return imported;
    }

    /// <summary>Delete a personal song file from disk and refresh the library.</summary>
    public async Task DeleteAsync(Song song)
    {
        if (song.IsBuiltIn) return;
        await Task.Run(() =>
        {
            if (File.Exists(song.FilePath))
                File.Delete(song.FilePath);
        });
        await ScanAsync();
    }

    /// <summary>Rename a personal song file on disk and refresh the library.</summary>
    /// <returns>True on success.</returns>
    public async Task<bool> RenameAsync(Song song, string newDisplayName)
    {
        if (song.IsBuiltIn) return false;
        newDisplayName = newDisplayName.Trim();
        if (string.IsNullOrEmpty(newDisplayName)) return false;

        // Strip illegal filename chars
        foreach (char c in Path.GetInvalidFileNameChars())
            newDisplayName = newDisplayName.Replace(c, '_');

        var dir = Path.GetDirectoryName(song.FilePath) ?? "";
        var ext = Path.GetExtension(song.FilePath);
        var newPath = Path.Combine(dir, newDisplayName + ext);

        if (newPath == song.FilePath) return true;
        if (File.Exists(newPath)) return false;

        try
        {
            await Task.Run(() => File.Move(song.FilePath, newPath));
            await ScanAsync();
            return true;
        }
        catch { return false; }
    }

    /// <summary>DJB2 hash matching the TypeScript songId generation.</summary>
    private static string ComputeSongId(string name)
    {
        var normalized = new string(name.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());
        uint hash = 5381;
        foreach (char c in normalized)
            hash = ((hash << 5) + hash) + c;
        return $"song_{hash:x8}";
    }

    private static double GetDuration(string filePath)
    {
        try
        {
            using var reader = new AudioFileReader(filePath);
            return reader.TotalTime.TotalSeconds;
        }
        catch { return 0; }
    }
}
