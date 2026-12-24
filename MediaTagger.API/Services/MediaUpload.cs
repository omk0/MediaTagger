using System.Globalization;

namespace MediaTagger.API.Services;

/// <summary>
/// Where an uploaded file ended up. <see cref="Existed"/> means the same file was there
/// already and nothing was added; <see cref="Undated"/>, that it was to be named by its
/// capture date and has none, so it kept its own name.
/// </summary>
public sealed record UploadResult(string Path, bool Existed, bool Undated);

/// <summary>Takes photos and videos from a phone or tablet into a library folder.</summary>
public class MediaUpload
{
    private const string TempPrefix = ".mt-upload-";
    private const int MaxNameLength = 150;
    // What Windows refuses, on any system: a NAS folder is opened from Windows too.
    private const string Forbidden = "<>:\"/\\|?*";

    private readonly ExifService _exif;
    private readonly TagsService _tags;
    private readonly FileSystemService _files;
    // Two files must not settle on one free name.
    private readonly SemaphoreSlim _naming = new(1, 1);

    public MediaUpload(ExifService exif, TagsService tags, FileSystemService files)
    {
        _exif = exif;
        _tags = tags;
        _files = files;
    }

    /// <summary>
    /// Writes the file into <paramref name="folder"/>; nothing there is ever overwritten.
    /// Null when it is empty or not a photo or video. <paramref name="modified"/> is the
    /// file's time on the device, which would otherwise become the time of the upload.
    /// </summary>
    public async Task<UploadResult?> SaveAsync(Stream content, string folder, string? fileName, DateTime? modified,
        bool nameByDate, CancellationToken cancel)
    {
        if (SafeName(fileName) is not { } name) return null;

        DropAbandoned(folder);
        // Beside its destination, so that taking its name is a rename, and under a name no listing shows.
        var temp = Path.Combine(folder, $"{TempPrefix}{Guid.NewGuid():N}.tmp");
        try
        {
            await using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1 << 17, useAsync: true))
            {
                await content.CopyToAsync(file, 1 << 17, cancel);
                if (file.Length == 0) return null;
            }

            var undated = false;
            // A name with a date in it says when already.
            if (nameByDate && FileNameDate.Parse(name) == null)
            {
                if (_exif.ReadExif(temp)?.DateTaken is { } taken) name = DatedName(taken, name);
                else undated = true;
            }
            if (modified is { Year: >= 1980 } time && time < DateTime.UtcNow.AddDays(1)) File.SetLastWriteTimeUtc(temp, time);

            await _naming.WaitAsync(cancel);
            try
            {
                var (path, same) = await FreePath(temp, folder, name, cancel);
                if (!same) File.Move(temp, path);
                return new UploadResult(path, same, undated && !same);
            }
            finally { _naming.Release(); }
        }
        finally
        {
            if (File.Exists(temp)) TryDelete(temp);
            _files.InvalidateFolder(folder);
        }
    }

    /// <summary>The date in front of the name the camera gave: 2025_10_12_16_07_IMG_0898.HEIC.</summary>
    internal static string DatedName(DateTime taken, string name) =>
        taken.ToString("yyyy_MM_dd_HH_mm_", CultureInfo.InvariantCulture) + name;

    /// <summary>The device's name without folders or characters a disk refuses; null when it is not media.</summary>
    internal static string? SafeName(string? raw)
    {
        var name = raw ?? "";
        name = name[(name.LastIndexOfAny(new[] { '/', '\\' }) + 1)..];
        // Apple devices may send й and ї as two characters each.
        name = string.Concat(name.Normalize().Select(ch => char.IsControl(ch) || Forbidden.Contains(ch) ? '_' : ch))
            .Trim().TrimStart('.');
        if (!LibraryIndex.IsMediaFile(name)) return null;
        var ext = Path.GetExtension(name);
        var stem = Path.GetFileNameWithoutExtension(name).Trim();
        if (stem.Length == 0) stem = "file";
        return (stem.Length > MaxNameLength ? stem[..MaxNameLength] : stem) + ext;
    }

    /// <summary>
    /// The name itself or the first free "name (2)". <c>Same</c> when a file on the way there
    /// is this very one: sending the whole camera roll again adds only what is new.
    /// </summary>
    private async Task<(string Path, bool Same)> FreePath(string temp, string folder, string name, CancellationToken cancel)
    {
        var tags = _tags.ReadTagsFile(folder);
        for (var n = 1; ; n++)
        {
            var candidate = n == 1 ? name : $"{Path.GetFileNameWithoutExtension(name)} ({n}){Path.GetExtension(name)}";
            var path = Path.Combine(folder, candidate);
            if (File.Exists(path))
            {
                if (await SameBytes(temp, path, cancel)) return (path, true);
            }
            // Tags left by a deleted file of this name would land on a different photo.
            else if (!Directory.Exists(path) && TagsService.PeekRemoved(tags, candidate) == null
                && !tags.Files.Keys.Any(k => k.Equals(candidate, StoredPath.Comparison)))
                return (path, false);
        }
    }

    private static async Task<bool> SameBytes(string first, string second, CancellationToken cancel)
    {
        if (new FileInfo(first).Length != new FileInfo(second).Length) return false;
        await using var a = Read(first);
        await using var b = Read(second);
        var left = new byte[1 << 17];
        var right = new byte[1 << 17];
        while (true)
        {
            var read = await a.ReadAtLeastAsync(left, left.Length, throwOnEndOfStream: false, cancel);
            var other = await b.ReadAtLeastAsync(right, right.Length, throwOnEndOfStream: false, cancel);
            if (read != other || !left.AsSpan(0, read).SequenceEqual(right.AsSpan(0, other))) return false;
            if (read == 0) return true;
        }
    }

    private static FileStream Read(string path) =>
        new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1, useAsync: true);

    /// <summary>What was being received when the API was closed. Nothing would ever show it, or free the space.</summary>
    private static void DropAbandoned(string folder)
    {
        foreach (var file in Directory.EnumerateFiles(folder, TempPrefix + "*.tmp"))
            if (File.GetLastWriteTimeUtc(file) < DateTime.UtcNow.AddDays(-1)) TryDelete(file);
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* the next upload tries again */ }
    }
}
