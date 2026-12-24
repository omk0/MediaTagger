using ImageMagick;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Turns photos on disk by quarters, so every program shows them the new way up. What is
/// known about a photo goes with it: its date, and the faces with the names given to them.
/// </summary>
public class MediaRotate
{
    /// <summary>
    /// Previews are kept by a file's size and time, so the time has to move for the old ones
    /// to go. It is also the date of a photo that has no other, so it moves by no more than the
    /// coarsest file system (FAT, on memory cards and sticks) can tell.
    /// </summary>
    private static readonly TimeSpan TimeStep = TimeSpan.FromSeconds(2);
    // A preview being made holds the file for a moment.
    private const int WriteAttempts = 5;
    private const int RetryDelayMs = 150;
    /// <summary>A change this small is written over the old bytes; the rest of the file is not touched.</summary>
    private const int InPlaceBytes = 4096;

    private readonly FaceStore _faces;
    private readonly FileSystemService _files;
    private readonly ExifService _exif;
    private readonly ILogger<MediaRotate> _logger;
    // Two turns of one photo at a time would be one turn.
    private readonly object _gate = new();

    public MediaRotate(FaceStore faces, FileSystemService files, ExifService exif, ILogger<MediaRotate> logger)
    {
        _faces = faces;
        _files = files;
        _exif = exif;
        _logger = logger;
    }

    /// <summary>
    /// Turns each photo <paramref name="degrees"/> (90, 180 or 270) clockwise. One that cannot
    /// be turned is named in the answer and does not stop the others.
    /// </summary>
    public RotateResult Rotate(IEnumerable<string> filePaths, int degrees)
    {
        if (degrees is not (90 or 180 or 270)) throw new ArgumentOutOfRangeException(nameof(degrees));
        var result = new RotateResult();
        foreach (var path in filePaths.Distinct(StoredPath.Comparer))
        {
            string? code;
            try
            {
                lock (_gate) code = RotateFile(path, degrees / 90);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.LogWarning("Could not turn {Path}: {Msg}", path, ex.Message);
                code = "io";
            }

            if (code != null)
            {
                result.Failed.Add(new RotateFailure { FilePath = path, Code = code });
                continue;
            }
            var info = new FileInfo(path);
            var size = _exif.ReadSize(path);
            result.Rotated.Add(new RotatedFile
            {
                FilePath = path,
                Size = info.Length,
                Modified = info.LastWriteTime,
                Width = size?.Width,
                Height = size?.Height
            });
        }
        return result;
    }

    /// <summary>Null when it was turned, otherwise why not.</summary>
    private string? RotateFile(string path, int turns)
    {
        var before = new FileInfo(path);
        if (!before.Exists) return "missing";
        if (!LibraryIndex.IsMediaFile(path) || LibraryIndex.GetMediaType(path) != "image") return "unsupported";
        var folder = Path.GetDirectoryName(before.FullName) ?? "";
        if (SecretFolders.IsSecret(folder) || SecretFolders.IsInside(folder)) return "secret";

        var (length, time) = (before.Length, before.LastWriteTimeUtc);
        var original = File.ReadAllBytes(path);
        var turned = PictureTurn.Turn(original, turns);
        if (turned == null) return "unsupported";

        if (ChangedPart(original, turned) is { } part) WriteWhenFree(() =>
        {
            using var file = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.Read);
            file.Position = part.Start;
            file.Write(turned, part.Start, part.Length);
            file.Flush(flushToDisk: true);
        });
        else
        {
            // The only copy of a photo is about to be replaced: what replaces it has to open.
            if (!IsTurned(original, turned, turns))
            {
                _logger.LogWarning("Did not turn {Path}: the result does not read back as the same photo", path);
                return "unsupported";
            }
            WriteWhenFree(() => AtomicFile.WriteAllBytes(path, turned));
        }

        File.SetLastWriteTimeUtc(path, time + TimeStep);
        var after = new FileInfo(path);
        _faces.Turn(path, length, time.Ticks, after.Length, after.LastWriteTimeUtc.Ticks, turns);
        _files.InvalidateFolder(folder);
        return null;
    }

    /// <summary>The stretch that differs, when the length is the same and it is a short one.</summary>
    private static (int Start, int Length)? ChangedPart(byte[] before, byte[] after)
    {
        if (before.Length != after.Length) return null;
        var start = before.AsSpan().CommonPrefixLength(after);
        var end = before.Length;
        while (end > start && before[end - 1] == after[end - 1]) end--;
        return end - start <= InPlaceBytes ? (start, end - start) : null;
    }

    private static bool IsTurned(byte[] before, byte[] after, int turns)
    {
        try
        {
            var (old, now) = (Upright(before), Upright(after));
            return turns % 2 == 1 ? now == (old.Height, old.Width) : now == old;
        }
        catch (MagickException) { return false; }
    }

    private static (uint Width, uint Height) Upright(byte[] file)
    {
        using var image = new MagickImage(file);
        image.AutoOrient();
        return (image.Width, image.Height);
    }

    private static void WriteWhenFree(Action write)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { write(); return; }
            catch (IOException) when (attempt < WriteAttempts) { Thread.Sleep(RetryDelayMs); }
        }
    }
}
