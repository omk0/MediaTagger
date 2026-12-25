using System.Text.Json;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// The user's settings file. The API is its only writer, so it is read once and kept;
/// background work (the face scan) asks here instead of reading the file each time.
/// </summary>
public class SettingsService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly string _path;
    private readonly ILogger<SettingsService> _logger;
    private readonly object _gate = new();
    private AppSettings? _current;

    /// <summary>Raised after a save, with the settings before and after it.</summary>
    public event Action<AppSettings, AppSettings>? Changed;

    public SettingsService(IConfiguration config, ILogger<SettingsService> logger)
    {
        _logger = logger;
        var configured = config["MediaTagger:SettingsPath"];
        _path = string.IsNullOrWhiteSpace(configured)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MediaTagger", "settings.json")
            : configured;
    }

    public AppSettings Get()
    {
        lock (_gate) return _current ??= Load();
    }

    public VideoFaceMode VideoFaces => Get().VideoFaces;

    /// <summary>Rewrites remembered folders that were renamed. Other settings stay as they are.</summary>
    public AppSettings RetargetPaths(string oldFull, string newFull)
    {
        var current = Get();
        string Map(string path) => StoredPath.MapFull(path, oldFull, newFull) ?? path;
        var next = current.Copy();
        next.DefaultFolder = Map(current.DefaultFolder);
        next.RecentFolders = current.RecentFolders.Select(Map).ToList();
        next.LibraryFolders = current.LibraryFolders.Select(Map).ToList();
        if (next.DefaultFolder == current.DefaultFolder
            && next.RecentFolders.SequenceEqual(current.RecentFolders)
            && next.LibraryFolders.SequenceEqual(current.LibraryFolders))
            return current;
        Save(next);
        return next;
    }

    /// <summary>Hides an album from the gallery or shows it again; the answer is every hidden one.</summary>
    public IReadOnlyList<string> HideAlbum(string album, bool hidden)
    {
        album = album.Trim();
        return Store(current =>
        {
            var next = current.Copy();
            next.HiddenAlbums = next.HiddenAlbums.Where(a => !a.Equals(album, StringComparison.OrdinalIgnoreCase)).ToList();
            if (hidden) next.HiddenAlbums.Add(album);
            return next;
        }).HiddenAlbums;
    }

    /// <summary>Saves what a window sent, except what has a route of its own.</summary>
    public void SaveFromClient(AppSettings settings) => Store(current =>
    {
        settings.HiddenAlbums = current.HiddenAlbums;
        return settings;
    });

    /// <summary>Where the settings file lives; other user files sit beside it.</summary>
    public string Folder => Path.GetDirectoryName(Path.GetFullPath(_path)) ?? ".";

    public void Save(AppSettings settings) => Store(_ => settings);

    /// <summary>Works the new settings out from the current ones with nobody else saving in between.</summary>
    private AppSettings Store(Func<AppSettings, AppSettings> change)
    {
        AppSettings before, settings;
        lock (_gate)
        {
            before = _current ??= Load();
            settings = change(before);
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            AtomicFile.WriteAllText(_path, JsonSerializer.Serialize(settings, JsonOpts));
            _current = settings;
        }
        Changed?.Invoke(before, settings);
        return settings;
    }

    private AppSettings Load()
    {
        try
        {
            if (File.Exists(_path))
                return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(_path), JsonOpts) ?? new AppSettings();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Settings at {Path} could not be read, using defaults: {Msg}", _path, ex.Message);
        }
        return new AppSettings();
    }
}
