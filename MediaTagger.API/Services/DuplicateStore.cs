using Microsoft.Data.Sqlite;

namespace MediaTagger.API.Services;

/// <summary>
/// What the duplicate search worked out about one version of a file. Each part is filled in
/// when it is first needed; most files never need a hash.
/// </summary>
public sealed class DuplicateFacts
{
    /// <summary>Hash of a few samples of a big file: enough to rule a copy out, not to call it one.</summary>
    public byte[]? Sample { get; set; }
    /// <summary>Hash of every byte.</summary>
    public byte[]? Content { get; set; }
    public PictureLook? Look { get; set; }
    /// <summary>Null until the file's own metadata was read.</summary>
    public PictureFacts? Picture { get; set; }
}

/// <summary>
/// Remembers what the duplicate search worked out, so only the first one reads the whole
/// library. Kept by path, size and modified time: a file that changed starts over. Unlike
/// the metadata cache it is not held in memory, since it is only used while a search runs.
/// </summary>
public class DuplicateStore : IDisposable
{
    private const string DatabaseFileName = "duplicates.db";

    private readonly SqliteConnection _connection;
    private readonly object _gate = new();

    public DuplicateStore(CacheLocator locator, ILogger<DuplicateStore> logger)
    {
        var path = locator.GetFilePath(DatabaseFileName);
        _connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private
        }.ToString());
        _connection.Open();

        // As in the metadata cache: losing the last few rows in a crash only costs reading those files again.
        Execute("PRAGMA journal_mode=WAL");
        Execute("PRAGMA synchronous=NORMAL");
        // Overwrite what is deleted, or the names of files made secret stay readable in here.
        Execute("PRAGMA secure_delete=ON");
        Execute("""
            CREATE TABLE IF NOT EXISTS files (
                volume   TEXT    NOT NULL,
                path     TEXT    NOT NULL,
                size     INTEGER NOT NULL,
                mtime    INTEGER NOT NULL,
                sample   BLOB    NULL,
                content  BLOB    NULL,
                look     BLOB    NULL,
                width    INTEGER NULL,
                height   INTEGER NULL,
                taken    INTEGER NULL,
                fraction TEXT    NULL,
                PRIMARY KEY (volume, path)
            )
            """);
        logger.LogInformation("Duplicate search cache: {Path}", path);
    }

    /// <summary>What is known about each of these files, in their order; empty facts where nothing is.</summary>
    public DuplicateFacts[] Load(IReadOnlyList<(string Path, long Size, long Mtime)> files)
    {
        var facts = new DuplicateFacts[files.Count];
        lock (_gate)
        {
            using var command = _connection.CreateCommand();
            command.CommandText = """
                SELECT sample, content, look, width, height, taken, fraction FROM files
                WHERE volume = $v AND path = $p AND size = $size AND mtime = $mtime
                """;
            foreach (var name in new[] { "$v", "$p", "$size", "$mtime" }) command.Parameters.AddWithValue(name, "");
            for (var i = 0; i < facts.Length; i++)
            {
                var (path, size, mtime) = files[i];
                var fact = facts[i] = new DuplicateFacts();
                var key = Key(path);
                command.Parameters["$v"].Value = key.Volume;
                command.Parameters["$p"].Value = key.Path;
                command.Parameters["$size"].Value = size;
                command.Parameters["$mtime"].Value = mtime;
                using var reader = command.ExecuteReader();
                if (!reader.Read()) continue;
                fact.Sample = reader.IsDBNull(0) ? null : (byte[])reader[0];
                fact.Content = reader.IsDBNull(1) ? null : (byte[])reader[1];
                fact.Look = PictureLook.FromStored(reader.IsDBNull(2) ? null : (byte[])reader[2]);
                if (!reader.IsDBNull(3))
                    fact.Picture = new PictureFacts(reader.GetInt32(3), reader.GetInt32(4),
                        reader.IsDBNull(5) ? null : new DateTime(reader.GetInt64(5)),
                        reader.IsDBNull(6) ? null : reader.GetString(6), FormatOf(path));
            }
        }
        return facts;
    }

    public void Save(string path, long size, long mtime, DuplicateFacts facts)
    {
        var key = Key(path);
        lock (_gate)
        {
            using var command = _connection.CreateCommand();
            command.CommandText = """
                INSERT OR REPLACE INTO files
                    (volume, path, size, mtime, sample, content, look, width, height, taken, fraction)
                VALUES ($v, $p, $size, $mtime, $sample, $content, $look, $width, $height, $taken, $fraction)
                """;
            void Set(string name, object? value) => command.Parameters.AddWithValue(name, value ?? DBNull.Value);
            Set("$v", key.Volume);
            Set("$p", key.Path);
            Set("$size", size);
            Set("$mtime", mtime);
            Set("$sample", facts.Sample);
            Set("$content", facts.Content);
            Set("$look", facts.Look?.ToStored());
            Set("$width", facts.Picture?.Width);
            Set("$height", facts.Picture?.Height);
            Set("$taken", facts.Picture?.Taken?.Ticks);
            Set("$fraction", facts.Picture?.Fraction);
            command.ExecuteNonQuery();
        }
    }

    /// <summary>"jpg" for .jpg and .jpeg alike: what tells a converted copy from one only saved again.</summary>
    public static string FormatOf(string path)
    {
        var extension = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        return extension switch { "jpeg" => "jpg", "heif" => "heic", _ => extension };
    }

    /// <summary>Points what is stored at the path a file or folder was renamed to.</summary>
    public void Retarget(string oldFullPath, string newFullPath)
    {
        var from = Key(Path.TrimEndingDirectorySeparator(oldFullPath));
        var to = Key(Path.TrimEndingDirectorySeparator(newFullPath));
        if (from == to) return;
        lock (_gate)
        {
            var moves = new List<((string Volume, string Path) From, (string Volume, string Path) To)>();
            using (var command = _connection.CreateCommand())
            {
                command.CommandText = "SELECT path FROM files WHERE volume = $v";
                command.Parameters.AddWithValue("$v", from.Volume);
                using var reader = command.ExecuteReader();
                while (reader.Read())
                {
                    var path = reader.GetString(0);
                    if (StoredPath.Covers(path, from.Path))
                        moves.Add(((from.Volume, path), (to.Volume, StoredPath.Map(path, from.Path, to.Path))));
                }
            }
            Move(moves);
        }
    }

    /// <summary>Points each listed file at its new path.</summary>
    public void RetargetAll(IReadOnlyList<(string OldFullPath, string NewFullPath)> moves)
    {
        lock (_gate) Move(moves.Select(m => (Key(m.OldFullPath), Key(m.NewFullPath))).Where(m => m.Item1 != m.Item2).ToList());
    }

    /// <summary>Drops what is stored about files in a folder and below it.</summary>
    public void ForgetUnder(string folder)
    {
        var root = Key(Path.TrimEndingDirectorySeparator(folder));
        lock (_gate)
        {
            using var command = _connection.CreateCommand();
            // Compared as text rather than with LIKE, where a "_" in a folder's name matches anything.
            command.CommandText = """
                DELETE FROM files WHERE volume = $v
                    AND (path = $p OR substr(path, 1, length($p) + 1) IN ($p || '/', $p || '\'))
                """;
            command.Parameters.AddWithValue("$v", root.Volume);
            command.Parameters.AddWithValue("$p", root.Path);
            // The journal still has the rows as they were; this empties it.
            if (command.ExecuteNonQuery() > 0) Execute("PRAGMA wal_checkpoint(TRUNCATE)");
        }
    }

    /// <summary>
    /// Call under the gate. A row in the way is from a file no longer there, and is replaced.
    /// Should two files swap names, one of the rows is lost and that file is read again.
    /// </summary>
    private void Move(List<((string Volume, string Path) From, (string Volume, string Path) To)> moves)
    {
        if (moves.Count == 0) return;
        using var transaction = _connection.BeginTransaction();
        using var command = _connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "UPDATE OR REPLACE files SET volume = $nv, path = $np WHERE volume = $ov AND path = $op";
        foreach (var name in new[] { "$nv", "$np", "$ov", "$op" }) command.Parameters.AddWithValue(name, "");
        foreach (var (from, to) in moves)
        {
            command.Parameters["$nv"].Value = to.Volume;
            command.Parameters["$np"].Value = to.Path;
            command.Parameters["$ov"].Value = from.Volume;
            command.Parameters["$op"].Value = from.Path;
            command.ExecuteNonQuery();
        }
        transaction.Commit();
    }

    /// <summary>
    /// The volume and the path on it. On Linux the case stays: a.jpg and A.jpg are two files
    /// there, and one answering for the other could call them copies.
    /// </summary>
    private static (string Volume, string Path) Key(string path)
    {
        var key = VolumeKey.For(path);
        if (!OperatingSystem.IsLinux()) return key;
        var full = Path.GetFullPath(path);
        return (key.Volume, full[(Path.GetPathRoot(full)?.Length ?? 0)..]);
    }

    private void Execute(string sql)
    {
        using var command = _connection.CreateCommand();
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    public void Dispose()
    {
        lock (_gate) _connection.Dispose();
        GC.SuppressFinalize(this);
    }
}
