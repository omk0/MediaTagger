using System.Text.Json.Serialization;

namespace MediaTagger.API.Models;

/// <summary>What the search is doing now.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<DuplicatePhase>))]
public enum DuplicatePhase
{
    Idle,
    /// <summary>Going over the library's folders; there is no total yet.</summary>
    Listing,
    /// <summary>Reading files of the same size; progress is in bytes.</summary>
    Comparing,
    /// <summary>Looking at photos; progress is in files.</summary>
    Looking
}

public class DuplicateScanStatus
{
    public bool Active { get; set; }
    public DuplicatePhase Phase { get; set; }
    public long Processed { get; set; }
    public long Total { get; set; }
    /// <summary>Goes up each time there is something new to show.</summary>
    public int Version { get; set; }
    /// <summary>Why the last search ended early, when it was not stopped by the user.</summary>
    public string? Error { get; set; }
}

[JsonConverter(typeof(JsonStringEnumConverter<DuplicateKind>))]
public enum DuplicateKind
{
    /// <summary>The same bytes.</summary>
    Exact,
    /// <summary>One picture saved differently, as far as can be told by looking.</summary>
    Similar
}

/// <summary>What put the suggested file ahead of the next one.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<DuplicateKeepReason>))]
public enum DuplicateKeepReason
{
    Resolution,
    Tags,
    /// <summary>It still has the capture date or the coordinates in its metadata.</summary>
    Metadata,
    /// <summary>The format the camera wrote, against one it was converted to.</summary>
    Original,
    Size,
    /// <summary>The other one is named like a copy.</summary>
    Name,
    /// <summary>Nothing important sets them apart; the older file, or the one closer to the top.</summary>
    None
}

public class DuplicateFile
{
    public MediaFile File { get; set; } = new();
    /// <summary>0 when it could not be read.</summary>
    public int Width { get; set; }
    public int Height { get; set; }
    /// <summary>Files of a group with the same number here are the same bytes.</summary>
    public int Content { get; set; }
}

/// <summary>Copies of one picture or video, the one worth keeping first.</summary>
public class DuplicateGroup
{
    public string Id { get; set; } = "";
    public DuplicateKind Kind { get; set; }
    public DuplicateKeepReason Reason { get; set; }
    public List<DuplicateFile> Files { get; set; } = new();
}

public class DuplicateResults
{
    /// <summary>When the search finished; null when these folders were not searched yet.</summary>
    public DateTime? At { get; set; }
    /// <summary>
    /// False while photos are still being looked at, or when that was stopped. The exact copies
    /// are all there then; the similar photos are those of the search before, if there was one.
    /// </summary>
    public bool Complete { get; set; }
    /// <summary>Files the search covered.</summary>
    public int Files { get; set; }
    /// <summary>Files that could not be read, and so were not compared.</summary>
    public int Unreadable { get; set; }
    public List<DuplicateGroup> Groups { get; set; } = new();
}

/// <summary>Asked right before copies are deleted: is everything still as it was found?</summary>
public class PrepareDuplicatesRequest
{
    public List<DuplicateCleanup> Items { get; set; } = new();
    /// <summary>Give the file that stays the tags only the deleted ones have.</summary>
    public bool MergeTags { get; set; }
}

public class DuplicateCleanup
{
    /// <summary>The copy that stays; null when none of them does.</summary>
    public string? FilePath { get; set; }
    /// <summary>The copies about to be deleted.</summary>
    public List<string> FilePaths { get; set; } = new();
}

public class PrepareDuplicatesResponse
{
    /// <summary>The tags of the files that were given some, by path.</summary>
    public Dictionary<string, FileTags> Merged { get; set; } = new();
}
