using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Finds copies in the library, in the background and only when asked. First the same
/// bytes: sizes are compared, and only files whose sizes match are read. Then the same
/// picture saved differently, which is a guess made by looking at previews (see
/// <see cref="SamePicture"/>). Everything worked out is kept, so a search that was stopped
/// picks up where it left off and a repeated one is quick. It never deletes anything.
/// </summary>
public sealed class DuplicateFinder : IDisposable
{
    /// <summary>The preview the grid shows: often made already, and one the gallery will want if it was not.</summary>
    private const int PreviewSize = 480;
    private const int SampleBytes = 64 * 1024;
    /// <summary>A file up to this size is read whole at once; a bigger one is sampled first.</summary>
    private const long SampleOver = 1024 * 1024;
    private const int ReadBuffer = 1024 * 1024;
    private const int MaxWorkers = 3;
    // Rests this many times as long as each photo took, so a face scan hardly notices.
    private const int RestBesideFaces = 3;
    private static readonly TimeSpan StepAside = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan StopWithin = TimeSpan.FromSeconds(5);

    private readonly FileSystemService _fs;
    private readonly DuplicateStore _store;
    private readonly ThumbnailService _thumbnails;
    private readonly TagsService _tags;
    private readonly ILogger<DuplicateFinder> _logger;
    // Absent in tests, where no face scan is running.
    private readonly FaceIndexer? _faces;

    private readonly object _gate = new();
    private Task _running = Task.CompletedTask;
    private CancellationTokenSource? _current;
    private string _scope = "";
    private volatile string? _error;

    private volatile int _phase;
    private long _processed;
    private long _total;
    private int _version;
    private volatile Found? _found;

    /// <summary>A file as the search met it.</summary>
    private sealed record Scanned(string Path, long Size, long Mtime, bool IsVideo, DuplicateFacts Facts);

    /// <summary>Files with the same bytes; a file with no copy is alone in its unit.</summary>
    private sealed record Unit(Scanned[] Files)
    {
        public Scanned First => Files[0];
    }

    /// <summary>What a search found. Files are looked up in the library again whenever it is shown.</summary>
    private sealed record Found(string Scope, DateTime At, bool Complete, int Files, int Unreadable,
        Unit[] Exact, Unit[][] Similar);

    public DuplicateFinder(FileSystemService fs, DuplicateStore store, ThumbnailService thumbnails, TagsService tags,
        ILogger<DuplicateFinder> logger, FaceIndexer? faces = null)
    {
        _fs = fs;
        _store = store;
        _thumbnails = thumbnails;
        _tags = tags;
        _logger = logger;
        _faces = faces;
    }

    public DuplicateScanStatus Status()
    {
        bool active;
        lock (_gate) active = !_running.IsCompleted;
        return new DuplicateScanStatus
        {
            Active = active,
            Phase = active ? (DuplicatePhase)_phase : DuplicatePhase.Idle,
            Processed = Interlocked.Read(ref _processed),
            Total = Interlocked.Read(ref _total),
            Version = Volatile.Read(ref _version),
            Error = _error
        };
    }

    /// <summary>Starts a search over these folders. One already going over the same folders is left to finish.</summary>
    public void Start(IReadOnlyList<string> roots)
    {
        var scope = FileSystemService.Scope(roots);
        lock (_gate)
        {
            if (!_running.IsCompleted && _scope == scope && _current is { IsCancellationRequested: false }) return;
            _current?.Cancel();
            var run = _current = new CancellationTokenSource();
            var previous = _running;
            _scope = scope;
            _error = null;
            Enter(DuplicatePhase.Listing, 0);
            _running = Task.Run(async () =>
            {
                await previous;
                await RunAsync(roots, scope, run.Token);
            });
        }
    }

    public void Stop()
    {
        lock (_gate) _current?.Cancel();
    }

    /// <summary>Completes when the search under way does, however it ends.</summary>
    internal Task Finished()
    {
        lock (_gate) return _running;
    }

    private void Enter(DuplicatePhase phase, long total)
    {
        Interlocked.Exchange(ref _processed, 0);
        Interlocked.Exchange(ref _total, total);
        _phase = (int)phase;
    }

    private void Publish(Found found)
    {
        _found = found;
        Interlocked.Increment(ref _version);
    }

    private async Task RunAsync(IReadOnlyList<string> roots, string scope, CancellationToken cancel)
    {
        try
        {
            Enter(DuplicatePhase.Listing, 0);
            var started = DateTime.UtcNow;
            var listed = _fs.Across(roots);
            cancel.ThrowIfCancellationRequested();
            var facts = _store.Load(listed.Select(f => (f.FilePath, f.Size, FaceIndexer.MtimeOf(f))).ToList());
            var files = listed.Select((f, i) =>
                new Scanned(f.FilePath, f.Size, FaceIndexer.MtimeOf(f), f.Type == "video", facts[i])).ToList();
            var unreadable = new ConcurrentDictionary<string, bool>();

            var units = await GroupByContentAsync(files, unreadable, cancel);
            var exact = units.Where(u => u.Files.Length > 1).ToArray();
            // One of them speaks for the others: they are the same bytes.
            foreach (var unit in exact)
            {
                cancel.ThrowIfCancellationRequested();
                ReadFacts(unit);
            }
            // Exact copies can be dealt with already. The similar photos of the last search stay until there are new ones.
            var before = _found is { } last && last.Scope == scope ? last.Similar : Array.Empty<Unit[]>();
            Publish(new Found(scope, DateTime.UtcNow, false, files.Count, unreadable.Count, exact, before));
            _logger.LogInformation("Duplicate search: {Groups} groups of exact copies among {Files} files in {Seconds:F1} s",
                exact.Length, files.Count, (DateTime.UtcNow - started).TotalSeconds);

            var photos = units.Where(u => !u.First.IsVideo).ToList();
            await LookAsync(photos, unreadable, cancel);
            var similar = GroupByLook(photos, cancel);
            Publish(new Found(scope, DateTime.UtcNow, true, files.Count, unreadable.Count, exact, similar));
            _logger.LogInformation("Duplicate search: {Groups} groups of similar photos, finished in {Seconds:F1} s, {Unreadable} files unreadable",
                similar.Length, (DateTime.UtcNow - started).TotalSeconds, unreadable.Count);
        }
        catch (OperationCanceledException) { /* stopped, or replaced by a newer request; what was worked out is kept */ }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Duplicate search failed");
            _error = ex.Message;
        }
    }

    // ---- The same bytes ----

    private async Task<List<Unit>> GroupByContentAsync(List<Scanned> files, ConcurrentDictionary<string, bool> unreadable,
        CancellationToken cancel)
    {
        // An empty file is a copy of every other empty file, and tells nothing.
        var sizes = files.Where(f => f.Size > 0).GroupBy(f => f.Size).Where(g => g.Count() > 1).ToList();
        var suspects = sizes.SelectMany(g => g).ToHashSet();
        var units = files.Where(f => !suspects.Contains(f)).Select(f => new Unit(new[] { f })).ToList();

        // Read one after another: on a disk or a share, side by side only makes it seek.
        Enter(DuplicatePhase.Comparing, suspects.Sum(f => f.Size));
        foreach (var sameSize in sizes)
        {
            foreach (var sameSample in await SplitAsync(sameSize, f => f.Size > SampleOver, f => f.Facts.Sample,
                         (f, hash) => f.Facts.Sample = hash, SampleAsync))
            {
                // Nothing else starts and ends like it, so there is nothing to read the rest for.
                if (sameSample.Count == 1) { units.Add(new Unit(sameSample.ToArray())); continue; }
                foreach (var same in await SplitAsync(sameSample, _ => true, f => f.Facts.Content,
                             (f, hash) => f.Facts.Content = hash, ContentAsync))
                    units.Add(new Unit(OnePathPerFile(same)));
            }
            Interlocked.Add(ref _processed, sameSize.Sum(f => f.Size) - Interlocked.Exchange(ref _readOfGroup, 0));
        }
        return units;

        // Splits files by a hash, working out the ones not known yet.
        async Task<List<List<Scanned>>> SplitAsync(IEnumerable<Scanned> group, Func<Scanned, bool> applies,
            Func<Scanned, byte[]?> known, Action<Scanned, byte[]> keep,
            Func<Scanned, CancellationToken, Task<byte[]>> read)
        {
            var parts = new Dictionary<string, List<Scanned>>();
            foreach (var file in group)
            {
                cancel.ThrowIfCancellationRequested();
                var key = "";
                if (applies(file))
                {
                    if (known(file) is not { } hash)
                    {
                        try { hash = await read(file, cancel); }
                        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                        {
                            _logger.LogDebug("Could not read {Path}: {Msg}", file.Path, ex.Message);
                            unreadable[file.Path] = true;
                            units.Add(new Unit(new[] { file }));
                            continue;
                        }
                        keep(file, hash);
                        _store.Save(file.Path, file.Size, file.Mtime, file.Facts);
                    }
                    key = Convert.ToHexString(hash);
                }
                if (!parts.TryGetValue(key, out var part)) parts[key] = part = new List<Scanned>();
                part.Add(file);
            }
            return parts.Values.ToList();
        }
    }

    // How much of the current group's size the progress already counts.
    private long _readOfGroup;

    private static FileStream Open(Scanned file) =>
        // Whoever wants to rename or delete the file meanwhile may.
        new(file.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1,
            FileOptions.Asynchronous | FileOptions.SequentialScan);

    /// <summary>The start, the middle and the end: videos of one size nearly always differ there already.</summary>
    private static async Task<byte[]> SampleAsync(Scanned file, CancellationToken cancel)
    {
        await using var stream = Open(file);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[SampleBytes];
        foreach (var at in new[] { 0, (file.Size - SampleBytes) / 2, file.Size - SampleBytes })
        {
            stream.Position = at;
            await stream.ReadExactlyAsync(buffer, cancel);
            hash.AppendData(buffer);
        }
        ThrowIfChanged(file);
        return hash.GetHashAndReset();
    }

    private async Task<byte[]> ContentAsync(Scanned file, CancellationToken cancel)
    {
        await using var stream = Open(file);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[(int)Math.Min(ReadBuffer, file.Size)];
        int read;
        while ((read = await stream.ReadAsync(buffer, cancel)) > 0)
        {
            hash.AppendData(buffer, 0, read);
            Interlocked.Add(ref _processed, read);
            Interlocked.Add(ref _readOfGroup, read);
        }
        ThrowIfChanged(file);
        return hash.GetHashAndReset();
    }

    /// <summary>A hash of a file still being written must not be remembered as the finished one's.</summary>
    private static void ThrowIfChanged(Scanned file)
    {
        if (!IsUnchanged(file)) throw new IOException("The file changed while it was read");
    }

    private static bool IsUnchanged(Scanned file)
    {
        try
        {
            var info = new FileInfo(file.Path);
            return info.Exists && info.Length == file.Size && info.LastWriteTimeUtc.Ticks == file.Mtime;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    /// <summary>Leaves out paths that lead to a file already listed; see <see cref="FileIdentity"/>.</summary>
    private static Scanned[] OnePathPerFile(List<Scanned> files) =>
        files.Count == 1 ? files.ToArray() : files.DistinctBy(f => FileIdentity.Of(f.Path) ?? f.Path).ToArray();

    // ---- The same picture ----

    private async Task LookAsync(List<Unit> photos, ConcurrentDictionary<string, bool> unreadable, CancellationToken cancel)
    {
        var pending = new ConcurrentQueue<Unit>(photos.Where(u => u.Files.All(f => f.Facts.Look == null)));
        Enter(DuplicatePhase.Looking, photos.Count);
        Interlocked.Exchange(ref _processed, photos.Count - pending.Count);

        // A share of the machine that leaves it usable; previews somebody is waiting for come first.
        var workers = Math.Clamp(Environment.ProcessorCount / 4, 1, MaxWorkers);
        await Task.WhenAll(Enumerable.Range(0, workers).Select(worker => Task.Run(async () =>
        {
            while (true)
            {
                cancel.ThrowIfCancellationRequested();
                // Beside a face scan one worker goes on, resting most of the time; the others wait for it to end.
                if (worker > 0 && _faces?.IsActive == true && !pending.IsEmpty)
                {
                    await Task.Delay(StepAside, cancel);
                    continue;
                }
                if (!pending.TryDequeue(out var unit)) return;
                var started = Stopwatch.GetTimestamp();
                await LookAtAsync(unit.First, unreadable, cancel);
                Interlocked.Increment(ref _processed);
                if (_faces?.IsActive == true) await Task.Delay(Stopwatch.GetElapsedTime(started) * RestBesideFaces, cancel);
            }
        }, cancel)));
    }

    private async Task LookAtAsync(Scanned file, ConcurrentDictionary<string, bool> unreadable, CancellationToken cancel)
    {
        try
        {
            var preview = await _thumbnails.GetThumbnailPath(file.Path, PreviewSize, cancel);
            if (preview != null && IsUnchanged(file))
            {
                file.Facts.Look = PictureLook.FromPreview(preview);
                _store.Save(file.Path, file.Size, file.Mtime, file.Facts);
                return;
            }
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception ex) { _logger.LogDebug("Could not look at {Path}: {Msg}", file.Path, ex.Message); }
        // Not remembered: a share that dropped out for a minute is not a broken photo.
        unreadable[file.Path] = true;
    }

    /// <summary>Resolution and capture time, read once for all copies of the same bytes.</summary>
    private PictureFacts ReadFacts(Unit unit)
    {
        var known = unit.Files.Select(f => f.Facts.Picture).FirstOrDefault(p => p != null);
        if (known != null) return known;
        var file = unit.First;
        var read = PictureFactsReader.Read(file.Path, file.IsVideo);
        file.Facts.Picture = read ?? new PictureFacts(0, 0, null, null, DuplicateStore.FormatOf(file.Path));
        // A photo with no size was locked or cut off; it is read again next time.
        if (read != null && (file.IsVideo || read.Width > 0) && IsUnchanged(file)) _store.Save(file.Path, file.Size, file.Mtime, file.Facts);
        return file.Facts.Picture;
    }

    private Unit[][] GroupByLook(List<Unit> photos, CancellationToken cancel)
    {
        var looks = photos
            .Select(u => (Unit: u, Look: u.Files.Select(f => f.Facts.Look).FirstOrDefault(l => l != null)!))
            .Where(p => p.Look is { Distinct: true })
            .ToArray();

        // Comparing hashes is a few instructions, so every pair of a big library takes a second or two.
        var close = new List<(int A, int B, PictureDifference Difference)>();
        for (var i = 0; i < looks.Length; i++)
        {
            cancel.ThrowIfCancellationRequested();
            var look = looks[i].Look;
            for (var j = i + 1; j < looks.Length; j++)
            {
                if (!SamePicture.MayMatch(look, looks[j].Look)) continue;
                var difference = look.DifferenceFrom(looks[j].Look);
                if (SamePicture.LooksClose(difference)) close.Add((i, j, difference));
            }
        }

        var matches = new Dictionary<int, List<(int Other, double Distance)>>();
        foreach (var (a, b, difference) in close)
        {
            cancel.ThrowIfCancellationRequested();
            if (SamePicture.Match(difference, ReadFacts(looks[a].Unit), ReadFacts(looks[b].Unit)) is not { } distance) continue;
            (matches.TryGetValue(a, out var ofA) ? ofA : matches[a] = new()).Add((b, distance));
            (matches.TryGetValue(b, out var ofB) ? ofB : matches[b] = new()).Add((a, distance));
        }

        // Every member is compared with the group's biggest picture, never through another
        // member: links from frame to frame would pull a whole burst into one group.
        var groups = new Dictionary<int, List<Unit>>();
        foreach (var i in matches.Keys.OrderByDescending(i => ReadFacts(looks[i].Unit).Pixels)
                     .ThenByDescending(i => ReadFacts(looks[i].Unit).Taken != null)
                     .ThenByDescending(i => looks[i].Unit.First.Size)
                     .ThenBy(i => looks[i].Unit.First.Path, StringComparer.Ordinal))
        {
            var nearest = matches[i].Where(m => groups.ContainsKey(m.Other)).OrderBy(m => m.Distance)
                .Select(m => (int?)m.Other).FirstOrDefault();
            if (nearest is { } head) groups[head].Add(looks[i].Unit);
            else groups[i] = new List<Unit> { looks[i].Unit };
        }
        return groups.Values.Where(g => g.Count > 1).Select(g => g.ToArray()).ToArray();
    }

    // ---- Showing and acting on it ----

    /// <summary>
    /// The groups as the library is now: a file deleted, moved or changed since the search
    /// is left out, and so is a group with nothing left to compare. Tags are the current ones.
    /// </summary>
    public DuplicateResults Results(IReadOnlyList<string> roots)
    {
        var found = _found;
        if (found == null || found.Scope != FileSystemService.Scope(roots)) return new DuplicateResults();

        var library = new Dictionary<string, MediaFile>(StoredPath.Comparer);
        foreach (var file in _fs.Across(roots)) library[file.FilePath] = file;

        var groups = new List<DuplicateGroup>();
        void Add(string id, DuplicateKind kind, Unit[] units)
        {
            var group = new DuplicateGroup { Id = id, Kind = kind };
            for (var content = 0; content < units.Length; content++)
            {
                var facts = units[content].Files.Select(f => f.Facts.Picture).FirstOrDefault(p => p != null);
                foreach (var scanned in units[content].Files)
                    if (library.TryGetValue(scanned.Path, out var file) && file.Size == scanned.Size
                        && FaceIndexer.MtimeOf(file) == scanned.Mtime)
                        group.Files.Add(new DuplicateFile
                        {
                            File = file, Width = facts?.Width ?? 0, Height = facts?.Height ?? 0, Content = content
                        });
            }
            // Where only the exact copies are left, the exact list has them.
            var left = kind == DuplicateKind.Exact ? group.Files.Count : group.Files.DistinctBy(f => f.Content).Count();
            if (left < 2) return;
            group.Reason = DuplicateRanking.Sort(group.Files);
            groups.Add(group);
        }

        for (var i = 0; i < found.Exact.Length; i++) Add($"e{i}", DuplicateKind.Exact, new[] { found.Exact[i] });
        for (var i = 0; i < found.Similar.Length; i++) Add($"s{i}", DuplicateKind.Similar, found.Similar[i]);

        return new DuplicateResults
        {
            At = found.At,
            Complete = found.Complete,
            Files = found.Files,
            Unreadable = found.Unreadable,
            // What frees the most space first.
            Groups = groups.OrderByDescending(g => g.Files.Skip(1).Sum(f => f.File.Size)).ToList()
        };
    }

    /// <summary>
    /// Checks on the disk itself that the files are as the search saw them, before the user's
    /// choice is carried out. Returns the first one that is not, or null when all is well.
    /// The copy that stays matters most: were it gone, the "extra" one would be the last.
    /// </summary>
    public string? FirstChanged(IReadOnlyList<DuplicateCleanup> items)
    {
        var found = _found;
        var known = new Dictionary<string, Scanned>(StoredPath.Comparer);
        foreach (var file in (found?.Exact ?? Array.Empty<Unit>())
                     .Concat(found?.Similar.SelectMany(g => g) ?? Array.Empty<Unit>()).SelectMany(u => u.Files))
            known[file.Path] = file;

        var leaving = items.SelectMany(i => i.FilePaths).ToHashSet(StoredPath.Comparer);
        foreach (var item in items)
        {
            if (item.FilePath != null && leaving.Contains(item.FilePath)) return item.FilePath;
            foreach (var path in item.FilePaths.Prepend(item.FilePath).OfType<string>())
                if (!known.TryGetValue(path, out var file) || !IsUnchanged(file)) return path;
        }
        return null;
    }

    /// <summary>Gives each file that stays the tags only the deleted ones have.</summary>
    public PrepareDuplicatesResponse MergeTags(IReadOnlyList<string> roots, IReadOnlyList<DuplicateCleanup> items)
    {
        var library = new Dictionary<string, MediaFile>(StoredPath.Comparer);
        foreach (var file in _fs.Across(roots)) library[file.FilePath] = file;

        var response = new PrepareDuplicatesResponse();
        foreach (var item in items)
        {
            if (item.FilePath == null || !library.TryGetValue(item.FilePath, out var kept)) continue;
            var others = item.FilePaths.Select(p => library.GetValueOrDefault(p)?.Tags).OfType<FileTags>().ToList();
            if (_tags.MergeFrom(item.FilePath, kept.Tags, others) is { } merged) response.Merged[item.FilePath] = merged;
        }
        return response;
    }

    public void Dispose()
    {
        Task running;
        lock (_gate)
        {
            _current?.Cancel();
            running = _running;
        }
        // The database goes next; whoever is still writing to it gets a moment to finish.
        try { running.Wait(StopWithin); } catch (AggregateException) { /* logged where it happened */ }
    }
}
