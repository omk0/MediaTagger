using System.Buffers.Binary;
using System.Numerics;
using ImageMagick;

namespace MediaTagger.API.Services;

/// <summary>
/// What a picture looks like, small enough to keep for every photo: its brightness on a
/// 32×32 grid, its colour on an 8×8 one, and a 64-bit hash that finds the few pictures
/// worth comparing. Taken from the preview, so a HEIC, its JPG and a shrunk copy all start
/// from the same kind of picture, upright and of about the same size.
/// </summary>
public sealed class PictureLook
{
    private const int LumaGrid = 32;
    private const int ChromaGrid = 8;
    private const int HashWidth = 9;
    private const int HashHeight = 8;
    /// <summary>A picture smaller than this is an icon: a grid over it says nothing.</summary>
    private const int MinSide = 64;
    /// <summary>
    /// Brightness has to vary this much (standard deviation, of 255). A black frame or a blank
    /// page looks like every other one, and what little there is to compare is noise.
    /// </summary>
    private const double MinContrast = 6;
    /// <summary>Goes first in what is stored; a change to anything here needs a new number.</summary>
    private const byte Version = 1;
    /// <summary>Grid values are kept in steps of 1/64: whole levels would drown a low-contrast picture in rounding.</summary>
    private const float Scale = 64;
    private const int StoredLength = 1 + 8 + 4 + 2 * (LumaGrid * LumaGrid + 2 * ChromaGrid * ChromaGrid);

    private readonly byte[] _stored;
    // Unpacked when first compared. Few pictures ever are, and a whole library of them is held during a search.
    private Grids? _grids;

    /// <param name="Luma">Brightness with its mean taken out, so two pictures compare in one pass.</param>
    private sealed record Grids(float[] Luma, double Deviation, float[] Chroma);

    public ulong Hash { get; }
    /// <summary>Width over height, of the upright picture.</summary>
    public double Aspect { get; }
    /// <summary>False for a picture with too little in it to tell from another.</summary>
    public bool Distinct { get; }

    private PictureLook(byte[] stored)
    {
        _stored = stored;
        Hash = BinaryPrimitives.ReadUInt64LittleEndian(stored.AsSpan(1));
        int width = BinaryPrimitives.ReadUInt16LittleEndian(stored.AsSpan(9));
        int height = BinaryPrimitives.ReadUInt16LittleEndian(stored.AsSpan(11));
        Aspect = height == 0 ? 0 : (double)width / height;
        Distinct = Math.Min(width, height) >= MinSide && Unpack().Deviation >= MinContrast;
    }

    private Grids Unpack()
    {
        var luma = new float[LumaGrid * LumaGrid];
        var chroma = new float[2 * ChromaGrid * ChromaGrid];
        var at = 13;
        foreach (var grid in new[] { luma, chroma })
            for (var i = 0; i < grid.Length; i++, at += 2)
                grid[i] = BinaryPrimitives.ReadInt16LittleEndian(_stored.AsSpan(at)) / Scale;

        var mean = luma.Average();
        double squares = 0;
        for (var i = 0; i < luma.Length; i++)
        {
            luma[i] -= mean;
            squares += luma[i] * luma[i];
        }
        return new Grids(luma, Math.Sqrt(squares / luma.Length), chroma);
    }

    /// <summary>Null when the bytes are from another version, or not a look at all.</summary>
    public static PictureLook? FromStored(byte[]? stored) =>
        stored is { Length: StoredLength } && stored[0] == Version ? new PictureLook(stored) : null;

    public byte[] ToStored() => _stored;

    public static PictureLook FromPreview(string previewPath)
    {
        using var image = new MagickImage(previewPath);
        using var pixels = image.GetPixels();
        var rgb = pixels.ToByteArray(PixelMapping.RGB)
            ?? throw new InvalidOperationException("The preview has no pixels");
        return FromPixels(rgb, (int)image.Width, (int)image.Height);
    }

    /// <summary><paramref name="rgb"/> holds three bytes per pixel, row by row.</summary>
    internal static PictureLook FromPixels(byte[] rgb, int width, int height)
    {
        var stored = new byte[StoredLength];
        stored[0] = Version;

        var steps = Average(rgb, width, height, HashWidth, HashHeight, Luma);
        ulong hash = 0;
        for (var y = 0; y < HashHeight; y++)
            for (var x = 0; x < HashWidth - 1; x++)
                if (steps[y * HashWidth + x] < steps[y * HashWidth + x + 1])
                    hash |= 1UL << (y * (HashWidth - 1) + x);
        BinaryPrimitives.WriteUInt64LittleEndian(stored.AsSpan(1), hash);
        BinaryPrimitives.WriteUInt16LittleEndian(stored.AsSpan(9), (ushort)width);
        BinaryPrimitives.WriteUInt16LittleEndian(stored.AsSpan(11), (ushort)height);

        var at = 13;
        foreach (var grid in new[]
                 {
                     Average(rgb, width, height, LumaGrid, LumaGrid, Luma),
                     Average(rgb, width, height, ChromaGrid, ChromaGrid, (r, g, b) => -.169f * r - .331f * g + .5f * b),
                     Average(rgb, width, height, ChromaGrid, ChromaGrid, (r, g, b) => .5f * r - .419f * g - .081f * b)
                 })
            foreach (var value in grid)
            {
                BinaryPrimitives.WriteInt16LittleEndian(stored.AsSpan(at), (short)MathF.Round(value * Scale));
                at += 2;
            }
        return new PictureLook(stored);
    }

    private static float Luma(byte r, byte g, byte b) => .299f * r + .587f * g + .114f * b;

    /// <summary>The mean over each cell of a grid laid across the whole picture, whatever its shape.</summary>
    private static float[] Average(byte[] rgb, int width, int height, int columns, int rows,
        Func<byte, byte, byte, float> value)
    {
        var grid = new float[columns * rows];
        for (var row = 0; row < rows; row++)
        {
            var top = row * height / rows;
            var bottom = Math.Max(top + 1, (row + 1) * height / rows);
            for (var column = 0; column < columns; column++)
            {
                var left = column * width / columns;
                var right = Math.Max(left + 1, (column + 1) * width / columns);
                double sum = 0;
                for (var y = top; y < bottom; y++)
                    for (var x = left; x < right; x++)
                    {
                        var i = (y * width + x) * 3;
                        sum += value(rgb[i], rgb[i + 1], rgb[i + 2]);
                    }
                grid[row * columns + column] = (float)(sum / ((bottom - top) * (right - left)));
            }
        }
        return grid;
    }

    public int HashDistance(PictureLook other) => BitOperations.PopCount(Hash ^ other.Hash);

    /// <summary>
    /// How far apart two pictures are. Overall brightness and contrast do not count: a copy
    /// saved with another colour profile differs in both.
    /// </summary>
    public PictureDifference DifferenceFrom(PictureLook other)
    {
        var (a, _, colours) = _grids ??= Unpack();
        var (b, deviation, otherColours) = other._grids ??= other.Unpack();

        double own = 0, others = 0, shared = 0;
        for (var i = 0; i < a.Length; i++)
        {
            own += a[i] * a[i];
            others += b[i] * b[i];
            shared += a[i] * b[i];
        }
        if (own <= 0 || others <= 0) return new PictureDifference(1, double.MaxValue, false);

        var gain = shared / own;
        double worst = 0;
        for (var i = 0; i < a.Length; i++)
            worst = Math.Max(worst, Math.Abs(b[i] - gain * a[i]));

        double apart = 0, colour = 0, otherColour = 0;
        for (var i = 0; i < colours.Length; i++)
        {
            apart += Math.Abs(colours[i] - otherColours[i]);
            colour += Math.Abs(colours[i]);
            otherColour += Math.Abs(otherColours[i]);
        }
        apart /= colours.Length;
        var strong = Math.Max(colour, otherColour) / colours.Length;
        var weak = Math.Min(colour, otherColour) / colours.Length;
        // A black-and-white version is another picture, not another copy.
        var sameColours = apart <= 8 && (strong <= 2 || weak >= strong * 0.5);

        return new PictureDifference(1 - shared / Math.Sqrt(own * others), worst / deviation, sameColours);
    }
}

/// <param name="Overall">One minus the correlation of the two: 0 for the same picture.</param>
/// <param name="Worst">The biggest difference in one spot, in units of the picture's own contrast.</param>
/// <param name="SameColours">False when one of them was recoloured.</param>
public readonly record struct PictureDifference(double Overall, double Worst, bool SameColours);

/// <summary>What besides the pixels says whether two files are one shot.</summary>
/// <param name="Taken">The moment the shutter fired, from the metadata; null when it is not there.</param>
/// <param name="Fraction">The part of that second, as the camera wrote it.</param>
public sealed record PictureFacts(int Width, int Height, DateTime? Taken, string? Fraction, string Format)
{
    public long Pixels => (long)Width * Height;
}

/// <summary>
/// Decides whether two photos are one picture saved twice. The limits come from measuring
/// real photos: copies made smaller (down to 320 px) and recompressed (down to quality 30)
/// stay under <see cref="Resaved"/> in 97% of cases, while the closest neighbours in phone
/// bursts, a second apart, start at 0.0024 overall. That is too near to rest on the pixels
/// alone, which is why the capture time is asked first.
/// </summary>
public static class SamePicture
{
    private readonly record struct Limit(double Overall, double Worst);

    /// <summary>Hashes further apart than this are not looked at any closer.</summary>
    public const int MaxHashDistance = 8;
    private const double MaxAspectDifference = 0.02;

    /// <summary>Another size or format, and nothing known about when.</summary>
    private static readonly Limit Resaved = new(0.0015, 0.3);
    /// <summary>
    /// The same size and format. Saving again changes hardly anything then, so what does
    /// differ is a difference in the scene: a blink, or the clock on a screenshot.
    /// </summary>
    private static readonly Limit SameShape = new(0.0005, 0.1);
    /// <summary>Taken in the same fraction of a second: one shot, perhaps touched up since.</summary>
    private static readonly Limit SameInstant = new(0.005, 0.5);

    /// <summary>Cheap enough to ask about every pair in the library.</summary>
    public static bool MayMatch(PictureLook a, PictureLook b) =>
        a.HashDistance(b) <= MaxHashDistance && Math.Abs(a.Aspect - b.Aspect) <= MaxAspectDifference * a.Aspect;

    /// <summary>Whether the pixels alone leave it possible, by the widest limit there is.</summary>
    public static bool LooksClose(PictureDifference difference) => Within(difference, SameInstant);

    /// <summary>How far apart they are when it is one picture, or null when it is not.</summary>
    public static double? Match(PictureDifference difference, PictureFacts a, PictureFacts b)
    {
        var limit = a.Format == b.Format && a.Width == b.Width && a.Height == b.Height ? SameShape : Resaved;
        if (a.Taken != null && b.Taken != null)
        {
            // Two moments are two shots, however alike: the next frame of a burst, or a tripod.
            if (a.Taken != b.Taken) return null;
            if (a.Fraction != null && b.Fraction != null)
            {
                if (a.Fraction != b.Fraction) return null;
                limit = SameInstant;
            }
        }
        return Within(difference, limit) ? difference.Overall : null;
    }

    private static bool Within(PictureDifference difference, Limit limit) =>
        difference.SameColours && difference.Overall <= limit.Overall && difference.Worst <= limit.Worst;
}
