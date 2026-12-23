using System.Text.RegularExpressions;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Which copy to suggest keeping: the largest picture, then the one with more tags, then
/// the one that still has its metadata. Only a suggestion; nothing is chosen for the user.
/// </summary>
public static class DuplicateRanking
{
    // "IMG_1 (2)", "IMG_1 - Copy", "IMG_1 — копія", "Copy of IMG_1"
    private static readonly Regex CopyName = new(
        @"\(\d+\)$|[ _-](copy|копія|копия)( ?\(?\d+\)?)?$|^(copy of|копія|копия) ",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static readonly (DuplicateKeepReason Reason, Comparison<DuplicateFile> Compare)[] Rules =
    {
        (DuplicateKeepReason.Resolution, (a, b) => Pixels(b).CompareTo(Pixels(a))),
        (DuplicateKeepReason.Tags, (a, b) => TagCount(b.File.Tags).CompareTo(TagCount(a.File.Tags))),
        (DuplicateKeepReason.Metadata, (a, b) => MetadataCount(b.File).CompareTo(MetadataCount(a.File))),
        (DuplicateKeepReason.Original, (a, b) => CameraRank(b).CompareTo(CameraRank(a))),
        (DuplicateKeepReason.Size, (a, b) => b.File.Size.CompareTo(a.File.Size)),
        (DuplicateKeepReason.Name, (a, b) => IsCopyName(a).CompareTo(IsCopyName(b))),
        (DuplicateKeepReason.None, (a, b) => a.File.Modified.CompareTo(b.File.Modified)),
        (DuplicateKeepReason.None, (a, b) => a.File.FilePath.Length.CompareTo(b.File.FilePath.Length)),
        (DuplicateKeepReason.None, (a, b) => string.CompareOrdinal(a.File.FilePath, b.File.FilePath))
    };

    /// <summary>Puts the one worth keeping first, and says what it won by.</summary>
    public static DuplicateKeepReason Sort(List<DuplicateFile> files)
    {
        files.Sort((a, b) => Compare(a, b).Order);
        // Against the next version of the picture, if there is one, rather than its own exact copy.
        var next = files.FirstOrDefault(f => f.Content != files[0].Content) ?? files.ElementAtOrDefault(1);
        return next == null ? DuplicateKeepReason.None : Compare(files[0], next).Reason;
    }

    private static (int Order, DuplicateKeepReason Reason) Compare(DuplicateFile a, DuplicateFile b)
    {
        foreach (var (reason, compare) in Rules)
            if (compare(a, b) is var order and not 0) return (order, reason);
        return (0, DuplicateKeepReason.None);
    }

    private static long Pixels(DuplicateFile file) => (long)file.Width * file.Height;

    /// <summary>Tags somebody put there. The date and the coordinates come from the metadata by themselves.</summary>
    private static int TagCount(FileTags tags) =>
        tags.People.Count + tags.Groups.Count + tags.Albums.Count
        + (string.IsNullOrWhiteSpace(tags.Place) ? 0 : 1)
        + (string.IsNullOrWhiteSpace(tags.Photographer) ? 0 : 1)
        + (string.IsNullOrWhiteSpace(tags.Notes) ? 0 : 1)
        + (tags.Favorite ? 1 : 0);

    private static int MetadataCount(MediaFile file) =>
        (file.Exif?.DateTaken != null ? 1 : 0) + (file.Exif?.GpsCoordinates != null ? 1 : 0);

    /// <summary>
    /// How likely this is what the camera wrote. Cameras write HEIC or JPG: a PNG with a
    /// capture date was made from one, and is bigger without being any better.
    /// </summary>
    private static int CameraRank(DuplicateFile file) => DuplicateStore.FormatOf(file.File.FileName) switch
    {
        "heic" => 2,
        "jpg" when file.File.Exif?.DateTaken != null => 1,
        _ => 0
    };

    private static bool IsCopyName(DuplicateFile file) =>
        CopyName.IsMatch(Path.GetFileNameWithoutExtension(file.File.FileName));
}
