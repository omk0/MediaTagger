using System.Text.Json;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// The rules that put photos into groups by who is on them, and how they are judged.
/// They live in a file of their own beside the settings: the window saves the settings
/// whole from the copy it loaded, and that copy would put back rules changed since —
/// by a rename, say.
/// </summary>
public class GroupRulesService
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly string _path;
    private readonly ILogger<GroupRulesService> _logger;
    private readonly object _gate = new();
    // Replaced whole on every save and never changed after, so readers need no lock.
    private IReadOnlyList<GroupRule>? _current;

    public GroupRulesService(SettingsService settings, ILogger<GroupRulesService> logger)
    {
        _path = Path.Combine(settings.Folder, "group-rules.json");
        _logger = logger;
    }

    public IReadOnlyList<GroupRule> Get()
    {
        lock (_gate) return _current ??= Load();
    }

    /// <summary>Stores the rules in the order given, tidied, and returns what was stored.</summary>
    public IReadOnlyList<GroupRule> Save(IEnumerable<GroupRule> rules)
    {
        var tidy = Normalize(rules);
        lock (_gate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
            File.WriteAllText(_path, JsonSerializer.Serialize(tidy, JsonOpts));
            _current = tidy;
        }
        return tidy;
    }

    /// <summary>
    /// Follows a rename into the rules, so a merged or corrected name keeps its groups.
    /// Returns whether any rule mentioned one of the old names.
    /// </summary>
    public bool RenamePeople(IEnumerable<string> from, string to)
    {
        var sources = new HashSet<string>(from.Select(s => s.Trim()), StringComparer.OrdinalIgnoreCase);
        var target = to.Trim();
        if (sources.Count == 0 || target.Length == 0) return false;

        lock (_gate)
        {
            var rules = _current ??= Load();
            if (!rules.Any(r => r.People.Any(sources.Contains))) return false;
            Save(rules.Select(r => Copy(r, r.People.Select(p => sources.Contains(p) ? target : p))));
            return true;
        }
    }

    private IReadOnlyList<GroupRule> Load()
    {
        try
        {
            if (File.Exists(_path))
                return Normalize(JsonSerializer.Deserialize<List<GroupRule>>(File.ReadAllText(_path), JsonOpts) ?? new());
        }
        catch (Exception ex)
        {
            _logger.LogWarning("Group rules at {Path} could not be read, starting with none: {Msg}", _path, ex.Message);
        }
        return Array.Empty<GroupRule>();
    }

    /// <summary>
    /// Trims names and drops blanks and case-only repeats. A rule without a group or
    /// without people is kept, since it may be half-written, but never matches.
    /// </summary>
    public static IReadOnlyList<GroupRule> Normalize(IEnumerable<GroupRule> rules)
    {
        var ids = new HashSet<string>();
        var result = new List<GroupRule>();
        foreach (var rule in rules)
        {
            var copy = Copy(rule, rule.People);
            if (copy.Id.Length == 0 || !ids.Add(copy.Id))
            {
                copy.Id = Guid.NewGuid().ToString("N");
                ids.Add(copy.Id);
            }
            result.Add(copy);
        }
        return result;
    }

    private static GroupRule Copy(GroupRule rule, IEnumerable<string>? people) => new()
    {
        Id = rule.Id?.Trim() ?? "",
        Group = rule.Group?.Trim() ?? "",
        Enabled = rule.Enabled,
        People = Distinct(people),
        Match = rule.Match,
        MinCount = Math.Max(1, rule.MinCount),
        OnlyThese = rule.OnlyThese,
        Places = Distinct(rule.Places)
    };

    private static List<string> Distinct(IEnumerable<string>? values)
    {
        var result = new List<string>();
        foreach (var raw in values ?? Enumerable.Empty<string>())
        {
            var value = raw?.Trim() ?? "";
            if (value.Length > 0 && !result.Contains(value, StringComparer.OrdinalIgnoreCase)) result.Add(value);
        }
        return result;
    }

    /// <summary>Whether the photo is one the rule describes, whether or not it has the group yet.</summary>
    public static bool Matches(GroupRule rule, FileTags tags)
    {
        if (string.IsNullOrWhiteSpace(rule.Group)) return false;
        var wanted = new HashSet<string>(rule.People.Select(p => p.Trim()).Where(p => p.Length > 0),
            StringComparer.OrdinalIgnoreCase);
        if (wanted.Count == 0) return false;

        var present = new HashSet<string>((tags.People ?? new()).Select(p => p.Trim()).Where(p => p.Length > 0),
            StringComparer.OrdinalIgnoreCase);
        var hits = wanted.Count(present.Contains);
        var needed = rule.Match switch
        {
            GroupRuleMatch.All => wanted.Count,
            // Asking for more than the rule lists means all of them.
            GroupRuleMatch.AtLeast => Math.Clamp(rule.MinCount, 1, wanted.Count),
            _ => 1
        };
        if (hits < needed) return false;
        if (rule.OnlyThese && present.Any(p => !wanted.Contains(p))) return false;

        if (rule.Places.Count > 0)
        {
            var place = tags.Place ?? "";
            if (!rule.Places.Any(p => p.Trim().Length > 0 && place.Contains(p.Trim(), StringComparison.OrdinalIgnoreCase)))
                return false;
        }
        return true;
    }

    public static bool HasGroup(FileTags tags, string group) =>
        (tags.Groups ?? new()).Any(g => g.Trim().Equals(group.Trim(), StringComparison.OrdinalIgnoreCase));

    /// <summary>Adds the groups of every enabled rule the photo meets, returning those that were new.</summary>
    public static List<string> Apply(IEnumerable<GroupRule> rules, FileTags tags)
    {
        var added = new List<string>();
        foreach (var rule in rules)
        {
            if (!rule.Enabled || !Matches(rule, tags) || HasGroup(tags, rule.Group)) continue;
            tags.Groups ??= new();
            tags.Groups.Add(rule.Group.Trim());
            added.Add(rule.Group.Trim());
        }
        return added;
    }

    /// <summary>
    /// Whether a write changed what rules look at. Only then are they run, so a group the
    /// user took off a photo is not put straight back when they next edit its notes.
    /// </summary>
    public static bool InputsChanged(FileTags? before, FileTags after)
    {
        static HashSet<string> People(FileTags? tags) => new(
            (tags?.People ?? new()).Select(p => p.Trim()).Where(p => p.Length > 0), StringComparer.OrdinalIgnoreCase);

        if (!People(before).SetEquals(People(after))) return true;
        return !string.Equals((before?.Place ?? "").Trim(), (after.Place ?? "").Trim(), StringComparison.OrdinalIgnoreCase);
    }
}
