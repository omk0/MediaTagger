using System.Buffers.Binary;
using System.IO.Compression;

namespace MediaTagger.API.Services;

/// <summary>
/// Turns a PNG by moving its pixels, whatever their depth. Magick.NET is built for 8 bits a
/// channel here and would take half the depth of a Mac screenshot, which has 16.
/// </summary>
internal static class PngTurn
{
    public static ReadOnlySpan<byte> Signature => new byte[] { 0x89, (byte)'P', (byte)'N', (byte)'G', 13, 10, 26, 10 };

    // About the colours, not about where the pixels are, so they hold for the turned picture.
    // Others marked "unsafe to copy" describe the pixel data that is being replaced.
    private static readonly HashSet<string> Kept = new(StringComparer.Ordinal)
        { "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "hIST", "sPLT", "tIME", "cICP", "mDCV", "cLLI" };

    /// <summary>Null for an animation, an interlaced picture, or one that is damaged.</summary>
    public static byte[]? Turn(byte[] file, int turns)
    {
        var chunks = new List<(string Type, int Start, int Length)>();
        for (var at = Signature.Length; at + 12 <= file.Length;)
        {
            var length = checked((int)BinaryPrimitives.ReadUInt32BigEndian(file.AsSpan(at)));
            if (at + 12L + length > file.Length) return null;
            var type = System.Text.Encoding.ASCII.GetString(file, at + 4, 4);
            chunks.Add((type, at + 8, length));
            if (type == "IEND") break;
            at += 12 + length;
        }
        if (chunks.Count == 0 || chunks[0] is not { Type: "IHDR", Length: 13 } || chunks[^1].Type != "IEND") return null;
        if (chunks.Any(c => c.Type is "acTL" or "fcTL")) return null;

        var header = file.AsSpan(chunks[0].Start, 13);
        var width = checked((int)BinaryPrimitives.ReadUInt32BigEndian(header));
        var height = checked((int)BinaryPrimitives.ReadUInt32BigEndian(header[4..]));
        var (depth, interlaced) = (header[8], header[12] != 0);
        var channels = header[9] switch { 0 or 3 => 1, 2 => 3, 4 => 2, 6 => 4, _ => 0 };
        if (width <= 0 || height <= 0 || interlaced || channels == 0 || depth is not (1 or 2 or 4 or 8 or 16)) return null;

        // Shown through its EXIF orientation, which stays. A mirror turns the other way round.
        var exif = chunks.Find(c => c.Type == "eXIf");
        if (exif.Type != null
            && ExifOrientation.IsMirrored(ExifOrientation.Read(file.AsSpan(exif.Start, exif.Length)) ?? 1))
            turns = 4 - turns;

        var bits = depth * channels;
        var pixels = Unfiltered(file, chunks, width, height, bits);
        // Pixels smaller than a byte are taken apart, and put together again in the new rows.
        var size = Math.Max(1, bits / 8);
        if (bits < 8) pixels = Unpacked(pixels, width, height, bits);
        pixels = Moved(pixels, width, height, size, turns);
        if (turns % 2 == 1) (width, height) = (height, width);
        if (bits < 8) pixels = Packed(pixels, width, height, bits);

        using var output = new MemoryStream(file.Length);
        output.Write(Signature);
        var written = false;
        foreach (var (type, start, length) in chunks)
        {
            var body = file.AsSpan(start, length);
            switch (type)
            {
                case "IHDR":
                    var turned = body.ToArray();
                    BinaryPrimitives.WriteInt32BigEndian(turned, width);
                    BinaryPrimitives.WriteInt32BigEndian(turned.AsSpan(4), height);
                    Write(output, type, turned);
                    break;
                case "IDAT":
                    if (!written) Write(output, type, Filtered(pixels, width, height, bits));
                    written = true;
                    break;
                // Dots per metre, across and then down.
                case "pHYs" when length == 9 && turns % 2 == 1:
                    Write(output, type, [.. body[4..8], .. body[..4], body[8]]);
                    break;
                default:
                    if (type == "IEND" || Kept.Contains(type) || char.IsAsciiLetterLower(type[3])) Write(output, type, body);
                    break;
            }
        }
        return output.ToArray();
    }

    private static int Stride(int width, int bits) => checked((int)(((long)width * bits + 7) / 8));

    private static byte[] Unfiltered(byte[] file, List<(string Type, int Start, int Length)> chunks, int width, int height, int bits)
    {
        using var packed = new MemoryStream();
        foreach (var (type, start, length) in chunks)
            if (type == "IDAT") packed.Write(file, start, length);
        packed.Position = 0;
        using var data = new ZLibStream(packed, CompressionMode.Decompress);

        var stride = Stride(width, bits);
        var step = Math.Max(1, bits / 8);
        var pixels = new byte[checked(stride * height)];
        var above = new byte[stride];
        for (var y = 0; y < height; y++)
        {
            var filter = data.ReadByte();
            var row = pixels.AsSpan(y * stride, stride);
            data.ReadExactly(row);
            if (filter is < 0 or > 4) throw new InvalidDataException();
            for (var x = 0; x < stride; x++)
            {
                var left = x >= step ? row[x - step] : 0;
                row[x] += (byte)Predicted(filter, left, above[x], x >= step ? above[x - step] : 0);
            }
            row.CopyTo(above);
        }
        return pixels;
    }

    private static int Predicted(int filter, int left, int up, int corner)
    {
        switch (filter)
        {
            case 1: return left;
            case 2: return up;
            case 3: return (left + up) / 2;
            case 4:
                var guess = left + up - corner;
                var (a, b, c) = (Math.Abs(guess - left), Math.Abs(guess - up), Math.Abs(guess - corner));
                return a <= b && a <= c ? left : b <= c ? up : corner;
            default: return 0;
        }
    }

    /// <summary>Compressed rows, each with the filter that leaves it the smallest numbers.</summary>
    private static byte[] Filtered(byte[] pixels, int width, int height, int bits)
    {
        var stride = Stride(width, bits);
        var step = Math.Max(1, bits / 8);
        var rows = new byte[height][];
        Parallel.For(0, height, y =>
        {
            var row = pixels.AsSpan(y * stride, stride);
            var above = y > 0 ? pixels.AsSpan((y - 1) * stride, stride) : new byte[stride];
            byte[]? best = null;
            var least = long.MaxValue;
            for (var filter = 0; filter <= 4; filter++)
            {
                var tried = new byte[stride + 1];
                tried[0] = (byte)filter;
                long sum = 0;
                for (var x = 0; x < stride; x++)
                {
                    var left = x >= step ? row[x - step] : 0;
                    var value = (byte)(row[x] - Predicted(filter, left, above[x], x >= step ? above[x - step] : 0));
                    tried[x + 1] = value;
                    sum += Math.Abs((int)(sbyte)value);
                }
                // A palette's numbers are names, not amounts; differences between them mean nothing.
                if (filter == 0 && bits < 8) { best = tried; break; }
                if (sum >= least) continue;
                least = sum;
                best = tried;
            }
            rows[y] = best!;
        });

        using var packed = new MemoryStream();
        using (var data = new ZLibStream(packed, CompressionLevel.Optimal, leaveOpen: true))
            foreach (var row in rows) data.Write(row);
        return packed.ToArray();
    }

    private static byte[] Moved(byte[] pixels, int width, int height, int size, int turns)
    {
        var moved = new byte[pixels.Length];
        Parallel.For(0, height, y =>
        {
            for (var x = 0; x < width; x++)
            {
                var to = turns switch
                {
                    1 => (long)x * height + (height - 1 - y),
                    2 => (long)(height - 1 - y) * width + (width - 1 - x),
                    _ => (long)(width - 1 - x) * height + y
                };
                var from = ((long)y * width + x) * size;
                for (var i = 0; i < size; i++) moved[to * size + i] = pixels[from + i];
            }
        });
        return moved;
    }

    private static byte[] Unpacked(byte[] pixels, int width, int height, int bits)
    {
        var stride = Stride(width, bits);
        var apart = new byte[checked(width * height)];
        for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                apart[y * width + x] = (byte)(pixels[y * stride + x * bits / 8] >> (8 - bits - x * bits % 8) & ((1 << bits) - 1));
        return apart;
    }

    private static byte[] Packed(byte[] apart, int width, int height, int bits)
    {
        var stride = Stride(width, bits);
        var pixels = new byte[stride * height];
        for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                pixels[y * stride + x * bits / 8] |= (byte)(apart[y * width + x] << (8 - bits - x * bits % 8));
        return pixels;
    }

    private static void Write(Stream output, string type, ReadOnlySpan<byte> body)
    {
        Span<byte> number = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(number, body.Length);
        output.Write(number);
        var name = System.Text.Encoding.ASCII.GetBytes(type);
        output.Write(name);
        output.Write(body);
        BinaryPrimitives.WriteUInt32BigEndian(number, ~Crc(body, Crc(name, uint.MaxValue)));
        output.Write(number);
    }

    private static readonly uint[] CrcTable = Enumerable.Range(0, 256).Select(i =>
    {
        var c = (uint)i;
        for (var k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
        return c;
    }).ToArray();

    private static uint Crc(ReadOnlySpan<byte> data, uint crc)
    {
        foreach (var b in data) crc = CrcTable[(byte)(crc ^ b)] ^ (crc >> 8);
        return crc;
    }
}
