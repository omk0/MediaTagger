using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting.Internal;
using Microsoft.Extensions.Logging.Abstractions;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;
using Xunit;

namespace MediaTagger.API.Tests;

public class FaceRescanTests
{
    private static readonly float[] Embedding = { 1, 0, 0, 0 };

    private static StoredFace Face(float score) => new(1, 0, 0, 0.1f, 0.1f, score, Embedding);

    private static StoredFileFaces Known(int method, long analyzed, params StoredFace[] faces) =>
        new(10, 1, 640, 480, faces, method, analyzed);

    private static MediaFile File(string type = "image") =>
        new() { FilePath = "a.jpg", FileName = "a.jpg", Type = type, Size = 10 };

    [Theory]
    [InlineData(RotateMode.Rotate90)]
    [InlineData(RotateMode.Rotate180)]
    [InlineData(RotateMode.Rotate270)]
    public void A_point_found_on_a_turned_picture_lands_where_it_was(RotateMode turn)
    {
        using var upright = new Image<Rgb24>(40, 30);
        upright[5, 7] = new Rgb24(255, 255, 255);
        using var turned = upright.Clone(x => x.Rotate(turn));

        var found = Enumerable.Range(0, turned.Width)
            .SelectMany(u => Enumerable.Range(0, turned.Height).Select(v => (u, v)))
            .Single(p => turned[p.u, p.v].R > 128);
        // Pixel centres, as the detector reports positions in continuous coordinates.
        var back = FaceAnalyzer.Unturn(new PointF(found.u + 0.5f, found.v + 0.5f), turn, upright.Width, upright.Height);

        Assert.Equal(5.5f, back.X, 3);
        Assert.Equal(7.5f, back.Y, 3);
    }

    [Fact]
    public void Deep_pass_takes_files_found_empty_and_only_once()
    {
        var file = File();
        Assert.Equal(FaceWork.Deep, FaceIndexer.WorkFor(file, Known(1, 5), FaceScanKind.Deep, VideoFaceMode.Frames, null));
        // A blurry face is no one as far as suggestions go.
        Assert.Equal(FaceWork.Deep, FaceIndexer.WorkFor(file, Known(1, 5, Face(0.65f)), FaceScanKind.Deep, VideoFaceMode.Frames, null));
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(file, Known(1, 5, Face(0.9f)), FaceScanKind.Deep, VideoFaceMode.Frames, null));
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(file, Known(FaceAnalyzer.DeepMethod, 5), FaceScanKind.Deep, VideoFaceMode.Frames, null));
        // Never looked at: the ordinary pass that follows gets it.
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(file, null, FaceScanKind.Deep, VideoFaceMode.Frames, null));
        // And a deep look is current for any video mode, so an ordinary pass leaves it be.
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(File("video"), Known(FaceAnalyzer.DeepMethod, 5),
            FaceScanKind.New, VideoFaceMode.Detailed, null));
    }

    [Fact]
    public void Full_rescan_redoes_what_came_before_it_as_closely_as_before()
    {
        var file = File();
        Assert.Equal(FaceWork.Redo, FaceIndexer.WorkFor(file, Known(1, 5, Face(0.9f)), FaceScanKind.All, VideoFaceMode.Frames, 10));
        Assert.Equal(FaceWork.Deep, FaceIndexer.WorkFor(file, Known(FaceAnalyzer.DeepMethod, 5), FaceScanKind.All, VideoFaceMode.Frames, 10));
        // Already redone since it began: a stopped rescan carries on past it.
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(file, Known(1, 15), FaceScanKind.All, VideoFaceMode.Frames, 10));
        Assert.Equal(FaceWork.Analyze, FaceIndexer.WorkFor(file, null, FaceScanKind.All, VideoFaceMode.Frames, 10));
        // Finished meanwhile: nothing but new files.
        Assert.Equal(FaceWork.None, FaceIndexer.WorkFor(file, Known(1, 5), FaceScanKind.All, VideoFaceMode.Frames, null));
    }

    [Fact]
    public void Rejections_can_be_taken_back_and_a_rescan_survives_a_restart()
    {
        var root = Path.Combine(Path.GetTempPath(), "mt-rescan-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var file = Path.Combine(root, "a.jpg");
        try
        {
            var config = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?> { ["MediaTagger:CacheRoot"] = root })
                .Build();
            var locator = new CacheLocator(new HostingEnvironment { ContentRootPath = root }, config,
                NullLogger<CacheLocator>.Instance);

            long since;
            using (var store = new FaceStore(locator, NullLogger<FaceStore>.Instance))
            {
                Assert.Null(store.RescanSince);
                var saved = store.Save(file, 10, 1, 1, 640, 480,
                    new[] { new DetectedFace(0, 0, 0.1f, 0.1f, 0.9f, Embedding) });
                var id = saved.Faces[0].Id;
                store.Reject(id, "Анна");
                store.Reject(id, "Олег");

                store.Unreject(id, "АННА");

                Assert.False(store.IsRejected(id, "Анна"));
                Assert.Equal(new[] { (id, "олег") }, store.Rejections());

                since = store.BeginRescan();
                Assert.True(saved.Analyzed > 0 && saved.Analyzed <= since);
                // Asking again keeps the one under way.
                Assert.Equal(since, store.BeginRescan());
            }

            using (var reopened = new FaceStore(locator, NullLogger<FaceStore>.Instance))
            {
                Assert.Equal(since, reopened.RescanSince);
                var faces = reopened.TryGet(file, 10, 1)!;
                Assert.True(faces.Analyzed > 0);
                Assert.False(reopened.IsRejected(faces.Faces[0].Id, "Анна"));
                Assert.True(reopened.IsRejected(faces.Faces[0].Id, "Олег"));

                reopened.EndRescan();
                Assert.Null(reopened.RescanSince);
            }

            using (var again = new FaceStore(locator, NullLogger<FaceStore>.Instance))
                Assert.Null(again.RescanSince);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            Directory.Delete(root, recursive: true);
        }
    }
}
