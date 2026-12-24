using System.Collections.Concurrent;
using MediaTagger.API.Models;
using Microsoft.Data.Sqlite;

namespace MediaTagger.API.Services;

/// <summary>
/// Remembers what <see cref="ExifService"/> found, so a library scan does not re-parse
/// every file. Reading metadata out of 17k files takes seconds; looking it up takes
/// milliseconds, and the answer only changes when the file itself does.
/// </summary>
public class ExifCache : IDisposable
{
    private const string DatabaseFileName = "exif.db";

    private readonly SqliteConnection _connection;
    private readonly ILogger<ExifCache> _logger;
    private readonly object _gate = new();

    // The whole table, mirrored. A library scan asks about every file it sees, and a
    // dictionary answers that without a query (or a lock) per file; the database is
    // only there so the answers survive a restart.
    private readonly ConcurrentDictionary<(string Volume, string Path), Entry> _entries = new();

    private readonly SqliteCommand _upsertCommand;

    private readonly record struct Entry(long Size, long Mtime, ExifData? Data, PictureSizeSlot Picture);

    private long _hits;
    private long _misses;

    public ExifCache(CacheLocator locator, ILogger<ExifCache> logger)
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

        // WAL keeps readers off the writer's back; NORMAL skips an fsync per commit,
        // which is the difference between a fast scan and a slow one. Losing the tail
        // of the cache after a crash only costs a re-read of those files.
        Execute("PRAGMA journal_mode=WAL");
        Execute("PRAGMA synchronous=NORMAL");
        // Overwrite what is deleted, or the names of files made secret stay readable in here.
        Execute("PRAGMA secure_delete=ON");
        Execute("""
            CREATE TABLE IF NOT EXISTS exif (
                volume     TEXT    NOT NULL,
                path       TEXT    NOT NULL,
                size       INTEGER NOT NULL,
                mtime      INTEGER NOT NULL,
                present    INTEGER NOT NULL,
                date_taken INTEGER NULL,
                lat        REAL    NULL,
                lng        REAL    NULL,
                camera     TEXT    NULL,
                width      INTEGER NULL,
                height     INTEGER NULL,
                PRIMARY KEY (volume, path)
            )
            """);
        // Rows from before picture sizes keep everything else they know; NULL means "not looked yet".
        AddColumn("width");
        AddColumn("height");

        _upsertCommand = _connection.CreateCommand();
        _upsertCommand.CommandText = """
            INSERT INTO exif (volume, path, size, mtime, present, date_taken, lat, lng, camera, width, height)
            VALUES ($v, $p, $size, $mtime, $present, $date, $lat, $lng, $camera, $width, $height)
            ON CONFLICT(volume, path) DO UPDATE SET
                size = $size, mtime = $mtime, present = $present,
                date_taken = $date, lat = $lat, lng = $lng, camera = $camera,
                width = $width, height = $height
            """;
        foreach (var name in new[] { "$v", "$p", "$size", "$mtime", "$present", "$date", "$lat", "$lng", "$camera", "$width", "$height" })
            _upsertCommand.Parameters.Add(name, SqliteType.Text);

        ForgetVideosWithoutLocation();
        LoadEntries();
        _logger.LogInformation("EXIF cache: {Path} ({Rows} entries)", path, _entries.Count);
    }

    /// <summary>
    /// Metadata for a file, read from the cache when the file is unchanged and parsed
    /// (then remembered) when it is not.
    /// </summary>
    public ExifData? GetOrRead(string filePath, FileInfo info, Func<string, ExifData?> read) =>
        GetOrRead(filePath, info, read, out _);

    /// <summary>
    /// The same, with the place the picture's size is kept. It stays empty for a file cached
    /// before sizes were: reading a whole library again is not worth holding up a listing.
    /// </summary>
    public ExifData? GetOrRead(string filePath, FileInfo info, Func<string, ExifData?> read, out PictureSizeSlot picture)
    {
        var key = VolumeKey.For(filePath);
        var mtime = info.LastWriteTimeUtc.Ticks;

        // A file that changed size or timestamp has to be read again.
        if (_entries.TryGetValue(key, out var cached) && cached.Size == info.Length && cached.Mtime == mtime)
        {
            Interlocked.Increment(ref _hits);
            picture = cached.Picture;
            return cached.Data;
        }

        // Parsing happens outside any lock: it is the slow part, and two threads doing
        // it for the same file is merely wasteful, never wrong.
        var fresh = read(filePath);
        Interlocked.Increment(ref _misses);

        // A remembered "this file has no readable metadata" is worth just as much as
        // a remembered date — it saves the same failed parse next time.
        picture = new PictureSizeSlot { Size = fresh?.Size };
        _entries[key] = new Entry(info.Length, mtime, fresh, picture);

        lock (_gate)
        {
            try { Store(key.Volume, key.Path, info.Length, mtime, fresh); }
            catch (Exception ex) { _logger.LogDebug("Could not cache metadata for {Path}: {Msg}", filePath, ex.Message); }
        }

        return fresh;
    }

    /// <summary>The picture's size, when this version of the file is cached with one.</summary>
    public PictureSize? SizeOf(string filePath, FileInfo info) =>
        _entries.TryGetValue(VolumeKey.For(filePath), out var cached)
        && cached.Size == info.Length && cached.Mtime == info.LastWriteTimeUtc.Ticks
            ? cached.Picture.Size
            : null;

    /// <summary>
    /// Adds sizes to files already cached. A file that changed since, or was never listed,
    /// is skipped: it is read whole the next time it is.
    /// </summary>
    public void RememberSizes(IEnumerable<(string FilePath, FileInfo Info, PictureSize Size)> found)
    {
        lock (_gate)
        {
            using var tx = _connection.BeginTransaction();
            using var update = _connection.CreateCommand();
            update.Transaction = tx;
            update.CommandText = "UPDATE exif SET width = $w, height = $h WHERE volume = $v AND path = $p AND size = $size AND mtime = $mtime";
            foreach (var (filePath, info, size) in found)
            {
                var key = VolumeKey.For(filePath);
                var mtime = info.LastWriteTimeUtc.Ticks;
                if (!_entries.TryGetValue(key, out var entry) || entry.Size != info.Length || entry.Mtime != mtime) continue;
                entry.Picture.Size = size;

                update.Parameters.Clear();
                update.Parameters.AddWithValue("$w", size.Width);
                update.Parameters.AddWithValue("$h", size.Height);
                update.Parameters.AddWithValue("$v", key.Volume);
                update.Parameters.AddWithValue("$p", key.Path);
                update.Parameters.AddWithValue("$size", info.Length);
                update.Parameters.AddWithValue("$mtime", mtime);
                try { update.ExecuteNonQuery(); }
                catch (SqliteException ex) { _logger.LogDebug("Could not cache the size of {Path}: {Msg}", filePath, ex.Message); }
            }
            tx.Commit();
        }
    }

    /// <summary>Points cached metadata at the path a file or folder was renamed to.</summary>
    public void Retarget(string oldFullPath, string newFullPath)
    {
        var from = CacheKey(oldFullPath);
        var to = CacheKey(newFullPath);
        if (from == to) return;

        Dictionary<(string Volume, string Path), (string Volume, string Path)> map;
        lock (_gate)
        {
            map = new Dictionary<(string Volume, string Path), (string Volume, string Path)>();
            foreach (var key in _entries.Keys)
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

    /// <summary>Drops the metadata of files in a folder and below it.</summary>
    public void ForgetUnder(string folder)
    {
        var root = CacheKey(folder);
        lock (_gate)
        {
            var gone = _entries.Keys.Where(k => k.Volume == root.Volume && StoredPath.Covers(k.Path, root.Path)).ToList();
            if (gone.Count == 0) return;
            using var tx = _connection.BeginTransaction();
            using var delete = _connection.CreateCommand();
            delete.Transaction = tx;
            delete.CommandText = "DELETE FROM exif WHERE volume = $v AND path = $p";
            foreach (var key in gone)
            {
                delete.Parameters.Clear();
                delete.Parameters.AddWithValue("$v", key.Volume);
                delete.Parameters.AddWithValue("$p", key.Path);
                delete.ExecuteNonQuery();
            }
            tx.Commit();
            // The journal still has the rows as they were; this empties it.
            Execute("PRAGMA wal_checkpoint(TRUNCATE)");
            foreach (var key in gone) _entries.TryRemove(key, out _);
        }
    }

    private static (string Volume, string Path) CacheKey(string fullPath) =>
        VolumeKey.For(Path.TrimEndingDirectorySeparator(Path.GetFullPath(fullPath)));

    private void ApplyRetarget(Dictionary<(string Volume, string Path), (string Volume, string Path)> map)
    {
        if (map.Count == 0) return;
        lock (_gate)
        {
            var hits = map.Where(kv => _entries.ContainsKey(kv.Key))
                .Select(kv => (Old: kv.Key, New: kv.Value, Entry: _entries[kv.Key]))
                .ToList();
            if (hits.Count == 0) return;

            using var tx = _connection.BeginTransaction();
            using var delete = _connection.CreateCommand();
            delete.Transaction = tx;
            delete.CommandText = "DELETE FROM exif WHERE volume = $v AND path = $p";
            using var update = _connection.CreateCommand();
            update.Transaction = tx;
            update.CommandText = "UPDATE exif SET volume = $nv, path = $np WHERE volume = $ov AND path = $op";
            foreach (var (oldKey, newKey, _) in hits)
            {
                if (oldKey != newKey && !map.ContainsKey(newKey))
                {
                    delete.Parameters.Clear();
                    delete.Parameters.AddWithValue("$v", newKey.Volume);
                    delete.Parameters.AddWithValue("$p", newKey.Path);
                    delete.ExecuteNonQuery();
                }
                update.Parameters.Clear();
                update.Parameters.AddWithValue("$nv", newKey.Volume);
                update.Parameters.AddWithValue("$np", newKey.Path);
                update.Parameters.AddWithValue("$ov", oldKey.Volume);
                update.Parameters.AddWithValue("$op", oldKey.Path);
                update.ExecuteNonQuery();
            }
            tx.Commit();

            foreach (var (oldKey, _, _) in hits)
                _entries.TryRemove(oldKey, out _);
            foreach (var (_, newKey, entry) in hits)
            {
                if (!map.ContainsKey(newKey))
                    _entries.TryRemove(newKey, out _);
                _entries[newKey] = entry;
            }
        }
    }

    /// <summary>
    /// Videos cached before <see cref="VideoLocation"/> were never asked where they were
    /// taken. Dropping their rows, once per database, has the next scan read them again.
    /// </summary>
    private void ForgetVideosWithoutLocation()
    {
        using var version = _connection.CreateCommand();
        version.CommandText = "PRAGMA user_version";
        if (Convert.ToInt64(version.ExecuteScalar()) >= 1) return;

        // Paths are stored in lower case.
        var videos = string.Join(" OR ", VideoLocation.Extensions.Select(e => $"path LIKE '%{e}'"));
        Execute($"DELETE FROM exif WHERE lat IS NULL AND ({videos})");
        Execute("PRAGMA user_version = 1");
    }

    private void LoadEntries()
    {
        using var command = _connection.CreateCommand();
        command.CommandText = "SELECT volume, path, size, mtime, present, date_taken, lat, lng, camera, width, height FROM exif";
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            ExifData? data = null;
            if (reader.GetInt64(4) != 0)
            {
                data = new ExifData
                {
                    DateTaken = reader.IsDBNull(5) ? null : new DateTime(reader.GetInt64(5), DateTimeKind.Unspecified),
                    GpsCoordinates = reader.IsDBNull(6) || reader.IsDBNull(7)
                        ? null
                        : new Coordinates { Lat = reader.GetDouble(6), Lng = reader.GetDouble(7) },
                    Camera = reader.IsDBNull(8) ? null : reader.GetString(8)
                };
            }
            _entries[(reader.GetString(0), reader.GetString(1))] =
                new Entry(reader.GetInt64(2), reader.GetInt64(3), data, new PictureSizeSlot
                {
                    Size = reader.IsDBNull(9) || reader.IsDBNull(10) ? null : new PictureSize(reader.GetInt32(9), reader.GetInt32(10))
                });
        }
    }

    private void Store(string volume, string path, long size, long mtime, ExifData? data)
    {
        var p = _upsertCommand.Parameters;
        p["$v"].Value = volume;
        p["$p"].Value = path;
        p["$size"].Value = size;
        p["$mtime"].Value = mtime;
        p["$present"].Value = data != null ? 1 : 0;
        p["$date"].Value = (object?)data?.DateTaken?.Ticks ?? DBNull.Value;
        p["$lat"].Value = (object?)data?.GpsCoordinates?.Lat ?? DBNull.Value;
        p["$lng"].Value = (object?)data?.GpsCoordinates?.Lng ?? DBNull.Value;
        p["$camera"].Value = (object?)data?.Camera ?? DBNull.Value;
        p["$width"].Value = (object?)data?.Size?.Width ?? DBNull.Value;
        p["$height"].Value = (object?)data?.Size?.Height ?? DBNull.Value;
        _upsertCommand.ExecuteNonQuery();
    }

    private void AddColumn(string name)
    {
        using var check = _connection.CreateCommand();
        check.CommandText = "SELECT COUNT(*) FROM pragma_table_info('exif') WHERE name = $n";
        check.Parameters.AddWithValue("$n", name);
        if (Convert.ToInt64(check.ExecuteScalar()) == 0) Execute($"ALTER TABLE exif ADD COLUMN {name} INTEGER NULL");
    }

    private void Execute(string sql)
    {
        using var command = _connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    public void Dispose()
    {
        _logger.LogInformation("EXIF cache stopping: {Hits} hits, {Misses} misses", _hits, _misses);
        _upsertCommand.Dispose();
        _connection.Dispose();
        GC.SuppressFinalize(this);
    }
}
