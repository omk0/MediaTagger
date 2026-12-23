using MediaTagger.API.Models;
using MetadataExtractor;
using MetadataExtractor.Formats.Avi;
using MetadataExtractor.Formats.Bmp;
using MetadataExtractor.Formats.Exif;
using MetadataExtractor.Formats.Gif;
using MetadataExtractor.Formats.Heif;
using MetadataExtractor.Formats.Jpeg;
using MetadataExtractor.Formats.Png;
using MetadataExtractor.Formats.QuickTime;
using MetadataExtractor.Formats.WebP;

namespace MediaTagger.API.Services;

public class ExifService
{
    // QuickTime counts seconds from 1904. A file whose creation atom was never
    // filled in reports exactly that epoch, and taking it at face value would park
    // the clip decades before every real photo in the library.
    private static readonly DateTime QuickTimeEpoch = new(1904, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    public ExifData? ReadExif(string filePath)
    {
        try
        {
            var directories = ImageMetadataReader.ReadMetadata(filePath);
            var exif = new ExifData();

            // GPS
            var gps = directories.OfType<GpsDirectory>().FirstOrDefault();
            if (gps != null)
            {
                var location = gps.GetGeoLocation();
                if (location != null)
                {
                    exif.GpsCoordinates = new Coordinates
                    {
                        Lat = location.Latitude,
                        Lng = location.Longitude
                    };
                }
            }

            // Video keeps its location outside EXIF.
            if (exif.GpsCoordinates == null && VideoLocation.Supports(filePath))
                exif.GpsCoordinates = VideoLocation.Read(filePath);

            exif.DateTaken = ReadCaptureDate(directories);

            // Camera
            var ifd0 = directories.OfType<ExifIfd0Directory>().FirstOrDefault();
            var make = ifd0?.GetDescription(ExifDirectoryBase.TagMake);
            var model = ifd0?.GetDescription(ExifDirectoryBase.TagModel);
            if (make != null || model != null)
                exif.Camera = $"{make} {model}".Trim();

            exif.Size = ReadSize(directories);

            return exif;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// Only the picture's size, for a file whose other metadata is known already. Reads the
    /// headers, not the picture; null when they do not say (MKV, WMV, transport streams).
    /// </summary>
    public PictureSize? ReadSize(string filePath)
    {
        try { return ReadSize(ImageMetadataReader.ReadMetadata(filePath)); }
        catch { return null; }
    }

    /// <summary>
    /// Width and height as shown. They have to agree with the previews, which are turned
    /// upright: photos by their EXIF orientation, video by the rotation of its track.
    /// </summary>
    private static PictureSize? ReadSize(IReadOnlyList<MetadataExtractor.Directory> directories)
    {
        // A HEIC names its rotation in the container. It may repeat it in EXIF, but a decoder
        // follows the container alone, and following both would turn the photo twice.
        var heic = directories.OfType<HeicImagePropertiesDirectory>().ToList();
        if (heic.Count > 0)
        {
            var primary = heic.FirstOrDefault(d => d.Name.Contains("Primary", StringComparison.Ordinal)) ?? heic[0];
            var turn = primary.TryGetInt32(HeicImagePropertiesDirectory.TagRotation, out var heicTurn) ? heicTurn : 0;
            return Upright(primary, HeicImagePropertiesDirectory.TagImageWidth, HeicImagePropertiesDirectory.TagImageHeight,
                IsQuarterTurn(turn));
        }

        // Sound and data tracks have a header as well, with no size in it.
        foreach (var track in directories.OfType<QuickTimeTrackHeaderDirectory>())
        {
            var turn = track.TryGetDouble(QuickTimeTrackHeaderDirectory.TagRotation, out var trackTurn) ? trackTurn : 0;
            if (Upright(track, QuickTimeTrackHeaderDirectory.TagWidth, QuickTimeTrackHeaderDirectory.TagHeight,
                    IsQuarterTurn(turn)) is { } video)
                return video;
        }

        var ifd0 = directories.OfType<ExifIfd0Directory>().FirstOrDefault();
        // 5 to 8 are the orientations that lie on their side.
        var sideways = ifd0 != null && ifd0.TryGetInt32(ExifDirectoryBase.TagOrientation, out var orientation)
                                    && orientation is >= 5 and <= 8;

        foreach (var directory in directories)
        {
            var size = directory switch
            {
                JpegDirectory => Upright(directory, JpegDirectory.TagImageWidth, JpegDirectory.TagImageHeight, sideways),
                PngDirectory => Upright(directory, PngDirectory.TagImageWidth, PngDirectory.TagImageHeight, sideways),
                WebPDirectory => Upright(directory, WebPDirectory.TagImageWidth, WebPDirectory.TagImageHeight, sideways),
                GifHeaderDirectory => Upright(directory, GifHeaderDirectory.TagImageWidth, GifHeaderDirectory.TagImageHeight, false),
                BmpHeaderDirectory => Upright(directory, BmpHeaderDirectory.TagImageWidth, BmpHeaderDirectory.TagImageHeight, false),
                AviDirectory => Upright(directory, AviDirectory.TagWidth, AviDirectory.TagHeight, false),
                _ => null
            };
            if (size != null) return size;
        }

        // TIFF keeps the size in IFD0 itself. Elsewhere those tags are leftovers from an editor.
        var isTiff = directories.OfType<MetadataExtractor.Formats.FileType.FileTypeDirectory>().FirstOrDefault()
            ?.GetString(MetadataExtractor.Formats.FileType.FileTypeDirectory.TagDetectedFileTypeName) == "TIFF";
        return isTiff && ifd0 != null
            ? Upright(ifd0, ExifDirectoryBase.TagImageWidth, ExifDirectoryBase.TagImageHeight, sideways)
            : null;
    }

    private static bool IsQuarterTurn(double degrees) => (int)Math.Round(Math.Abs(degrees) / 90) % 2 == 1;

    private static PictureSize? Upright(MetadataExtractor.Directory directory, int widthTag, int heightTag, bool sideways)
    {
        if (!directory.TryGetInt32(widthTag, out var width) || !directory.TryGetInt32(heightTag, out var height)) return null;
        // A BMP stored top row first has a negative height.
        width = Math.Abs(width);
        height = Math.Abs(height);
        if (width == 0 || height == 0) return null;
        return sideways ? new PictureSize(height, width) : new PictureSize(width, height);
    }

    /// <summary>
    /// Capture date, most trustworthy source first. DateTimeOriginal is the moment the
    /// shutter fired and lives in the Exif <b>SubIFD</b> — IFD0 only carries the file's
    /// own Date/Time, which editors rewrite on save.
    /// </summary>
    private static DateTime? ReadCaptureDate(IReadOnlyList<MetadataExtractor.Directory> directories)
    {
        var subIfd = directories.OfType<ExifSubIfdDirectory>().FirstOrDefault();
        if (subIfd != null)
        {
            if (subIfd.TryGetDateTime(ExifDirectoryBase.TagDateTimeOriginal, out var original))
                return original;
            if (subIfd.TryGetDateTime(ExifDirectoryBase.TagDateTimeDigitized, out var digitized))
                return digitized;
        }

        var ifd0 = directories.OfType<ExifIfd0Directory>().FirstOrDefault();
        if (ifd0 != null && ifd0.TryGetDateTime(ExifDirectoryBase.TagDateTime, out var fileDateTime))
            return fileDateTime;

        // Video has no EXIF; the date sits in QuickTime atoms instead. The metadata
        // header records local wall-clock time, which is what the camera displayed.
        var quickTimeMeta = directories.OfType<QuickTimeMetadataHeaderDirectory>().FirstOrDefault();
        if (quickTimeMeta != null &&
            quickTimeMeta.TryGetDateTime(QuickTimeMetadataHeaderDirectory.TagCreationDate, out var localCreated)
            && IsSet(localCreated.ToUniversalTime()))
            return localCreated;

        // The movie header is defined as UTC, so it needs converting before it can be
        // compared against the local timestamps above.
        var movieHeader = directories.OfType<QuickTimeMovieHeaderDirectory>().FirstOrDefault();
        if (movieHeader != null &&
            movieHeader.TryGetDateTime(QuickTimeMovieHeaderDirectory.TagCreated, out var utcCreated))
        {
            var utc = DateTime.SpecifyKind(utcCreated, DateTimeKind.Utc);
            if (IsSet(utc)) return utc.ToLocalTime();
        }

        return null;
    }

    /// <summary>Rejects the QuickTime "never written" epoch, and anything at or before it.</summary>
    private static bool IsSet(DateTime utc) => utc - QuickTimeEpoch > TimeSpan.FromDays(1);
}
