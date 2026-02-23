using System.IO;

namespace RhythmAI.Models;

public class Song
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string FilePath { get; set; } = "";
    public string FileName { get; set; } = "";
    public double Duration { get; set; }
    public long FileSize { get; set; }
    public DateTime LastModified { get; set; }
    public bool IsBuiltIn { get; set; }

    public string DisplayName => string.IsNullOrWhiteSpace(Name)
        ? Path.GetFileNameWithoutExtension(FileName)
        : Name;
}
