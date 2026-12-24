using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using Microsoft.Data.Sqlite;

namespace MediaTagger.API.Services;

/// <summary>
/// One face found in a picture. The box is relative (0..1) to the oriented image; for a
/// video, <see cref="Time"/> is the frame (seconds in) the box belongs to.
/// </summary>
public sealed record StoredFace(long Id, float X, float Y, float W, float H, float Score, float[] Embedding,
    double? Time = null);

/// <summary>A face as analysis hands it over, before it has an id.</summary>
public sealed record DetectedFace(float X, float Y, float W, float H, float Score, float[] Embedding,
    double? Time = null);

/// <summary>
/// What analysing one version of a file found. An empty list is a valid answer.
/// <see cref="Method"/> says how it was analysed, so files done an older way can be redone;
/// <see cref="Analyzed"/> is when (UTC ticks, 0 for files from before it was kept).
/// </summary>
public sealed record StoredFileFaces(long Size, long Mtime, int Width, int Height, StoredFace[] Faces, int Method = 1,
    long Analyzed = 0);

/// <summary>One unnamed photo face, with the path the thumbnail API can open.</summary>
public sealed record UnnamedPhoto(string FilePath, StoredFace Face, int Width, int Height);

/// <summary>
/// Remembers the faces found in each file, plus what the user has said about them.
/// Finding faces costs a fraction of a second per photo, so — like the EXIF cache —
/// it happens once per version of a file and survives restarts. Everything is
/// mirrored in memory: building suggestions touches every face in the library.
/// </summary>
public class FaceStore : IDisposable
{
    private const string DatabaseFileName = "faces.db";
    private const string RescanKey = "rescan_since";
    /// <summary>
    /// When a file is analysed again, a new face this close to an old one is the same
    /// person, and inherits what the user said about the old one.
    /// </summary>
    private const float CarryOverThreshold = 0.5f;

    private readonly SqliteConnection _connection;
    private readonly ILogger<FaceStore> _logger;
    private readonly object _gate = new();

    private readonly ConcurrentDictionary<(string Volume, string Path), StoredFileFaces> _files = new();
    // Faces the user confirmed as a given person (accepted suggestions).
    private readonly ConcurrentDictionary<long, string> _labels = new();
    // Suggestions the user turned down; never offered again for that face.
    private readonly ConcurrentDictionary<(long FaceId, string Person), byte> _rejections = new();
    private readonly ConcurrentDictionary<long, byte> _unnamedSkips = new();

    private long _version;
    private long? _rescanSince;

    /// <summary>Bumped on every change, so derived data knows when to rebuild.</summary>
    public long Version => Interlocked.Read(ref _version);

    public FaceStore(CacheLocator locator, ILogger<FaceStore> logger)
    {
        _logger = logger;
        var path = locator.GetFilePath(DatabaseFileName);

        _connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private
        }.ToString());
        _connection.Open();

        Execute("PRAGMA journal_mode=WAL");
        Execute("PRAGMA synchronous=NORMAL");
        // Overwrite what is deleted, or the names and faces of files made secret stay readable in here.
        Execute("PRAGMA secure_delete=ON");
        Execute("""
            CREATE TABLE IF NOT EXISTS files (
                volume  TEXT    NOT NULL,
                path    TEXT    NOT NULL,
                size    INTEGER NOT NULL,
                mtime   INTEGER NOT NULL,
                width   INTEGER NOT NULL,
                height  INTEGER NOT NULL,
                PRIMARY KEY (volume, path)
            )
            """);
        Execute("""
            CREATE TABLE IF NOT EXISTS faces (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                volume    TEXT    NOT NULL,
                path      TEXT    NOT NULL,
                x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
                score     REAL    NOT NULL,
                embedding BLOB    NOT NULL
            )
            """);
        Execute("CREATE INDEX IF NOT EXISTS faces_file ON faces (volume, path)");
        // Added later; databases from before them get the columns with the old meaning.
        EnsureColumn("files", "method", "INTEGER NOT NULL DEFAULT 1");
        EnsureColumn("faces", "time", "REAL");
        EnsureColumn("files", "analyzed", "INTEGER NOT NULL DEFAULT 0");
        Execute("CREATE TABLE IF NOT EXISTS labels (face_id INTEGER PRIMARY KEY, person TEXT NOT NULL)");
        Execute("""
            CREATE TABLE IF NOT EXISTS rejections (
                face_id INTEGER NOT NULL,
                person  TEXT    NOT NULL,
                PRIMARY KEY (face_id, person)
            )
            """);
        // A face the user passed over in the unnamed queue. Lost if that file is analysed again.
        Execute("CREATE TABLE IF NOT EXISTS unnamed_skips (face_id INTEGER PRIMARY KEY)");
        Execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");

        Load();
        _logger.LogInformation("Face store: {Path} ({Files} files, {Faces} faces)",
            path, _files.Count, _files.Values.Sum(f => f.Faces.Length));
    }

    /// <summary>The faces of a file, if it was analysed in exactly this version.</summary>
    public StoredFileFaces? TryGet(string filePath, long size, long mtime)
    {
        return _files.TryGetValue(VolumeKey.For(filePath), out var known) && known.Size == size && known.Mtime == mtime
            ? known
            : null;
    }

    /// <summary>
    /// Replaces whatever was known about a file. Confirmations and rejections move to the
    /// new face that is clearly the same person; the rest go with the old faces.
    /// </summary>
    public StoredFileFaces Save(string filePath, long size, long mtime, int method, int width, int height,
        IReadOnlyList<DetectedFace> faces)
    {
        var key = VolumeKey.For(filePath);
        var stored = new StoredFace[faces.Count];
        var analyzed = DateTime.UtcNow.Ticks;

        lock (_gate)
        {
            var previous = _files.TryGetValue(key, out var known) ? known.Faces : Array.Empty<StoredFace>();

            using var tx = _connection.BeginTransaction();

            var oldIds = new List<long>();
            using (var select = Command("SELECT id FROM faces WHERE volume = $v AND path = $p", tx))
            {
                select.Parameters.AddWithValue("$v", key.Volume);
                select.Parameters.AddWithValue("$p", key.Path);
                using var reader = select.ExecuteReader();
                while (reader.Read()) oldIds.Add(reader.GetInt64(0));
            }
            foreach (var id in oldIds)
            {
                using var drop = Command(
                    "DELETE FROM labels WHERE face_id = $id; DELETE FROM rejections WHERE face_id = $id; DELETE FROM unnamed_skips WHERE face_id = $id; DELETE FROM faces WHERE id = $id", tx);
                drop.Parameters.AddWithValue("$id", id);
                drop.ExecuteNonQuery();
                _unnamedSkips.TryRemove(id, out _);
            }

            using (var upsert = Command("""
                INSERT INTO files (volume, path, size, mtime, width, height, method, analyzed)
                VALUES ($v, $p, $size, $mtime, $w, $h, $m, $a)
                ON CONFLICT(volume, path) DO UPDATE
                SET size = $size, mtime = $mtime, width = $w, height = $h, method = $m, analyzed = $a
                """, tx))
            {
                upsert.Parameters.AddWithValue("$v", key.Volume);
                upsert.Parameters.AddWithValue("$p", key.Path);
                upsert.Parameters.AddWithValue("$size", size);
                upsert.Parameters.AddWithValue("$mtime", mtime);
                upsert.Parameters.AddWithValue("$w", width);
                upsert.Parameters.AddWithValue("$h", height);
                upsert.Parameters.AddWithValue("$m", method);
                upsert.Parameters.AddWithValue("$a", analyzed);
                upsert.ExecuteNonQuery();
            }

            for (var i = 0; i < faces.Count; i++)
            {
                var f = faces[i];
                using var insert = Command("""
                    INSERT INTO faces (volume, path, x, y, w, h, score, embedding, time)
                    VALUES ($v, $p, $x, $y, $w, $h, $score, $e, $t);
                    SELECT last_insert_rowid();
                    """, tx);
                insert.Parameters.AddWithValue("$v", key.Volume);
                insert.Parameters.AddWithValue("$p", key.Path);
                insert.Parameters.AddWithValue("$x", f.X);
                insert.Parameters.AddWithValue("$y", f.Y);
                insert.Parameters.AddWithValue("$w", f.W);
                insert.Parameters.AddWithValue("$h", f.H);
                insert.Parameters.AddWithValue("$score", f.Score);
                insert.Parameters.AddWithValue("$e", MemoryMarshal.AsBytes(f.Embedding.AsSpan()).ToArray());
                insert.Parameters.AddWithValue("$t", f.Time is { } time ? time : DBNull.Value);
                var id = (long)insert.ExecuteScalar()!;
                stored[i] = new StoredFace(id, f.X, f.Y, f.W, f.H, f.Score, f.Embedding, f.Time);
            }

            // Only faces the user said something about are worth matching up.
            var decided = previous
                .Where(f => _labels.ContainsKey(f.Id) || _rejections.Keys.Any(r => r.FaceId == f.Id))
                .ToList();
            var carried = MatchFaces(decided, stored);
            // The old rows are gone from the database already; the memory mirror still has them.
            foreach (var (oldId, newId) in carried)
            {
                if (_labels.TryGetValue(oldId, out var person))
                {
                    using var label = Command("INSERT INTO labels (face_id, person) VALUES ($id, $p)", tx);
                    label.Parameters.AddWithValue("$id", newId);
                    label.Parameters.AddWithValue("$p", person);
                    label.ExecuteNonQuery();
                }
                foreach (var rejection in _rejections.Keys.Where(r => r.FaceId == oldId).ToList())
                {
                    using var reject = Command("INSERT OR IGNORE INTO rejections (face_id, person) VALUES ($id, $p)", tx);
                    reject.Parameters.AddWithValue("$id", newId);
                    reject.Parameters.AddWithValue("$p", rejection.Person);
                    reject.ExecuteNonQuery();
                }
            }

            tx.Commit();

            foreach (var (oldId, newId) in carried)
            {
                if (_labels.TryGetValue(oldId, out var person)) _labels[newId] = person;
                foreach (var rejection in _rejections.Keys.Where(r => r.FaceId == oldId).ToList())
                    _rejections[(newId, rejection.Person)] = 0;
            }
            foreach (var id in oldIds)
            {
                _labels.TryRemove(id, out _);
                foreach (var rejection in _rejections.Keys.Where(r => r.FaceId == id).ToList())
                    _rejections.TryRemove(rejection, out _);
            }
        }

        var result = new StoredFileFaces(size, mtime, width, height, stored, method, analyzed);
        _files[key] = result;
        Interlocked.Increment(ref _version);
        return result;
    }

    /// <summary>
    /// Follows a photo turned <paramref name="turns"/> quarters clockwise: the same faces, with
    /// all that was said about them, in their new places. One where nobody was clearly found is
    /// left to be analysed again; faces are easily missed on a photo lying on its side.
    /// </summary>
    public void Turn(string filePath, long oldSize, long oldMtime, long size, long mtime, int turns)
    {
        var key = VolumeKey.For(filePath);
        lock (_gate)
        {
            if (TryGet(filePath, oldSize, oldMtime) is not { } known || !known.Faces.Any(FaceRecognitionService.IsUsable)) return;

            var faces = known.Faces.ToArray();
            var (width, height) = (known.Width, known.Height);
            for (var turn = 0; turn < turns; turn++)
            {
                for (var i = 0; i < faces.Length; i++)
                {
                    var f = faces[i];
                    faces[i] = f with { X = 1 - f.Y - f.H, Y = f.X, W = f.H, H = f.W };
                }
                (width, height) = (height, width);
            }

            using var tx = _connection.BeginTransaction();
            foreach (var f in faces)
            {
                using var move = Command("UPDATE faces SET x = $x, y = $y, w = $w, h = $h WHERE id = $id", tx);
                move.Parameters.AddWithValue("$x", f.X);
                move.Parameters.AddWithValue("$y", f.Y);
                move.Parameters.AddWithValue("$w", f.W);
                move.Parameters.AddWithValue("$h", f.H);
                move.Parameters.AddWithValue("$id", f.Id);
                move.ExecuteNonQuery();
            }
            using (var file = Command(
                "UPDATE files SET size = $size, mtime = $mtime, width = $w, height = $h WHERE volume = $v AND path = $p", tx))
            {
                file.Parameters.AddWithValue("$size", size);
                file.Parameters.AddWithValue("$mtime", mtime);
                file.Parameters.AddWithValue("$w", width);
                file.Parameters.AddWithValue("$h", height);
                file.Parameters.AddWithValue("$v", key.Volume);
                file.Parameters.AddWithValue("$p", key.Path);
                file.ExecuteNonQuery();
            }
            tx.Commit();
            _files[key] = known with { Size = size, Mtime = mtime, Width = width, Height = height, Faces = faces };
        }
        Interlocked.Increment(ref _version);
    }

    /// <summary>Pairs old faces with new ones, most alike first, each used once.</summary>
    private static List<(long OldId, long NewId)> MatchFaces(IReadOnlyList<StoredFace> before, IReadOnlyList<StoredFace> after)
    {
        var pairs = new List<(long OldId, long NewId, float Score)>();
        foreach (var old in before)
            foreach (var face in after)
            {
                var score = System.Numerics.Tensors.TensorPrimitives.Dot<float>(old.Embedding, face.Embedding);
                if (score >= CarryOverThreshold) pairs.Add((old.Id, face.Id, score));
            }

        var used = new HashSet<long>();
        var matched = new List<(long, long)>();
        foreach (var (oldId, newId, _) in pairs.OrderByDescending(p => p.Score))
        {
            if (used.Contains(oldId) || used.Contains(newId)) continue;
            used.Add(oldId);
            used.Add(newId);
            matched.Add((oldId, newId));
        }
        return matched;
    }

    public string? GetLabel(long faceId) => _labels.TryGetValue(faceId, out var person) ? person : null;

    public bool IsRejected(long faceId, string person) => _rejections.ContainsKey((faceId, person.ToLowerInvariant()));

    /// <summary>Records that the user confirmed this face as <paramref name="person"/>.</summary>
    public void SetLabel(long faceId, string person)
    {
        lock (_gate)
        {
            using var command = Command("""
                INSERT INTO labels (face_id, person) VALUES ($id, $p)
                ON CONFLICT(face_id) DO UPDATE SET person = $p;
                DELETE FROM rejections WHERE face_id = $id AND person = $lp;
                """);
            command.Parameters.AddWithValue("$id", faceId);
            command.Parameters.AddWithValue("$p", person);
            command.Parameters.AddWithValue("$lp", person.ToLowerInvariant());
            command.ExecuteNonQuery();
        }
        _labels[faceId] = person;
        _rejections.TryRemove((faceId, person.ToLowerInvariant()), out _);
        Interlocked.Increment(ref _version);
    }

    /// <summary>
    /// Points every remembered file at its path after a rename or a folder merge.
    /// A stale row already sitting on the new path is dropped: the file that moved is the one on disk.
    /// </summary>
    public void Retarget(string oldFullPath, string newFullPath)
    {
        var from = CacheKey(oldFullPath);
        var to = CacheKey(newFullPath);
        if (from == to) return;

        Dictionary<(string Volume, string Path), (string Volume, string Path)> map;
        lock (_gate)
        {
            map = new Dictionary<(string Volume, string Path), (string Volume, string Path)>();
            foreach (var key in _files.Keys)
                if (key.Volume == from.Volume && StoredPath.Covers(key.Path, from.Path))
                    map[key] = (to.Volume, StoredPath.Map(key.Path, from.Path, to.Path));
        }
        ApplyRetarget(map);
    }

    /// <summary>Points each listed file at its new path. One pass over the cache, including a change of volume.</summary>
    public void RetargetAll(IReadOnlyList<(string OldFullPath, string NewFullPath)> moves)
    {
        var map = new Dictionary<(string Volume, string Path), (string Volume, string Path)>();
        foreach (var (oldFull, newFull) in moves)
        {
            var from = CacheKey(oldFull);
            var to = CacheKey(newFull);
            if (from != to) map[from] = to;
        }
        ApplyRetarget(map);
    }

    private static (string Volume, string Path) CacheKey(string fullPath) =>
        VolumeKey.For(Path.TrimEndingDirectorySeparator(Path.GetFullPath(fullPath)));

    private void ApplyRetarget(Dictionary<(string Volume, string Path), (string Volume, string Path)> map)
    {
        if (map.Count == 0) return;
        lock (_gate)
        {
            var hits = map.Where(kv => _files.ContainsKey(kv.Key)).Select(kv => (Old: kv.Key, New: kv.Value)).ToList();
            if (hits.Count == 0) return;

            var droppedFaces = new List<long>();
            using var tx = _connection.BeginTransaction();
            foreach (var (oldKey, newKey) in hits)
            {
                if (oldKey != newKey && !map.ContainsKey(newKey))
                    DropFileRows(newKey.Volume, newKey.Path, tx, droppedFaces);
                using var updateFiles = Command(
                    "UPDATE files SET volume = $nv, path = $np WHERE volume = $ov AND path = $op", tx);
                using var updateFaces = Command(
                    "UPDATE faces SET volume = $nv, path = $np WHERE volume = $ov AND path = $op", tx);
                updateFiles.Parameters.AddWithValue("$nv", newKey.Volume);
                updateFiles.Parameters.AddWithValue("$np", newKey.Path);
                updateFiles.Parameters.AddWithValue("$ov", oldKey.Volume);
                updateFiles.Parameters.AddWithValue("$op", oldKey.Path);
                updateFiles.ExecuteNonQuery();
                updateFaces.Parameters.AddWithValue("$nv", newKey.Volume);
                updateFaces.Parameters.AddWithValue("$np", newKey.Path);
                updateFaces.Parameters.AddWithValue("$ov", oldKey.Volume);
                updateFaces.Parameters.AddWithValue("$op", oldKey.Path);
                updateFaces.ExecuteNonQuery();
            }
            tx.Commit();

            var kept = hits.Select(h => (h.Old, h.New, Known: _files[h.Old])).ToList();
            foreach (var (oldKey, _, _) in kept)
                _files.TryRemove(oldKey, out _);
            foreach (var (_, newKey, known) in kept)
            {
                if (!map.ContainsKey(newKey))
                    _files.TryRemove(newKey, out _);
                _files[newKey] = known;
            }
            foreach (var id in droppedFaces)
            {
                _labels.TryRemove(id, out _);
                foreach (var key in _rejections.Keys)
                    if (key.FaceId == id) _rejections.TryRemove(key, out _);
            }
        }
        Interlocked.Increment(ref _version);
    }

    /// <summary>Drops everything known about files in a folder and below it, what the user said included.</summary>
    public void ForgetUnder(string folder)
    {
        var root = CacheKey(folder);
        lock (_gate)
        {
            var gone = _files.Keys.Where(k => k.Volume == root.Volume && StoredPath.Covers(k.Path, root.Path)).ToList();
            if (gone.Count == 0) return;
            var droppedFaces = new List<long>();
            using var tx = _connection.BeginTransaction();
            foreach (var key in gone) DropFileRows(key.Volume, key.Path, tx, droppedFaces);
            tx.Commit();
            // The journal still has the rows as they were; this empties it.
            Execute("PRAGMA wal_checkpoint(TRUNCATE)");

            foreach (var key in gone) _files.TryRemove(key, out _);
            var dropped = droppedFaces.ToHashSet();
            foreach (var id in dropped) _labels.TryRemove(id, out _);
            foreach (var key in _rejections.Keys)
                if (dropped.Contains(key.FaceId)) _rejections.TryRemove(key, out _);
        }
        Interlocked.Increment(ref _version);
    }

    private void DropFileRows(string volume, string path, SqliteTransaction tx, List<long> droppedFaces)
    {
        var start = droppedFaces.Count;
        using (var select = Command("SELECT id FROM faces WHERE volume = $v AND path = $p", tx))
        {
            select.Parameters.AddWithValue("$v", volume);
            select.Parameters.AddWithValue("$p", path);
            using var reader = select.ExecuteReader();
            while (reader.Read()) droppedFaces.Add(reader.GetInt64(0));
        }
        for (var i = start; i < droppedFaces.Count; i++)
        {
            var id = droppedFaces[i];
            using var drop = Command(
                "DELETE FROM labels WHERE face_id = $id; DELETE FROM rejections WHERE face_id = $id; DELETE FROM faces WHERE id = $id", tx);
            drop.Parameters.AddWithValue("$id", id);
            drop.ExecuteNonQuery();
        }
        using var file = Command("DELETE FROM files WHERE volume = $v AND path = $p", tx);
        file.Parameters.AddWithValue("$v", volume);
        file.Parameters.AddWithValue("$p", path);
        file.ExecuteNonQuery();
    }

    /// <summary>Every confirmed face and rejection under one of <paramref name="from"/> takes the name <paramref name="to"/>.</summary>
    public int RenamePeople(IEnumerable<string> from, string to)
    {
        var sources = new HashSet<string>(
            from.Select(s => s.Trim()).Where(s => s.Length > 0), StringComparer.OrdinalIgnoreCase);
        var target = to.Trim();
        if (sources.Count == 0 || target.Length == 0) return 0;
        var targetKey = target.ToLowerInvariant();

        lock (_gate)
        {
            var labelIds = _labels
                .Where(kv => sources.Contains(kv.Value) && !kv.Value.Equals(target, StringComparison.Ordinal))
                .Select(kv => kv.Key)
                .ToHashSet();
            var rejectionMoves = _rejections.Keys
                .Where(k => sources.Contains(k.Person) && k.Person != targetKey)
                .ToList();
            if (labelIds.Count == 0 && rejectionMoves.Count == 0) return 0;

            var labelledAsTarget = new HashSet<long>(labelIds);
            foreach (var (id, person) in _labels)
                if (person.Equals(target, StringComparison.OrdinalIgnoreCase)) labelledAsTarget.Add(id);

            using var tx = _connection.BeginTransaction();
            using (var update = Command("UPDATE labels SET person = $p WHERE face_id = $id", tx))
            using (var drop = Command("DELETE FROM rejections WHERE face_id = $id AND person = $p", tx))
            using (var insert = Command("INSERT OR IGNORE INTO rejections (face_id, person) VALUES ($id, $p)", tx))
            {
                var updateId = update.Parameters.Add("$id", SqliteType.Integer);
                update.Parameters.AddWithValue("$p", target);
                var dropId = drop.Parameters.Add("$id", SqliteType.Integer);
                var dropPerson = drop.Parameters.Add("$p", SqliteType.Text);
                var insertId = insert.Parameters.Add("$id", SqliteType.Integer);
                insert.Parameters.AddWithValue("$p", targetKey);

                foreach (var id in labelIds)
                {
                    updateId.Value = id;
                    update.ExecuteNonQuery();
                    dropId.Value = id;
                    dropPerson.Value = targetKey;
                    drop.ExecuteNonQuery();
                }
                foreach (var (faceId, person) in rejectionMoves)
                {
                    dropId.Value = faceId;
                    dropPerson.Value = person;
                    drop.ExecuteNonQuery();
                    if (labelledAsTarget.Contains(faceId)) continue;
                    insertId.Value = faceId;
                    insert.ExecuteNonQuery();
                }
            }
            tx.Commit();

            foreach (var id in labelIds)
            {
                _labels[id] = target;
                _rejections.TryRemove((id, targetKey), out _);
            }
            foreach (var key in rejectionMoves) _rejections.TryRemove(key, out _);
            foreach (var (faceId, _) in rejectionMoves)
                if (!labelledAsTarget.Contains(faceId)) _rejections[(faceId, targetKey)] = 0;
        }

        Interlocked.Increment(ref _version);
        return 1;
    }

    /// <summary>Records that this face is not <paramref name="person"/>.</summary>
    public void Reject(long faceId, string person)
    {
        var normalized = person.ToLowerInvariant();
        lock (_gate)
        {
            using var command = Command("""
                INSERT OR IGNORE INTO rejections (face_id, person) VALUES ($id, $p);
                DELETE FROM labels WHERE face_id = $id AND lower(person) = $p;
                """);
            command.Parameters.AddWithValue("$id", faceId);
            command.Parameters.AddWithValue("$p", normalized);
            command.ExecuteNonQuery();
        }
        _rejections[(faceId, normalized)] = 0;
        if (_labels.TryGetValue(faceId, out var labelled) && labelled.Equals(person, StringComparison.OrdinalIgnoreCase))
            _labels.TryRemove(faceId, out _);
        Interlocked.Increment(ref _version);
    }

    /// <summary>Takes back a "no": the face may be offered as <paramref name="person"/> again.</summary>
    public void Unreject(long faceId, string person)
    {
        var normalized = person.ToLowerInvariant();
        lock (_gate)
        {
            using var command = Command("DELETE FROM rejections WHERE face_id = $id AND person = $p");
            command.Parameters.AddWithValue("$id", faceId);
            command.Parameters.AddWithValue("$p", normalized);
            command.ExecuteNonQuery();
        }
        _rejections.TryRemove((faceId, normalized), out _);
        Interlocked.Increment(ref _version);
    }

    /// <summary>Every "no" the user gave, with the person in lower case as it is stored.</summary>
    public List<(long FaceId, string Person)> Rejections() => _rejections.Keys.ToList();

    /// <summary>
    /// When the current full rescan began (UTC ticks), or null when none is under way.
    /// Files analysed before it are still to be redone; kept across restarts, so a
    /// stopped rescan carries on where it was.
    /// </summary>
    public long? RescanSince
    {
        get { lock (_gate) return _rescanSince; }
    }

    /// <summary>Starts a full rescan, or keeps the unfinished one. Returns when it began.</summary>
    public long BeginRescan()
    {
        lock (_gate)
        {
            if (_rescanSince is { } since) return since;
            var now = DateTime.UtcNow.Ticks;
            using var command = Command("INSERT OR REPLACE INTO meta (key, value) VALUES ($k, $v)");
            command.Parameters.AddWithValue("$k", RescanKey);
            command.Parameters.AddWithValue("$v", now.ToString(System.Globalization.CultureInfo.InvariantCulture));
            command.ExecuteNonQuery();
            _rescanSince = now;
            return now;
        }
    }

    /// <summary>The full rescan got through everything.</summary>
    public void EndRescan()
    {
        lock (_gate)
        {
            using var command = Command("DELETE FROM meta WHERE key = $k");
            command.Parameters.AddWithValue("$k", RescanKey);
            command.ExecuteNonQuery();
            _rescanSince = null;
        }
    }

    private void Load()
    {
        var faces = new Dictionary<(string, string), List<StoredFace>>();
        using (var command = Command("SELECT id, volume, path, x, y, w, h, score, embedding, time FROM faces ORDER BY id"))
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var key = (reader.GetString(1), reader.GetString(2));
                var blob = (byte[])reader.GetValue(8);
                var embedding = MemoryMarshal.Cast<byte, float>(blob).ToArray();
                if (!faces.TryGetValue(key, out var list)) faces[key] = list = new List<StoredFace>();
                list.Add(new StoredFace(reader.GetInt64(0), reader.GetFloat(3), reader.GetFloat(4),
                    reader.GetFloat(5), reader.GetFloat(6), reader.GetFloat(7), embedding,
                    reader.IsDBNull(9) ? null : reader.GetDouble(9)));
            }
        }

        using (var command = Command("SELECT volume, path, size, mtime, width, height, method, analyzed FROM files"))
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var key = (reader.GetString(0), reader.GetString(1));
                _files[key] = new StoredFileFaces(reader.GetInt64(2), reader.GetInt64(3), reader.GetInt32(4),
                    reader.GetInt32(5), faces.TryGetValue(key, out var list) ? list.ToArray() : Array.Empty<StoredFace>(),
                    reader.GetInt32(6), reader.GetInt64(7));
            }
        }

        using (var command = Command("SELECT face_id, person FROM labels"))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) _labels[reader.GetInt64(0)] = reader.GetString(1);

        using (var command = Command("SELECT face_id, person FROM rejections"))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) _rejections[(reader.GetInt64(0), reader.GetString(1))] = 0;

        using (var command = Command("SELECT face_id FROM unnamed_skips"))
        using (var reader = command.ExecuteReader())
            while (reader.Read()) _unnamedSkips[reader.GetInt64(0)] = 0;

        using (var command = Command("SELECT value FROM meta WHERE key = $k"))
        {
            command.Parameters.AddWithValue("$k", RescanKey);
            if (command.ExecuteScalar() is string value && long.TryParse(value, System.Globalization.NumberStyles.Integer,
                    System.Globalization.CultureInfo.InvariantCulture, out var since))
                _rescanSince = since;
        }
    }

    /// <summary>
    /// Faces with no name, from photos only. <paramref name="files"/> are the library's own paths,
    /// so the crop keeps the case the disk uses. The stored key is lowercased and a NAS will not open it.
    /// </summary>
    public List<UnnamedPhoto> UnnamedPhotos(IEnumerable<(string Path, long Size, long Mtime)> files,
        IReadOnlySet<long> namedOrProposed, int limit)
    {
        var hits = new List<UnnamedPhoto>();
        var seen = new HashSet<long>();
        foreach (var file in files)
        {
            var stored = TryGet(file.Path, file.Size, file.Mtime);
            if (stored == null) continue;
            foreach (var face in stored.Faces)
            {
                if (!seen.Add(face.Id)) continue;
                if (!UnnamedFaceRules.IsUnnamed(face.Time, face.Score, _labels.ContainsKey(face.Id),
                        namedOrProposed.Contains(face.Id), _unnamedSkips.ContainsKey(face.Id)))
                    continue;
                hits.Add(new UnnamedPhoto(file.Path, face, stored.Width, stored.Height));
            }
        }
        return hits.OrderByDescending(h => h.Face.W * h.Face.H).Take(limit).ToList();
    }

    public void SkipUnnamed(IEnumerable<long> faceIds)
    {
        lock (_gate)
        {
            using var tx = _connection.BeginTransaction();
            foreach (var id in faceIds.Distinct())
            {
                using var command = Command("INSERT OR IGNORE INTO unnamed_skips (face_id) VALUES ($id)", tx);
                command.Parameters.AddWithValue("$id", id);
                command.ExecuteNonQuery();
                _unnamedSkips[id] = 0;
            }
            tx.Commit();
        }
    }

    private SqliteCommand Command(string sql, SqliteTransaction? tx = null)
    {
        var command = _connection.CreateCommand();
        command.CommandText = sql;
        command.Transaction = tx;
        return command;
    }

    private void Execute(string sql)
    {
        using var command = Command(sql);
        command.ExecuteNonQuery();
    }

    private void EnsureColumn(string table, string column, string definition)
    {
        using (var info = Command($"PRAGMA table_info({table})"))
        using (var reader = info.ExecuteReader())
            while (reader.Read())
                if (reader.GetString(1).Equals(column, StringComparison.OrdinalIgnoreCase)) return;
        Execute($"ALTER TABLE {table} ADD COLUMN {column} {definition}");
    }

    /// <summary>
    /// Writes a consistent copy of the database to <paramref name="destination"/>, which
    /// must not exist yet. Safe while the scan is running; a plain file copy is not.
    /// </summary>
    public void BackupTo(string destination)
    {
        lock (_gate)
        {
            using var command = Command("VACUUM INTO $path");
            command.Parameters.AddWithValue("$path", destination);
            command.ExecuteNonQuery();
        }
    }

    public void Dispose()
    {
        _connection.Dispose();
        GC.SuppressFinalize(this);
    }
}
