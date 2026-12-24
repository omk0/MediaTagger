using System.Buffers.Binary;

namespace MediaTagger.API.Services;

/// <summary>
/// The EXIF orientation: which way up a picture is to be shown. Changing it turns a photo
/// without touching a single pixel, and turning it back leaves the file as it was.
/// </summary>
internal static class ExifOrientation
{
    private const ushort Tag = 0x0112;
    private const ushort Short = 3, Long = 4;
    private const int EntrySize = 12;

    /// <summary>True for the four orientations that show the picture as in a mirror.</summary>
    public static bool IsMirrored(int orientation) => orientation is 2 or 4 or 5 or 7;

    /// <summary>The orientation that shows a picture <paramref name="turns"/> quarters further clockwise.</summary>
    public static int Turned(int orientation, int turns)
    {
        for (var i = 0; i < turns; i++)
            orientation = orientation switch { 6 => 3, 3 => 8, 8 => 1, 2 => 7, 7 => 4, 4 => 5, 5 => 2, _ => 6 };
        return orientation;
    }

    /// <summary>What a TIFF block says, 1 (as stored) when it says nothing. Null for a block that cannot be read.</summary>
    public static int? Read(ReadOnlySpan<byte> tiff)
    {
        if (Locate(tiff) is not { } at) return null;
        if (at.Entry == 0) return 1;
        var value = U16(tiff[(at.Entry + 2)..], at.Little) == Long
            ? (int)Math.Min(U32(tiff[(at.Entry + 8)..], at.Little), 9)
            : U16(tiff[(at.Entry + 8)..], at.Little);
        return value is >= 1 and <= 8 ? value : 1;
    }

    /// <summary>
    /// The block with the orientation set. One that had it keeps its length; one without gets
    /// a new first directory at its end, so that nothing else in it moves.
    /// </summary>
    public static byte[]? Write(ReadOnlySpan<byte> tiff, int orientation)
    {
        if (Locate(tiff) is not { } at) return null;
        if (at.Entry != 0)
        {
            var same = tiff.ToArray();
            PutEntry(same.AsSpan(at.Entry), orientation, at.Little);
            return same;
        }

        var start = tiff.Length + tiff.Length % 2;
        var grown = new byte[start + 2 + (at.Count + 1) * EntrySize + 4];
        tiff.CopyTo(grown);
        PutU32(grown.AsSpan(4), (uint)start, at.Little);
        PutU16(grown.AsSpan(start), (ushort)(at.Count + 1), at.Little);

        // Entries go in the order of their tags.
        var entries = tiff.Slice(at.Directory + 2, at.Count * EntrySize);
        var before = 0;
        while (before < at.Count && U16(entries[(before * EntrySize)..], at.Little) < Tag) before++;
        var target = grown.AsSpan(start + 2);
        entries[..(before * EntrySize)].CopyTo(target);
        PutEntry(target[(before * EntrySize)..], orientation, at.Little);
        entries[(before * EntrySize)..].CopyTo(target[((before + 1) * EntrySize)..]);
        // Where the next directory is (the embedded preview's).
        tiff.Slice(at.Directory + 2 + entries.Length, 4).CopyTo(target[((at.Count + 1) * EntrySize)..]);
        return grown;
    }

    /// <summary>A block that says nothing else.</summary>
    public static byte[] Create(int orientation)
    {
        var tiff = new byte[8 + 2 + EntrySize + 4];
        "MM\0*"u8.CopyTo(tiff);
        PutU32(tiff.AsSpan(4), 8, false);
        PutU16(tiff.AsSpan(8), 1, false);
        PutEntry(tiff.AsSpan(10), orientation, false);
        return tiff;
    }

    /// <summary>The first directory, and the orientation's entry in it (0 when there is none).</summary>
    private static (bool Little, int Directory, int Count, int Entry)? Locate(ReadOnlySpan<byte> tiff)
    {
        if (tiff.Length < 14) return null;
        var little = tiff[0] == 'I' && tiff[1] == 'I';
        if (!little && !(tiff[0] == 'M' && tiff[1] == 'M')) return null;
        if (U16(tiff[2..], little) != 42) return null;
        var offset = U32(tiff[4..], little);
        if (offset < 8 || offset > tiff.Length - 6) return null;
        var directory = (int)offset;
        var count = U16(tiff[directory..], little);
        if (directory + 2 + count * EntrySize + 4 > tiff.Length) return null;
        for (var i = 0; i < count; i++)
        {
            var entry = directory + 2 + i * EntrySize;
            if (U16(tiff[entry..], little) == Tag) return (little, directory, count, entry);
        }
        return (little, directory, count, 0);
    }

    // Some cameras store it as a 32-bit number, which browsers pass over; the standard says 16.
    private static void PutEntry(Span<byte> entry, int orientation, bool little)
    {
        PutU16(entry, Tag, little);
        PutU16(entry[2..], Short, little);
        PutU32(entry[4..], 1, little);
        PutU16(entry[8..], (ushort)orientation, little);
        PutU16(entry[10..], 0, little);
    }

    private static ushort U16(ReadOnlySpan<byte> b, bool little) =>
        little ? BinaryPrimitives.ReadUInt16LittleEndian(b) : BinaryPrimitives.ReadUInt16BigEndian(b);

    private static uint U32(ReadOnlySpan<byte> b, bool little) =>
        little ? BinaryPrimitives.ReadUInt32LittleEndian(b) : BinaryPrimitives.ReadUInt32BigEndian(b);

    private static void PutU16(Span<byte> b, ushort value, bool little)
    {
        if (little) BinaryPrimitives.WriteUInt16LittleEndian(b, value);
        else BinaryPrimitives.WriteUInt16BigEndian(b, value);
    }

    private static void PutU32(Span<byte> b, uint value, bool little)
    {
        if (little) BinaryPrimitives.WriteUInt32LittleEndian(b, value);
        else BinaryPrimitives.WriteUInt32BigEndian(b, value);
    }
}
