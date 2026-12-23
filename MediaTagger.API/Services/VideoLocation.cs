using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Where a phone video was taken. MetadataExtractor finds this only in some .mov files, so
/// the three places phones and FFmpeg write it to are looked at here:
/// <c>udta/©xyz</c> (Android), the <c>location.ISO6709</c> key in <c>meta</c> (iPhone) and
/// <c>udta/loci</c> (3GPP, and what FFmpeg makes of either in an .mp4).
/// Only box headers and these small boxes are read, never the picture.
/// </summary>
public static partial class VideoLocation
{
    /// <summary>Containers built of these boxes.</summary>
    public static readonly string[] Extensions = { ".mp4", ".mov", ".m4v", ".3gp" };

    private const string LocationKey = "com.apple.quicktime.location.ISO6709";
    // All of these are a few hundred bytes; a bigger one is damage, not a location.
    private const int MaxPayload = 1 << 20;

    private readonly record struct Box(string Type, long Start, long End);

    public static bool Supports(string filePath) =>
        Extensions.Contains(Path.GetExtension(filePath), StringComparer.OrdinalIgnoreCase);

    /// <summary>Null when the file has no location, or is too damaged to say.</summary>
    public static Coordinates? Read(string filePath)
    {
        try
        {
            using var stream = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return Read(stream);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public static Coordinates? Read(Stream stream)
    {
        foreach (var moov in Boxes(stream, 0, stream.Length).Where(b => b.Type == "moov"))
            foreach (var box in Boxes(stream, moov.Start, moov.End))
            {
                var found = box.Type switch
                {
                    "meta" => FromMeta(stream, box),
                    "udta" => FromUserData(stream, box),
                    _ => null
                };
                if (found != null) return found;
            }
        return null;
    }

    private static Coordinates? FromUserData(Stream stream, Box udta)
    {
        foreach (var box in Boxes(stream, udta.Start, udta.End))
        {
            var found = box.Type switch
            {
                // Text length and language, two bytes each, then the text.
                "\u00a9xyz" => Payload(stream, box) is { Length: > 4 } text ? ParseIso6709(Encoding.ASCII.GetString(text, 4, text.Length - 4)) : null,
                "loci" => FromLoci(Payload(stream, box)),
                "meta" => FromMeta(stream, box),
                _ => null
            };
            if (found != null) return found;
        }
        return null;
    }

    /// <summary>Version and flags, language, a name ending in a zero, a role, then longitude and latitude as 16.16.</summary>
    private static Coordinates? FromLoci(byte[]? data)
    {
        if (data == null || data.Length < 8) return null;
        // A name in UTF-16 says so with a byte order mark and ends in two zeros.
        var wide = (data[6], data[7]) is (0xFE, 0xFF) or (0xFF, 0xFE);
        var end = 6;
        var step = wide ? 2 : 1;
        while (end + step <= data.Length && !(data[end] == 0 && (!wide || data[end + 1] == 0))) end += step;
        var point = end + step + 1;
        if (point + 8 > data.Length) return null;
        return Valid(
            BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(point + 4)) / 65536.0,
            BinaryPrimitives.ReadInt32BigEndian(data.AsSpan(point)) / 65536.0);
    }

    /// <summary>Apple's metadata: names in <c>keys</c>, and in <c>ilst</c> a value under the number of its name.</summary>
    private static Coordinates? FromMeta(Stream stream, Box meta)
    {
        // An MP4 puts version and flags before the first box, a QuickTime file does not.
        var start = meta.Start;
        var head = Bytes(stream, start, (int)Math.Min(8, meta.End - start));
        if (head.Length < 8) return null;
        if (Encoding.ASCII.GetString(head, 4, 4) != "hdlr") start += 4;

        var boxes = Boxes(stream, start, meta.End).ToList();
        var keys = boxes.FirstOrDefault(b => b.Type == "keys");
        var list = boxes.FirstOrDefault(b => b.Type == "ilst");
        if (keys.Type == null || list.Type == null || Payload(stream, keys) is not { } names) return null;

        var number = 0;
        for (int at = 8, n = 1; at + 8 <= names.Length; n++)
        {
            var size = BinaryPrimitives.ReadInt32BigEndian(names.AsSpan(at));
            if (size < 8 || size > names.Length - at) return null;
            if (Encoding.UTF8.GetString(names, at + 8, size - 8) == LocationKey) { number = n; break; }
            at += size;
        }
        if (number == 0) return null;

        foreach (var item in Boxes(stream, list.Start, list.End))
        {
            if (BinaryPrimitives.ReadInt32BigEndian(Encoding.Latin1.GetBytes(item.Type)) != number) continue;
            var value = Boxes(stream, item.Start, item.End).FirstOrDefault(b => b.Type == "data");
            // The kind of value and a locale, four bytes each, then the text.
            return value.Type != null && Payload(stream, value) is { Length: > 8 } text
                ? ParseIso6709(Encoding.UTF8.GetString(text, 8, text.Length - 8))
                : null;
        }
        return null;
    }

    /// <summary>"+50.4501+030.5234+179.000/": degrees of latitude and longitude, maybe a height.</summary>
    public static Coordinates? ParseIso6709(string text)
    {
        var match = Iso6709().Match(text);
        if (!match.Success) return null;
        return Valid(
            double.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture),
            double.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture));
    }

    // Two and three whole digits are degrees. More would be degrees with minutes, which no phone writes.
    [GeneratedRegex(@"^\s*([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)(?![\d.])", RegexOptions.CultureInvariant)]
    private static partial Regex Iso6709();

    /// <summary>0, 0 is a phone that had no fix, not a spot in the ocean.</summary>
    private static Coordinates? Valid(double lat, double lng) =>
        Math.Abs(lat) <= 90 && Math.Abs(lng) <= 180 && (lat != 0 || lng != 0)
            ? new Coordinates { Lat = lat, Lng = lng }
            : null;

    private static IEnumerable<Box> Boxes(Stream stream, long at, long end)
    {
        while (at + 8 <= end)
        {
            var header = Bytes(stream, at, 16);
            if (header.Length < 8) yield break;
            long size = BinaryPrimitives.ReadUInt32BigEndian(header);
            var headerSize = 8;
            if (size == 1)
            {
                if (header.Length < 16) yield break;
                size = BinaryPrimitives.ReadInt64BigEndian(header.AsSpan(8));
                headerSize = 16;
            }
            // Zero is "to the end of what holds it".
            else if (size == 0) size = end - at;
            if (size < headerSize || size > end - at) yield break;
            yield return new Box(Encoding.Latin1.GetString(header, 4, 4), at + headerSize, at + size);
            at += size;
        }
    }

    private static byte[]? Payload(Stream stream, Box box) =>
        box.End - box.Start is var length and <= MaxPayload && Bytes(stream, box.Start, (int)length) is var data && data.Length == length
            ? data
            : null;

    private static byte[] Bytes(Stream stream, long at, int count)
    {
        var buffer = new byte[count];
        stream.Position = at;
        var read = stream.ReadAtLeast(buffer, count, throwOnEndOfStream: false);
        return read == count ? buffer : buffer[..read];
    }
}
