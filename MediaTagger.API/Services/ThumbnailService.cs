using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using ImageMagick;
using Xabe.FFmpeg;

namespace MediaTagger.API.Services;

public class ThumbnailService
{
    private static readonly HashSet<string> VideoExtensions = new(StringComparer.OrdinalIgnoreCase)
        { ".mp4", ".mov", ".avi", ".mkv", ".wmv", ".m4v", ".webm", ".mts", ".m2ts", ".3gp" };

    private static readonly HashSet<string> HeicExtensions = new(StringComparer.OrdinalIgnoreCase)
        { ".heic", ".heif" };

    /// <summary>Marks an in-progress conversion; the .jpg tail tells FFmpeg what to write.</summary>
    private const string TempSuffix = ".part.jpg";
    /// <summary>Matches every in-progress file, including the two-pass intermediate.</summary>
    private const string TempGlob = "*.part*.jpg";
    /// <summary>Folder in the cache; earlier versions kept it beside it as <see cref="FormerFolderName"/>.</summary>
    private const string CacheFolderName = "thumbnails";
    private const string FormerFolderName = ".thumbnails";
    /// <summary>How much of an FFmpeg error to keep when logging it.</summary>
    private const int ErrorTailLength = 400;
    /// <summary>
    /// The size grids ask for. Anything smaller is cut from this one instead of from
    /// the original, which for a video or a HEIC is the expensive part all over again.
    /// </summary>
    private const int BaseSize = 480;
    /// <summary>Rendition small faces are cropped from; matches what face analysis looks at.</summary>
    private const int FaceSourceSize = 1280;
    /// <summary>
    /// Rendition small faces are cropped from when looked at up close: the viewer's own,
    /// so it is usually there already. Big to keep, hence not for the small face pictures.
    /// </summary>
    private const int CloseUpSourceSize = 2560;
    /// <summary>A crop asked for bigger than this is a close-up.</summary>
    private const int CloseUpFrom = 320;
    private const int DefaultCacheGb = 10;
    private const long BytesPerGb = 1024L * 1024 * 1024;
    /// <summary>
    /// Renditions bigger than this (the viewer's, a converted HEIC) are cheap to lose and
    /// expensive to keep, so they are counted as this much older when the cache is trimmed.
    /// </summary>
    private const long LargeEntryBytes = 250 * 1024;
    private static readonly TimeSpan LargeEntryPenalty = TimeSpan.FromDays(30);
    /// <summary>A hit refreshes an entry's age at most this often, so reading is not writing.</summary>
    private static readonly TimeSpan TouchEvery = TimeSpan.FromDays(1);

    private readonly string _cacheDir;
    private readonly ILogger<ThumbnailService> _logger;
    private readonly SettingsService _settings;
    private readonly Timer _trimTimer;
    private readonly object _trimGate = new();
    private readonly bool _ffmpegAvailable;

    // One conversion at a time per cache entry. A gallery mounting fires a burst of
    // requests and the same file can be asked for from several panels at once —
    // without this they all shell out to FFmpeg and clobber each other's output.
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _entryLocks = new();

    // Hard cap on conversions running at once, in-process or FFmpeg. A folder of
    // HEIC files would otherwise start one per tile and starve the machine, which is
    // what makes thumbnails fail intermittently under load.
    private readonly SemaphoreSlim _workSlots = new(Math.Max(2, Environment.ProcessorCount / 2));

    public ThumbnailService(ILogger<ThumbnailService> logger, CacheLocator locator, IConfiguration config,
        SettingsService settings)
    {
        _logger = logger;
        _settings = settings;
        _cacheDir = locator.GetDirectory(CacheFolderName, FormerFolderName);
        _logger.LogInformation("Thumbnail cache: {Path}", _cacheDir);
        CleanupStaleTempFiles();
        // Trimmed a little after start and then every hour, and at once when the limit changes:
        // a cache that is only looked at on startup grows for as long as the app stays open.
        _trimTimer = new Timer(_ => TrimCache(), null, TimeSpan.FromSeconds(30), TimeSpan.FromHours(1));
        _settings.Changed += (before, after) =>
        {
            if (before.ThumbnailCacheGb != after.ThumbnailCacheGb) _ = Task.Run(TrimCache);
        };

        // The slots above already spread work across cores; letting each conversion
        // fan out as well only makes them fight.
        ResourceLimits.Thread = 1;

        var configuredFfmpeg = config["MediaTagger:FfmpegDirectory"];
        var ffmpegDir = UsableFfmpegDirectory(configuredFfmpeg);
        if (ffmpegDir == null && !string.IsNullOrWhiteSpace(configuredFfmpeg))
            _logger.LogWarning("FFmpeg directory {Path} needs both ffmpeg and ffprobe; searching other locations", configuredFfmpeg);
        ffmpegDir ??= FindFfmpegDirectory();
        if (!string.IsNullOrEmpty(ffmpegDir))
        {
            // Always pin the directory explicitly — leaving it unset makes Xabe resolve
            // the executable relative to the working directory, which is not where
            // FFmpeg lives when the API is launched by Electron.
            FFmpeg.SetExecutablesPath(ffmpegDir);
            _ffmpegAvailable = true;
            _logger.LogInformation("FFmpeg found at: {Path}", ffmpegDir);
        }
        else
        {
            _ffmpegAvailable = false;
            _logger.LogWarning("FFmpeg not found. Video thumbnails will not work. Install FFmpeg and add to PATH.");
        }
    }

    /// <summary>Where ffmpeg and ffprobe are; null without them.</summary>
    public string? FfmpegDirectory => _ffmpegAvailable ? FFmpeg.ExecutablesPath : null;

    /// <summary>True for formats no browser can decode — these are useless without a conversion.</summary>
    public bool NeedsConversion(string filePath)
    {
        var ext = Path.GetExtension(filePath);
        return HeicExtensions.Contains(ext) || VideoExtensions.Contains(ext);
    }

    /// <summary>
    /// Path to a cached JPEG for <paramref name="filePath"/>, or null when none is needed
    /// or none could be produced. <paramref name="maxSize"/> bounds the longest edge;
    /// pass 0 for a full-resolution conversion. For a video, <paramref name="at"/> picks the
    /// frame (seconds in); without it the usual cover frame is used. <paramref name="square"/>
    /// keeps only the middle, and <paramref name="maxSize"/> is then the side, below the grid's size.
    /// </summary>
    public async Task<string?> GetThumbnailPath(string filePath, int maxSize = 0, CancellationToken cancel = default,
        double? at = null, bool square = false)
    {
        var ext = Path.GetExtension(filePath);
        var isVideo = VideoExtensions.Contains(ext);
        var isHeic = HeicExtensions.Contains(ext);

        // Browser-readable images only need a cache entry when we are downscaling them.
        if (!isVideo && !isHeic && maxSize <= 0) return null;
        if (isVideo && !_ffmpegAvailable) return null;
        if (!isVideo) at = null;

        var cachePath = GetCachePath(filePath, maxSize, at, square);
        if (IsCacheValid(cachePath, filePath)) { Touch(cachePath); return cachePath; }
        // Made under the old, path-based name before a rename or move: it is still the right picture.
        if (!square && AdoptLegacyEntry(filePath, maxSize, at, cachePath)) return cachePath;

        // Small previews are cut from the grid-sized one, which the gallery has
        // usually made already and which is a few kilobytes to decode.
        string? basePath = null;
        if (maxSize > 0 && maxSize < BaseSize)
            basePath = await GetThumbnailPath(filePath, BaseSize, cancel, at);
        // Only that one is ever cut square.
        if (square && basePath == null) return null;

        // A tile that scrolled away while waiting gives up its place here, so the
        // ones still on screen are not queued behind it.
        var gate = _entryLocks.GetOrAdd(cachePath, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancel);
        try
        {
            // Someone else may have produced it while we waited on the gate.
            if (IsCacheValid(cachePath, filePath)) return cachePath;

            // Keep the .jpg tail: FFmpeg picks the output format from the extension.
            var tempPath = cachePath + "." + Guid.NewGuid().ToString("N")[..8] + TempSuffix;
            try
            {
                await _workSlots.WaitAsync(cancel);
                try
                {
                    if (basePath != null) await Task.Run(() => RenderInProcess(basePath, tempPath, maxSize, square));
                    else if (isVideo && at != null) await SnapshotAsync(filePath, tempPath, at.Value, maxSize);
                    else if (isVideo) await ExtractVideoFrameAsync(filePath, tempPath, maxSize);
                    else await RenderImageAsync(filePath, tempPath, maxSize, isHeic);
                }
                finally { _workSlots.Release(); }

                // Caching an empty result would break the thumbnail permanently,
                // since the cache entry is newer than the source.
                if (!HasContent(tempPath))
                {
                    _logger.LogWarning("Thumbnail produced no output for {Path}", filePath);
                    return null;
                }

                // Deleted or encrypted meanwhile; a preview of it must not outlive it.
                if (!File.Exists(filePath)) return null;

                // Publish atomically so a parallel request never reads a half-written JPEG.
                File.Move(tempPath, cachePath, overwrite: true);
                return cachePath;
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception ex)
            {
                _logger.LogWarning("Thumbnail failed for {Path}: {Msg}", filePath, Summarize(ex));
                return null;
            }
            finally
            {
                TryDelete(tempPath);
            }
        }
        finally
        {
            gate.Release();
            // Drop the gate once nobody holds it, so the dictionary does not grow with the
            // library. A racing caller may briefly get a fresh gate and convert twice —
            // harmless, because publishing is atomic.
            if (gate.CurrentCount == 1)
                _entryLocks.TryRemove(new KeyValuePair<string, SemaphoreSlim>(cachePath, gate));
        }
    }

    /// <summary>
    /// A square JPEG around a face (box relative to the upright picture), for the face
    /// pickers. Big faces are cut from the grid thumbnail, which usually exists already;
    /// small ones need the detail of a larger rendition, and a close-up of one a larger still. A face found in a video is cut
    /// from the frame it was seen in, <paramref name="at"/> seconds in.
    /// </summary>
    public async Task<byte[]?> GetFaceCropAsync(string filePath, float x, float y, float w, float h, int size,
        double? at = null, CancellationToken cancel = default)
    {
        var face = Math.Max(w, h);
        var enough = size * 0.75;
        var sourceSize = face * BaseSize >= enough ? BaseSize
            : size <= CloseUpFrom || face * FaceSourceSize >= enough ? FaceSourceSize
            : CloseUpSourceSize;
        var source = await GetThumbnailPath(filePath, sourceSize, cancel, at);
        if (source == null) return null;

        return await Task.Run(() =>
        {
            using var image = new MagickImage(source);
            var cx = (x + w / 2) * image.Width;
            var cy = (y + h / 2) * image.Height;
            // Some room around the face reads better than a tight box, and never
            // more than the picture itself has.
            var side = Math.Min(Math.Max(w * image.Width, h * image.Height) * 1.5f, Math.Min(image.Width, image.Height));
            var left = Math.Clamp(cx - side / 2, 0, image.Width - side);
            var top = Math.Clamp(cy - side / 2, 0, image.Height - side);

            image.Crop(new MagickGeometry((int)left, (int)top, (uint)Math.Max(1, side), (uint)Math.Max(1, side)));
            image.ResetPage();
            if (image.Width > size) image.Resize((uint)size, (uint)size);
            image.Quality = 85;
            image.Format = MagickFormat.Jpeg;
            return image.ToByteArray();
        }, cancel);
    }

    /// <summary>
    /// One frame of a video, <paramref name="seconds"/> in, as JPEG bytes. Not cached:
    /// face analysis looks at many frames once each, and keeping them would push the
    /// grid's thumbnails out of the cache.
    /// </summary>
    public async Task<byte[]?> GrabVideoFrameAsync(string videoPath, double seconds, int maxSize,
        CancellationToken cancel = default)
    {
        if (!_ffmpegAvailable) return null;

        // Named like any other in-progress file, so a crash mid-grab leaves nothing behind for long.
        var tempPath = Path.Combine(_cacheDir, "frame." + Guid.NewGuid().ToString("N")[..8] + TempSuffix);
        try
        {
            await _workSlots.WaitAsync(cancel);
            try { await SnapshotAsync(videoPath, tempPath, seconds, maxSize); }
            finally { _workSlots.Release(); }

            return HasContent(tempPath) ? await File.ReadAllBytesAsync(tempPath, cancel) : null;
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            _logger.LogDebug("Could not grab frame {Seconds}s of {Path}: {Msg}", seconds, videoPath, Summarize(ex));
            return null;
        }
        finally
        {
            TryDelete(tempPath);
        }
    }

    /// <summary>Length of a video in seconds, or 0 when it cannot be told.</summary>
    public async Task<double> GetVideoDurationAsync(string videoPath)
    {
        if (!_ffmpegAvailable) return 0;
        try
        {
            var mediaInfo = await FFmpeg.GetMediaInfo(videoPath);
            return Math.Max(0, mediaInfo.Duration.TotalSeconds);
        }
        catch (Exception ex)
        {
            _logger.LogDebug("Could not probe {Path}: {Msg}", videoPath, ex.Message);
            return 0;
        }
    }

    /// <summary>
    /// Size of a picture whose own headers did not give it, asked from the tools that make its
    /// preview. Slower than reading the headers (a process per video), so only the last resort.
    /// </summary>
    public async Task<Models.PictureSize?> MeasureAsync(string filePath, CancellationToken cancel = default)
    {
        await _workSlots.WaitAsync(cancel);
        try
        {
            if (VideoExtensions.Contains(Path.GetExtension(filePath)))
            {
                if (!_ffmpegAvailable) return null;
                // Asked directly: Xabe's own Rotation knows only the old "rotate" tag, not the
                // display matrix FFmpeg reports now, and says 0 for every phone video.
                return ParseProbe(await Probe.New().Start(
                    "-v error -select_streams v:0 -show_entries stream=width,height:stream_tags=rotate:stream_side_data=rotation " +
                    $"-of json \"{filePath}\"", cancel));
            }

            var info = new MagickImageInfo(filePath);
            if (info.Width == 0 || info.Height == 0) return null;
            return info.Orientation >= Orientation.LeftTop
                ? new Models.PictureSize((int)info.Height, (int)info.Width)
                : new Models.PictureSize((int)info.Width, (int)info.Height);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            _logger.LogDebug("Could not measure {Path}: {Msg}", filePath, Summarize(ex));
            return null;
        }
        finally { _workSlots.Release(); }
    }

    /// <summary>Size of the first video stream in ffprobe's JSON, turned the way FFmpeg turns the frame.</summary>
    internal static Models.PictureSize? ParseProbe(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        using var document = JsonDocument.Parse(json);
        if (!document.RootElement.TryGetProperty("streams", out var streams) || streams.GetArrayLength() == 0) return null;
        var stream = streams[0];
        if (!stream.TryGetProperty("width", out var w) || !stream.TryGetProperty("height", out var h)) return null;
        var (width, height) = (w.GetInt32(), h.GetInt32());
        if (width <= 0 || height <= 0) return null;

        double degrees = 0;
        if (stream.TryGetProperty("side_data_list", out var sideData))
            foreach (var item in sideData.EnumerateArray())
                if (item.TryGetProperty("rotation", out var rotation) && rotation.TryGetDouble(out var turned))
                    degrees = turned;
        if (degrees == 0 && stream.TryGetProperty("tags", out var tags) && tags.TryGetProperty("rotate", out var rotate))
            double.TryParse(rotate.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out degrees);

        return (int)Math.Round(Math.Abs(degrees) / 90) % 2 == 1
            ? new Models.PictureSize(height, width)
            : new Models.PictureSize(width, height);
    }

    /// <summary>
    /// Named from what the picture is — the file's name, size and time — rather than where
    /// it lives, so a rename or a move does not throw away every preview under it.
    /// </summary>
    private string GetCachePath(string filePath, int maxSize, double? at = null, bool square = false)
    {
        FileInfo info;
        try { info = new FileInfo(filePath); }
        catch { return GetLegacyCachePath(filePath, maxSize, at); }
        if (!info.Exists) return GetLegacyCachePath(filePath, maxSize, at);

        var identity = $"{info.Name.ToLowerInvariant()}|{info.Length}|{info.LastWriteTimeUtc.Ticks}|{maxSize}{FrameKey(at)}{(square ? "|square" : "")}";
        var cacheKey = Convert.ToHexString(
            System.Security.Cryptography.MD5.HashData(System.Text.Encoding.UTF8.GetBytes(identity)));
        return Path.Combine(_cacheDir, "f" + cacheKey + ".jpg");
    }

    /// <summary>
    /// Every size anything asks for: full, the client's 160, 480 and 2560, the faces' 1280, and
    /// the old-browser pages' 100, 240 and 1600. One missing here outlives a file made secret.
    /// </summary>
    private static readonly int[] KnownSizes = { 0, 100, 160, 240, BaseSize, FaceSourceSize, 1600, CloseUpSourceSize };

    /// <summary>
    /// The previews there are of a file, including of the given moments of a video. Has to be
    /// asked while the file is still there: they are named from its size and time.
    /// </summary>
    public List<string> CachedCopies(string filePath, IEnumerable<double>? moments) =>
        (moments ?? Array.Empty<double>()).Select(m => (double?)m).Prepend(null)
            .SelectMany(at => KnownSizes.SelectMany(size => new[]
                { GetCachePath(filePath, size, at), GetLegacyCachePath(filePath, size, at) }))
            .Where(File.Exists).Distinct().ToList();

    /// <summary>The name previews had when they were named from the path.</summary>
    internal string GetLegacyCachePath(string filePath, int maxSize, double? at = null)
    {
        var normalized = filePath;
        try { normalized = Path.GetFullPath(filePath); } catch { /* keep the raw path */ }
        if (OperatingSystem.IsWindows()) normalized = normalized.ToLowerInvariant();

        var cacheKey = Convert.ToHexString(
            System.Security.Cryptography.MD5.HashData(
                System.Text.Encoding.UTF8.GetBytes(normalized + "|" + maxSize + FrameKey(at))));
        return Path.Combine(_cacheDir, cacheKey + ".jpg");
    }

    private bool AdoptLegacyEntry(string filePath, int maxSize, double? at, string cachePath)
    {
        var legacy = GetLegacyCachePath(filePath, maxSize, at);
        if (legacy == cachePath || !IsCacheValid(legacy, filePath)) return false;
        try
        {
            File.Move(legacy, cachePath, overwrite: true);
            return true;
        }
        catch (IOException) { return IsCacheValid(cachePath, filePath); }
    }

    /// <summary>Marks an entry as used just now, so trimming drops what has not been looked at for longest.</summary>
    private static void Touch(string cachePath)
    {
        try
        {
            if (DateTime.UtcNow - File.GetLastWriteTimeUtc(cachePath) > TouchEvery)
                File.SetLastWriteTimeUtc(cachePath, DateTime.UtcNow);
        }
        catch { /* a busy file keeps its age */ }
    }

    private long LimitBytes()
    {
        var gb = _settings.Get().ThumbnailCacheGb;
        return Math.Clamp(gb <= 0 ? DefaultCacheGb : gb, 1, 1000) * BytesPerGb;
    }

    private IEnumerable<FileInfo> Entries() =>
        new DirectoryInfo(_cacheDir).EnumerateFiles("*.jpg").Where(e => !e.Name.Contains(".part", StringComparison.Ordinal));

    /// <summary>How much the preview cache holds and the most it may.</summary>
    public (long Bytes, int Files, long LimitBytes) CacheInfo()
    {
        long bytes = 0;
        var files = 0;
        foreach (var entry in Entries()) { bytes += entry.Length; files++; }
        return (bytes, files, LimitBytes());
    }

    /// <summary>Removes every preview. They are rebuilt as they are asked for.</summary>
    public int ClearCache()
    {
        var removed = 0;
        foreach (var entry in Entries().ToList())
        {
            try { entry.Delete(); removed++; } catch { /* in use right now */ }
        }
        return removed;
    }

    /// <summary>Millisecond precision; the cover frame keeps the key it always had.</summary>
    private static string FrameKey(double? at) =>
        at == null ? "" : "|t" + Math.Round(at.Value * 1000).ToString(CultureInfo.InvariantCulture);

    /// <summary>
    /// FFmpeg attaches its whole version banner and input dump to every error. Keep the
    /// tail, which is where the actual reason is, so one failure is not a screen of log.
    /// </summary>
    private static string Summarize(Exception ex)
    {
        var message = ex.Message.ReplaceLineEndings(" ").Trim();
        return message.Length <= ErrorTailLength ? message : "..." + message[^ErrorTailLength..];
    }

    /// <summary>FFmpeg leaves a zero-byte file behind when it bails out mid-run.</summary>
    private static bool HasContent(string path)
    {
        var info = new FileInfo(path);
        return info.Exists && info.Length > 0;
    }

    private static bool IsCacheValid(string cachePath, string sourcePath)
    {
        var cached = new FileInfo(cachePath);
        return cached.Exists
            && cached.Length > 0
            && cached.LastWriteTimeUtc >= File.GetLastWriteTimeUtc(sourcePath);
    }

    /// <summary>Fits the image inside maxSize x maxSize without upscaling or changing the aspect ratio.</summary>
    private static string ScaleFilter(int maxSize) =>
        $"scale=w='min({maxSize},iw)':h='min({maxSize},ih)':force_original_aspect_ratio=decrease:flags=lanczos";

    /// <summary>
    /// Stills are decoded in this process: starting FFmpeg costs more than the
    /// conversion itself for a typical photo. FFmpeg stays as the fallback for
    /// anything the decoder refuses.
    /// </summary>
    private async Task RenderImageAsync(string source, string outJpeg, int maxSize, bool isHeic)
    {
        try
        {
            await Task.Run(() => RenderInProcess(source, outJpeg, maxSize));
            if (HasContent(outJpeg)) return;
        }
        catch (Exception ex) when (_ffmpegAvailable)
        {
            _logger.LogDebug("In-process conversion of {Path} failed, falling back to FFmpeg: {Msg}",
                source, Summarize(ex));
        }

        if (!_ffmpegAvailable) return;
        TryDelete(outJpeg);
        await ConvertImageAsync(source, outJpeg, maxSize, isHeic);
    }

    private static void RenderInProcess(string source, string outJpeg, int maxSize, bool square = false)
    {
        var settings = new MagickReadSettings();
        // Lets the JPEG decoder skip detail the thumbnail would throw away anyway.
        // It stops at the last power-of-two step still at least this big, so the
        // resize below always has something to work with.
        if (maxSize > 0)
            settings.SetDefine(MagickFormat.Jpeg, "size", $"{maxSize}x{maxSize}");

        using var image = new MagickImage(source, settings);

        // Phones record rotation as a flag; bake it in before the flag is stripped.
        image.AutoOrient();

        if (square)
        {
            var side = Math.Min(image.Width, image.Height);
            image.Crop(side, side, Gravity.Center);
            image.ResetPage();
        }

        if (maxSize > 0 && (image.Width > maxSize || image.Height > maxSize))
            image.Thumbnail((uint)maxSize, (uint)maxSize);

        if (image.HasAlpha)
        {
            // JPEG has no transparency; without a backdrop it comes out black.
            image.BackgroundColor = MagickColors.White;
            image.Alpha(AlphaAction.Remove);
        }

        image.Strip();
        image.Quality = maxSize > 0 ? 82u : 92u;
        image.Format = MagickFormat.Jpeg;
        image.Write(outJpeg);
    }

    /// <summary>FFmpeg converts HEIC → JPEG natively, no libheif needed.</summary>
    private async Task ConvertImageAsync(string source, string outJpeg, int maxSize, bool isHeic)
    {
        // An iPhone HEIC stores the picture as a grid of tiles, which FFmpeg exposes as
        // a stream group. Scaling that group inside one filtergraph does the whole job
        // in a single process; files without a grid fail here and take the path below.
        if (isHeic && maxSize > 0)
        {
            try
            {
                await RunGridConversionAsync(source, outJpeg, maxSize);
                if (HasContent(outJpeg)) return;
            }
            catch (Exception ex)
            {
                _logger.LogDebug("Single-pass conversion of {Path} failed: {Msg}", source, Summarize(ex));
            }
            TryDelete(outJpeg);
        }

        try
        {
            await RunImageConversionAsync(source, outJpeg, maxSize);
        }
        catch (Exception ex) when (maxSize > 0)
        {
            _logger.LogDebug("Scaled conversion of {Path} failed, retrying in two passes: {Msg}",
                source, Summarize(ex));
        }

        if (maxSize <= 0 || HasContent(outJpeg)) return;

        // The complex filtergraph that stitches a tile grid refuses to run alongside
        // the simple -vf scaler. Decode the grid first, then scale the result.
        var stitched = Path.ChangeExtension(outJpeg, null) + ".full.jpg";
        try
        {
            await RunImageConversionAsync(source, stitched, 0);
            if (!HasContent(stitched)) return;
            await RunImageConversionAsync(stitched, outJpeg, maxSize);
        }
        finally
        {
            TryDelete(stitched);
        }
    }

    private static async Task RunGridConversionAsync(string source, string outJpeg, int maxSize)
    {
        var conversion = FFmpeg.Conversions.New()
            .AddParameter($"-i \"{source}\"")
            .AddParameter($"-filter_complex \"[0:g:0]{ScaleFilter(maxSize)}[out]\"")
            .AddParameter("-map \"[out]\"")
            .AddParameter("-frames:v 1")
            .AddParameter("-q:v 4")
            .SetOutput(outJpeg)
            .SetOverwriteOutput(true);

        await conversion.Start();
    }

    private static async Task RunImageConversionAsync(string source, string outJpeg, int maxSize)
    {
        var conversion = FFmpeg.Conversions.New()
            .AddParameter($"-i \"{source}\"")
            .AddParameter("-frames:v 1");

        if (maxSize > 0)
            conversion.AddParameter($"-vf \"{ScaleFilter(maxSize)}\"");

        conversion
            .AddParameter(maxSize > 0 ? "-q:v 4" : "-q:v 2")
            .SetOutput(outJpeg)
            .SetOverwriteOutput(true);

        await conversion.Start();
    }

    private async Task ExtractVideoFrameAsync(string videoPath, string outJpeg, int maxSize)
    {
        var seekSeconds = await GetSeekPositionAsync(videoPath);
        await SnapshotAsync(videoPath, outJpeg, seekSeconds, maxSize);

        // Some containers report a duration they cannot actually seek to; the first
        // frame is a fine fallback and always exists.
        if (seekSeconds > 0 && !HasContent(outJpeg))
            await SnapshotAsync(videoPath, outJpeg, 0, maxSize);
    }

    private static async Task SnapshotAsync(string videoPath, string outJpeg, double seekSeconds, int maxSize)
    {
        var conversion = FFmpeg.Conversions.New();

        // -ss before -i is the fast seek: FFmpeg jumps instead of decoding up to the mark.
        if (seekSeconds > 0)
            conversion.AddParameter($"-ss {seekSeconds.ToString("0.###", CultureInfo.InvariantCulture)}");

        conversion
            .AddParameter($"-i \"{videoPath}\"")
            .AddParameter("-frames:v 1");

        if (maxSize > 0)
            conversion.AddParameter($"-vf \"{ScaleFilter(maxSize)}\"");

        conversion
            .AddParameter("-q:v 4")
            .SetOutput(outJpeg)
            .SetOverwriteOutput(true);

        await conversion.Start();
    }

    private async Task<double> GetSeekPositionAsync(string videoPath)
    {
        var duration = await GetVideoDurationAsync(videoPath);
        if (duration <= 0) return 0;
        // 10% in, but never past the last half second of the clip.
        return Math.Clamp(duration * 0.1, 0, Math.Max(0, duration - 0.5));
    }

    /// <summary>Removes half-written files left behind by a crash or a killed process.</summary>
    private void CleanupStaleTempFiles()
    {
        try
        {
            foreach (var leftover in Directory.EnumerateFiles(_cacheDir, TempGlob))
                TryDelete(leftover);
        }
        catch (Exception ex)
        {
            _logger.LogDebug("Thumbnail cache cleanup skipped: {Msg}", ex.Message);
        }
    }

    /// <summary>
    /// Keeps the cache from growing without bound. Entries are cheap to make again, so
    /// once the folder is over its limit the ones not shown for longest go first — and the
    /// big renditions before small ones of the same age, since they cost the most to keep.
    /// </summary>
    private void TrimCache()
    {
        lock (_trimGate)
        {
            try
            {
                var limit = LimitBytes();
                var entries = Entries().ToList();
                var total = entries.Sum(e => e.Length);
                if (total <= limit) return;

                // Trim well below the limit so this does not run again straight away.
                var target = limit * 8 / 10;
                var removed = 0;
                foreach (var entry in entries.OrderBy(e =>
                             e.LastWriteTimeUtc - (e.Length > LargeEntryBytes ? LargeEntryPenalty : TimeSpan.Zero)))
                {
                    if (total <= target) break;
                    total -= entry.Length;
                    TryDelete(entry.FullName);
                    removed++;
                }
                _logger.LogInformation("Thumbnail cache trimmed to {Mb} MB: {Count} entries removed",
                    total / (1024 * 1024), removed);
            }
            catch (Exception ex)
            {
                _logger.LogDebug("Thumbnail cache trim skipped: {Msg}", ex.Message);
            }
        }
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { /* best effort */ }
    }

    private static string FindFfmpegDirectory()
    {
        // Package bins before /usr/bin: DSM often has ffmpeg there and ffprobe only in the package.
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "ffmpeg", "bin"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "ffmpeg", "bin"),
            @"C:\ffmpeg\bin",
            "/usr/local/bin",
            "/var/packages/ffmpeg7/target/bin",
            "/var/packages/ffmpeg6/target/bin",
            "/var/packages/ffmpeg5/target/bin",
            "/var/packages/ffmpeg/target/bin",
            "/opt/homebrew/bin",
            "/usr/bin"
        };
        foreach (var dir in candidates)
        {
            var usable = UsableFfmpegDirectory(dir);
            if (usable != null) return usable;
        }
        return UsableFfmpegDirectory(ResolveDirectoryFromPath("ffmpeg")) ?? "";
    }

    /// <summary>
    /// Directory Xabe will actually start from. It lists names itself and insists on both
    /// tools; ffmpeg alone throws "Cannot find FFmpeg". A symlink is followed, because that
    /// listing skips links and /usr/bin/ffmpeg is usually one.
    /// </summary>
    internal static string? UsableFfmpegDirectory(string? dir)
    {
        if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) return null;
        try
        {
            if (ListsBothTools(dir)) return dir;

            var link = Path.Combine(dir, OperatingSystem.IsWindows() ? "ffmpeg.exe" : "ffmpeg");
            var target = File.Exists(link) ? File.ResolveLinkTarget(link, returnFinalTarget: true) : null;
            var realDir = target == null ? null : Path.GetDirectoryName(target.FullName);
            if (realDir == null || SameDirectory(realDir, dir) || !ListsBothTools(realDir)) return null;
            return realDir;
        }
        catch
        {
            return null;
        }
    }

    private static bool ListsBothTools(string dir)
    {
        var ffmpeg = false;
        var ffprobe = false;
        foreach (var file in Directory.EnumerateFiles(dir))
        {
            var name = Path.GetFileName(file);
            if (name.Contains("ffprobe", StringComparison.OrdinalIgnoreCase)) ffprobe = true;
            if (name.Contains("ffmpeg", StringComparison.OrdinalIgnoreCase)) ffmpeg = true;
            if (ffmpeg && ffprobe) return true;
        }
        return false;
    }

    private static bool SameDirectory(string a, string b) =>
        string.Equals(Path.GetFullPath(a), Path.GetFullPath(b),
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);

    /// <summary>Asks the OS where a command lives and returns its directory.</summary>
    private static string ResolveDirectoryFromPath(string command)
    {
        try
        {
            var psi = new System.Diagnostics.ProcessStartInfo
            {
                FileName = OperatingSystem.IsWindows() ? "where" : "which",
                Arguments = command,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            using var proc = System.Diagnostics.Process.Start(psi);
            if (proc == null) return "";

            var output = proc.StandardOutput.ReadToEnd();
            if (!proc.WaitForExit(3000) || proc.ExitCode != 0) return "";

            var firstHit = output
                .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .FirstOrDefault(File.Exists);

            return firstHit == null ? "" : Path.GetDirectoryName(firstHit) ?? "";
        }
        catch { return ""; }
    }
}
