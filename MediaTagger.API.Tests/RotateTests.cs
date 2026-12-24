using System.Buffers.Binary;
using System.Text;
using ImageMagick;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class ExifOrientationTests
{
    // Checked against pixels rather than against a table copied from the code.
    [Fact]
    public void Every_orientation_turned_shows_the_picture_turned()
    {
        for (var orientation = 1; orientation <= 8; orientation++)
            for (var turns = 1; turns <= 3; turns++)
            {
                using var expected = Marked();
                expected.Orientation = (Orientation)orientation;
                expected.AutoOrient();
                expected.Rotate(turns * 90);
                expected.ResetPage();

                using var actual = Marked();
                actual.Orientation = (Orientation)ExifOrientation.Turned(orientation, turns);
                actual.AutoOrient();
                actual.ResetPage();

                Assert.Equal((expected.Width, expected.Height), (actual.Width, actual.Height));
                Assert.Equal(0, expected.Compare(actual, ErrorMetric.Absolute));
            }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void A_block_without_the_tag_gets_it_and_keeps_the_rest(bool little)
    {
        // Make (0x010F) before it and Software (0x0131) after it, then a link to another directory.
        var tiff = Tiff(little, (0x010F, 7), (0x0131, 9));
        Assert.Equal(1, ExifOrientation.Read(tiff));

        var turned = ExifOrientation.Write(tiff, 6)!;

        Assert.Equal(6, ExifOrientation.Read(turned));
        // Nothing moved: what other entries point to is where it was.
        Assert.Equal(tiff[8..], turned[8..tiff.Length]);
        ushort U16(int at) => little ? BinaryPrimitives.ReadUInt16LittleEndian(turned.AsSpan(at)) : BinaryPrimitives.ReadUInt16BigEndian(turned.AsSpan(at));
        var directory = little ? BinaryPrimitives.ReadInt32LittleEndian(turned.AsSpan(4)) : BinaryPrimitives.ReadInt32BigEndian(turned.AsSpan(4));
        Assert.Equal(3, U16(directory));
        Assert.Equal(new ushort[] { 0x010F, 0x0112, 0x0131 }, Enumerable.Range(0, 3).Select(i => U16(directory + 2 + i * 12)));
        Assert.Equal(tiff[^4..], turned[^4..]);
        // From here on the length stays.
        Assert.Equal(turned.Length, ExifOrientation.Write(turned, 3)!.Length);
    }

    [Fact]
    public void Garbage_is_not_taken_for_a_block()
    {
        Assert.Null(ExifOrientation.Read(new byte[40]));
        Assert.Null(ExifOrientation.Read("II*\0"u8));
        // The directory is said to be past the end.
        Assert.Null(ExifOrientation.Write([.. "MM\0*"u8, 0, 0, 0, 200, .. new byte[20]], 6));
    }

    private static MagickImage Marked()
    {
        var image = new MagickImage(MagickColors.Black, 3, 2);
        using var pixels = image.GetPixels();
        pixels.SetPixel(0, 0, new byte[] { 255, 0, 0 });
        pixels.SetPixel(1, 0, new byte[] { 0, 255, 0 });
        return image;
    }

    private static byte[] Tiff(bool little, params (ushort Tag, ushort Value)[] entries)
    {
        var bytes = new List<byte>();
        void U16(int v) => bytes.AddRange(little ? new[] { (byte)v, (byte)(v >> 8) } : new[] { (byte)(v >> 8), (byte)v });
        void U32(int v) { if (little) { U16(v & 0xFFFF); U16(v >> 16); } else { U16(v >> 16); U16(v & 0xFFFF); } }
        bytes.AddRange(little ? "II"u8.ToArray() : "MM"u8.ToArray());
        U16(42); U32(8); U16(entries.Length);
        foreach (var (tag, value) in entries) { U16(tag); U16(3); U32(1); U16(value); U16(0); }
        U32(1234);
        return bytes.ToArray();
    }
}

public class HeicTurnTests
{
    /// <summary>A decoder is needed to see one of these, so what is checked is what the container says.</summary>
    private sealed record Shown(int? Rotation, int Width, int Height);

    [Theory]
    [InlineData(0, 1, 3)]
    [InlineData(3, 1, 2)]
    [InlineData(3, 3, 0)]
    [InlineData(1, 2, 3)]
    public void The_rotation_goes_the_other_way_round(int before, int turns, int after)
    {
        var file = Heic(rotation: before);
        var turned = HeicTurn.Turn(file, turns)!;
        Assert.Equal(after, Look(turned, 1).Rotation);
        Assert.Equal(file.Length, turned.Length);
        Assert.Equal(file, HeicTurn.Turn(turned, 4 - turns));
    }

    [Fact]
    public void A_mirror_after_the_rotation_turns_it_round() =>
        Assert.Equal(1, Look(HeicTurn.Turn(Heic(rotation: 0, mirrored: true), 1)!, 1).Rotation);

    [Theory]
    [InlineData(0)]
    [InlineData(4)]
    public void One_without_a_rotation_gets_it_and_the_picture_is_still_found(int baseSize)
    {
        var file = Heic(rotation: null, baseSize: baseSize);
        Assert.Equal("PICTURE", Picture(file));

        var turned = HeicTurn.Turn(file, 1)!;

        Assert.True(turned.Length > file.Length);
        Assert.Equal(3, Look(turned, 1).Rotation);
        // The small preview goes along.
        Assert.Equal(3, Look(turned, 2).Rotation);
        Assert.Equal("PICTURE", Picture(turned));
        // The next turn only changes the number.
        var again = HeicTurn.Turn(turned, 1)!;
        Assert.Equal(turned.Length, again.Length);
        Assert.Equal(2, Look(again, 1).Rotation);
    }

    // An iPhone's HDR rendition is made from the picture as shown: its own rotation stays 0,
    // and its size is the turned one.
    [Theory]
    [InlineData(1, 30, 40)]
    [InlineData(2, 40, 30)]
    public void An_hdr_rendition_keeps_its_rotation_and_follows_the_size(int turns, int width, int height)
    {
        var turned = HeicTurn.Turn(Heic(rotation: 0, rendition: "tmap"), turns)!;
        Assert.Equal(4 - turns, Look(turned, 1).Rotation);
        Assert.Equal(new Shown(0, width, height), Look(turned, 3));
        // The size of the picture itself is the one before turning.
        Assert.Equal((40, 30), (Look(turned, 1).Width, Look(turned, 1).Height));
        Assert.Equal("PICTURE", Picture(turned));

        var back = HeicTurn.Turn(turned, 4 - turns)!;
        Assert.Equal(0, Look(back, 1).Rotation);
        Assert.Equal(new Shown(0, 40, 30), Look(back, 3));
        Assert.Equal(turned.Length, back.Length);
    }

    [Fact]
    public void What_is_not_understood_is_left_alone()
    {
        Assert.Null(HeicTurn.Turn(Heic(rotation: 0, rendition: "iovl"), 1));
        Assert.Null(HeicTurn.Turn(Join(Heic(rotation: 0), Box("moov", new byte[4])), 1));
        var cut = Heic(rotation: 0)[..90];
        Assert.Null(PictureTurn.Turn(cut, 1));
    }

    // Item 1 is the picture, 2 its preview, 3 what is made from it.
    private static byte[] Heic(int? rotation, bool mirrored = false, string? rendition = null, int baseSize = 0)
    {
        var properties = new List<byte[]> { Box("ispe", U32(0), U32(40), U32(30)) };
        var uses = new List<byte> { 1 };
        if (rotation is { } r) { properties.Add(Box("irot", new[] { (byte)r })); uses.Add((byte)(0x80 | properties.Count)); }
        if (mirrored) { properties.Add(Box("imir", new byte[1])); uses.Add((byte)(0x80 | properties.Count)); }
        var ids = rendition == null ? new[] { 1, 2 } : new[] { 1, 2, 3 };
        var types = new[] { "hvc1", "hvc1", rendition ?? "" };

        byte[] Meta(int dataAt) => Box("meta", U32(0),
            Box("pitm", U32(0), U16(1)),
            Box("iinf", U32(0), U16(ids.Length), Join(ids.Select(id =>
                Box("infe", U32(0x02000000), U16(id), U16(0), Ascii(types[id - 1]), new byte[1])).ToArray())),
            Box("iref", U32(0), Box("thmb", U16(2), U16(1), U16(1)),
                rendition == null ? [] : Box("dimg", U16(3), U16(1), U16(1))),
            Box("iprp", Box("ipco", properties.ToArray()),
                Box("ipma", U32(0), U32(ids.Length),
                    Join(ids.Select(id => Join(U16(id), new[] { (byte)uses.Count }, uses.ToArray())).ToArray()))),
            // Kept by the offset alone, or by a base with the offset counted from it.
            Box("iloc", U32(0x01000000), new[] { (byte)0x44, (byte)(baseSize << 4) }, U16(1),
                U16(1), U16(0), U16(0), baseSize == 0 ? [] : U32(dataAt - 3), U16(1),
                U32(baseSize == 0 ? dataAt : 3), U32(7)));

        var head = Box("ftyp", Ascii("heic"), U32(0), Ascii("mif1"), Ascii("heic"));
        return Join(head, Meta(head.Length + Meta(0).Length + 8), Box("mdat", Ascii("PICTURE")));
    }

    private static Shown Look(byte[] file, int item)
    {
        var meta = Child(file, 0, file.Length, "meta");
        var iprp = Child(file, meta.Body + 4, meta.End, "iprp");
        var ipco = Child(file, iprp.Body, iprp.End, "ipco");
        var ipma = Child(file, iprp.Body, iprp.End, "ipma");
        var boxes = Children(file, ipco.Body, ipco.End).ToList();
        var at = ipma.Body + 8;
        while (true)
        {
            var id = BinaryPrimitives.ReadUInt16BigEndian(file.AsSpan(at));
            var count = file[at + 2];
            if (id != item) { at += 3 + count; continue; }
            var used = file[(at + 3)..(at + 3 + count)].Select(u => boxes[(u & 0x7F) - 1]).ToList();
            var size = used.Single(b => b.Type == "ispe");
            var turns = used.Where(b => b.Type == "irot").ToList();
            return new Shown(turns.Count == 0 ? null : file[Assert.Single(turns).Body],
                BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(size.Body + 4)),
                BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(size.Body + 8)));
        }
    }

    private static string Picture(byte[] file)
    {
        var meta = Child(file, 0, file.Length, "meta");
        var iloc = Child(file, meta.Body + 4, meta.End, "iloc");
        var based = file[iloc.Body + 5] != 0;
        var at = iloc.Body + 14;
        long start = 0;
        if (based) { start = BinaryPrimitives.ReadUInt32BigEndian(file.AsSpan(at)); at += 4; }
        start += BinaryPrimitives.ReadUInt32BigEndian(file.AsSpan(at + 2));
        return Encoding.ASCII.GetString(file, (int)start, 7);
    }

    private static (string Type, int Body, int End) Child(byte[] file, int start, int end, string type) =>
        Children(file, start, end).Single(b => b.Type == type);

    private static IEnumerable<(string Type, int Body, int End)> Children(byte[] file, int start, int end)
    {
        while (start < end)
        {
            var size = BinaryPrimitives.ReadInt32BigEndian(file.AsSpan(start));
            yield return (Encoding.ASCII.GetString(file, start + 4, 4), start + 8, start + size);
            start += size;
        }
        Assert.Equal(end, start);
    }

    private static byte[] Join(params byte[][] parts) => parts.SelectMany(p => p).ToArray();
    private static byte[] Ascii(string text) => Encoding.ASCII.GetBytes(text);
    private static byte[] U16(int value) => [(byte)(value >> 8), (byte)value];
    private static byte[] U32(int value) => [(byte)(value >> 24), (byte)(value >> 16), (byte)(value >> 8), (byte)value];
    private static byte[] Box(string type, params byte[][] body) =>
        Join(U32(body.Sum(b => b.Length) + 8), Ascii(type), Join(body));
}

public class RotateTests : IDisposable
{
    private static readonly DateTime Taken = new(2016, 5, 4, 10, 20, 31, DateTimeKind.Utc);

    private readonly LibraryWorld _world = new();
    private readonly FaceStore _faces;
    private readonly MediaRotate _rotate;

    public RotateTests()
    {
        _faces = new FaceStore(_world.Locator, NullLogger<FaceStore>.Instance);
        _rotate = new MediaRotate(_faces, _world.Files, new ExifService(), NullLogger<MediaRotate>.Instance);
    }

    public void Dispose()
    {
        _faces.Dispose();
        _world.Dispose();
    }

    private static MagickImage Picture()
    {
        var image = new MagickImage("gradient:red-blue", new MagickReadSettings { Width = 48, Height = 32 });
        using var corner = new MagickImage(MagickColors.Yellow, 16, 16);
        image.Composite(corner, 0, 0, CompositeOperator.Over);
        return image;
    }

    private string Save(string name, MagickFormat format, Action<MagickImage>? change = null)
    {
        var path = Path.Combine(_world.Library, name);
        using var image = Picture();
        change?.Invoke(image);
        image.Write(path, format);
        File.SetLastWriteTimeUtc(path, Taken);
        return path;
    }

    private static MagickImage Open(string path)
    {
        var image = new MagickImage(File.ReadAllBytes(path));
        image.AutoOrient();
        image.ResetPage();
        return image;
    }

    [Theory]
    [InlineData("a.jpg", MagickFormat.Jpeg, 1)]
    [InlineData("a.jpg", MagickFormat.Jpeg, 6)]
    [InlineData("a.jpg", MagickFormat.Jpeg, 5)]
    [InlineData("a.png", MagickFormat.Png, 1)]
    [InlineData("a.png", MagickFormat.Png, 6)]
    [InlineData("a.png", MagickFormat.Png, 7)]
    [InlineData("a.webp", MagickFormat.WebP, 1)]
    [InlineData("a.webp", MagickFormat.WebP, 8)]
    // Messengers name them so.
    [InlineData("webp.png", MagickFormat.WebP, 1)]
    [InlineData("jpeg.heic", MagickFormat.Jpeg, 1)]
    public void The_picture_turns_and_loses_nothing(string name, MagickFormat format, int orientation)
    {
        var path = Save(name, format, image =>
        {
            if (orientation == 1) return;
            var profile = new ExifProfile();
            profile.SetValue(ExifTag.Orientation, (ushort)orientation);
            image.SetProfile(profile);
            image.Orientation = (Orientation)orientation;
        });

        foreach (var degrees in new[] { 90, 270, 180 })
        {
            using var expected = Open(path);
            expected.Rotate(degrees);
            expected.ResetPage();

            var turned = Assert.Single(_rotate.Rotate(new[] { path }, degrees).Rotated);

            using var actual = Open(path);
            Assert.Equal((expected.Width, expected.Height), (actual.Width, actual.Height));
            Assert.Equal(0, expected.Compare(actual, ErrorMetric.Absolute));
            Assert.Equal(((int)actual.Width, (int)actual.Height), (turned.Width, turned.Height));
            Assert.Equal(new FileInfo(path).Length, turned.Size);
        }
        Assert.Equal(new[] { path }, Directory.GetFiles(_world.Library));
    }

    [Fact]
    public void A_jpeg_turned_back_is_the_same_file()
    {
        var path = Save("a.jpg", MagickFormat.Jpeg, image =>
        {
            var profile = new ExifProfile();
            profile.SetValue(ExifTag.Orientation, (ushort)1);
            profile.SetValue(ExifTag.Model, "Camera");
            image.SetProfile(profile);
            // Else 0 is written, which the turn makes a proper value of.
            image.Orientation = Orientation.TopLeft;
        });
        var before = File.ReadAllBytes(path);
        _rotate.Rotate(new[] { path }, 90);
        Assert.Equal(1, before.Zip(File.ReadAllBytes(path)).Count(pair => pair.First != pair.Second));
        _rotate.Rotate(new[] { path }, 270);
        Assert.Equal(before, File.ReadAllBytes(path));
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(2, 3)]
    [InlineData(4, 3)]
    [InlineData(8, 6)]
    [InlineData(16, 2)]
    [InlineData(16, 6)]
    public void A_png_keeps_every_bit_of_its_pixels(int depth, int colour)
    {
        // Rows of 5 pixels, so that small ones do not fill their last byte.
        const int width = 5, height = 3;
        var bits = depth * (colour switch { 2 => 3, 6 => 4, _ => 1 });
        var stride = (width * bits + 7) / 8;
        var rows = Enumerable.Range(0, height)
            .Select(y => Enumerable.Range(0, stride).Select(x => (byte)(y * 83 + x * 37 + 11)).ToArray()).ToArray();
        // Bits past the last pixel mean nothing, and are 0 in what is written.
        if (width * bits % 8 is > 0 and var used) foreach (var row in rows) row[^1] &= (byte)(0xFF << (8 - used));
        var path = Path.Combine(_world.Library, "a.png");
        var palette = colour == 3 ? Chunk("PLTE", Enumerable.Range(0, 3 << depth).Select(i => (byte)(i * 5)).ToArray()) : [];
        File.WriteAllBytes(path, Png(width, height, depth, colour, rows, palette, Chunk("pHYs", [0, 0, 0, 1, 0, 0, 0, 2, 1]),
            // Apple's note about where in the data the second half is; wrong for any other data.
            Chunk("iDOT", new byte[28]), Chunk("tEXt", Encoding.ASCII.GetBytes("Title\0Beach"))));

        Assert.Single(_rotate.Rotate(new[] { path }, 90).Rotated);

        var turned = Chunks(File.ReadAllBytes(path));
        Assert.Equal((height, width), (Int(turned["IHDR"], 0), Int(turned["IHDR"], 4)));
        Assert.Equal((2, 1), (Int(turned["pHYs"], 0), Int(turned["pHYs"], 4)));
        Assert.False(turned.ContainsKey("iDOT"));
        Assert.True(turned.ContainsKey("tEXt"));
        Assert.Equal(colour == 3, turned.ContainsKey("PLTE"));

        // Three more quarters bring back the rows it started from, bit for bit.
        Assert.Single(_rotate.Rotate(new[] { path }, 270).Rotated);
        Assert.Equal(rows, Rows(Chunks(File.ReadAllBytes(path)), bits));
    }

    [Fact]
    public void The_date_stays_and_previews_get_a_new_name()
    {
        var path = Save("a.jpg", MagickFormat.Jpeg);
        var before = Assert.Single(_world.Index.Query(_world.Library, false));

        var turned = Assert.Single(_rotate.Rotate(new[] { path }, 90).Rotated);

        var after = Assert.Single(_world.Index.Query(_world.Library, false));
        Assert.Equal(TimeSpan.FromSeconds(2), after.Modified - before.Modified);
        // What the window puts in its list is what the next listing says.
        Assert.Equal((after.Modified, after.Size, after.Width, after.Height),
            (turned.Modified, turned.Size, turned.Width, turned.Height));
        Assert.Equal((32, 48), (after.Width, after.Height));
    }

    [Fact]
    public void Faces_turn_with_the_photo_and_keep_their_names()
    {
        var path = Save("a.jpg", MagickFormat.Jpeg);
        var info = new FileInfo(path);
        var face = _faces.Save(path, info.Length, info.LastWriteTimeUtc.Ticks, 1, 48, 32,
            new[] { new DetectedFace(0.1f, 0.2f, 0.3f, 0.4f, 0.95f, new[] { 1f }) }).Faces[0];
        _faces.SetLabel(face.Id, "Анна");

        _rotate.Rotate(new[] { path }, 90);

        void Check(FaceStore store)
        {
            var now = new FileInfo(path);
            var known = store.TryGet(path, now.Length, now.LastWriteTimeUtc.Ticks);
            Assert.NotNull(known);
            Assert.Equal((32, 48), (known!.Width, known.Height));
            var turned = Assert.Single(known.Faces);
            Assert.Equal(face.Id, turned.Id);
            // What was near the bottom is near the left now; what was at the left is at the top.
            Assert.Equal(0.4f, turned.X, 4);
            Assert.Equal(0.1f, turned.Y, 4);
            Assert.Equal((0.4f, 0.3f), (turned.W, turned.H));
            Assert.Equal("Анна", store.GetLabel(turned.Id));
        }
        Check(_faces);
        using (var reopened = new FaceStore(_world.Locator, NullLogger<FaceStore>.Instance)) Check(reopened);

        _rotate.Rotate(new[] { path }, 270);
        var back = new FileInfo(path);
        Assert.Equal(0.1f, _faces.TryGet(path, back.Length, back.LastWriteTimeUtc.Ticks)!.Faces[0].X, 4);
    }

    [Fact]
    public void A_photo_where_nobody_was_found_is_looked_at_again()
    {
        var path = Save("a.jpg", MagickFormat.Jpeg);
        var info = new FileInfo(path);
        _faces.Save(path, info.Length, info.LastWriteTimeUtc.Ticks, 1, 48, 32, Array.Empty<DetectedFace>());
        _rotate.Rotate(new[] { path }, 90);
        var now = new FileInfo(path);
        Assert.Null(_faces.TryGet(path, now.Length, now.LastWriteTimeUtc.Ticks));
    }

    [Fact]
    public void What_cannot_be_turned_is_named_untouched_and_does_not_stop_the_rest()
    {
        var good = Save("good.jpg", MagickFormat.Jpeg);
        var gif = Save("a.gif", MagickFormat.Gif);
        var broken = Path.Combine(_world.Library, "broken.jpg");
        File.WriteAllBytes(broken, new byte[] { 1, 2, 3 });
        var clip = Path.Combine(_world.Library, "clip.mp4");
        File.WriteAllBytes(clip, new byte[] { 1 });
        var gone = Path.Combine(_world.Library, "gone.jpg");
        var hidden = Directory.CreateDirectory(Path.Combine(_world.Library, "hidden")).FullName;
        var secret = Path.Combine(hidden, "secret.jpg");
        File.Copy(good, secret);
        File.WriteAllText(Path.Combine(hidden, SecretVault.MarkerName), "{}");
        var locked = Save("locked.jpg", MagickFormat.Jpeg);
        var untouched = new[] { gif, broken, clip, secret }.ToDictionary(f => f, File.ReadAllBytes);

        RotateResult result;
        using (new FileStream(locked, FileMode.Open, FileAccess.Read, FileShare.None))
            result = _rotate.Rotate(new[] { gif, broken, clip, gone, secret, locked, good }, 90);

        Assert.Equal(good, Assert.Single(result.Rotated).FilePath);
        Assert.Equal(new[] { (gif, "unsupported"), (broken, "unsupported"), (clip, "unsupported"), (gone, "missing"),
            (secret, "secret"), (locked, "io") }, result.Failed.Select(f => (f.FilePath, f.Code)));
        foreach (var (file, bytes) in untouched) Assert.Equal(bytes, File.ReadAllBytes(file));
    }

    [Fact]
    public void Animations_are_not_cut_down_to_a_frame()
    {
        using var frames = new MagickImageCollection { Picture(), Picture() };
        frames[1].Negate();
        foreach (var frame in frames) frame.AnimationDelay = 10;
        Assert.Null(PictureTurn.Turn(frames.ToByteArray(MagickFormat.WebP), 1));
        Assert.Null(PictureTurn.Turn(Png(1, 1, 8, 0, [[1]], Chunk("acTL", new byte[8])), 1));
    }

    private static byte[] Png(int width, int height, int depth, int colour, byte[][] rows, params byte[][] extra)
    {
        using var data = new MemoryStream();
        using (var z = new System.IO.Compression.ZLibStream(data, System.IO.Compression.CompressionLevel.Fastest, true))
            foreach (var row in rows) { z.WriteByte(0); z.Write(row); }
        return [.. PngTurn.Signature, .. Chunk("IHDR", [.. Big(width), .. Big(height), (byte)depth, (byte)colour, 0, 0, 0]),
            .. extra.SelectMany(e => e), .. Chunk("IDAT", data.ToArray()), .. Chunk("IEND", [])];
    }

    private static byte[] Big(int v) => [(byte)(v >> 24), (byte)(v >> 16), (byte)(v >> 8), (byte)v];
    private static int Int(byte[] body, int at) => BinaryPrimitives.ReadInt32BigEndian(body.AsSpan(at));

    private static uint Crc(IEnumerable<byte> bytes)
    {
        var crc = uint.MaxValue;
        foreach (var b in bytes)
        {
            crc ^= b;
            for (var i = 0; i < 8; i++) crc = (crc & 1) != 0 ? crc >> 1 ^ 0xEDB88320 : crc >> 1;
        }
        return ~crc;
    }

    private static byte[] Chunk(string type, byte[] body)
    {
        byte[] named = [.. Encoding.ASCII.GetBytes(type), .. body];
        return [.. Big(body.Length), .. named, .. Big((int)Crc(named))];
    }

    private static Dictionary<string, byte[]> Chunks(byte[] file)
    {
        var chunks = new Dictionary<string, byte[]>();
        for (var at = 8; at < file.Length;)
        {
            var length = Int(file, at);
            Assert.Equal((int)Crc(file[(at + 4)..(at + 8 + length)]), Int(file, at + 8 + length));
            chunks.Add(Encoding.ASCII.GetString(file, at + 4, 4), file[(at + 8)..(at + 8 + length)]);
            at += 12 + length;
        }
        return chunks;
    }

    /// <summary>The rows with their filters undone, by the letter of the specification.</summary>
    private static byte[][] Rows(Dictionary<string, byte[]> chunks, int bits)
    {
        var (width, height) = (Int(chunks["IHDR"], 0), Int(chunks["IHDR"], 4));
        var (stride, step) = ((width * bits + 7) / 8, Math.Max(1, bits / 8));
        using var z = new System.IO.Compression.ZLibStream(new MemoryStream(chunks["IDAT"]), System.IO.Compression.CompressionMode.Decompress);
        var rows = new byte[height][];
        for (var y = 0; y < height; y++)
        {
            var filter = z.ReadByte();
            rows[y] = new byte[stride];
            z.ReadExactly(rows[y]);
            for (var x = 0; x < stride; x++)
            {
                int a = x >= step ? rows[y][x - step] : 0, b = y > 0 ? rows[y - 1][x] : 0, c = x >= step && y > 0 ? rows[y - 1][x - step] : 0;
                int p = a + b - c, pa = Math.Abs(p - a), pb = Math.Abs(p - b), pc = Math.Abs(p - c);
                rows[y][x] += (byte)(filter switch { 1 => a, 2 => b, 3 => (a + b) / 2, 4 => pa <= pb && pa <= pc ? a : pb <= pc ? b : c, _ => 0 });
            }
        }
        return rows;
    }
}
