using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Xunit;

namespace MediaTagger.API.Tests;

public class TagsSafetyTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "mt-tags-" + Guid.NewGuid().ToString("N"));
    private readonly TagsService _tags = new();

    public TagsSafetyTests() => Directory.CreateDirectory(_dir);

    public void Dispose()
    {
        try { Directory.Delete(_dir, recursive: true); } catch { /* best effort */ }
    }

    private string TagsPath => Path.Combine(_dir, "_tags.json");

    private string Photo(string name = "a.jpg")
    {
        var path = Path.Combine(_dir, name);
        File.WriteAllBytes(path, new byte[] { 1 });
        return path;
    }

    [Fact]
    public void A_corrupt_tags_file_refuses_the_edit_and_stays_as_it_was()
    {
        const string broken = "{ \"files\": { \"a.jpg\": { \"people\": [\"Анна\"";
        File.WriteAllText(TagsPath, broken);

        Assert.Throws<TagsFileUnreadableException>(() => _tags.UpdateFileTags(Photo(), new FileTags()));
        Assert.Throws<TagsFileUnreadableException>(() =>
            _tags.AddTagsToFiles(new[] { Photo("b.jpg") }, new BulkTagsRequest { People = new() { "Олег" } }));
        Assert.Throws<TagsFileUnreadableException>(() => _tags.RemoveFileTags(Photo("c.jpg")));
        Assert.Throws<TagsFileUnreadableException>(() => _tags.SetFavorite(new[] { Photo("d.jpg") }, true));

        Assert.Equal(broken, File.ReadAllText(TagsPath));
    }

    [Fact]
    public void An_empty_tags_file_is_treated_as_unreadable_not_as_no_tags()
    {
        File.WriteAllText(TagsPath, "");
        Assert.Throws<TagsFileUnreadableException>(() => _tags.UpdateFileTags(Photo(), new FileTags()));
    }

    [Fact]
    public void A_missing_tags_file_is_simply_created()
    {
        _tags.UpdateFileTags(Photo(), new FileTags { People = new() { "Анна" } });
        Assert.Equal(new[] { "Анна" }, _tags.ReadTagsFile(_dir).Files["a.jpg"].People);
    }

    [Fact]
    public void A_write_leaves_no_temp_file_and_keeps_the_previous_version_as_a_backup()
    {
        var photo = Photo();
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Ann" } });
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Oleg" } });

        Assert.Empty(Directory.GetFiles(_dir, "*.tmp"));
        var backup = Path.Combine(_dir, "_tags.json.bak");
        Assert.True(File.Exists(backup));
        Assert.Contains("Ann", File.ReadAllText(backup));
        Assert.Contains("Oleg", File.ReadAllText(TagsPath));
    }

    [Fact]
    public void Simultaneous_bulk_adds_keep_every_entry()
    {
        var photos = Enumerable.Range(0, 20).Select(i => Photo($"p{i}.jpg")).ToList();

        Parallel.ForEach(photos, p =>
            _tags.AddTagsToFiles(new[] { p }, new BulkTagsRequest { Albums = new() { "Літо" } }));

        var file = _tags.ReadTagsFile(_dir);
        Assert.Equal(20, file.Files.Count);
        Assert.All(file.Files.Values, t => Assert.Equal(new[] { "Літо" }, t.Albums));
    }

    [Fact]
    public void A_failed_destination_read_leaves_the_source_entries_in_place()
    {
        var source = Path.Combine(_dir, "from");
        var dest = Path.Combine(_dir, "to");
        Directory.CreateDirectory(source);
        Directory.CreateDirectory(dest);
        File.WriteAllText(Path.Combine(source, "_tags.json"),
            """{ "files": { "a.jpg": { "people": ["Анна"], "groups": [], "albums": [], "place": "", "notes": "" } } }""");
        File.WriteAllText(Path.Combine(dest, "_tags.json"), "{ nope");

        Assert.Throws<TagsFileUnreadableException>(() =>
            _tags.MoveFileEntries(new[] { (Path.Combine(source, "a.jpg"), Path.Combine(dest, "a.jpg")) }));

        Assert.Equal(new[] { "Анна" }, _tags.ReadTagsFile(source).Files["a.jpg"].People);
    }

    [Fact]
    public void Moved_entries_arrive_in_the_destination_and_leave_the_source()
    {
        var source = Path.Combine(_dir, "from");
        var dest = Path.Combine(_dir, "to");
        Directory.CreateDirectory(source);
        Directory.CreateDirectory(dest);
        File.WriteAllText(Path.Combine(source, "_tags.json"),
            """{ "files": { "a.jpg": { "people": ["Анна"], "groups": [], "albums": [], "place": "", "notes": "" } } }""");

        _tags.MoveFileEntries(new[] { (Path.Combine(source, "a.jpg"), Path.Combine(dest, "b.jpg")) });

        Assert.Equal(new[] { "Анна" }, _tags.ReadTagsFile(dest).Files["b.jpg"].People);
        Assert.Empty(_tags.ReadTagsFile(source).Files);
    }

    [Fact]
    public void A_deleted_files_tags_are_kept_aside_and_come_back_with_the_file()
    {
        var photo = Photo();
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Анна" }, Notes = "літо" });

        _tags.RemoveFileTags(photo);
        var afterDelete = _tags.ReadTagsFile(_dir);
        Assert.Empty(afterDelete.Files);
        Assert.NotNull(afterDelete.Removed);

        _tags.RestoreRemoved(_dir, new[] { "a.jpg" });

        var restored = _tags.ReadTagsFile(_dir);
        Assert.Equal(new[] { "Анна" }, restored.Files["a.jpg"].People);
        Assert.Equal("літо", restored.Files["a.jpg"].Notes);
        Assert.Null(restored.Removed);
    }

    [Fact]
    public void Tags_kept_for_a_deleted_file_are_dropped_after_ninety_days()
    {
        var photo = Photo();
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Анна" } });
        _tags.RemoveFileTags(photo);

        var file = _tags.ReadTagsFile(_dir);
        file.Removed!["a.jpg"].At = DateTime.UtcNow.AddDays(-91);
        _tags.WriteTagsFile(_dir, file);

        Assert.Null(_tags.ReadTagsFile(_dir).Removed);
    }

    [Fact]
    public void Renaming_people_skips_an_unreadable_folder_and_still_does_the_rest()
    {
        var good = Path.Combine(_dir, "good");
        var bad = Path.Combine(_dir, "bad");
        Directory.CreateDirectory(good);
        Directory.CreateDirectory(bad);
        File.WriteAllText(Path.Combine(good, "_tags.json"),
            """{ "files": { "a.jpg": { "people": ["Ann"], "groups": [], "albums": [], "place": "", "notes": "" } } }""");
        File.WriteAllText(Path.Combine(bad, "_tags.json"), "{ broken");

        var changed = _tags.RenamePeople(new[] { _dir }, new[] { "Ann" }, "Анна", out var skipped);

        Assert.Equal(1, changed);
        Assert.Equal(1, skipped);
        Assert.Equal("{ broken", File.ReadAllText(Path.Combine(bad, "_tags.json")));
        Assert.Equal(new[] { "Анна" }, _tags.ReadTagsFile(good).Files["a.jpg"].People);
    }

    [Fact]
    public void A_favorite_mark_changes_nothing_else_and_is_left_out_of_the_file_when_off()
    {
        var photo = Photo();
        _tags.UpdateFileTags(photo, new FileTags
        {
            People = new() { "Анна" }, Notes = "море", DateTaken = new DateTime(2021, 7, 1, 10, 0, 0)
        });

        var marked = _tags.SetFavorite(new[] { photo }, true);

        Assert.Equal(1, marked.Updated);
        Assert.Empty(marked.RuleGroups);
        var tags = _tags.GetFileTags(photo);
        Assert.True(tags.Favorite);
        Assert.Equal(new[] { "Анна" }, tags.People);
        Assert.Equal("море", tags.Notes);
        Assert.Equal(new DateTime(2021, 7, 1, 10, 0, 0), tags.DateTaken);
        Assert.Contains("\"favorite\": true", File.ReadAllText(TagsPath));

        _tags.SetFavorite(new[] { photo }, false);

        Assert.False(_tags.GetFileTags(photo).Favorite);
        Assert.Equal(new[] { "Анна" }, _tags.GetFileTags(photo).People);
        Assert.DoesNotContain("favorite", File.ReadAllText(TagsPath));
    }

    [Fact]
    public void Dates_are_set_file_by_file_and_change_nothing_else()
    {
        var a = Photo("a.jpg");
        var b = Photo("b.jpg");
        _tags.UpdateFileTags(a, new FileTags { People = new() { "Анна" }, Notes = "море", DateTaken = new DateTime(2021, 7, 1) });
        _tags.SetFavorite(new[] { a }, true);

        var result = _tags.SetDates(new FileDate[]
        {
            new() { FilePath = a, Date = new DateTime(2019, 5, 1, 10, 0, 7) },
            new() { FilePath = b, Date = new DateTime(2019, 5, 1, 10, 3, 0) }
        });

        Assert.Equal(2, result.Updated);
        var tags = _tags.GetFileTags(a);
        Assert.Equal(new DateTime(2019, 5, 1, 10, 0, 7), tags.DateTaken);
        Assert.Equal(new[] { "Анна" }, tags.People);
        Assert.Equal("море", tags.Notes);
        Assert.True(tags.Favorite);
        Assert.Equal(new DateTime(2019, 5, 1, 10, 3, 0), _tags.GetFileTags(b).DateTaken);
    }

    [Fact]
    public void Taking_a_date_off_leaves_the_other_tags_and_records_nothing_for_an_untagged_file()
    {
        var a = Photo("a.jpg");
        var b = Photo("b.jpg");
        _tags.SetDates(new FileDate[] { new() { FilePath = b } });
        Assert.False(File.Exists(TagsPath));

        _tags.UpdateFileTags(a, new FileTags { Notes = "море", DateTaken = new DateTime(2021, 7, 1) });
        _tags.SetDates(new FileDate[] { new() { FilePath = a }, new() { FilePath = b } });

        var file = _tags.ReadTagsFile(_dir);
        Assert.Null(file.Files["a.jpg"].DateTaken);
        Assert.Equal("море", file.Files["a.jpg"].Notes);
        Assert.False(file.Files.ContainsKey("b.jpg"));
    }

    [Fact]
    public void A_whole_tags_write_keeps_the_favorite_mark_whatever_it_says()
    {
        var photo = Photo();
        _tags.SetFavorite(new[] { photo }, true);

        // A panel opened before the heart was clicked, or a client from before favorites.
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Олег" }, Favorite = false });
        Assert.True(_tags.GetFileTags(photo).Favorite);
        Assert.Equal(new[] { "Олег" }, _tags.GetFileTags(photo).People);

        // Nor can such a write put the mark on.
        var other = Photo("b.jpg");
        _tags.UpdateFileTags(other, new FileTags { Favorite = true });
        Assert.False(_tags.GetFileTags(other).Favorite);
    }

    [Fact]
    public void Taking_the_mark_off_a_file_with_no_tags_writes_nothing()
    {
        var photo = Photo();

        var result = _tags.SetFavorite(new[] { photo }, false);

        Assert.Equal(1, result.Updated);
        Assert.False(File.Exists(TagsPath));
    }

    [Fact]
    public void A_favorite_mark_is_set_on_a_whole_selection_and_leaves_the_rest_alone()
    {
        var a = Photo("a.jpg");
        var b = Photo("b.jpg");
        var c = Photo("c.jpg");
        _tags.AddTagsToFiles(new[] { a, b, c }, new BulkTagsRequest { Albums = new() { "Літо" } });

        _tags.SetFavorite(new[] { a, b }, true);

        var file = _tags.ReadTagsFile(_dir);
        Assert.True(file.Files["a.jpg"].Favorite);
        Assert.True(file.Files["b.jpg"].Favorite);
        Assert.False(file.Files["c.jpg"].Favorite);
        Assert.All(file.Files.Values, t => Assert.Equal(new[] { "Літо" }, t.Albums));

        // Already as asked: the file is not written again.
        var written = File.GetLastWriteTimeUtc(TagsPath);
        File.SetLastWriteTimeUtc(TagsPath, written.AddMinutes(-5));
        _tags.SetFavorite(new[] { a, b }, true);
        Assert.Equal(written.AddMinutes(-5), File.GetLastWriteTimeUtc(TagsPath));
    }

    [Fact]
    public void A_deleted_favorite_comes_back_as_a_favorite()
    {
        var photo = Photo();
        _tags.SetFavorite(new[] { photo }, true);
        _tags.RemoveFileTags(photo);

        // Saved again before the listing restored it: the kept mark is not lost.
        _tags.UpdateFileTags(photo, new FileTags { People = new() { "Анна" } });

        Assert.True(_tags.GetFileTags(photo).Favorite);
    }

    [Fact]
    public void System_folders_are_not_part_of_a_library()
    {
        Assert.True(LibraryIndex.IsSkippedFolder("@eaDir"));
        Assert.True(LibraryIndex.IsSkippedFolder("#recycle"));
        Assert.True(LibraryIndex.IsSkippedFolder(".thumbnails"));
        Assert.True(LibraryIndex.IsSkippedFolder("$RECYCLE.BIN"));
        Assert.False(LibraryIndex.IsSkippedFolder("2019"));
        Assert.False(LibraryIndex.IsSkippedFolder("Відпустка"));
    }

    [Fact]
    public void AtomicFile_replaces_content_without_leaving_stray_files()
    {
        var path = Path.Combine(_dir, "x.json");
        AtomicFile.WriteAllText(path, "one");
        AtomicFile.WriteAllText(path, "two");
        Assert.Equal("two", File.ReadAllText(path));
        Assert.Equal(new[] { path }, Directory.GetFiles(_dir, "x.json*"));
    }
}

public class BackupScheduleTests
{
    private static readonly DateTime Now = new(2026, 11, 19, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void Switched_off_means_no_automatic_copy_ever()
    {
        Assert.False(TagBackupService.IsDue(null, 0, Now));
        Assert.False(TagBackupService.IsDue(Now.AddDays(-400), 0, Now));
    }

    [Fact]
    public void A_copy_is_owed_once_the_last_one_is_old_enough_or_there_is_none()
    {
        Assert.True(TagBackupService.IsDue(null, 7, Now));
        Assert.False(TagBackupService.IsDue(Now.AddDays(-6), 7, Now));
        Assert.True(TagBackupService.IsDue(Now.AddDays(-7), 7, Now));
        Assert.False(TagBackupService.IsDue(Now.AddHours(-23), 1, Now));
        Assert.True(TagBackupService.IsDue(Now.AddDays(-1), 1, Now));
    }
}
