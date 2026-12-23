using System.Buffers.Binary;
using System.Text;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Data.Sqlite;
using Xunit;

namespace MediaTagger.API.Tests;

public class VideoLocationTests
{
    private const string LocationKey = "com.apple.quicktime.location.ISO6709";

    private static byte[] Join(params byte[][] parts) => parts.SelectMany(p => p).ToArray();
    private static byte[] Text(string text) => Encoding.Latin1.GetBytes(text);
    private static byte[] Int(int value)
    {
        var bytes = new byte[4];
        BinaryPrimitives.WriteInt32BigEndian(bytes, value);
        return bytes;
    }
    private static byte[] Box(string type, params byte[][] content)
    {
        var body = Join(content);
        return Join(Int(body.Length + 8), Text(type), body);
    }
    private static byte[] LongBox(string type, byte[] body) => Join(Int(1), Text(type), Int(0), Int(body.Length + 16), body);

    // As Android writes it: the text's length, its language, the text.
    private static byte[] Android(string location) =>
        Box("udta", Box("\u00a9xyz", new byte[] { 0, (byte)location.Length, 0x15, 0xC7 }, Text(location)));

    private static byte[] Apple(string location, bool versioned = false)
    {
        byte[] Key(string name) => Box("mdta", Text(name));
        byte[] Item(int number, string value) => Join(Int(value.Length + 24), Int(number), Box("data", Int(1), Int(0), Text(value)));
        return Box("meta", versioned ? Int(0) : Array.Empty<byte>(), Box("hdlr", new byte[24]),
            Box("keys", Int(0), Int(3), Key("com.apple.quicktime.make"), Key(LocationKey), Key("com.apple.quicktime.model")),
            Box("ilst", Item(1, "Apple"), Item(2, location), Item(3, "+11.0+022.0/")));
    }

    private static byte[] Loci(double lat, double lng, params byte[] name) =>
        Box("udta", Box("loci", Int(0), new byte[] { 0x15, 0xC7 }, name, new byte[] { 0 },
            Int((int)Math.Round(lng * 65536)), Int((int)Math.Round(lat * 65536)), Int(0), Text("earth\0\0")));

    private static byte[] Movie(params byte[][] inMoov) =>
        Join(Box("ftyp", Text("isom")), LongBox("mdat", new byte[100]), Box("moov", Join(Box("mvhd", new byte[100]), Join(inMoov))));

    private static (double, double)? Read(byte[] file) =>
        VideoLocation.Read(new MemoryStream(file)) is { } at ? (Math.Round(at.Lat, 3), Math.Round(at.Lng, 3)) : null;

    [Fact]
    public void Each_way_phones_write_a_location_is_read()
    {
        Assert.Equal((50.45, 30.523), Read(Movie(Android("+50.4501+030.5234/"))));
        Assert.Equal((50.45, 30.523), Read(Movie(Apple("+50.4501+030.5234+179.000/"))));
        Assert.Equal((50.45, 30.523), Read(Movie(Box("udta", Apple("+50.4501+030.5234/", versioned: true)))));
        Assert.Equal((50.45, 30.523), Read(Movie(Loci(50.4501, 30.5234, 0))));
        Assert.Equal((-33.86, -70.5), Read(Movie(Loci(-33.86, -70.5, Text("Дім?\0")))));
        Assert.Equal((-33.86, -70.5), Read(Movie(Loci(-33.86, -70.5, 0xFE, 0xFF, 0x04, 0x14, 0, 0))));
    }

    [Theory]
    [InlineData("-33.8600+151.2100/", -33.86, 151.21)]
    [InlineData("+50+030/", 50, 30)]
    [InlineData("+00.0000+030.0000/", 0, 30)]
    public void A_location_is_read_as_signed_degrees(string text, double lat, double lng)
    {
        var at = VideoLocation.ParseIso6709(text);
        Assert.Equal((lat, lng), (at!.Lat, at.Lng));
    }

    [Theory]
    [InlineData("+00.0000+000.0000/")] // no fix
    [InlineData("+95.0000+030.0000/")]
    [InlineData("+50.0000+190.0000/")]
    [InlineData("+5027.006+03031.404/")] // degrees with minutes
    [InlineData("+50.4501")]
    [InlineData("50.4501, 30.5234")]
    [InlineData("")]
    public void What_is_not_a_location_is_none(string text) => Assert.Null(VideoLocation.ParseIso6709(text));

    [Fact]
    public void A_video_without_a_location_or_cut_short_anywhere_has_none_and_does_not_throw()
    {
        Assert.Null(Read(Movie()));
        Assert.Null(Read(Array.Empty<byte>()));
        foreach (var whole in new[] { Movie(Android("+50.4501+030.5234/")), Movie(Apple("+50.4501+030.5234/")), Movie(Loci(50, 30, 0)) })
            for (var length = 0; length < whole.Length; length++)
                Read(whole[..length]);
        // Sizes that point nowhere.
        for (var seed = 0; seed < 2000; seed++)
        {
            var random = new Random(seed);
            var broken = Movie(Apple("+50.4501+030.5234/"), Loci(50, 30, 0), Android("+50.4501+030.5234/"));
            for (var i = 0; i < 4; i++) broken[random.Next(broken.Length)] = (byte)random.Next(256);
            Read(broken);
        }
    }

    [Fact]
    public void Videos_cached_before_their_location_was_read_are_read_again_once()
    {
        using var world = new LibraryWorld();
        var dir = world.Folder("a", new[] { ("clip.mp4", new FileTags()), ("photo.jpg", new FileTags()) });
        var clip = new FileInfo(Path.Combine(dir, "clip.mp4"));
        var photo = new FileInfo(Path.Combine(dir, "photo.jpg"));
        foreach (var file in new[] { clip, photo })
            world.Exif.GetOrRead(file.FullName, file, _ => new ExifData { Camera = "old" });
        SetVersion(world, 0);

        string? Camera(ExifCache cache, FileInfo file) =>
            cache.GetOrRead(file.FullName, file, _ => new ExifData { Camera = "new" })?.Camera;

        using (var upgraded = world.OpenExifAgain())
        {
            Assert.Equal("new", Camera(upgraded, clip));
            Assert.Equal("old", Camera(upgraded, photo));
        }
        using var later = world.OpenExifAgain();
        Assert.Equal("new", later.GetOrRead(clip.FullName, clip, _ => throw new InvalidOperationException("cache miss"))?.Camera);
    }

    private static void SetVersion(LibraryWorld world, int version)
    {
        var path = Directory.GetFiles(world.CacheRoot, "exif.db", SearchOption.AllDirectories).Single();
        using var connection = new SqliteConnection($"Data Source={path};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"PRAGMA user_version = {version}";
        command.ExecuteNonQuery();
    }
}
