using ImageMagick;
using MetadataExtractor;
using MetadataExtractor.Formats.Exif;
using MetadataExtractor.Formats.QuickTime;
using Orientation = ImageMagick.Orientation;

namespace MediaTagger.API.Services;

/// <summary>Reads a file's resolution and the exact moment it was taken, without decoding the picture.</summary>
public static class PictureFactsReader
{
    /// <summary>
    /// What the file does not say is left out: 0 for the size, null for the moment. Null
    /// altogether when the file could not be opened, which may be different next time.
    /// </summary>
    public static PictureFacts? Read(string path, bool isVideo)
    {
        IReadOnlyList<MetadataExtractor.Directory> metadata;
        try { metadata = ImageMetadataReader.ReadMetadata(path); }
        catch (UnauthorizedAccessException) { return null; }
        catch (IOException) when (!File.Exists(path)) { return null; }
        catch { metadata = Array.Empty<MetadataExtractor.Directory>(); }

        var (width, height) = isVideo ? VideoSize(metadata) : ImageSize(path);

        // Only the original date will do. The other dates in the metadata say when a file was
        // edited or scanned, and differ between copies of one shot.
        DateTime? taken = null;
        string? fraction = null;
        var exif = metadata.OfType<ExifSubIfdDirectory>()
            .FirstOrDefault(d => d.ContainsTag(ExifDirectoryBase.TagDateTimeOriginal));
        if (!isVideo && exif != null && exif.TryGetDateTime(ExifDirectoryBase.TagDateTimeOriginal, out var original))
        {
            taken = original;
            // "50" and "500" are both half a second.
            var digits = exif.GetString(ExifDirectoryBase.TagSubsecondTimeOriginal)?.Trim('\0', ' ').TrimEnd('0');
            if (digits is { Length: > 0 } && digits.All(char.IsAsciiDigit)) fraction = digits;
        }
        return new PictureFacts(width, height, taken, fraction, DuplicateStore.FormatOf(path));
    }

    private static (int Width, int Height) ImageSize(string path)
    {
        try
        {
            var info = new MagickImageInfo(path);
            var sideways = info.Orientation is Orientation.LeftTop or Orientation.RightTop
                or Orientation.RightBottom or Orientation.LeftBottom;
            return sideways ? ((int)info.Height, (int)info.Width) : ((int)info.Width, (int)info.Height);
        }
        catch (Exception ex) when (ex is MagickException or IOException) { return (0, 0); }
    }

    private static (int Width, int Height) VideoSize(IReadOnlyList<MetadataExtractor.Directory> metadata)
    {
        // The sound has a track of its own, with no size.
        foreach (var track in metadata.OfType<QuickTimeTrackHeaderDirectory>())
        {
            if (!track.TryGetInt32(QuickTimeTrackHeaderDirectory.TagWidth, out var width)
                || !track.TryGetInt32(QuickTimeTrackHeaderDirectory.TagHeight, out var height)
                || width <= 0 || height <= 0) continue;
            var sideways = track.TryGetDouble(QuickTimeTrackHeaderDirectory.TagRotation, out var rotation)
                && Math.Abs(Math.Abs(rotation) % 180 - 90) < 1;
            return sideways ? (height, width) : (width, height);
        }
        return (0, 0);
    }
}
