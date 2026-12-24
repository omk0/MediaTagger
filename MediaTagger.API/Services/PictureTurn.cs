using System.Buffers.Binary;
using ImageMagick;

namespace MediaTagger.API.Services;

/// <summary>
/// Turns a picture by quarters, without loss: a JPEG or a HEIC says which way up it is, and
/// only that is changed; a PNG and a WebP get their pixels moved. Goes by what the file is
/// rather than by its name — phones and messengers save JPEG as .heic and WebP as .png.
/// </summary>
internal static class PictureTurn
{
    private const int MaxSegment = ushort.MaxValue;

    /// <summary>
    /// The file with its picture turned <paramref name="turns"/> quarters clockwise, or null
    /// when it is of a kind that cannot be turned without loss.
    /// </summary>
    public static byte[]? Turn(byte[] file, int turns)
    {
        try
        {
            var start = file.AsSpan(0, Math.Min(12, file.Length));
            if (start.StartsWith(new byte[] { 0xFF, 0xD8, 0xFF })) return Jpeg(file, turns);
            if (start.StartsWith(PngTurn.Signature)) return PngTurn.Turn(file, turns);
            if (start.Length < 12) return null;
            if (start[4..8].SequenceEqual("ftyp"u8)) return HeicTurn.Turn(file, turns);
            if (start[..4].SequenceEqual("RIFF"u8) && start[8..].SequenceEqual("WEBP"u8)) return WebP(file, turns);
            return null;
        }
        // Damaged, or cut short: there is nothing in it to turn.
        catch (Exception ex) when (ex is ArgumentException or IndexOutOfRangeException or InvalidDataException
                                       or EndOfStreamException or OverflowException or MagickException)
        {
            return null;
        }
    }

    private static byte[]? Jpeg(byte[] file, int turns)
    {
        // Without EXIF it goes first, or right after the JFIF header, which claims that place.
        var insertAt = 2;
        for (var at = 2; at + 4 <= file.Length && file[at] == 0xFF;)
        {
            var marker = file[at + 1];
            if (marker == 0xFF) { at++; continue; }
            // The picture itself; metadata comes before it.
            if (marker == 0xDA) break;
            var length = BinaryPrimitives.ReadUInt16BigEndian(file.AsSpan(at + 2));
            var end = at + 2 + length;
            if (length < 2 || end > file.Length) return null;

            var body = file.AsSpan(at + 4, length - 2);
            if (marker == 0xE1 && body.StartsWith("Exif\0\0"u8))
            {
                if (ExifOrientation.Read(body[6..]) is not { } orientation) return null;
                var tiff = ExifOrientation.Write(body[6..], ExifOrientation.Turned(orientation, turns));
                return tiff == null ? null : WithExif(file, at, end, tiff);
            }
            if (marker == 0xE0 && at == insertAt) insertAt = end;
            at = end;
        }
        return WithExif(file, insertAt, insertAt, ExifOrientation.Create(ExifOrientation.Turned(1, turns)));
    }

    /// <summary>The JPEG with an EXIF segment in place of the bytes from one offset to the other.</summary>
    private static byte[]? WithExif(byte[] file, int from, int to, byte[] tiff)
    {
        var length = 2 + 6 + tiff.Length;
        if (length > MaxSegment) return null;
        var turned = new byte[file.Length - (to - from) + 2 + length];
        var target = turned.AsSpan();
        file.AsSpan(0, from).CopyTo(target);
        target = target[from..];
        target[0] = 0xFF;
        target[1] = 0xE1;
        BinaryPrimitives.WriteUInt16BigEndian(target[2..], (ushort)length);
        "Exif\0\0"u8.CopyTo(target[4..]);
        tiff.CopyTo(target[10..]);
        file.AsSpan(to).CopyTo(target[(10 + tiff.Length)..]);
        return turned;
    }

    /// <summary>
    /// WebP can carry an EXIF orientation too, but browsers do not look at it. Saved without
    /// loss, or every turn would cost the photo some of its quality.
    /// </summary>
    private static byte[]? WebP(byte[] file, int turns)
    {
        const byte animated = 0x02;
        if (file.AsSpan(12).StartsWith("VP8X"u8) && (file[20] & animated) != 0) return null;

        using var image = new MagickImage(file, new MagickReadSettings { Format = MagickFormat.WebP });
        image.AutoOrient();
        image.Rotate(turns * 90);
        image.ResetPage();
        image.Orientation = Orientation.TopLeft;
        if (image.GetExifProfile() is { } exif && exif.GetValue(ExifTag.Orientation) != null)
        {
            exif.SetValue(ExifTag.Orientation, (ushort)1);
            image.SetProfile(exif);
        }
        image.Settings.SetDefine(MagickFormat.WebP, "lossless", "true");
        image.Settings.SetDefine(MagickFormat.WebP, "exact", "true");
        return image.ToByteArray(MagickFormat.WebP);
    }
}
