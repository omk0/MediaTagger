using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class SettingsTests
{
    private static SettingsService Open(string path) => new(
        new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["MediaTagger:SettingsPath"] = path })
            .Build(),
        NullLogger<SettingsService>.Instance);

    [Fact]
    public void Video_mode_is_saved_by_name_and_reported_when_it_changes()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            // A file from before the setting existed: whole-clip analysis is the default.
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [] }""");
            var settings = Open(path);
            Assert.Equal(VideoFaceMode.Frames, settings.VideoFaces);

            (VideoFaceMode Before, VideoFaceMode After)? change = null;
            settings.Changed += (before, after) => change = (before.VideoFaces, after.VideoFaces);
            var updated = settings.Get();
            settings.Save(new AppSettings
            {
                DefaultFolder = updated.DefaultFolder,
                RecentFolders = updated.RecentFolders,
                VideoFaces = VideoFaceMode.Detailed
            });

            Assert.Equal((VideoFaceMode.Frames, VideoFaceMode.Detailed), change);
            Assert.Contains("\"videoFaces\": \"Detailed\"", File.ReadAllText(path));
            Assert.Equal(VideoFaceMode.Detailed, Open(path).VideoFaces);
            Assert.Equal("E:\\Photos", Open(path).Get().DefaultFolder);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Double_click_fullscreen_is_on_until_turned_off()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [] }""");
            var settings = Open(path);
            Assert.True(settings.Get().DoubleClickFullscreen);

            var updated = settings.Get();
            updated.DoubleClickFullscreen = false;
            settings.Save(updated);

            Assert.Contains("\"doubleClickFullscreen\": false", File.ReadAllText(path));
            Assert.False(Open(path).Get().DoubleClickFullscreen);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Copy_photo_shortcut_is_on_until_turned_off()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [] }""");
            var settings = Open(path);
            Assert.True(settings.Get().CopyPhotoOnCtrlC);

            var updated = settings.Get();
            updated.CopyPhotoOnCtrlC = false;
            settings.Save(updated);

            Assert.Contains("\"copyPhotoOnCtrlC\": false", File.ReadAllText(path));
            Assert.False(Open(path).Get().CopyPhotoOnCtrlC);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Folders_are_sorted_apart_from_the_gallery_until_turned_off()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [] }""");
            var settings = Open(path);
            Assert.True(settings.Get().SeparateSorting);

            var updated = settings.Get();
            updated.SeparateSorting = false;
            settings.Save(updated);

            Assert.Contains("\"separateSorting\": false", File.ReadAllText(path));
            Assert.False(Open(path).Get().SeparateSorting);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Starting_at_the_newest_photos_is_off_until_turned_on()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [] }""");
            var settings = Open(path);
            Assert.False(settings.Get().OpenAtNewest);

            var updated = settings.Get();
            updated.OpenAtNewest = true;
            settings.Save(updated);

            Assert.Contains("\"openAtNewest\": true", File.ReadAllText(path));
            Assert.True(Open(path).Get().OpenAtNewest);
        }
        finally { File.Delete(path); }
    }

    [Fact]
    public void Only_its_own_route_changes_the_hidden_albums()
    {
        var path = Path.Combine(Path.GetTempPath(), "mt-settings-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            // A file from before the setting existed hides nothing.
            File.WriteAllText(path, """{ "defaultFolder": "E:\\Photos", "recentFolders": [], "faceThreads": 3 }""");
            var settings = Open(path);
            Assert.Empty(settings.Get().HiddenAlbums);

            settings.HideAlbum(" Чеки ", true);
            Assert.Equal(new[] { "чеки", "Скани" }, settings.HideAlbum("чеки", true).Concat(settings.HideAlbum("Скани", true).Skip(1)));
            Assert.Equal(3, settings.Get().FaceThreads);

            // A window that read the settings earlier saves them without the albums.
            settings.SaveFromClient(new AppSettings { DefaultFolder = "E:\\Photos", FaceThreads = 5 });
            settings.RetargetPaths("E:\\Photos", "E:\\Pictures");
            var reopened = Open(path).Get();
            Assert.Equal(new[] { "чеки", "Скани" }, reopened.HiddenAlbums);
            Assert.Equal((5, "E:\\Pictures"), (reopened.FaceThreads, reopened.DefaultFolder));

            Assert.Equal(new[] { "Скани" }, settings.HideAlbum("ЧЕКИ", false));
        }
        finally { File.Delete(path); }
    }
}

public class FacePlanTests
{
    [Fact]
    public void Automatic_leaves_most_of_the_machine_free()
    {
        var plan = FaceAnalyzer.PlanFor(0, false, 16);
        Assert.Equal(4, plan.Threads);
        Assert.Equal(4, plan.Workers);
        Assert.Equal(1, plan.Copies);
        Assert.Equal(2, FaceAnalyzer.PlanFor(0, false, 4).Threads);
    }

    [Fact]
    public void Chosen_threads_go_to_files_with_a_model_copy_per_four()
    {
        var plan = FaceAnalyzer.PlanFor(16, true, 16);
        Assert.Equal((16, 16, 4, 2, true), (plan.Threads, plan.Workers, plan.Copies, plan.ModelThreads, plan.Gpu));

        var single = FaceAnalyzer.PlanFor(1, false, 16);
        Assert.Equal((1, 1, 1), (single.Workers, single.Copies, single.ModelThreads));

        // More than the machine has is capped at what it has.
        Assert.Equal(8, FaceAnalyzer.PlanFor(64, false, 8).Threads);
    }
}
