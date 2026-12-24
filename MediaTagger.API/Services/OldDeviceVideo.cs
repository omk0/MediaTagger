using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace MediaTagger.API.Services;

/// <summary>What decides whether an old device plays a video, and how to convert it when it does not.</summary>
public sealed record VideoFacts(double Duration, string Codec, string PixelFormat, int Width, int Height, double Fps,
    int Level, string? Audio, int VideoStream, int? AudioStream, bool Hdr, bool Interlaced, bool StretchedPixels)
{
    /// <summary>
    /// True for what an iPhone 4s or an iPad 2 decodes: 8-bit H.264 up to 1080p at 30 frames a
    /// second. An older one manages 720p only, which nothing in its request tells.
    /// </summary>
    public bool PlaysAsIs =>
        Codec == "h264" && PixelFormat is "yuv420p" or "yuvj420p"
        && Math.Max(Width, Height) <= 1920 && Math.Min(Width, Height) <= 1088
        && Fps <= 31 && Level <= 41 && !Interlaced && Audio is null or "aac" or "mp3";
}

/// <summary>
/// Videos for devices that know nothing newer than H.264. They are cut into pieces of
/// <see cref="PieceSeconds"/> (HLS, which Safari plays since iOS 3) that are converted while the
/// video is being watched, so it starts within seconds however long it is. The list of pieces
/// is known in advance from the duration, so the player can jump anywhere: a piece far from
/// the ones being made starts the conversion again from there.
/// </summary>
public sealed class OldDeviceVideo : IDisposable
{
    public const int PieceSeconds = 6;
    /// <summary>A tail shorter than this is left off rather than promised: it may turn out not to exist.</summary>
    private const double ShortestPiece = 0.5;
    /// <summary>How many pieces ahead of the conversion a request still waits, instead of restarting it there.</summary>
    private const int WaitAhead = 4;
    private const int MaxRuns = 2;
    /// <summary>
    /// The time the first piece has. AAC begins a moment before its video, and counting from zero
    /// the muxer would move a run from the start, and no other, out of the negative.
    /// </summary>
    private const int TimeBase = 10;
    private const long CacheLimitBytes = 5L * 1024 * 1024 * 1024;
    /// <summary>With nobody asking for this long the video was closed or paused. A later request picks it up again.</summary>
    private static readonly TimeSpan Idle = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan PieceTimeout = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(20);

    private sealed class Job
    {
        public required string Folder { get; init; }
        public required int Count { get; init; }
        public Process? Run { get; set; }
        /// <summary>The run makes pieces from here up to, not including, <see cref="To"/>.</summary>
        public int From { get; set; }
        public int To { get; set; }
        /// <summary>The first piece of the run that is not there yet.</summary>
        public int Next { get; set; }
        public DateTime Asked { get; set; }
        public DateTime FailedAt { get; set; }
    }

    private readonly ThumbnailService _tools;
    private readonly ILogger<OldDeviceVideo> _logger;
    private readonly string _cache;
    private readonly ConcurrentDictionary<string, VideoFacts> _facts = new();
    private readonly Dictionary<string, Job> _jobs = new();
    private readonly object _gate = new();
    private readonly Timer _sweep;
    private readonly Lazy<bool> _toneMaps;
    private bool _disposed;

    public OldDeviceVideo(ThumbnailService tools, CacheLocator locator, ILogger<OldDeviceVideo> logger)
    {
        _tools = tools;
        _logger = logger;
        _cache = locator.GetDirectory("video");
        _toneMaps = new Lazy<bool>(() => Capture("ffmpeg", new[] { "-hide_banner", "-filters" }).Contains(" zscale "));
        _sweep = new Timer(_ => Sweep(), null, TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(10));
    }

    /// <summary>Null when the file cannot be read as a video, or there is no FFmpeg to ask.</summary>
    public async Task<VideoFacts?> FactsAsync(string path)
    {
        if (_tools.FfmpegDirectory == null) return null;
        var key = Key(path);
        if (_facts.TryGetValue(key, out var known)) return known;
        try
        {
            var json = await Task.Run(() => Capture("ffprobe", new[]
            {
                "-v", "error", "-show_entries",
                "format=duration:stream=index,codec_type,codec_name,pix_fmt,level,width,height,avg_frame_rate,"
                    + "color_transfer,field_order,sample_aspect_ratio,duration:stream_disposition=attached_pic",
                "-of", "json", path
            }));
            if (Parse(json) is not { } facts) return null;
            _facts[key] = facts;
            return facts;
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            _logger.LogDebug("Could not probe {Path}: {Msg}", path, ex.Message);
            return null;
        }
    }

    internal static VideoFacts? Parse(string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        using var document = JsonDocument.Parse(json);
        if (!document.RootElement.TryGetProperty("streams", out var streams)) return null;

        static string? Text(JsonElement from, string name) =>
            from.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        static int Whole(JsonElement from, string name) =>
            from.TryGetProperty(name, out var value) && value.TryGetInt32(out var number) ? number : 0;
        static double Real(string? text) =>
            double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) ? number : 0;

        JsonElement? video = null, audio = null;
        foreach (var stream in streams.EnumerateArray())
        {
            // Sound FFmpeg has no name for (the spatial track of a new iPhone) it cannot convert either.
            var codec = Text(stream, "codec_name");
            if (codec is null or "none" or "unknown") continue;
            var kind = Text(stream, "codec_type");
            var cover = stream.TryGetProperty("disposition", out var disposition) && Whole(disposition, "attached_pic") == 1;
            if (kind == "video" && !cover) video ??= stream;
            else if (kind == "audio") audio ??= stream;
        }
        if (video is not { } v) return null;

        var duration = Real(Text(v, "duration"));
        if (duration <= 0 && document.RootElement.TryGetProperty("format", out var format)) duration = Real(Text(format, "duration"));
        if (duration <= 0) return null;

        var rate = (Text(v, "avg_frame_rate") ?? "").Split('/');
        var fps = rate.Length == 2 && Real(rate[1]) > 0 ? Real(rate[0]) / Real(rate[1]) : 0;
        return new VideoFacts(duration, Text(v, "codec_name")!, Text(v, "pix_fmt") ?? "", Whole(v, "width"), Whole(v, "height"),
            fps, Whole(v, "level"), audio is { } a ? Text(a, "codec_name") : null, Whole(v, "index"),
            audio is { } sound ? Whole(sound, "index") : null,
            Text(v, "color_transfer") is "smpte2084" or "arib-std-b67",
            Text(v, "field_order") is "tt" or "bb" or "tb" or "bt",
            Text(v, "sample_aspect_ratio") is { } pixels and not ("1:1" or "0:1"));
    }

    /// <summary>How long each piece is.</summary>
    internal static List<double> Pieces(double duration)
    {
        var pieces = new List<double>();
        for (var left = duration; left >= ShortestPiece || pieces.Count == 0; left -= PieceSeconds)
            pieces.Add(Math.Min(left, PieceSeconds));
        return pieces;
    }

    /// <summary>The playlist, where <paramref name="address"/> gives the address of a piece.</summary>
    public static string Playlist(VideoFacts facts, Func<int, string> address)
    {
        var list = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n")
            .Append("#EXT-X-TARGETDURATION:").Append(PieceSeconds).Append("\n#EXT-X-MEDIA-SEQUENCE:0\n");
        var pieces = Pieces(facts.Duration);
        for (var i = 0; i < pieces.Count; i++)
            list.Append("#EXTINF:").Append(pieces[i].ToString("0.000", CultureInfo.InvariantCulture)).Append(",\n")
                .Append(address(i)).Append('\n');
        return list.Append("#EXT-X-ENDLIST\n").ToString();
    }

    /// <summary>
    /// The file with one piece, converted now if it has not been. Null when there is no such
    /// piece or it could not be made.
    /// </summary>
    public async Task<string?> PieceAsync(string path, int number, CancellationToken cancel)
    {
        if (await FactsAsync(path) is not { } facts) return null;
        var count = Pieces(facts.Duration).Count;
        if (number < 0 || number >= count) return null;

        var key = Key(path);
        Job job;
        lock (_gate)
        {
            if (!_jobs.TryGetValue(key, out job!))
                _jobs[key] = job = new Job { Folder = Path.Combine(_cache, key), Count = count };
        }

        var piece = PieceFile(job, number);
        var deadline = DateTime.UtcNow + PieceTimeout;
        while (true)
        {
            cancel.ThrowIfCancellationRequested();
            lock (_gate)
            {
                if (_disposed || !_jobs.ContainsKey(key)) return null;
                job.Asked = DateTime.UtcNow;
                // FFmpeg gives a piece its name only once it is whole.
                if (File.Exists(piece)) return piece;
                if (DateTime.UtcNow > deadline || DateTime.UtcNow - job.FailedAt < RetryAfter) return null;

                while (job.Next < job.To && File.Exists(PieceFile(job, job.Next))) job.Next++;
                var covered = job.Run != null && number >= job.From && number < job.To;
                if (covered && job.Run!.HasExited)
                {
                    // It may have appeared between the first look and the exit.
                    if (File.Exists(piece)) return piece;
                    if (job.Run.ExitCode != 0) job.FailedAt = DateTime.UtcNow;
                    Stop(job);
                    return null;
                }
                if (!covered || number > job.Next + WaitAhead) Start(job, path, facts, number);
            }
            await Task.Delay(100, cancel);
        }
    }

    private static string PieceFile(Job job, int number) => Path.Combine(job.Folder, $"{number:00000}.ts");

    /// <summary>Converts from one piece on, up to the next one there already is.</summary>
    private void Start(Job job, string path, VideoFacts facts, int from)
    {
        Stop(job);
        foreach (var other in _jobs.Values.Where(j => j.Run is { HasExited: false }).OrderByDescending(j => j.Asked).Skip(MaxRuns - 1).ToList())
            Stop(other);

        Directory.CreateDirectory(job.Folder);
        var to = from + 1;
        while (to < job.Count && !File.Exists(PieceFile(job, to))) to++;

        var info = Tool("ffmpeg");
        foreach (var argument in Arguments(path, facts, job.Folder, from, to < job.Count ? to : null, facts.Hdr && _toneMaps.Value))
            info.ArgumentList.Add(argument);
        var process = Process.Start(info) ?? throw new IOException("FFmpeg did not start");
        // The photos and the app itself come before a video that is minutes ahead anyway.
        try { process.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { /* already over, or not allowed */ }
        process.ErrorDataReceived += (_, line) =>
        {
            if (!string.IsNullOrWhiteSpace(line.Data)) _logger.LogDebug("FFmpeg on {Path}: {Line}", path, line.Data);
        };
        process.BeginErrorReadLine();
        process.StandardOutput.Close();
        (job.Run, job.From, job.To, job.Next) = (process, from, to, from);
    }

    /// <summary>
    /// H.264 Main at level 3.1 with stereo AAC: 720p, which everything since the iPhone 4 and the
    /// first iPad plays. Without B-frames, so that a run from the middle keeps the same time as one
    /// from the start. A key frame opens every piece and there are no others, hence hls_time 1.
    /// </summary>
    internal static List<string> Arguments(string path, VideoFacts facts, string folder, int from, int? to, bool toneMap)
    {
        static string Seconds(double value) => value.ToString("0.###", CultureInfo.InvariantCulture);
        var filters = new List<string>();
        if (facts.Interlaced) filters.Add("yadif");
        // Halving 50 or 60 keeps the movement even; anything faster is slow motion.
        var fps = facts.Fps is > 0 and <= 31 ? facts.Fps : facts.Fps is > 31 and <= 61 ? facts.Fps / 2 : 30;
        filters.Add("fps=" + Seconds(fps));
        if (facts.StretchedPixels) filters.Add("scale=trunc(iw*sar/2)*2:ih,setsar=1");
        filters.Add("scale=w='if(gt(iw,ih),min(1280,iw),min(720,iw))':h='if(gt(iw,ih),min(720,ih),min(1280,ih))'"
            + ":force_original_aspect_ratio=decrease:force_divisible_by=2");
        if (toneMap)
            filters.Add("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv");
        filters.Add("format=yuv420p");

        var list = new List<string> { "-nostdin", "-hide_banner", "-v", "error", "-y" };
        if (from > 0) list.AddRange(new[] { "-ss", $"{from * PieceSeconds}" });
        list.AddRange(new[] { "-i", path, "-map", $"0:{facts.VideoStream}" });
        if (facts.AudioStream is { } audio) list.AddRange(new[] { "-map", $"0:{audio}", "-c:a", "aac", "-ac", "2", "-ar", "44100", "-b:a", "128k" });
        if (to is { } end) list.AddRange(new[] { "-t", $"{(end - from) * PieceSeconds}" });
        list.AddRange(new[]
        {
            "-output_ts_offset", $"{TimeBase + from * PieceSeconds}", "-map_metadata", "-1",
            "-vf", string.Join(",", filters),
            "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-level", "3.1", "-bf", "0",
            "-crf", "23", "-maxrate", "3M", "-bufsize", "6M",
            "-g", "9999", "-sc_threshold", "0", "-force_key_frames", $"expr:gte(t,n_forced*{PieceSeconds})",
            "-f", "hls", "-hls_time", "1", "-hls_list_size", "0", "-hls_flags", "temp_file", "-start_number", $"{from}",
            "-hls_segment_filename", Path.Combine(folder, "%05d.ts"), Path.Combine(folder, "run.m3u8")
        });
        return list;
    }

    private ProcessStartInfo Tool(string name)
    {
        var folder = _tools.FfmpegDirectory ?? throw new InvalidOperationException("There is no FFmpeg");
        return new ProcessStartInfo(Path.Combine(folder, OperatingSystem.IsWindows() ? name + ".exe" : name))
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8
        };
    }

    private string Capture(string tool, IEnumerable<string> arguments)
    {
        var info = Tool(tool);
        foreach (var argument in arguments) info.ArgumentList.Add(argument);
        using var process = Process.Start(info) ?? throw new InvalidOperationException($"{tool} did not start");
        process.ErrorDataReceived += (_, _) => { };
        process.BeginErrorReadLine();
        var output = process.StandardOutput.ReadToEndAsync();
        if (process.WaitForExit(ProbeTimeout)) return output.GetAwaiter().GetResult();
        Kill(process);
        return "";
    }

    private static void Kill(Process process)
    {
        try
        {
            if (process.HasExited) return;
            process.Kill(entireProcessTree: true);
            process.WaitForExit(2000);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { /* over already */ }
    }

    private static void Stop(Job job)
    {
        if (job.Run == null) return;
        Kill(job.Run);
        job.Run.Dispose();
        job.Run = null;
    }

    /// <summary>Stops conversions nobody watches, and drops the videos watched longest ago once there are too many.</summary>
    private void Sweep()
    {
        try
        {
            lock (_gate)
            {
                if (_disposed) return;
                var stopped = false;
                foreach (var (key, job) in _jobs.ToList())
                {
                    if (DateTime.UtcNow - job.Asked < Idle) continue;
                    Stop(job);
                    _jobs.Remove(key);
                    stopped = true;
                }
                if (!stopped) return;

                var folders = new DirectoryInfo(_cache).GetDirectories().Where(d => !_jobs.ContainsKey(d.Name))
                    .Select(d => (Folder: d, Bytes: d.EnumerateFiles().Sum(f => f.Length)))
                    .OrderBy(d => d.Folder.LastWriteTimeUtc).ToList();
                var total = folders.Sum(d => d.Bytes);
                foreach (var (folder, bytes) in folders)
                {
                    if (total <= CacheLimitBytes) break;
                    folder.Delete(recursive: true);
                    total -= bytes;
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger.LogDebug("Video cache not trimmed: {Msg}", ex.Message);
        }
    }

    /// <summary>Stops converting a video and deletes its pieces. Asked while the file is still there, as they are named from it.</summary>
    public void Forget(string path)
    {
        var key = Key(path);
        lock (_gate)
        {
            if (_jobs.Remove(key, out var job)) Stop(job);
            _facts.TryRemove(key, out _);
            var folder = Path.Combine(_cache, key);
            if (Directory.Exists(folder)) Directory.Delete(folder, recursive: true);
        }
    }

    /// <summary>Named from what the file is, like the previews, so a move does not convert it again.</summary>
    private static string Key(string path)
    {
        var info = new FileInfo(path);
        var identity = $"{info.Name.ToLowerInvariant()}|{info.Length}|{info.LastWriteTimeUtc.Ticks}";
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity)))[..32];
    }

    public void Dispose()
    {
        lock (_gate)
        {
            _disposed = true;
            foreach (var job in _jobs.Values) Stop(job);
            _jobs.Clear();
        }
        _sweep.Dispose();
    }
}
