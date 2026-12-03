namespace MediaTagger.API.Services;

/// <summary>
/// Decides where generated data lives. Everything the app derives from the library —
/// thumbnails, the face and EXIF databases, the network key — goes into one folder,
/// ".cache" in the solution, so it is easy to find and safe to delete, and never onto
/// the media drives themselves, which may be read-only, removable, or short on space.
/// </summary>
public class CacheLocator
{
    /// <summary>The cache folder's name when it sits in the solution.</summary>
    private const string FolderName = ".cache";

    /// <summary>
    /// Files earlier versions kept beside the solution (or in a chosen cache folder) rather
    /// than in the cache: the network key and certificate. A new key or certificate would
    /// lock out every PC that knows the old ones, so they are moved, never remade.
    /// </summary>
    private static readonly string[] FormerLooseFiles = { "access-key.txt", "api-cert.pfx" };

    private readonly string _root;
    // The folder the old layout was relative to: the solution, or a chosen cache folder itself.
    private readonly string _former;
    private readonly ILogger<CacheLocator> _logger;

    public CacheLocator(IHostEnvironment env, IConfiguration config, ILogger<CacheLocator> logger)
    {
        _logger = logger;
        (_root, _former) = Resolve(env.ContentRootPath, config["MediaTagger:CacheRoot"], logger);
        _logger.LogInformation("Cache folder: {Path}", _root);
    }

    /// <summary>
    /// The folder for generated data. A configured path wins; otherwise ".cache" in the
    /// solution, then LocalAppData. Files an earlier version left elsewhere move into it.
    /// </summary>
    public static string ResolveRoot(string contentRootPath, string? configured, ILogger? logger = null) =>
        Resolve(contentRootPath, configured, logger).Root;

    private static (string Root, string Former) Resolve(string contentRootPath, string? configured, ILogger? logger)
    {
        string root, former;
        if (!string.IsNullOrWhiteSpace(configured))
        {
            root = former = Path.GetFullPath(configured);
            Directory.CreateDirectory(root);
        }
        else
        {
            former = Directory.GetParent(contentRootPath)?.FullName ?? contentRootPath;
            root = Path.Combine(former, FolderName);
            if (!IsWritable(root, out var reason))
            {
                var fallback = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MediaTagger");
                Directory.CreateDirectory(fallback);
                logger?.LogWarning("Cannot use {Preferred} for cache data ({Reason}), falling back to {Fallback}",
                    root, reason, fallback);
                root = former = fallback;
            }
        }

        foreach (var name in FormerLooseFiles)
            MoveFile(Path.Combine(former, name), Path.Combine(root, name), logger, copyIfStuck: true);
        return (root, former);
    }

    /// <summary>
    /// Returns (creating if needed) a named folder in the cache. One an earlier version
    /// kept beside it as <paramref name="formerName"/> is moved in first.
    /// </summary>
    public string GetDirectory(string name, string? formerName = null)
    {
        var path = Path.Combine(_root, name);
        var former = formerName == null ? null : Path.Combine(_former, formerName);
        if (former != null && !Directory.Exists(path) && Directory.Exists(former))
        {
            try
            {
                Directory.Move(former, path);
                _logger.LogInformation("Moved {From} to {To}", former, path);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // An older copy of the app still running has files open in it. Better to use
                // it where it is this time than to start over empty; the next start moves it.
                _logger.LogWarning("Could not move {From} to {To}, using it where it is: {Msg}", former, path, ex.Message);
                return former;
            }
        }

        Directory.CreateDirectory(path);
        return path;
    }

    /// <summary>
    /// Returns the full path for a file in the cache. A database an earlier version kept in
    /// a ".cache" folder inside a chosen cache folder is moved up first, journal and all.
    /// </summary>
    public string GetFilePath(string fileName)
    {
        var path = Path.Combine(_root, fileName);
        var former = Path.Combine(_former, FolderName, fileName);
        if (File.Exists(path) || !File.Exists(former)) return path;

        // Still open in an older copy of the app. Starting a new, empty database here would
        // strand the old one for good, so it is used where it is until it can move.
        if (!MoveFile(former, path, _logger)) return former;
        foreach (var suffix in new[] { "-wal", "-shm" })
            MoveFile(former + suffix, path + suffix, _logger);
        var dir = Path.GetDirectoryName(former)!;
        if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        return path;
    }

    /// <summary>
    /// Moves a file left by an earlier version, unless it is already in place. When it
    /// cannot be moved, <paramref name="copyIfStuck"/> copies it instead. True when it is now at <paramref name="to"/>.
    /// </summary>
    private static bool MoveFile(string from, string to, ILogger? logger, bool copyIfStuck = false)
    {
        if (string.Equals(Path.GetFullPath(from), Path.GetFullPath(to), StringComparison.OrdinalIgnoreCase)
            || !File.Exists(from) || File.Exists(to))
            return false;
        try
        {
            File.Move(from, to);
            logger?.LogInformation("Moved {From} to {To}", from, to);
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            if (copyIfStuck)
                try
                {
                    File.Copy(from, to);
                    logger?.LogWarning("Could not move {From}, copied it to {To}: {Msg}", from, to, ex.Message);
                    return true;
                }
                catch (Exception copyEx) when (copyEx is IOException or UnauthorizedAccessException) { ex = copyEx; }
            logger?.LogWarning("Could not move {From} to {To}: {Msg}", from, to, ex.Message);
            return false;
        }
    }

    private static bool IsWritable(string directory, out string reason)
    {
        try
        {
            Directory.CreateDirectory(directory);

            // CreateDirectory also succeeds on a read-only location, so prove it.
            var probe = Path.Combine(directory, $".write-probe-{Guid.NewGuid():N}");
            File.WriteAllBytes(probe, Array.Empty<byte>());
            File.Delete(probe);
            reason = "";
            return true;
        }
        catch (Exception ex)
        {
            reason = ex.Message;
            return false;
        }
    }
}
