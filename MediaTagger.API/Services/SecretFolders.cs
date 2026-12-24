using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Encrypts folders for the hidden album. A secret folder holds only its marker and, for each
/// file, <c>id.mtm</c> (what it is), <c>id.mtx</c> (the file) and its previews in <c>.mtthumbs</c>.
/// Anything else found there has been put in since, and is encrypted the next time it is looked at.
/// </summary>
public sealed partial class SecretFolders
{
    private const string ThumbFolderName = ".mtthumbs";
    private const string TagsFileName = "_tags.json";
    private const string PartSuffix = ".part";
    private const string OriginalKind = "original";
    /// <summary>Previews kept with each file: the name of the stream, and the longest side (0 for full size).</summary>
    private static readonly (string Kind, int Size)[] Previews = { ("480", 480), ("160", 160), ("full", 0) };

    private static readonly JsonSerializerOptions MetaJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>What a file was, known only to whoever can decrypt it.</summary>
    internal sealed record Meta(string Name, string Path, string Type, long Size, DateTime Modified, DateTime? Taken,
        FileTags Tags, List<string> Thumbs);

    private readonly SecretVault _vault;
    private readonly TagsService _tags;
    private readonly ExifService _exifReader;
    private readonly ExifCache _exif;
    private readonly FaceStore _faces;
    private readonly DuplicateStore _duplicates;
    private readonly ThumbnailService _thumbnails;
    private readonly OldDeviceVideo _videos;
    private readonly FileSystemService _fs;
    private readonly ILogger<SecretFolders> _logger;
    // One at a time: a listing must not encrypt the files a make-secret is in the middle of.
    private readonly SemaphoreSlim _gate = new(1, 1);

    public SecretFolders(SecretVault vault, TagsService tags, ExifService exifReader, ExifCache exif, FaceStore faces,
        DuplicateStore duplicates, ThumbnailService thumbnails, OldDeviceVideo videos, FileSystemService fs,
        ILogger<SecretFolders> logger)
    {
        _vault = vault;
        _tags = tags;
        _exifReader = exifReader;
        _exif = exif;
        _faces = faces;
        _duplicates = duplicates;
        _thumbnails = thumbnails;
        _videos = videos;
        _fs = fs;
        _logger = logger;
    }

    public static bool IsSecret(string folder) => File.Exists(Path.Combine(folder, SecretVault.MarkerName));

    /// <summary>True for anything below a secret folder, but not for the folder itself.</summary>
    public static bool IsInside(string path)
    {
        for (var dir = Path.GetDirectoryName(path); !string.IsNullOrEmpty(dir); dir = Path.GetDirectoryName(dir))
            if (IsSecret(dir)) return true;
        return false;
    }

    /// <summary>True when the folder, or one anywhere below it, is secret.</summary>
    public static bool HoldsSecret(string folder) =>
        IsSecret(folder) || Directory.EnumerateFiles(folder, SecretVault.MarkerName, new EnumerationOptions
        {
            // Hidden folders too, unlike by default; links are left alone.
            RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint, IgnoreInaccessible = true
        }).Any();

    /// <summary>
    /// Encrypts everything in a folder and deletes the originals. Again on a secret folder, it goes
    /// over what failed the last time. The code is missing, no_vault or nested when nothing was done.
    /// </summary>
    public async Task<SealResult> MakeSecretAsync(string rawPath)
    {
        var folder = Path.TrimEndingDirectorySeparator(Path.GetFullPath(rawPath));
        if (!Directory.Exists(folder)) return new SealResult { Code = "missing" };
        await _gate.WaitAsync();
        try
        {
            if (!IsSecret(folder))
            {
                // The vault must not end up encrypted with its own key.
                if (IsInside(folder) || HoldsSecret(folder) || StoredPath.IsUnder(_vault.Folder, folder))
                    return new SealResult { Code = "nested" };
                if (_vault.Load() is not { } vault) return new SealResult { Code = "no_vault" };
                // Tags that cannot be read would be lost with the file they are in.
                foreach (var tagged in TagsService.FoldersWithTags(folder)) _tags.ReadForWrite(tagged);
                // First of all, so that no scan picks up what is about to go.
                SecretVault.WriteMarker(folder, vault);
                _fs.Forget(folder);
            }
            return await SealAsync(folder);
        }
        finally { _gate.Release(); }
    }

    /// <summary>Encrypts whatever readable is in a secret folder.</summary>
    public async Task<SealResult> SealStraysAsync(string folder)
    {
        await _gate.WaitAsync();
        try { return await SealAsync(folder); }
        finally { _gate.Release(); }
    }

    /// <summary>The encrypted descriptions of the files in a secret folder. Null when it is not one.</summary>
    public async Task<SecretItemsResponse?> ListAsync(string rawPath)
    {
        var folder = Path.TrimEndingDirectorySeparator(Path.GetFullPath(rawPath));
        if (!IsSecret(folder)) return null;
        await _gate.WaitAsync();
        try
        {
            var response = new SecretItemsResponse { Failed = (await SealAsync(folder)).Failed };
            foreach (var file in Directory.EnumerateFiles(folder, "*.mtm"))
                if (IsId(Path.GetFileNameWithoutExtension(file)))
                    response.Items.Add(new SecretItem
                    {
                        Id = Path.GetFileNameWithoutExtension(file), Meta = Convert.ToBase64String(await File.ReadAllBytesAsync(file))
                    });
            return response;
        }
        finally { _gate.Release(); }
    }

    /// <summary>Where one encrypted stream lies, or null when there is no such.</summary>
    public static string? BlobPath(string folder, string? id, string? kind)
    {
        if (id == null || !IsId(id) || !IsSecret(folder)) return null;
        var path = kind == OriginalKind ? Path.Combine(folder, id + ".mtx")
            : Previews.Any(p => p.Kind == kind) ? Path.Combine(folder, ThumbFolderName, $"{id}.{kind}")
            : null;
        return File.Exists(path) ? path : null;
    }

    [GeneratedRegex(@"^[0-9a-f]{32}\z")]
    private static partial Regex IdPattern();
    private static bool IsId(string text) => IdPattern().IsMatch(text);

    /// <summary>What this class writes into a secret folder, finished or not.</summary>
    [GeneratedRegex(@"^[0-9a-f]{32}\.(mtm|mtx|480|160|full)(?<part>\.part)?\z")]
    private static partial Regex OwnPattern();

    /// <summary>Call under the gate.</summary>
    private async Task<SealResult> SealAsync(string folder)
    {
        var marker = SecretVault.ReadMarker(folder) ?? throw new IOException("The folder is not secret");
        // The folder's own key, not the vault's: everything in it opens with one.
        using var key = SecretCrypto.ImportPublicKey(marker.PublicKey) ?? throw new IOException("The key of the secret folder cannot be read");

        var result = new SealResult();
        await SealFolderAsync(folder, folder, key, result);

        // Every time, not only after encrypting: a scan that was under way may have added rows since.
        _faces.ForgetUnder(folder);
        _exif.ForgetUnder(folder);
        _duplicates.ForgetUnder(folder);
        if (result.Sealed > 0) _fs.Forget(folder);
        return result;
    }

    private async Task SealFolderAsync(string root, string folder, RSA key, SealResult result)
    {
        void Fail(string path, string reason)
        {
            _logger.LogDebug("Not encrypted: {Path}: {Msg}", path, reason);
            result.Failed.Add(Path.GetRelativePath(root, path).Replace('\\', '/'));
        }

        try
        {
            foreach (var sub in Directory.GetDirectories(folder))
            {
                var name = Path.GetFileName(sub);
                if (folder == root && name == ThumbFolderName) { DeleteUnfinished(sub); continue; }
                // Synology's own previews of the photos.
                if (name == "@eaDir") Directory.Delete(sub, recursive: true);
                else if (new DirectoryInfo(sub).LinkTarget != null) Fail(sub, "a link");
                else if (IsSecret(sub)) Fail(sub, "a secret folder of its own");
                else await SealFolderAsync(root, sub, key, result);
            }

            if (folder == root) DeleteUnfinished(folder);
            var tagsReadable = _tags.TryReadTagsFile(folder, out var tags);
            foreach (var file in Directory.GetFiles(folder))
            {
                var name = Path.GetFileName(file);
                if (folder == root && (name == SecretVault.MarkerName || OwnPattern().IsMatch(name))) continue;
                if (IsTagsFile(name)) continue;
                try
                {
                    if (name.Equals("Thumbs.db", StringComparison.OrdinalIgnoreCase)) { File.Delete(file); continue; }
                    if (!tagsReadable) { Fail(file, "its tags cannot be read"); continue; }
                    if (new FileInfo(file).LinkTarget != null) { Fail(file, "a link"); continue; }
                    var tagKey = tags.Files.Keys.FirstOrDefault(k => k.Equals(name, StoredPath.Comparison));
                    await SealFileAsync(root, file, tagKey == null ? null : tags.Files[tagKey], key);
                    result.Sealed++;
                }
                // Whatever is wrong with one file, the others still have to be hidden.
                catch (Exception ex) { Fail(file, ex.Message); }
            }

            if (tagsReadable) DropTags(folder, tags);
            else Fail(Path.Combine(folder, TagsFileName), "cannot be read");
            if (folder != root && !Directory.EnumerateFileSystemEntries(folder).Any()) Directory.Delete(folder);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { Fail(folder, ex.Message); }
    }

    private async Task SealFileAsync(string root, string file, FileTags? tags, RSA key)
    {
        var info = new FileInfo(file);
        var (size, modified) = (info.Length, info.LastWriteTimeUtc);
        var isMedia = LibraryIndex.IsMediaFile(file);
        var exif = isMedia ? _exifReader.ReadExif(file) : null;
        var frames = _faces.TryGet(file, size, modified.Ticks)?.Faces.Select(f => f.Time).OfType<double>().ToList();

        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var fileKey = RandomNumberGenerator.GetBytes(SecretCrypto.FileKeySize);
        var written = new List<string>();
        try
        {
            var thumbs = new List<string>();
            foreach (var (kind, side) in Previews)
            {
                if (!isMedia || (side == 0 && !_thumbnails.NeedsConversion(file))) continue;
                // Without a preview (no FFmpeg, a damaged file) the original is still kept safe.
                if (await _thumbnails.GetThumbnailPath(file, side) is not { } preview) continue;
                var target = Path.Combine(root, ThumbFolderName, $"{id}.{kind}");
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                written.Add(target);
                Encrypt(preview, target + PartSuffix, fileKey, kind);
                thumbs.Add(kind);
            }

            var original = Path.Combine(root, id + ".mtx");
            written.Add(original);
            var hash = Encrypt(file, original + PartSuffix, fileKey, OriginalKind);
            if (!hash.AsSpan().SequenceEqual(HashOfDecrypted(original + PartSuffix, fileKey)))
                throw new IOException("The encrypted copy does not match the original");
            info.Refresh();
            if (!info.Exists || info.Length != size || info.LastWriteTimeUtc != modified)
                throw new IOException("The file changed while it was being encrypted");

            var meta = new Meta(info.Name, Path.GetRelativePath(root, file).Replace('\\', '/'),
                isMedia ? LibraryIndex.GetMediaType(file) : "file", size, modified,
                tags?.DateTaken ?? exif?.DateTaken ?? (isMedia ? FileNameDate.Parse(info.Name) : null), tags ?? new FileTags(), thumbs);
            // Last, because a file is in the album once this is there.
            var description = Path.Combine(root, id + ".mtm");
            written.Add(description);
            WriteThrough(description + PartSuffix, SecretCrypto.SealMeta(key, fileKey, JsonSerializer.SerializeToUtf8Bytes(meta, MetaJson)));
            foreach (var path in written) File.Move(path + PartSuffix, path);

            // Both are found by the file's name, size and time, so they are looked up while it is there.
            var previews = _thumbnails.CachedCopies(file, frames);
            _videos.Forget(file);
            if (info.IsReadOnly) info.IsReadOnly = false;
            File.Delete(file);
            foreach (var preview in previews) TryDelete(preview);
        }
        catch
        {
            foreach (var path in written) { TryDelete(path); TryDelete(path + PartSuffix); }
            throw;
        }
        finally { CryptographicOperations.ZeroMemory(fileKey); }
    }

    /// <summary>Returns the hash of what was read.</summary>
    private static byte[] Encrypt(string from, string to, byte[] fileKey, string kind)
    {
        using var sha = SHA256.Create();
        using (var source = new FileStream(from, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var hashed = new CryptoStream(source, sha, CryptoStreamMode.Read))
        using (var target = new FileStream(to, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            SecretCrypto.EncryptStream(hashed, target, fileKey, kind);
            target.Flush(flushToDisk: true);
        }
        return sha.Hash!;
    }

    private static byte[] HashOfDecrypted(string path, byte[] fileKey)
    {
        using var sha = SHA256.Create();
        using (var source = File.OpenRead(path))
        using (var hashed = new CryptoStream(Stream.Null, sha, CryptoStreamMode.Write))
            SecretCrypto.DecryptStream(source, hashed, fileKey, OriginalKind);
        return sha.Hash!;
    }

    private static void WriteThrough(string path, byte[] bytes)
    {
        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        stream.Write(bytes);
        stream.Flush(flushToDisk: true);
    }

    /// <summary>Keeps the tags of files that could not be encrypted, and nothing about the ones that were.</summary>
    private void DropTags(string folder, TagsFile tags)
    {
        var path = Path.Combine(folder, TagsFileName);
        if (File.Exists(path))
        {
            var left = tags.Files.Where(t => File.Exists(Path.Combine(folder, t.Key))).ToDictionary(t => t.Key, t => t.Value);
            if (left.Count == 0) File.Delete(path);
            else if (left.Count < tags.Files.Count || tags.Removed != null)
                _tags.WriteTagsFile(folder, new TagsFile { Version = tags.Version, Files = left });
        }
        File.Delete(path + ".bak");
    }

    private static bool IsTagsFile(string name) =>
        name.Equals(TagsFileName, StringComparison.OrdinalIgnoreCase)
        || name.Equals(TagsFileName + ".bak", StringComparison.OrdinalIgnoreCase);

    /// <summary>Removes what a crash left half-written; its original is still there.</summary>
    private static void DeleteUnfinished(string folder)
    {
        foreach (var file in Directory.GetFiles(folder, "*" + PartSuffix))
            if (OwnPattern().Match(Path.GetFileName(file)).Groups["part"].Success) TryDelete(file);
    }

    private static void TryDelete(string path)
    {
        try { File.Delete(path); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* best effort */ }
    }
}
