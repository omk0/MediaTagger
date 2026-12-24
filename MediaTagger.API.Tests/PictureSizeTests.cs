using System.Buffers.Binary;
using System.Text;
using ImageMagick;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class PictureSizeTests : IDisposable
{
    private readonly LibraryWorld _world = new();
    private readonly ExifService _exif = new();

    public void Dispose() => _world.Dispose();

    private ThumbnailService Thumbnails()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_world.Library, "..", "settings.json")
        }).Build();
        return new ThumbnailService(NullLogger<ThumbnailService>.Instance, _world.Locator, config,
            new SettingsService(config, NullLogger<SettingsService>.Instance));
    }

    private string Photo(string name, uint width, uint height, int orientation = 1)
    {
        var path = Path.Combine(_world.Library, name);
        using var image = new MagickImage(MagickColors.SteelBlue, width, height);
        if (orientation != 1)
        {
            var profile = new ExifProfile();
            profile.SetValue(ExifTag.Orientation, (ushort)orientation);
            image.SetProfile(profile);
            image.Orientation = (Orientation)orientation;
        }
        image.Write(path);
        return path;
    }

    [Theory]
    [InlineData(1, 60, 40)]
    [InlineData(2, 60, 40)]
    [InlineData(3, 60, 40)]
    [InlineData(4, 60, 40)]
    [InlineData(5, 40, 60)]
    [InlineData(6, 40, 60)]
    [InlineData(7, 40, 60)]
    [InlineData(8, 40, 60)]
    public void A_photo_is_measured_the_way_its_exif_orientation_turns_it(int orientation, int width, int height)
    {
        Assert.Equal(new PictureSize(width, height), _exif.ReadSize(Photo("turned.jpg", 60, 40, orientation)));
        Assert.Equal(new PictureSize(width, height), _exif.ReadExif(Photo("turned.jpg", 60, 40, orientation))?.Size);
    }

    // A small face looked at up close is cut from the viewer's rendition (2560); the small
    // pictures of it stay with the lighter one (1280), and a big face with the grid's (480).
    [Theory]
    [InlineData(0.05f, 512, 192)]
    [InlineData(0.05f, 208, 96)]
    [InlineData(0.05f, 96, 96)]
    [InlineData(0.4f, 512, 512)]
    [InlineData(0.4f, 208, 208)]
    public async Task A_close_up_of_a_small_face_has_more_detail(float face, int asked, int got)
    {
        var path = Photo("group.jpg", 4000, 4000);
        var crop = await Thumbnails().GetFaceCropAsync(path, 0.3f, 0.3f, face, face, asked);
        using var image = new MagickImage(crop!);
        Assert.Equal((got, got), ((int)image.Width, (int)image.Height));
    }

    // The tile is laid out from the size and filled with the preview, so the two have to agree.
    [Theory]
    [InlineData("a.jpg", 1)]
    [InlineData("a.jpg", 6)]
    [InlineData("a.png", 1)]
    [InlineData("a.png", 6)]
    [InlineData("a.webp", 1)]
    [InlineData("a.webp", 8)]
    [InlineData("a.tiff", 1)]
    [InlineData("a.tiff", 6)]
    [InlineData("a.gif", 1)]
    [InlineData("a.bmp", 1)]
    public async Task The_size_read_has_the_proportions_of_the_cached_preview(string name, int orientation)
    {
        var path = Photo(name, 900, 300, orientation);
        var size = _exif.ReadSize(path);
        var preview = await Thumbnails().GetThumbnailPath(path, 480);

        Assert.NotNull(size);
        Assert.NotNull(preview);
        var shown = new MagickImageInfo(preview!);
        Assert.Equal(480u, Math.Max(shown.Width, shown.Height));
        Assert.Equal((double)shown.Width / shown.Height, (double)size!.Width / size.Height, 2);
        Assert.Equal(orientation >= 5, size.Height > size.Width);
    }

    [Theory]
    [InlineData(0, 1920, 1080)]
    [InlineData(90, 1080, 1920)]
    [InlineData(180, 1920, 1080)]
    [InlineData(270, 1080, 1920)]
    public void A_video_is_measured_with_the_rotation_of_its_track(int degrees, int width, int height)
    {
        var path = Path.Combine(_world.Library, "clip.mp4");
        // The sound track comes first on purpose: its header has no size and must be passed over.
        File.WriteAllBytes(path, Join(
            Box("ftyp", Ascii("isom"), U32(0), Ascii("isom")),
            Box("moov", MovieHeader(), Box("trak", TrackHeader(0, 0, 0)), Box("trak", TrackHeader(degrees, 1920, 1080)))));

        Assert.Equal(new PictureSize(width, height), _exif.ReadSize(path));
    }

    [Theory]
    [InlineData(0, 4032, 3024)]
    [InlineData(1, 3024, 4032)]
    [InlineData(2, 4032, 3024)]
    [InlineData(3, 3024, 4032)]
    public void A_heic_is_measured_with_the_rotation_of_its_container(int quarterTurns, int width, int height)
    {
        var path = Path.Combine(_world.Library, "phone.heic");
        File.WriteAllBytes(path, Join(
            Box("ftyp", Ascii("heic"), U32(0), Ascii("mif1"), Ascii("heic")),
            Box("meta", U32(0),
                Box("hdlr", U32(0), U32(0), Ascii("pict"), new byte[12], new byte[1]),
                Box("pitm", U32(0), U16(1)),
                Box("iinf", U32(0), U16(1), Box("infe", U32(0x02000000), U16(1), U16(0), Ascii("hvc1"), new byte[1])),
                Box("iprp",
                    Box("ipco",
                        Box("ispe", U32(0), U32(4032), U32(3024)),
                        Box("irot", new[] { (byte)quarterTurns })),
                    Box("ipma", U32(0), U32(1), U16(1), new byte[] { 2, 1, 2 }))),
            // The reader stops before the last box, which in a real file is the picture itself.
            Box("mdat", new byte[16])));

        Assert.Equal(new PictureSize(width, height), _exif.ReadSize(path));
    }

    [Theory]
    [InlineData("""{"streams":[{"width":640,"height":360}]}""", 640, 360)]
    [InlineData("""{"streams":[{"width":640,"height":360,"side_data_list":[{"rotation":-90}]}]}""", 360, 640)]
    [InlineData("""{"streams":[{"width":640,"height":360,"side_data_list":[{},{"rotation":180}]}]}""", 640, 360)]
    [InlineData("""{"streams":[{"width":640,"height":360,"tags":{"rotate":"270"}}]}""", 360, 640)]
    public void Ffprobe_answers_are_turned_too(string json, int width, int height) =>
        Assert.Equal(new PictureSize(width, height), ThumbnailService.ParseProbe(json));

    [Theory]
    [InlineData("")]
    [InlineData("{}")]
    [InlineData("""{"streams":[]}""")]
    [InlineData("""{"streams":[{"width":0,"height":0}]}""")]
    public void Ffprobe_with_nothing_to_say_gives_no_size(string json) => Assert.Null(ThumbnailService.ParseProbe(json));

    [Fact]
    public void A_listing_carries_the_size_and_a_file_without_one_leaves_it_out()
    {
        Photo("wide.jpg", 80, 20);
        File.WriteAllBytes(Path.Combine(_world.Library, "broken.jpg"), new byte[] { 1 });

        var files = _world.Index.Query(_world.Library, false).ToDictionary(f => f.FileName);
        Assert.Equal((80, 20), (files["wide.jpg"].Width, files["wide.jpg"].Height));
        Assert.Null(files["broken.jpg"].Width);

        var json = System.Text.Json.JsonSerializer.Serialize(files["broken.jpg"]);
        Assert.DoesNotContain("Width", json);
        Assert.DoesNotContain("Picture", json);
        Assert.Contains("\"Width\":80", System.Text.Json.JsonSerializer.Serialize(files["wide.jpg"]));
    }

    [Fact]
    public async Task A_cache_from_before_sizes_is_not_read_again_until_sizes_are_asked_for()
    {
        var path = Photo("old.jpg", 60, 40, 6);
        var info = new FileInfo(path);
        _world.Exif.GetOrRead(path, info, _ => new ExifData { Camera = "Old", DateTaken = new DateTime(2019, 6, 1) });
        _world.Exif.Dispose();
        DropSizeColumns();

        using var cache = new ExifCache(_world.Locator, NullLogger<ExifCache>.Instance);
        var index = new LibraryIndex(_world.Tags, _exif, cache, new ScanProgress(), NullLogger<LibraryIndex>.Instance);
        try
        {
            // Listing answers from the cache: the made-up camera is not in the file, so it was not opened.
            var before = Assert.Single(index.Query(_world.Library, false));
            Assert.Equal("Old", before.Exif?.Camera);
            Assert.Null(before.Width);

            var reader = new PictureSizeReader(cache, _exif, Thumbnails());
            var missing = Path.Combine(_world.Library, "gone.jpg");
            var answer = Assert.Single(await reader.ReadAsync(new[] { path, missing }));
            Assert.Equal((40, 60), (answer.Width, answer.Height));

            // The listing already handed out knows it now, and so does the next one.
            Assert.Equal((40, 60), (before.Width, before.Height));
            Assert.Equal(40, Assert.Single(index.Query(_world.Library, false)).Width);
        }
        finally { index.Dispose(); }

        cache.Dispose();
        using var reopened = new ExifCache(_world.Locator, NullLogger<ExifCache>.Instance);
        Assert.Equal(new PictureSize(40, 60), reopened.SizeOf(path, info));
        Assert.Equal("Old", reopened.GetOrRead(path, info, _ => throw new InvalidOperationException("read again"))?.Camera);
    }

    [Fact]
    public void A_size_follows_a_rename_and_is_not_kept_for_a_changed_file()
    {
        var path = Photo("a.jpg", 60, 40);
        var info = new FileInfo(path);
        _world.Exif.GetOrRead(path, info, _exif.ReadExif);
        var moved = Path.Combine(_world.Library, "b.jpg");
        File.Move(path, moved);
        _world.Exif.Retarget(path, moved);
        Assert.Equal(new PictureSize(60, 40), _world.Exif.SizeOf(moved, new FileInfo(moved)));

        var stale = new FileInfo(moved);
        _ = stale.Length;
        File.Delete(moved);
        Photo("b.jpg", 200, 50);
        var fresh = new FileInfo(moved);
        Assert.Null(_world.Exif.SizeOf(moved, fresh));
        // An answer measured on the old version must not land on the new one.
        _world.Exif.GetOrRead(moved, fresh, _exif.ReadExif);
        _world.Exif.RememberSizes(new[] { (moved, stale, new PictureSize(1, 1)) });
        Assert.Equal(new PictureSize(200, 50), _world.Exif.SizeOf(moved, fresh));
    }

    /// <summary>Puts the database back to how versions before picture sizes made it.</summary>
    private void DropSizeColumns()
    {
        using var db = new SqliteConnection($"Data Source={_world.Locator.GetFilePath("exif.db")};Pooling=False");
        db.Open();
        using var command = db.CreateCommand();
        command.CommandText = "ALTER TABLE exif DROP COLUMN width; ALTER TABLE exif DROP COLUMN height;";
        command.ExecuteNonQuery();
    }

    private static byte[] Join(params byte[][] parts) => parts.SelectMany(p => p).ToArray();
    private static byte[] Ascii(string text) => Encoding.ASCII.GetBytes(text);
    private static byte[] U16(int value) { var b = new byte[2]; BinaryPrimitives.WriteUInt16BigEndian(b, (ushort)value); return b; }
    private static byte[] U32(long value) { var b = new byte[4]; BinaryPrimitives.WriteUInt32BigEndian(b, unchecked((uint)value)); return b; }
    private static byte[] Box(string type, params byte[][] body)
    {
        var content = Join(body);
        return Join(U32(content.Length + 8), Ascii(type), content);
    }

    private static byte[] Matrix(int degrees)
    {
        var (cos, sin) = degrees switch { 90 => (0, 1), 180 => (-1, 0), 270 => (0, -1), _ => (1, 0) };
        return Join(U32(cos * 65536L), U32(sin * 65536L), U32(0), U32(-sin * 65536L), U32(cos * 65536L), U32(0),
            U32(0), U32(0), U32(0x40000000));
    }

    private static byte[] MovieHeader() => Box("mvhd",
        U32(0), U32(0), U32(0), U32(1000), U32(1000), U32(0x00010000), U16(0x0100), new byte[10], Matrix(0), new byte[24], U32(3));

    private static byte[] TrackHeader(int degrees, int width, int height) => Box("tkhd",
        U32(7), U32(0), U32(0), U32(1), U32(0), U32(1000), new byte[8], U16(0), U16(0), U16(0), U16(0),
        Matrix(degrees), U32(width * 65536L), U32(height * 65536L));
}
