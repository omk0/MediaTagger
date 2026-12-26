using System.Text.Json.Serialization;

namespace MediaTagger.API.Models;

public class AppSettings
{
    public string DefaultFolder { get; set; } = "";
    public List<string> RecentFolders { get; set; } = new();
    /// <summary>Photo folders indexed together. Faces, places and the library counts share one database.</summary>
    public List<string> LibraryFolders { get; set; } = new();
    /// <summary>How the face scan looks at videos.</summary>
    public VideoFaceMode VideoFaces { get; set; } = VideoFaceMode.Frames;
    /// <summary>CPU threads the face scan may use; 0 picks a share that leaves the machine usable.</summary>
    public int FaceThreads { get; set; }
    /// <summary>Find faces on the graphics card (DirectML, Windows only); falls back to the CPU.</summary>
    public bool FaceGpu { get; set; }
    /// <summary>Offered as the photographer on photos that never had one set; blank offers nobody.</summary>
    public string DefaultPhotographer { get; set; } = "";
    /// <summary>A click beside the picture closes the viewer, not only the close button or Esc.</summary>
    public bool CloseViewerOnOutsideClick { get; set; }
    /// <summary>A double-click in the gallery opens the photo on the whole screen. Off keeps the viewer inside the window.</summary>
    public bool DoubleClickFullscreen { get; set; } = true;
    /// <summary>Ctrl+C in the viewer puts the open photo on the clipboard.</summary>
    public bool CopyPhotoOnCtrlC { get; set; } = true;
    /// <summary>An open folder is sorted and grouped apart from the gallery of all folders. Off sorts both alike.</summary>
    public bool SeparateSorting { get; set; } = true;
    /// <summary>The app starts with the newest photos in view, wherever the sorting by date puts them.</summary>
    public bool OpenAtNewest { get; set; }
    /// <summary>How much disk the preview cache may use, in GB. The least recently shown previews go first.</summary>
    public int ThumbnailCacheGb { get; set; } = 10;
    /// <summary>How often the tags are zipped into the cache folder, in days; 0 turns the automatic copy off.</summary>
    public int BackupEveryDays { get; set; } = 7;
    /// <summary>
    /// Albums whose photos the gallery leaves out until it is asked for them; a search and the album
    /// itself still show them. Only <c>PUT /api/settings/hidden-albums</c> changes it: a window
    /// saving an older copy of the settings must not bring hidden photos back.
    /// </summary>
    public List<string> HiddenAlbums { get; set; } = new();

    /// <summary>The same settings to change one of, so that the rest cannot be forgotten.</summary>
    public AppSettings Copy() => (AppSettings)MemberwiseClone();
}

public class HideAlbumRequest
{
    public string Album { get; set; } = "";
    public bool Hidden { get; set; } = true;
}

/// <summary>How much of a video face analysis looks at; each step costs more time per video.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<VideoFaceMode>))]
public enum VideoFaceMode
{
    /// <summary>Videos are skipped; whatever was found in them before is kept.</summary>
    Off,
    /// <summary>Only the cover frame the grid shows.</summary>
    Cover,
    /// <summary>A frame every couple of seconds across the whole clip.</summary>
    Frames,
    /// <summary>A frame every second, for more angles of each person; slower.</summary>
    Detailed
}

public class MediaFile
{
    public string FileName { get; set; } = "";
    public string FilePath { get; set; } = "";
    public string RelativePath { get; set; } = "";
    public string Type { get; set; } = "image"; // image | video
    public long Size { get; set; }
    public DateTime Modified { get; set; }
    public FileTags Tags { get; set; } = new();
    public ExifData? Exif { get; set; }
    /// <summary>
    /// The date in the file's name (IMG_20191006_142317), read only when the metadata has
    /// none. Never written to the tags: like the modified time, it stands in for the
    /// capture date until one is set by hand.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? NameDate { get; set; }
    /// <summary>Where the picture's size is kept; shared with the metadata cache and every other listing.</summary>
    [JsonIgnore]
    public PictureSizeSlot? Picture { get; set; }
    /// <summary>
    /// Width and height as the picture is shown, rotation applied. Left out until they are
    /// known: <c>POST /api/media/picture-sizes</c> finds out for files cached without them.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Width => Picture?.Size?.Width;
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Height => Picture?.Size?.Height;

    /// <summary>
    /// The date the file goes by: the capture date when it is known, else the one in its
    /// name, else when it was last modified. The gallery sorts on the same.
    /// </summary>
    [JsonIgnore]
    public DateTime Date => Tags.DateTaken ?? Exif?.DateTaken ?? NameDate ?? Modified;
}

/// <summary>Pixels of a picture or a video frame the way it is shown: a photo turned on its side counts as portrait.</summary>
public sealed record PictureSize(int Width, int Height);

/// <summary>
/// Holds one file's picture size, or nothing while it is unknown. The cache and the listings
/// share it, so a size found later is in the listings already built, without a new scan.
/// </summary>
public sealed class PictureSizeSlot
{
    private volatile PictureSize? _size;
    public PictureSize? Size { get => _size; set => _size = value; }
}

public class PictureSizesRequest
{
    public List<string> FilePaths { get; set; } = new();
}

public class PictureSizeResult
{
    public string FilePath { get; set; } = "";
    public int Width { get; set; }
    public int Height { get; set; }
}

public class FileTags
{
    public List<string> People { get; set; } = new();
    /// <summary>
    /// Who took the photo: there, but not in the frame. Kept apart from <see cref="People"/>
    /// so face recognition never looks for their face in it. Null means never set, so the
    /// default photographer from the settings can be offered; blank means nobody on purpose.
    /// </summary>
    public string? Photographer { get; set; }
    public string Place { get; set; } = "";
    public List<string> Groups { get; set; } = new();
    public List<string> Albums { get; set; } = new();
    public Coordinates? Coordinates { get; set; }
    public string Notes { get; set; } = "";
    // Editable capture date. Auto-populated from EXIF the first time a file is read
    // (see FileSystemService.GetMediaFiles) so the UI always has a value to show and
    // the user can override it — e.g. when EXIF is missing or wrong.
    public DateTime? DateTaken { get; set; }
    /// <summary>
    /// Marked as a favorite. Only <c>PUT /api/media/favorite</c> changes it: a whole-tags
    /// write keeps what is stored, so a panel holding an older copy of the tags — or a
    /// client from before favorites — cannot clear it. Left out of the file when not set.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool Favorite { get; set; }
    /// <summary>
    /// Which of <see cref="Groups"/> a group rule added, and the id of that rule. A group not
    /// listed here was set by hand, or by a rule before this was kept, and re-applying rules
    /// takes it off only when told to. Like the favorite mark this is the server's own: a whole-tags write
    /// keeps what is stored, whatever the client sends. Left out of the file when empty.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, string>? GroupsByRule { get; set; }
}

public class Coordinates
{
    public double Lat { get; set; }
    public double Lng { get; set; }
}

public class ExifData
{
    public Coordinates? GpsCoordinates { get; set; }
    public DateTime? DateTaken { get; set; }
    public string? Camera { get; set; }
    /// <summary>On its way from the reader to the cache; listings carry it as the file's width and height.</summary>
    [JsonIgnore]
    public PictureSize? Size { get; set; }
}

public class TagsFile
{
    public int Version { get; set; } = 1;
    public Dictionary<string, FileTags> Files { get; set; } = new();
    /// <summary>
    /// Tags of files that were deleted, kept for a while so restoring one from the
    /// recycle bin brings its tags back. Absent when there is nothing to keep.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, RemovedTags>? Removed { get; set; }
}

public class RemovedTags
{
    public FileTags Tags { get; set; } = new();
    public DateTime At { get; set; }
}

public class FolderNode
{
    public string Name { get; set; } = "";
    public string Path { get; set; } = "";
    public List<FolderNode> Children { get; set; } = new();
    /// <summary>Encrypted: opens with the password only, and has nothing else to show.</summary>
    public bool Secret { get; set; }
}

public class UpdateTagsRequest
{
    public string FilePath { get; set; } = "";
    public FileTags Tags { get; set; } = new();
}

/// <summary>
/// Adds tags to many files at once. Only the listed values are touched — each file
/// keeps its own notes, coordinates and capture date, which a plain overwrite would
/// flatten across the whole selection.
/// </summary>
public class BulkTagsRequest
{
    public List<string> FilePaths { get; set; } = new();
    public List<string> People { get; set; } = new();
    public List<string> Groups { get; set; } = new();
    public List<string> Albums { get; set; } = new();
    /// <summary>Applied only when non-empty; blank leaves each file's own place alone.</summary>
    public string? Place { get; set; }
    /// <summary>Like <see cref="Place"/>: blank leaves each file's own photographer alone.</summary>
    public string? Photographer { get; set; }
}

/// <summary>Takes groups off files. Nothing else on them changes.</summary>
public class RemoveGroupsRequest
{
    public List<string> FilePaths { get; set; } = new();
    public List<string> Groups { get; set; } = new();
}

/// <summary>
/// Sets when files were taken, each to its own date: a shifted series keeps its intervals.
/// Nothing else on them changes.
/// </summary>
public class SetDatesRequest
{
    public List<FileDate> Files { get; set; } = new();
}

public class FileDate
{
    public string FilePath { get; set; } = "";
    /// <summary>Null takes off a date set by hand, so the file goes by its own again.</summary>
    public DateTime? Date { get; set; }
}

/// <summary>Marks files as favorites, or takes the mark off. Nothing else on them changes.</summary>
public class FavoriteRequest
{
    public List<string> FilePaths { get; set; } = new();
    public bool Favorite { get; set; } = true;
}

/// <summary>Turns photos clockwise by 90, 180 or 270 degrees.</summary>
public class RotateRequest
{
    public List<string> FilePaths { get; set; } = new();
    public int Degrees { get; set; } = 90;
}

public class RotateResult
{
    public List<RotatedFile> Rotated { get; set; } = new();
    public List<RotateFailure> Failed { get; set; } = new();
}

/// <summary>What a listing says differently about a photo now that it is turned.</summary>
public class RotatedFile
{
    public string FilePath { get; set; } = "";
    public long Size { get; set; }
    public DateTime Modified { get; set; }
    public int? Width { get; set; }
    public int? Height { get; set; }
}

public class RotateFailure
{
    public string FilePath { get; set; } = "";
    /// <summary>missing, unsupported (a kind that cannot be turned without loss), secret, or io.</summary>
    public string Code { get; set; } = "";
}

public class SearchRequest
{
    public string? Query { get; set; }
    public List<string>? People { get; set; }
    public string? Place { get; set; }
    public List<string>? Albums { get; set; }
    public List<string>? Groups { get; set; }
    /// <summary>True keeps only favorites, false only the rest; absent does not look.</summary>
    public bool? Favorite { get; set; }
    public string RootPath { get; set; } = "";
    /// <summary>When set, the search covers each of these instead of <see cref="RootPath"/> alone.</summary>
    public List<string> RootPaths { get; set; } = new();
}

public class AllTagsResponse
{
    public List<string> People { get; set; } = new();
    public List<string> Groups { get; set; } = new();
    public List<string> Albums { get; set; } = new();
    public List<string> Places { get; set; } = new();
}

public class LibraryStats
{
    public List<AlbumStat> Albums { get; set; } = new();
    public List<PersonStat> People { get; set; } = new();
    public List<PlaceStat> Places { get; set; } = new();
    public List<GroupStat> Groups { get; set; } = new();
    public FavoritesStat Favorites { get; set; } = new();
}

/// <summary>How many favorites there are; the cover is the latest of them.</summary>
public class FavoritesStat { public int Count { get; set; } public string? CoverPath { get; set; } }

/// <summary>What a tag write did: how many files it touched, and what the group rules added on top.</summary>
public class TagsWriteResult
{
    public int Updated { get; set; }
    /// <summary>File path → groups the rules added to it. Files the rules left alone are not listed.</summary>
    public Dictionary<string, List<string>> RuleGroups { get; set; } = new();
}

/// <summary>
/// Puts photos into a group by who is on them. Whenever the people or the place on a photo
/// change and the condition holds, the group is added to its tags. By themselves rules only
/// ever add a group: one taken off by hand stays off until the people on that photo change
/// again. A group a rule added is taken off only when the user re-applies the rule.
/// </summary>
public class GroupRule
{
    public string Id { get; set; } = "";
    public string Group { get; set; } = "";
    public bool Enabled { get; set; } = true;
    public List<string> People { get; set; } = new();
    public GroupRuleMatch Match { get; set; } = GroupRuleMatch.Any;
    /// <summary>For <see cref="GroupRuleMatch.AtLeast"/>: how many of <see cref="People"/> it takes.</summary>
    public int MinCount { get; set; } = 2;
    /// <summary>Nobody else is on the photo: a family photo, not a party some of the family went to.</summary>
    public bool OnlyThese { get; set; }
    /// <summary>When not empty, the photo's place has to contain one of these.</summary>
    public List<string> Places { get; set; } = new();
}

/// <summary>How many of a rule's people have to be on the photo.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<GroupRuleMatch>))]
public enum GroupRuleMatch
{
    Any,
    All,
    AtLeast
}

/// <summary>Rules as drafted, counted before they are saved.</summary>
public class GroupRulesPreviewRequest
{
    public List<string> RootPaths { get; set; } = new();
    public List<GroupRule> Rules { get; set; } = new();
}

public class GroupRuleCount
{
    public string Id { get; set; } = "";
    /// <summary>Photos the condition holds for.</summary>
    public int Matches { get; set; }
    /// <summary>Of those, the ones without the group yet — what applying the rule would change.</summary>
    public int Missing { get; set; }
    /// <summary>
    /// Photos re-applying the rule would take a group off: the rule added it, and neither it
    /// nor another enabled rule gives it any more.
    /// </summary>
    public int Losing { get; set; }
    /// <summary>
    /// Photos with the rule's group that no enabled rule gives, nor is known to have added.
    /// They keep it unless a re-apply is told to take it off: it may well have been set by hand.
    /// </summary>
    public int Unexplained { get; set; }
}

/// <summary>Runs saved rules over photos already tagged. No ids means every enabled rule.</summary>
public class ApplyGroupRulesRequest
{
    public List<string> RootPaths { get; set; } = new();
    public List<string>? RuleIds { get; set; }
}

/// <summary>Brings photos in line with saved rules as they are now, which can take groups off.</summary>
public class ReapplyGroupRulesRequest : ApplyGroupRulesRequest
{
    /// <summary>Only count what would change, to ask before doing it.</summary>
    public bool DryRun { get; set; }
    /// <summary>
    /// Also take the rules' groups off photos no rule gives them to and none is known to have
    /// added them to, <see cref="GroupRuleCount.Unexplained"/>. Some may have been set by hand.
    /// </summary>
    public bool Unexplained { get; set; }
}

public class GroupRulesReapplyResult : TagsWriteResult
{
    /// <summary>File path → groups taken off it.</summary>
    public Dictionary<string, List<string>> RemovedGroups { get; set; } = new();
    /// <summary>How many photos gain a group. Filled on a dry run too, when nothing is listed by file.</summary>
    public int Gaining { get; set; }
    public int Losing { get; set; }
}

public class AlbumStat  { public string Name { get; set; } = ""; public int Count { get; set; } public string? CoverPath { get; set; } }
public class PersonStat { public string Name { get; set; } = ""; public int Count { get; set; } public string? CoverPath { get; set; } }
public class PlaceStat  { public string Name { get; set; } = ""; public int Count { get; set; } public string? CoverPath { get; set; } }
public class GroupStat  { public string Name { get; set; } = ""; public int Count { get; set; } public string? CoverPath { get; set; } }

/// <summary>A face in a specific file, with enough to crop it out of that file's thumbnail.</summary>
public class FaceSuggestion
{
    public long FaceId { get; set; }
    public string FilePath { get; set; } = "";
    public string FileName { get; set; } = "";
    public string Type { get; set; } = "image";
    /// <summary>Box relative (0..1) to the upright picture.</summary>
    public float X { get; set; }
    public float Y { get; set; }
    public float W { get; set; }
    public float H { get; set; }
    /// <summary>For a video, the frame (seconds in) the box is on; null for a photo.</summary>
    public double? Time { get; set; }
    /// <summary>Pixel size the box was measured on; the UI needs the aspect ratio to crop square.</summary>
    public int Width { get; set; }
    public int Height { get; set; }
    /// <summary>Who it is probably, and how similar (cosine, roughly 0.45 likely … 0.8 certain).</summary>
    public string Person { get; set; } = "";
    public float Score { get; set; }
}

public class PersonSuggestions
{
    public string Person { get; set; } = "";
    /// <summary>All suggestions for this person; <see cref="Items"/> may hold only the best of them.</summary>
    public int Total { get; set; }
    public List<FaceSuggestion> Items { get; set; } = new();
}

public class LearnedPerson
{
    public string Name { get; set; } = "";
    /// <summary>Faces the model has placed as this person.</summary>
    public int Faces { get; set; }
    public FaceSuggestion? Cover { get; set; }
}

public class FaceSuggestionsResponse
{
    public List<PersonSuggestions> People { get; set; } = new();
    public List<LearnedPerson> Learned { get; set; } = new();
    public int FacesTotal { get; set; }
    /// <summary>True while a newer model is being built; what is shown is a little behind.</summary>
    public bool Building { get; set; }
}

public class FileFace
{
    public long FaceId { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public float W { get; set; }
    public float H { get; set; }
    /// <summary>For a video, the frame (seconds in) the box is on; null for a photo.</summary>
    public double? Time { get; set; }
    /// <summary>Who this is, when the tags (or the user) settled it.</summary>
    public string? Person { get; set; }
    /// <summary>Who this might be — someone not tagged on the file yet.</summary>
    public string? Suggestion { get; set; }
    public float Score { get; set; }
}

public class FaceDeviceInfo
{
    public int ProcessorCount { get; set; }
    /// <summary>Threads used when the setting is left on automatic.</summary>
    public int AutoThreads { get; set; }
    /// <summary>Threads in use now.</summary>
    public int Threads { get; set; }
    /// <summary>False where there is no DirectML (anything but Windows).</summary>
    public bool GpuSupported { get; set; }
    public bool UsingGpu { get; set; }
    /// <summary>Why the graphics card was asked for but not used.</summary>
    public string? GpuError { get; set; }
}

public class FileFacesResponse
{
    public int Width { get; set; }
    public int Height { get; set; }
    public List<FileFace> Faces { get; set; } = new();
}

public class FaceDecision
{
    public long FaceId { get; set; }
    public string FilePath { get; set; } = "";
    public string Person { get; set; } = "";
}

/// <summary>Every name in <see cref="From"/> becomes <see cref="To"/>, in tags and on confirmed faces.</summary>
public class RenameRequest
{
    public string Path { get; set; } = "";
    public string NewName { get; set; } = "";
    /// <summary>When the new folder name already exists, move this folder's contents into it.</summary>
    public bool Merge { get; set; }
}

public class RenameResponse
{
    public string Path { get; set; } = "";
    public bool Merged { get; set; }
    /// <summary>Moved into a secret folder and encrypted there: nothing is at <see cref="Path"/> any more.</summary>
    public bool Sealed { get; set; }
    public AppSettings Settings { get; set; } = new();
}

public class MoveRequest
{
    public string Path { get; set; } = "";
    public string Destination { get; set; } = "";
    /// <summary>When a folder of this name is already in the destination, combine them.</summary>
    public bool Merge { get; set; }
}

public class SortByDateRequest
{
    public string Path { get; set; } = "";
}

public class SortByDateResponse
{
    public int Moved { get; set; }
    public int Skipped { get; set; }
    public int Undated { get; set; }
    public AppSettings Settings { get; set; } = new();
}

public class RenamePeopleRequest
{
    public List<string> RootPaths { get; set; } = new();
    public List<string> From { get; set; } = new();
    public string To { get; set; } = "";
}

public class AcceptFacesRequest
{
    public List<FaceDecision> Items { get; set; } = new();
    /// <summary>
    /// Also add the person to each file's tags. The side panel writes tags itself and
    /// passes false; the suggestions view relies on this.
    /// </summary>
    public bool ApplyTags { get; set; } = true;
}

public class PlaceCandidate
{
    public string Place { get; set; } = "";
    /// <summary>Share (0..1) of the nearby evidence that points at this place.</summary>
    public double Confidence { get; set; }
    /// <summary>Metres to the closest photo already tagged with this place.</summary>
    public double Distance { get; set; }
    /// <summary>How many of its photos are close enough to count.</summary>
    public int Support { get; set; }
    /// <summary>Clear winner with a photo of it right there — safe to apply without looking.</summary>
    public bool Confident { get; set; }
}

/// <summary>A known place and how far from the asked spot its closest photo was taken, in metres.</summary>
public class NearestPlace
{
    public string Place { get; set; } = "";
    public double Distance { get; set; }
}

public class PlaceSuggestion
{
    public string FilePath { get; set; } = "";
    public string FileName { get; set; } = "";
    public string Type { get; set; } = "image";
    public string Place { get; set; } = "";
    public double Confidence { get; set; }
    public double Distance { get; set; }
    public bool Confident { get; set; }
    /// <summary>Runners-up, for spots where several places sit on top of each other.</summary>
    public List<string> Alternatives { get; set; } = new();
}

public class PlaceSuggestionGroup
{
    public string Place { get; set; } = "";
    public List<PlaceSuggestion> Items { get; set; } = new();
}

public class PlaceSuggestionsResponse
{
    public List<PlaceSuggestionGroup> Places { get; set; } = new();
    /// <summary>Places with at least one geotagged photo — what suggestions are made from.</summary>
    public int KnownPlaces { get; set; }
    /// <summary>Geotagged photos with no place yet, whether or not anything is near them.</summary>
    public int Unplaced { get; set; }
}
