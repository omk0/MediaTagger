using System.Collections.Concurrent;
using System.Text.Json.Serialization;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Works through the open library in the background, finding faces in every file that
/// has not been analysed yet. A first pass over a large library takes a while, so it
/// is resumable — whatever was done is kept — and later passes only pick up new or
/// changed files. On request it also goes over everything again, or looks much more
/// closely at the files where nobody was found.
/// </summary>
public class FaceIndexer : BackgroundService
{
    private readonly FileSystemService _fs;
    private readonly FaceStore _store;
    private readonly FaceAnalyzer _analyzer;
    private readonly SettingsService _settings;
    private readonly ILogger<FaceIndexer> _logger;

    private readonly SemaphoreSlim _wake = new(0);
    private readonly object _gate = new();
    private string[]? _requestedRoots;
    private FaceScanKind _requestedKind;
    // What the last pass covered, so a change of settings can redo it.
    private string[]? _lastRoots;
    private FaceScanKind _lastKind;
    // The pass running or about to run, so asking for it again changes nothing.
    private string _scope = "";
    private FaceScanKind _kind;
    private CancellationTokenSource? _current;

    // The same file asked for by the scan and by the side panel at once is analysed once.
    private readonly ConcurrentDictionary<string, Task<StoredFileFaces?>> _inFlight = new(StringComparer.OrdinalIgnoreCase);

    private string _root = "";
    private bool _active;
    private long _processed;
    private long _total;

    public FaceIndexer(FileSystemService fs, FaceStore store, FaceAnalyzer analyzer, SettingsService settings,
        ILogger<FaceIndexer> logger)
    {
        _fs = fs;
        _store = store;
        _analyzer = analyzer;
        _settings = settings;
        _logger = logger;
        _settings.Changed += (before, after) =>
        {
            if (before.VideoFaces != after.VideoFaces || before.FaceThreads != after.FaceThreads
                || before.FaceGpu != after.FaceGpu)
                Rescan();
        };
    }

    public bool IsActive => Volatile.Read(ref _active);

    public FaceScanStatus Status()
    {
        var active = IsActive;
        var kind = _kind;
        return new FaceScanStatus
        {
            Available = _analyzer.Available,
            Active = active,
            Kind = kind,
            Root = _root,
            Processed = Interlocked.Read(ref _processed),
            Total = Interlocked.Read(ref _total),
            RescanPending = _store.RescanSince != null && !(active && kind == FaceScanKind.All)
        };
    }

    /// <summary>
    /// Starts (or restarts) a pass over every root. One database, one progress bar. Asking
    /// for new files while a full or deep pass goes over the same library changes nothing:
    /// they are picked up once it is done.
    /// </summary>
    public void Start(IReadOnlyList<string> roots, FaceScanKind kind = FaceScanKind.New)
    {
        var scope = FileSystemService.Scope(roots);
        lock (_gate)
        {
            var busy = IsActive || _requestedRoots != null;
            if (busy && _scope == scope && (kind == _kind || kind == FaceScanKind.New)) return;
            if (kind == FaceScanKind.All) _store.BeginRescan();
            Request(roots.ToArray(), kind);
        }
        _wake.Release();
    }

    /// <summary>Starts the last pass over again, even if it is still running, so it picks up changed settings.</summary>
    private void Rescan()
    {
        lock (_gate)
        {
            if (_lastRoots == null) return;
            Request(_lastRoots, _lastKind);
        }
        _wake.Release();
    }

    /// <summary>Call under the gate, then wake the loop.</summary>
    private void Request(string[] roots, FaceScanKind kind)
    {
        _requestedRoots = _lastRoots = roots;
        _requestedKind = _lastKind = kind;
        _scope = FileSystemService.Scope(roots);
        _kind = kind;
        _current?.Cancel();
    }

    public void Stop()
    {
        lock (_gate)
        {
            _requestedRoots = _lastRoots = null;
            _scope = "";
            _current?.Cancel();
        }
    }

    /// <summary>How many files each kind of pass would look at, for the confirmation before it starts.</summary>
    public FaceScanPlan Plan(IReadOnlyList<string> roots)
    {
        var mode = _settings.VideoFaces;
        // A rescan not begun yet would redo everything; one under way, what it has left.
        var since = _store.RescanSince ?? long.MaxValue;
        var plan = new FaceScanPlan { RescanPending = _store.RescanSince != null };
        foreach (var file in _fs.Across(roots).Where(f => !IsSkipped(f, mode)))
        {
            var known = _store.TryGet(file.FilePath, file.Size, MtimeOf(file));
            if (WorkFor(file, known, FaceScanKind.All, mode, since) != FaceWork.None) plan.All++;
            if (WorkFor(file, known, FaceScanKind.Deep, mode, null) != FaceWork.None) plan.Deep++;
        }
        return plan;
    }

    /// <summary>
    /// Faces in one file, analysing it first if needed. Used for the file the user is
    /// looking at, which should not have to wait for the scan to reach it.
    /// </summary>
    public Task<StoredFileFaces?> EnsureAnalyzedAsync(MediaFile file, CancellationToken cancel = default)
    {
        var mtime = MtimeOf(file);
        var known = _store.TryGet(file.FilePath, file.Size, mtime);
        var mode = _settings.VideoFaces;
        // An answer from a lesser method still beats none when it is not to be redone.
        if ((known != null && IsCurrent(known, file, mode)) || !_analyzer.Available || IsSkipped(file, mode))
            return Task.FromResult(known);

        return _inFlight.GetOrAdd(file.FilePath, _ => AnalyzeAndForget(file, mtime, mode, deep: false, cancel));
    }

    /// <summary>Analyses a file again, although what is stored about it is current.</summary>
    private async Task ReanalyzeAsync(MediaFile file, bool deep, CancellationToken cancel)
    {
        // Whatever is analysing it right now (the side panel, say) finishes first; this then redoes it.
        if (_inFlight.TryGetValue(file.FilePath, out var running))
        {
            try { await running; }
            catch { /* its own caller hears about it */ }
            cancel.ThrowIfCancellationRequested();
        }
        await _inFlight.GetOrAdd(file.FilePath,
            _ => AnalyzeAndForget(file, MtimeOf(file), _settings.VideoFaces, deep, cancel));
    }

    private async Task<StoredFileFaces?> AnalyzeAndForget(MediaFile file, long mtime, VideoFaceMode mode, bool deep,
        CancellationToken cancel)
    {
        var method = deep ? FaceAnalyzer.DeepMethod : FaceAnalyzer.MethodFor(file.Type == "video", mode);
        try
        {
            var result = await _analyzer.AnalyzeAsync(file.FilePath, file.Type == "video", mode, deep, cancel);
            // Deleted or encrypted meanwhile; nothing about it should be written down again.
            if (!File.Exists(file.FilePath)) return null;
            return _store.Save(file.FilePath, file.Size, mtime, method, result.Width, result.Height, result.Faces);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex)
        {
            if (!File.Exists(file.FilePath)) return null;
            // Remembered as "no faces" so a file that cannot be read is not retried on every pass.
            _logger.LogDebug("Face analysis failed for {Path}: {Msg}", file.FilePath, ex.Message);
            return _store.Save(file.FilePath, file.Size, mtime, method, 0, 0, Array.Empty<DetectedFace>());
        }
        finally
        {
            _inFlight.TryRemove(file.FilePath, out _);
        }
    }

    /// <summary>Matches the timestamp form the store keys versions on.</summary>
    public static long MtimeOf(MediaFile file) => file.Modified.ToUniversalTime().Ticks;

    /// <summary>
    /// True when the file was analysed at least as thoroughly as the mode asks. Switching
    /// to a lighter mode keeps the better results instead of redoing them worse.
    /// </summary>
    private static bool IsCurrent(StoredFileFaces known, MediaFile file, VideoFaceMode mode) =>
        known.Method >= FaceAnalyzer.MethodFor(file.Type == "video", mode);

    private static bool IsSkipped(MediaFile file, VideoFaceMode mode) =>
        file.Type == "video" && mode == VideoFaceMode.Off;

    /// <summary>
    /// What a pass of <paramref name="kind"/> does with a file, given what is stored about
    /// it. <paramref name="rescanSince"/> is when the full rescan began.
    /// </summary>
    public static FaceWork WorkFor(MediaFile file, StoredFileFaces? known, FaceScanKind kind, VideoFaceMode mode,
        long? rescanSince)
    {
        switch (kind)
        {
            case FaceScanKind.Deep:
                // Only files looked at and found empty; ones never looked at are the ordinary pass's.
                return known != null && known.Method < FaceAnalyzer.DeepMethod
                    && !known.Faces.Any(FaceRecognitionService.IsUsable)
                    ? FaceWork.Deep
                    : FaceWork.None;
            case FaceScanKind.All when rescanSince is { } since && known != null && known.Analyzed < since:
                // As closely as the last time: a deep look stays a deep look.
                return known.Method >= FaceAnalyzer.DeepMethod ? FaceWork.Deep : FaceWork.Redo;
            default:
                return known != null && IsCurrent(known, file, mode) ? FaceWork.None : FaceWork.Analyze;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        while (!stopping.IsCancellationRequested)
        {
            await _wake.WaitAsync(stopping);

            string[]? roots;
            FaceScanKind kind;
            CancellationTokenSource run;
            lock (_gate)
            {
                roots = _requestedRoots;
                kind = _requestedKind;
                if (roots == null) continue;
                _requestedRoots = null;
                _current?.Dispose();
                _current = run = CancellationTokenSource.CreateLinkedTokenSource(stopping);
            }

            var finished = false;
            try
            {
                await ScanAsync(roots, kind, run.Token);
                finished = true;
            }
            catch (OperationCanceledException) { /* replaced by a newer request, or stopped */ }
            catch (Exception ex) { _logger.LogWarning("Face scan of {Root} failed: {Msg}", _root, ex.Message); }
            finally { Volatile.Write(ref _active, false); }

            // New files asked for meanwhile were left for now; this is now.
            if (finished && kind != FaceScanKind.New)
                lock (_gate)
                {
                    if (_requestedRoots != null) continue;
                    Request(roots, FaceScanKind.New);
                    _wake.Release();
                }
        }
    }

    private async Task ScanAsync(IReadOnlyList<string> roots, FaceScanKind kind, CancellationToken cancel)
    {
        if (!_analyzer.Available || roots.Count == 0) return;

        // Listing goes through the library index, which is usually warm already.
        var files = await Task.Run(() => _fs.Across(roots), cancel);
        var mode = _settings.VideoFaces;
        var since = kind == FaceScanKind.All ? _store.RescanSince : null;

        // Photos someone is already tagged on go first — they are what the model
        // learns from, so suggestions get useful long before the scan finishes.
        var pending = files
            .Where(f => !IsSkipped(f, mode))
            .Select(f => (File: f, Work: WorkFor(f, _store.TryGet(f.FilePath, f.Size, MtimeOf(f)), kind, mode, since)))
            .Where(x => x.Work != FaceWork.None)
            .OrderByDescending(x => x.File.Tags.People.Count > 0)
            .ThenBy(x => x.File.Type == "video")
            .ThenByDescending(x => x.File.Date)
            .ToList();

        _root = FileSystemService.Scope(roots);
        Interlocked.Exchange(ref _processed, 0);
        Interlocked.Exchange(ref _total, pending.Count);

        if (pending.Count > 0)
        {
            Volatile.Write(ref _active, true);
            _logger.LogInformation("Face scan ({Kind}) of {Root}: {Count} files to analyse", kind, _root, pending.Count);

            // Decoding is the slow step, so the threads the settings allow go to files
            // side by side; the models are shared out among them by the analyzer.
            var workers = _analyzer.CurrentPlan().Workers;
            await Parallel.ForEachAsync(pending,
                new ParallelOptions { MaxDegreeOfParallelism = workers, CancellationToken = cancel },
                async (item, token) =>
                {
                    await (item.Work switch
                    {
                        FaceWork.Redo => ReanalyzeAsync(item.File, deep: false, token),
                        FaceWork.Deep => ReanalyzeAsync(item.File, deep: true, token),
                        _ => EnsureAnalyzedAsync(item.File, token)
                    });
                    Interlocked.Increment(ref _processed);
                });

            _logger.LogInformation("Face scan ({Kind}) of {Root} finished", kind, _root);
        }

        if (since != null) _store.EndRescan();
    }
}

/// <summary>What a pass over the library is for.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<FaceScanKind>))]
public enum FaceScanKind
{
    /// <summary>Files not analysed yet, or less thoroughly than the settings ask.</summary>
    New,
    /// <summary>Every file again; what the user said about faces carries over.</summary>
    All,
    /// <summary>Files where no clear face was found, looked at again much more closely.</summary>
    Deep
}

/// <summary>What a pass does with one file.</summary>
public enum FaceWork
{
    None,
    /// <summary>Analysed in the ordinary way, unless someone else just did.</summary>
    Analyze,
    /// <summary>Analysed in the ordinary way although what is stored is current.</summary>
    Redo,
    /// <summary>Looked at with every extra look the analyzer has.</summary>
    Deep
}

public class FaceScanStatus
{
    /// <summary>False when the models could not be loaded; nothing will ever be found.</summary>
    public bool Available { get; set; }
    public bool Active { get; set; }
    public FaceScanKind Kind { get; set; }
    public string Root { get; set; } = "";
    public long Processed { get; set; }
    public long Total { get; set; }
    /// <summary>A full rescan was stopped before it got through everything, and can be carried on.</summary>
    public bool RescanPending { get; set; }
}

public class FaceScanPlan
{
    /// <summary>Files a full rescan would analyse (what is left, when one is under way).</summary>
    public int All { get; set; }
    /// <summary>Files without a clear face that a deep look would go over.</summary>
    public int Deep { get; set; }
    public bool RescanPending { get; set; }
}
