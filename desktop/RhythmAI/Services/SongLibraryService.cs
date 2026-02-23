using System.IO;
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

    /// <summary>Scan the songs directory and refresh the library.</summary>
    public async Task ScanAsync()
    {
        await Task.Run(() =>
        {
            var dir = _settings.Settings.SongsDirectory;
            if (!Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
                _songs = new List<Song>();
                return;
            }

            var files = Directory.GetFiles(dir, "*.*", SearchOption.TopDirectoryOnly)
                .Where(f => AudioExtensions.Contains(Path.GetExtension(f)))
                .ToList();

            _songs = files.Select(f =>
            {
                var info = new FileInfo(f);
                var name = Path.GetFileNameWithoutExtension(f);
                return new Song
                {
                    Id = ComputeSongId(name),
                    Name = name,
                    FilePath = f,
                    FileName = info.Name,
                    FileSize = info.Length,
                    LastModified = info.LastWriteTimeUtc,
                };
            }).OrderBy(s => s.Name).ToList();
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

    /// <summary>DJB2 hash matching the TypeScript songId generation.</summary>
    private static string ComputeSongId(string name)
    {
        var normalized = new string(name.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());
        uint hash = 5381;
        foreach (char c in normalized)
            hash = ((hash << 5) + hash) + c;
        return $"song_{hash:x8}";
    }
}
