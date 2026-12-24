using ImageMagick;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Xunit;

namespace MediaTagger.API.Tests;

public sealed class UploadTests : IDisposable
{
    private readonly LibraryWorld _world = new();
    private readonly MediaUpload _upload;
    private readonly string _folder;

    public UploadTests()
    {
        _upload = new MediaUpload(new ExifService(), _world.Tags, _world.Files);
        _folder = Path.Combine(_world.Library, "phone");
        Directory.CreateDirectory(_folder);
    }

    public void Dispose() => _world.Dispose();

    /// <summary>A photo as a camera writes it, taken at the given moment (or without one).</summary>
    internal static byte[] Shot(string? taken, IMagickColor<byte>? color = null)
    {
        using var image = new MagickImage(color ?? MagickColors.Teal, 40, 30);
        if (taken != null)
        {
            var exif = new ExifProfile();
            exif.SetValue(ExifTag.DateTimeOriginal, taken);
            image.SetProfile(exif);
        }
        return image.ToByteArray(MagickFormat.Jpeg);
    }

    private Task<UploadResult?> Save(byte[] bytes, string name, bool byDate = false, DateTime? modified = null) =>
        _upload.SaveAsync(new MemoryStream(bytes), _folder, name, modified, byDate, CancellationToken.None);

    private string[] Names() => Directory.GetFileSystemEntries(_folder).Select(p => Path.GetFileName(p)).Order().ToArray();

    [Fact]
    public async Task The_capture_date_goes_in_front_of_the_name_only_when_asked_and_known()
    {
        var shot = Shot("2025:10:12 16:07:45");
        Assert.EndsWith("IMG_0898.jpg", (await Save(shot, "IMG_0898.jpg"))!.Path);
        var dated = await Save(shot, "IMG_0898.jpg", byDate: true);
        Assert.Equal("2025_10_12_16_07_IMG_0898.jpg", Path.GetFileName(dated!.Path));
        Assert.False(dated.Undated);
        // The gallery reads the same moment back out of that name.
        Assert.Equal(new DateTime(2025, 10, 12, 16, 7, 0), FileNameDate.Parse(dated.Path));

        var undated = await Save(Shot(null), "image.jpg", byDate: true);
        Assert.Equal("image.jpg", Path.GetFileName(undated!.Path));
        Assert.True(undated.Undated);
        var telling = await Save(Shot(null), "IMG_20191006_142317.jpg", byDate: true);
        Assert.Equal("IMG_20191006_142317.jpg", Path.GetFileName(telling!.Path));
        Assert.False(telling.Undated);
    }

    [Fact]
    public async Task Nothing_is_overwritten_and_the_same_file_is_not_added_twice()
    {
        var first = Shot(null, MagickColors.Red);
        var second = Shot(null, MagickColors.Blue);
        await Save(first, "image.jpg");
        Assert.EndsWith("image (2).jpg", (await Save(second, "image.jpg"))!.Path);

        foreach (var (bytes, at) in new[] { (first, "image.jpg"), (second, "image (2).jpg") })
        {
            var again = await Save(bytes, "image.jpg");
            Assert.True(again!.Existed);
            Assert.EndsWith(at, again.Path);
            Assert.Equal(bytes, File.ReadAllBytes(again.Path));
        }
        Assert.Equal(new[] { "image (2).jpg", "image.jpg" }, Names());

        var many = await Task.WhenAll(Enumerable.Range(1, 8).Select(i => Save(new[] { (byte)i }, "clip.mov")));
        Assert.Equal(8, many.Select(r => r!.Path).Distinct().Count());
    }

    [Fact]
    public async Task A_new_photo_does_not_take_the_tags_of_a_deleted_one()
    {
        var old = (await Save(Shot(null, MagickColors.Red), "image.jpg"))!.Path;
        _world.Tags.UpdateFileTags(old, new FileTags { People = { "Олег" } });
        File.Delete(old);
        _world.Tags.RemoveFileTags(old);
        _world.Files.InvalidateFolder(_folder);

        var fresh = (await Save(Shot(null, MagickColors.Blue), "image.jpg"))!.Path;
        Assert.EndsWith("image (2).jpg", fresh);
        Assert.Empty(Assert.Single(_world.Files.GetMediaFiles(_folder)).Tags.People);
    }

    [Fact]
    public async Task What_is_not_a_photo_or_is_cut_short_leaves_nothing_behind()
    {
        foreach (var name in new[] { "_tags.json", "run.exe", "", "noextension" }) Assert.Null(await Save(new byte[] { 1 }, name));
        Assert.Null(await Save(Array.Empty<byte>(), "empty.jpg"));
        using var cancel = new CancellationTokenSource();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            _upload.SaveAsync(new Interrupted(cancel), _folder, "a.jpg", null, false, cancel.Token));
        Assert.Empty(Names());

        // Left by an API that was closed halfway; one still arriving is young.
        var stale = Path.Combine(_folder, ".mt-upload-1.tmp");
        var arriving = Path.Combine(_folder, ".mt-upload-2.tmp");
        File.WriteAllText(stale, "x");
        File.WriteAllText(arriving, "x");
        File.SetLastWriteTimeUtc(stale, DateTime.UtcNow.AddDays(-2));
        await Save(new byte[] { 1 }, "a.jpg");
        Assert.Equal(new[] { ".mt-upload-2.tmp", "a.jpg" }, Names());
    }

    /// <summary>A sender that goes away after the first piece.</summary>
    private sealed class Interrupted : MemoryStream
    {
        private readonly CancellationTokenSource _cancel;
        private bool _started;
        public Interrupted(CancellationTokenSource cancel) => _cancel = cancel;
        public override Task CopyToAsync(Stream destination, int bufferSize, CancellationToken token)
        {
            _started = true;
            destination.Write(new byte[1000]);
            _cancel.Cancel();
            token.ThrowIfCancellationRequested();
            return Task.CompletedTask;
        }
        public override bool CanRead => !_started;
    }

    [Fact]
    public async Task The_time_on_the_device_is_kept_unless_it_makes_no_sense()
    {
        var time = new DateTime(2013, 5, 24, 18, 30, 0, DateTimeKind.Utc);
        Assert.Equal(time, File.GetLastWriteTimeUtc((await Save(new byte[] { 1 }, "a.jpg", modified: time))!.Path));
        foreach (var (name, wrong) in new[] { ("b.jpg", DateTime.UnixEpoch), ("c.jpg", DateTime.UtcNow.AddYears(5)) })
            Assert.Equal(DateTime.UtcNow, File.GetLastWriteTimeUtc((await Save(new byte[] { 1 }, name, modified: wrong))!.Path), TimeSpan.FromMinutes(5));
    }

    [Theory]
    [InlineData("../../evil.jpg", "evil.jpg")]
    [InlineData(@"C:\Users\x\photo.JPG", "photo.JPG")]
    [InlineData("a:b?.mov", "a_b_.mov")]
    [InlineData("..hidden.png", "hidden.png")]
    [InlineData(".jpg", null)]
    [InlineData("Ки\u0456\u0308в.jpg", "Київ.jpg")]
    [InlineData("notes.txt", null)]
    [InlineData(null, null)]
    public void A_name_from_a_device_stays_inside_the_folder(string? sent, string? kept) =>
        Assert.Equal(kept, MediaUpload.SafeName(sent));
}
