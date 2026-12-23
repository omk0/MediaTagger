using ImageMagick;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

/// <summary>Searches a small library on disk, with photos drawn for the purpose.</summary>
public class DuplicateTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mt-dups-" + Guid.NewGuid().ToString("N"));
    private readonly string _library;
    private readonly TagsService _tags = new();
    private readonly ExifCache _exif;
    private readonly LibraryIndex _index;
    private readonly FileSystemService _files;
    private readonly DuplicateStore _store;
    private readonly ThumbnailService _thumbnails;
    private readonly DuplicateFinder _finder;

    public DuplicateTests()
    {
        _library = Path.Combine(_root, "library");
        Directory.CreateDirectory(_library);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:CacheRoot"] = Path.Combine(_root, "cache"),
            ["MediaTagger:SettingsPath"] = Path.Combine(_root, "settings.json")
        }).Build();
        var locator = new CacheLocator(new TestHost(_root), config, NullLogger<CacheLocator>.Instance);
        _exif = new ExifCache(locator, NullLogger<ExifCache>.Instance);
        _index = new LibraryIndex(_tags, new ExifService(), _exif, new ScanProgress(), NullLogger<LibraryIndex>.Instance);
        _files = new FileSystemService(_index);
        _store = new DuplicateStore(locator, NullLogger<DuplicateStore>.Instance);
        _thumbnails = new ThumbnailService(NullLogger<ThumbnailService>.Instance, locator, config,
            new SettingsService(config, NullLogger<SettingsService>.Instance));
        _finder = NewFinder();
    }

    public void Dispose()
    {
        _finder.Dispose();
        _store.Dispose();
        _index.Dispose();
        _exif.Dispose();
        try { Directory.Delete(_root, recursive: true); } catch { /* a watcher may still hold a file */ }
    }

    private sealed class TestHost : IHostEnvironment
    {
        public TestHost(string root) { ContentRootPath = root; }
        public string EnvironmentName { get; set; } = "Test";
        public string ApplicationName { get; set; } = "MediaTagger";
        public string ContentRootPath { get; set; }
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    /// <summary>One that remembers nothing itself, as after a restart; the store is the same.</summary>
    private DuplicateFinder NewFinder() =>
        new(_files, _store, _thumbnails, _tags, NullLogger<DuplicateFinder>.Instance);

    private async Task<DuplicateResults> Search(DuplicateFinder? finder = null)
    {
        finder ??= _finder;
        // The watcher may not have told the index yet about files a test has just written.
        foreach (var folder in Directory.GetDirectories(_library, "*", SearchOption.AllDirectories).Append(_library))
            _files.InvalidateFolder(folder);
        finder.Start(new[] { _library });
        await finder.Finished();
        Assert.Null(finder.Status().Error);
        return finder.Results(new[] { _library });
    }

    private string PathOf(string relative)
    {
        var path = Path.Combine(_library, relative.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return path;
    }

    private string Raw(string relative, byte[] bytes)
    {
        var path = PathOf(relative);
        File.WriteAllBytes(path, bytes);
        return path;
    }

    private static byte[] Noise(int length, int seed)
    {
        var bytes = new byte[length];
        new Random(seed).NextBytes(bytes);
        return bytes;
    }

    /// <summary>A scene of coloured shapes; one seed is one scene. The caller may change something in it.</summary>
    private static MagickImage Scene(int seed, uint width = 1200, uint height = 900)
    {
        var random = new Random(seed);
        var image = new MagickImage(new MagickColor((byte)random.Next(60, 200), (byte)random.Next(60, 200), (byte)random.Next(60, 200)), width, height);
        for (var i = 0; i < 40; i++)
        {
            using var shape = new MagickImage(new MagickColor((byte)random.Next(256), (byte)random.Next(256), (byte)random.Next(256)),
                (uint)random.Next(30, 300), (uint)random.Next(30, 300));
            image.Composite(shape, random.Next(-50, (int)width), random.Next(-50, (int)height), CompositeOperator.Over);
        }
        return image;
    }

    private string Save(MagickImage image, string relative, uint quality = 92, DateTime? taken = null, string? fraction = null)
    {
        using var copy = (MagickImage)image.Clone();
        if (taken != null)
        {
            var exif = new ExifProfile();
            exif.SetValue(ExifTag.DateTimeOriginal, taken.Value.ToString("yyyy:MM:dd HH:mm:ss"));
            if (fraction != null) exif.SetValue(ExifTag.SubsecTimeOriginal, fraction);
            copy.SetProfile(exif);
        }
        copy.Quality = quality;
        var path = PathOf(relative);
        copy.Write(path);
        return path;
    }

    private static MagickImage Resized(MagickImage image, uint size)
    {
        var copy = (MagickImage)image.Clone();
        copy.Resize(size, size);
        return copy;
    }

    private static string[] Names(DuplicateGroup group) =>
        group.Files.Select(f => f.File.FileName).OrderBy(n => n, StringComparer.Ordinal).ToArray();

    // ---- The same bytes ----

    [Fact]
    public async Task The_same_bytes_are_one_group_whatever_the_name_or_folder()
    {
        var photo = Noise(5000, 1);
        Raw("2019/a.jpg", photo);
        Raw("2020/deep/b.jpg", photo);
        Raw("a (1).jpg", photo);
        var video = Noise(3_000_000, 2);
        Raw("2019/clip.mp4", video);
        Raw("backup/clip.mp4", video);
        Raw("2019/single.jpg", Noise(5001, 3));

        var exact = (await Search()).Groups.Where(g => g.Kind == DuplicateKind.Exact).ToList();

        Assert.Equal(2, exact.Count);
        // What frees the most space comes first.
        Assert.Equal(new[] { "clip.mp4", "clip.mp4" }, Names(exact[0]));
        Assert.Equal(new[] { "a (1).jpg", "a.jpg", "b.jpg" }, Names(exact[1]));
    }

    [Fact]
    public async Task The_same_size_alone_is_not_a_copy()
    {
        Raw("a.jpg", Noise(5000, 1));
        Raw("b.jpg", Noise(5000, 2));
        // Big enough to be sampled first, and different only between the samples.
        var video = Noise(3_000_000, 3);
        Raw("a.mp4", video);
        var other = (byte[])video.Clone();
        other[400_000] ^= 1;
        Raw("b.mp4", other);
        // Every empty file is like every other.
        Raw("empty1.jpg", Array.Empty<byte>());
        Raw("empty2.jpg", Array.Empty<byte>());

        Assert.Empty((await Search()).Groups);
    }

    [Fact]
    public async Task One_file_under_two_names_is_not_a_copy_of_itself()
    {
        if (!OperatingSystem.IsWindows()) return;
        var path = Raw("a.jpg", Noise(5000, 1));
        var link = PathOf("link.jpg");
        using (var made = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("cmd.exe",
                   $"/c mklink /H \"{link}\" \"{path}\"") { CreateNoWindow = true, RedirectStandardOutput = true })!)
            made.WaitForExit();
        Assert.True(File.Exists(link));

        Assert.Empty((await Search()).Groups);
        Raw("copy.jpg", File.ReadAllBytes(path));
        Assert.Equal(2, Assert.Single((await Search()).Groups).Files.Count);
    }

    // ---- The same picture ----

    [Fact]
    public async Task A_shrunk_a_recompressed_and_a_converted_copy_are_found_apart_from_exact_ones()
    {
        using var scene = Scene(1);
        var taken = new DateTime(2022, 5, 1, 12, 0, 0);
        Save(scene, "orig.jpg", 92, taken, "123");
        using (var small = Resized(scene, 640)) Save(small, "chat/small.jpg", 60);
        Save(scene, "chat/again.jpg", 50);
        Save(scene, "chat/same.png");
        using (var tiny = Resized(scene, 320)) Save(tiny, "mail/tiny.jpg", 70);
        using (var other = Scene(2)) Save(other, "other.jpg");

        var results = await Search();

        Assert.True(results.Complete);
        var group = Assert.Single(results.Groups);
        Assert.Equal(DuplicateKind.Similar, group.Kind);
        Assert.Equal(new[] { "again.jpg", "orig.jpg", "same.png", "small.jpg", "tiny.jpg" }, Names(group));
        // Of the three full-size ones, only the original has its date.
        Assert.Equal("orig.jpg", group.Files[0].File.FileName);
        Assert.Equal(DuplicateKeepReason.Metadata, group.Reason);
        Assert.Equal((1200, 900), (group.Files[0].Width, group.Files[0].Height));
    }

    [Fact]
    public async Task Exact_copies_of_a_similar_photo_are_listed_with_it()
    {
        using var scene = Scene(1);
        var original = Save(scene, "orig.jpg");
        Raw("copy.jpg", File.ReadAllBytes(original));
        using (var small = Resized(scene, 640)) Save(small, "small.jpg", 80);

        var groups = (await Search()).Groups;

        Assert.Equal(new[] { "copy.jpg", "orig.jpg" }, Names(groups.Single(g => g.Kind == DuplicateKind.Exact)));
        var similar = groups.Single(g => g.Kind == DuplicateKind.Similar);
        Assert.Equal(new[] { "copy.jpg", "orig.jpg", "small.jpg" }, Names(similar));
        Assert.Equal(2, similar.Files.Select(f => f.Content).Distinct().Count());
        Assert.Equal(DuplicateKeepReason.Resolution, similar.Reason);
    }

    [Fact]
    public async Task A_burst_is_not_copies_even_when_nothing_moved()
    {
        using var scene = Scene(1);
        var start = new DateTime(2022, 5, 1, 12, 0, 0);
        // A tripod: the pixels are the same, only the moment is not.
        Save(scene, "tripod1.jpg", 92, start);
        Save(scene, "tripod2.jpg", 90, start.AddSeconds(1));
        // Ten frames a second share the second.
        Save(scene, "fast1.jpg", 88, start.AddMinutes(1), "10");
        Save(scene, "fast2.jpg", 86, start.AddMinutes(1), "20");

        Assert.Empty((await Search()).Groups);
    }

    [Fact]
    public async Task A_small_change_in_the_scene_is_another_photo()
    {
        // No dates to go by: only the picture tells them apart.
        using var scene = Scene(1);
        Save(scene, "a.jpg", 92);
        using var moved = (MagickImage)scene.Clone();
        using (var patch = new MagickImage(MagickColors.White, 60, 60)) moved.Composite(patch, 560, 420, CompositeOperator.Over);
        using (var patch = new MagickImage(MagickColors.Black, 60, 60)) moved.Composite(patch, 620, 420, CompositeOperator.Over);
        Save(moved, "b.jpg", 92);

        // The whole frame a little to the side, as from a hand.
        using var shifted = Scene(2);
        Save(shifted, "c.jpg", 92);
        shifted.Roll(8, 5);
        Save(shifted, "d.jpg", 92);

        Assert.Empty((await Search()).Groups);
    }

    [Fact]
    public async Task Blank_and_recoloured_pictures_are_left_alone()
    {
        using (var black = new MagickImage(MagickColors.Black, 1200, 900)) { Save(black, "black1.jpg", 92); Save(black, "black2.jpg", 70); }
        using (var white = new MagickImage(MagickColors.White, 1200, 900)) { Save(white, "page1.jpg", 92); Save(white, "page2.png"); }
        using var scene = Scene(1);
        Save(scene, "colour.jpg");
        scene.Grayscale();
        Save(scene, "grey.jpg");

        Assert.Empty((await Search()).Groups);
    }

    [Fact]
    public async Task Each_copy_goes_to_its_own_shot_of_a_burst()
    {
        using var first = Scene(1);
        using var second = (MagickImage)first.Clone();
        using (var patch = new MagickImage(MagickColors.Yellow, 150, 150)) second.Composite(patch, 300, 300, CompositeOperator.Over);
        var start = new DateTime(2022, 5, 1, 12, 0, 0);
        Save(first, "first.jpg", 92, start);
        Save(second, "second.jpg", 92, start.AddSeconds(1));
        using (var small = Resized(first, 640)) Save(small, "first-small.jpg", 80);
        using (var small = Resized(second, 640)) Save(small, "second-small.jpg", 80);

        var groups = (await Search()).Groups.Select(Names).OrderBy(n => n[0], StringComparer.Ordinal).ToList();

        Assert.Equal(2, groups.Count);
        Assert.Equal(new[] { "first-small.jpg", "first.jpg" }, groups[0]);
        Assert.Equal(new[] { "second-small.jpg", "second.jpg" }, groups[1]);
    }

    // ---- Remembering ----

    [Fact]
    public async Task A_second_search_reads_no_file_again()
    {
        using var scene = Scene(1);
        var original = Save(scene, "orig.jpg");
        Raw("copy.jpg", File.ReadAllBytes(original));
        using (var small = Resized(scene, 640)) Save(small, "small.jpg", 80);
        var before = (await Search()).Groups.Select(Names).ToList();

        // Nobody can read them now, nor make the previews again.
        var locks = Directory.GetFiles(_library, "*.jpg")
            .Select(p => new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.None)).ToList();
        _thumbnails.ClearCache();
        try
        {
            using var restarted = NewFinder();
            var after = await Search(restarted);
            Assert.Equal(before, after.Groups.Select(Names).ToList());
            Assert.Equal(0, after.Unreadable);
        }
        finally { locks.ForEach(l => l.Dispose()); }
    }

    [Fact]
    public async Task A_file_that_changed_is_read_again()
    {
        var bytes = Noise(5000, 1);
        Raw("a.jpg", bytes);
        var other = Raw("b.jpg", bytes);
        Assert.Single((await Search()).Groups);

        Raw("b.jpg", Noise(5000, 2));
        File.SetLastWriteTimeUtc(other, DateTime.UtcNow.AddMinutes(1));

        Assert.Empty((await Search()).Groups);
    }

    [Fact]
    public void What_is_known_follows_a_renamed_folder_and_a_moved_file()
    {
        var facts = new DuplicateFacts { Content = new byte[] { 1, 2, 3 } };
        var trip = PathOf("Trip/a.jpg");
        var lone = PathOf("Trip2/b.jpg");
        _store.Save(trip, 10, 20, facts);
        _store.Save(lone, 10, 20, facts);

        _store.Retarget(PathOf("Trip"), PathOf("Holiday"));
        _store.RetargetAll(new[] { (lone, PathOf("2020/b.jpg")) });

        byte[]? Known(string path) => _store.Load(new[] { (path, 10L, 20L) })[0].Content;
        Assert.Equal(facts.Content, Known(PathOf("Holiday/a.jpg")));
        Assert.Equal(facts.Content, Known(PathOf("2020/b.jpg")));
        Assert.Null(Known(trip));
        Assert.Null(Known(lone));
        Assert.Null(_store.Load(new[] { (PathOf("Holiday/a.jpg"), 10L, 21L) })[0].Content);
    }

    [Fact]
    public async Task A_stopped_search_ends_and_the_next_one_finishes_the_work()
    {
        for (var i = 0; i < 12; i++)
        {
            using var scene = Scene(i);
            Save(scene, $"{i}.jpg");
        }
        _finder.Start(new[] { _library });
        _finder.Stop();
        await _finder.Finished();
        Assert.False(_finder.Status().Active);
        Assert.False(_finder.Results(new[] { _library }).Complete);

        Assert.True((await Search()).Complete);
    }

    // ---- Acting on it ----

    [Fact]
    public async Task A_deleted_copy_leaves_the_results_and_a_group_of_one_goes_with_it()
    {
        var bytes = Noise(5000, 1);
        Raw("a.jpg", bytes);
        var second = Raw("b.jpg", bytes);
        Assert.Single((await Search()).Groups);

        File.Delete(second);
        _files.InvalidateFolder(_library);

        Assert.Empty(_finder.Results(new[] { _library }).Groups);
        Assert.Null(_finder.Results(new[] { _root }).At);
    }

    [Fact]
    public async Task Deleting_is_refused_when_the_copy_that_stays_is_gone()
    {
        var bytes = Noise(5000, 1);
        var kept = Raw("a.jpg", bytes);
        var extra = Raw("b.jpg", bytes);
        await Search();
        var plan = new[] { new DuplicateCleanup { FilePath = kept, FilePaths = new() { extra } } };
        Assert.Null(_finder.FirstChanged(plan));

        // A file no search has found is not one to clean up here, nor is one both kept and deleted.
        Assert.NotNull(_finder.FirstChanged(new[] { new DuplicateCleanup { FilePath = kept, FilePaths = new() { PathOf("x.jpg") } } }));
        Assert.NotNull(_finder.FirstChanged(new[] { new DuplicateCleanup { FilePath = kept, FilePaths = new() { kept } } }));

        File.Delete(kept);
        Assert.Equal(kept, _finder.FirstChanged(plan));
    }

    [Fact]
    public async Task Tags_only_the_deleted_copies_have_move_to_the_one_that_stays()
    {
        var bytes = Noise(5000, 1);
        var kept = Raw("a.jpg", bytes);
        var extra = Raw("b.jpg", bytes);
        _tags.UpdateFileTags(kept, new FileTags { People = new() { "Анна" }, Place = "Київ", Notes = "перша" });
        _tags.UpdateFileTags(extra, new FileTags
        {
            People = new() { "анна", "Олег" }, Place = "Львів", Albums = new() { "Літо" }, Notes = "друга",
            Coordinates = new Coordinates { Lat = 50, Lng = 30 }, DateTaken = new DateTime(2020, 1, 2)
        });
        _tags.SetFavorite(new[] { extra }, true);
        await Search();
        var plan = new[] { new DuplicateCleanup { FilePath = kept, FilePaths = new() { extra } } };

        var merged = _finder.MergeTags(new[] { _library }, plan).Merged[kept];

        var stored = _tags.ReadTagsFile(_library).Files["a.jpg"];
        Assert.Equal(new[] { "Анна", "Олег" }, stored.People);
        Assert.Equal(new[] { "Літо" }, stored.Albums);
        Assert.Equal("Київ", stored.Place);
        Assert.Equal("перша\nдруга", stored.Notes);
        Assert.Equal(50, stored.Coordinates!.Lat);
        Assert.Equal(new DateTime(2020, 1, 2), stored.DateTaken);
        Assert.True(stored.Favorite);
        Assert.Equal(stored.People, merged.People);
        // The photos themselves are untouched, and a second time there is nothing to add.
        Assert.Null(_finder.FirstChanged(plan));
        _files.InvalidateFolder(_library);
        Assert.Empty(_finder.MergeTags(new[] { _library }, plan).Merged);
    }

    [Fact]
    public void The_copy_worth_keeping_is_the_bigger_then_the_tagged_then_the_original_name()
    {
        static DuplicateFile File(string name, int width, params string[] people) => new()
        {
            Width = width, Height = 100, Content = 0,
            File = new MediaFile { FileName = name, FilePath = name, Size = 10, Tags = new FileTags { People = people.ToList() } }
        };

        var bySize = new List<DuplicateFile> { File("small.jpg", 100, "Анна"), File("big.jpg", 200) };
        Assert.Equal(DuplicateKeepReason.Resolution, DuplicateRanking.Sort(bySize));
        Assert.Equal("big.jpg", bySize[0].File.FileName);

        var byTags = new List<DuplicateFile> { File("a.jpg", 100), File("b.jpg", 100, "Анна") };
        Assert.Equal(DuplicateKeepReason.Tags, DuplicateRanking.Sort(byTags));
        Assert.Equal("b.jpg", byTags[0].File.FileName);

        // A PNG made from a camera's JPG is bigger, not better. A screenshot has no capture date.
        var photo = File("camera.jpg", 100);
        var converted = File("camera.png", 100);
        photo.File.Exif = new ExifData { DateTaken = new DateTime(2020, 1, 2) };
        converted.File.Exif = photo.File.Exif;
        converted.File.Size = 100;
        var byFormat = new List<DuplicateFile> { converted, photo };
        Assert.Equal(DuplicateKeepReason.Original, DuplicateRanking.Sort(byFormat));
        Assert.Equal("camera.jpg", byFormat[0].File.FileName);
        photo.File.Exif = converted.File.Exif = null;
        Assert.Equal(DuplicateKeepReason.Size, DuplicateRanking.Sort(byFormat));
        Assert.Equal("camera.png", byFormat[0].File.FileName);

        foreach (var copy in new[] { "IMG_1 (2).jpg", "IMG_1 - Copy.jpg", "IMG_1 — копія.jpg", "Copy of IMG_1.jpg" })
        {
            var byName = new List<DuplicateFile> { File(copy, 100), File("IMG_1 original long name.jpg", 100) };
            Assert.Equal(DuplicateKeepReason.Name, DuplicateRanking.Sort(byName));
            Assert.NotEqual(copy, byName[0].File.FileName);
        }
    }
}
