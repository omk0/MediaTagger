using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

public class FileSystemService
{
    private readonly LibraryIndex _index;

    public FileSystemService(LibraryIndex index)
    {
        _index = index;
    }

    public bool IsMediaFile(string path) => LibraryIndex.IsMediaFile(path);

    public string GetMediaType(string path) => LibraryIndex.GetMediaType(path);

    public List<MediaFile> GetMediaFiles(string folderPath, bool recursive = false)
    {
        if (!Directory.Exists(folderPath))
            return new List<MediaFile>();

        return _index.Query(folderPath, recursive);
    }

    // The last whole-library listing. Search, the tag lists, the map, the library counts
    // and both models all start from it; copying every file's record for each of them is
    // most of what a request costs. It is good until the index reports a change.
    private sealed record Listing(string Scope, long Generation, List<MediaFile> Files);
    private volatile Listing? _listing;

    /// <summary>
    /// Files under every root, once. A root inside another root is skipped. The list may be
    /// shared with other callers: read it, do not change it.
    /// </summary>
    public List<MediaFile> Across(IEnumerable<string> roots)
    {
        var collapsed = Collapse(roots);
        var scope = Scope(collapsed);
        var generation = _index.Generation;
        if (_listing is { } kept && kept.Generation == generation && kept.Scope == scope)
            return kept.Files;

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var files = new List<MediaFile>();
        foreach (var root in collapsed)
            foreach (var file in GetMediaFiles(root, recursive: true))
                if (seen.Add(file.FilePath))
                    files.Add(file);

        // A change during the read, or a folder that cannot be watched, means this is only
        // good for the caller that asked.
        if (generation == _index.Generation && collapsed.All(_index.IsWatched))
            _listing = new Listing(scope, generation, files);
        return files;
    }

    /// <summary>Drops blanks, missing folders, and a folder that already sits inside another.</summary>
    public static string[] Collapse(IEnumerable<string>? roots)
    {
        var list = new List<string>();
        foreach (var raw in roots ?? Array.Empty<string>())
        {
            if (string.IsNullOrWhiteSpace(raw) || !Directory.Exists(raw)) continue;
            string path;
            try { path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw)); }
            catch { continue; }
            if (list.Any(other => IsUnder(path, other))) continue;
            list.RemoveAll(other => IsUnder(other, path));
            list.Add(path);
        }
        return list.ToArray();
    }

    public static string Scope(IEnumerable<string> roots) =>
        string.Join("\n", roots.OrderBy(r => r, StringComparer.OrdinalIgnoreCase));

    private static bool IsUnder(string path, string root)
    {
        if (path.Equals(root, StringComparison.OrdinalIgnoreCase)) return true;
        return path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
            || path.StartsWith(root + Path.AltDirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Call after changing a folder's contents directly, e.g. deleting a file.</summary>
    public void InvalidateFolder(string folderPath) => _index.Invalidate(folderPath);

    /// <summary>Call after a folder is renamed or removed.</summary>
    public void Forget(string path) => _index.Forget(path);

    public AllTagsResponse GetAllTags(IEnumerable<string> roots)
    {
        var people = new HashSet<string>();
        var groups = new HashSet<string>();
        var albums = new HashSet<string>();
        // Place is a single value per file rather than a list, but the suggestions
        // it feeds work the same way.
        var places = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var file in Across(roots))
        {
            var tags = file.Tags;
            tags.People.ForEach(p => people.Add(p));
            // A photographer is offered wherever people are, and the other way round.
            if (!string.IsNullOrWhiteSpace(tags.Photographer)) people.Add(tags.Photographer.Trim());
            tags.Groups.ForEach(g => groups.Add(g));
            tags.Albums.ForEach(a => albums.Add(a));
            if (!string.IsNullOrWhiteSpace(tags.Place)) places.Add(tags.Place.Trim());
        }

        return new AllTagsResponse
        {
            People = people.OrderBy(x => x).ToList(),
            Groups = groups.OrderBy(x => x).ToList(),
            Albums = albums.OrderBy(x => x).ToList(),
            Places = places.OrderBy(x => x).ToList()
        };
    }

    public LibraryStats GetLibraryStats(IEnumerable<string> roots)
    {
        var albums  = new Dictionary<string, (int Count, string? Cover)>();
        var people  = new Dictionary<string, (int Count, string? Cover)>();
        var places  = new Dictionary<string, (int Count, string? Cover)>();
        var groups  = new Dictionary<string, (int Count, string? Cover)>();
        // A person's cover is their latest photo, so it shows how they look now.
        var latest  = new Dictionary<string, DateTime>();
        // Favorites the same way: the latest one is what was picked most recently, usually.
        var favorites = new FavoritesStat();
        DateTime? latestFavorite = null;

        foreach (var file in Across(roots))
        {
            var tags = file.Tags;
            var date = file.Date;

            if (tags.Favorite)
            {
                favorites.Count++;
                if (latestFavorite == null || date > latestFavorite)
                {
                    latestFavorite = date;
                    favorites.CoverPath = file.FilePath;
                }
            }

            void Add(Dictionary<string, (int, string?)> dict, string key)
            {
                if (!dict.TryGetValue(key, out var val)) val = (0, null);
                dict[key] = (val.Item1 + 1, val.Item2 ?? file.FilePath);
            }

            tags.Albums.ForEach(a => Add(albums, a));
            foreach (var p in tags.People)
            {
                Add(people, p);
                if (latest.TryGetValue(p, out var seen) && seen >= date) continue;
                latest[p] = date;
                people[p] = (people[p].Count, file.FilePath);
            }
            tags.Groups.ForEach(g => Add(groups, g));
            if (!string.IsNullOrWhiteSpace(tags.Place)) Add(places, tags.Place);
        }

        return new LibraryStats
        {
            Albums = albums.Select(kv => new AlbumStat  { Name = kv.Key, Count = kv.Value.Count, CoverPath = kv.Value.Cover }).OrderBy(x => x.Name).ToList(),
            People = people.Select(kv => new PersonStat { Name = kv.Key, Count = kv.Value.Count, CoverPath = kv.Value.Cover }).OrderByDescending(x => x.Count).ToList(),
            Places = places.Select(kv => new PlaceStat  { Name = kv.Key, Count = kv.Value.Count, CoverPath = kv.Value.Cover }).OrderByDescending(x => x.Count).ToList(),
            Groups = groups.Select(kv => new GroupStat  { Name = kv.Key, Count = kv.Value.Count, CoverPath = kv.Value.Cover }).OrderBy(x => x.Name).ToList(),
            Favorites = favorites,
        };
    }

    // Each level takes two of the 64 that JSON may nest.
    private const int MaxTreeDepth = 25;
    // A link may lead back to a folder above it, so little is followed behind one.
    private const int MaxDepthBehindLink = 3;

    public FolderNode GetFolderTree(string rootPath) => GetFolderTree(rootPath, MaxTreeDepth);

    private static FolderNode GetFolderTree(string rootPath, int depth)
    {
        var node = new FolderNode
        {
            Name = Path.GetFileName(rootPath) ?? rootPath,
            Path = rootPath,
            Secret = SecretFolders.IsSecret(rootPath)
        };

        if (depth <= 0 || node.Secret || !Directory.Exists(rootPath))
            return node;

        try
        {
            foreach (var dir in new DirectoryInfo(rootPath).EnumerateDirectories()
                         .Where(d => !LibraryIndex.IsSkippedFolder(d.Name)))
            {
                var link = dir.Attributes.HasFlag(FileAttributes.ReparsePoint);
                node.Children.Add(GetFolderTree(Path.Combine(rootPath, dir.Name),
                    link ? Math.Min(depth - 1, MaxDepthBehindLink) : depth - 1));
            }
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException) { }

        return node;
    }

    public List<MediaFile> Search(SearchRequest request)
    {
        var roots = request.RootPaths is { Count: > 0 } ? request.RootPaths : new List<string> { request.RootPath };
        var allFiles = Across(roots);

        return allFiles.Where(f =>
        {
            var t = f.Tags;

            const StringComparison Ci = StringComparison.OrdinalIgnoreCase;
            if (!string.IsNullOrWhiteSpace(request.Query))
            {
                var q = request.Query;
                var match = t.People.Any(p => p.Contains(q, Ci))
                    || (t.Photographer?.Contains(q, Ci) ?? false)
                    || t.Place.Contains(q, Ci)
                    || t.Groups.Any(g => g.Contains(q, Ci))
                    || t.Albums.Any(a => a.Contains(q, Ci))
                    || f.FileName.Contains(q, Ci);
                if (!match) return false;
            }

            // A name is the same name in any case, the way tags are merged everywhere else.
            if (request.People?.Any() == true)
                if (!request.People.All(p => t.People.Contains(p, StringComparer.OrdinalIgnoreCase))) return false;

            if (!string.IsNullOrWhiteSpace(request.Place))
                if (!t.Place.Contains(request.Place, Ci)) return false;

            if (request.Albums?.Any() == true)
                if (!request.Albums.Any(a => t.Albums.Contains(a, StringComparer.OrdinalIgnoreCase))) return false;

            if (request.Groups?.Any() == true)
                if (!request.Groups.Any(g => t.Groups.Contains(g, StringComparer.OrdinalIgnoreCase))) return false;

            if (request.Favorite is { } favorite && t.Favorite != favorite) return false;

            return true;
        }).ToList();
    }
}
