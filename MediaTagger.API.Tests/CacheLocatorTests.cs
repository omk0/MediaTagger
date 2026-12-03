using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting.Internal;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class CacheLocatorTests
{
    private static CacheLocator Locator(string contentRoot, string? cacheRoot = null)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["MediaTagger:CacheRoot"] = cacheRoot })
            .Build();
        return new CacheLocator(new HostingEnvironment { ContentRootPath = contentRoot }, config,
            NullLogger<CacheLocator>.Instance);
    }

    private static string TempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "mt-cache-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }

    [Fact]
    public void Everything_beside_the_solution_moves_into_its_cache_folder()
    {
        var solution = TempDir();
        try
        {
            var content = Directory.CreateDirectory(Path.Combine(solution, "MediaTagger.API")).FullName;
            Directory.CreateDirectory(Path.Combine(solution, ".thumbnails"));
            File.WriteAllText(Path.Combine(solution, ".thumbnails", "a.jpg"), "a");
            File.WriteAllText(Path.Combine(solution, "access-key.txt"), "KEY");
            File.WriteAllText(Path.Combine(solution, "api-cert.pfx"), "CERT");
            Directory.CreateDirectory(Path.Combine(solution, ".cache"));
            File.WriteAllText(Path.Combine(solution, ".cache", "faces.db"), "db");

            var locator = Locator(content);
            var cache = Path.Combine(solution, ".cache");

            var thumbnails = locator.GetDirectory("thumbnails", ".thumbnails");
            Assert.Equal(Path.Combine(cache, "thumbnails"), thumbnails);
            Assert.Equal("a", File.ReadAllText(Path.Combine(thumbnails, "a.jpg")));
            Assert.False(Directory.Exists(Path.Combine(solution, ".thumbnails")));

            Assert.Equal("KEY", File.ReadAllText(Path.Combine(cache, "access-key.txt")));
            Assert.Equal("CERT", File.ReadAllText(Path.Combine(cache, "api-cert.pfx")));
            Assert.False(File.Exists(Path.Combine(solution, "access-key.txt")));
            // NetworkAccess asks the same way and lands in the same place.
            Assert.Equal(cache, CacheLocator.ResolveRoot(content, null));

            Assert.Equal(Path.Combine(cache, "faces.db"), locator.GetFilePath("faces.db"));
            Assert.Equal("db", File.ReadAllText(Path.Combine(cache, "faces.db")));
        }
        finally { Directory.Delete(solution, recursive: true); }
    }

    [Fact]
    public void A_chosen_cache_folder_holds_everything_directly()
    {
        var root = TempDir();
        try
        {
            Directory.CreateDirectory(Path.Combine(root, ".cache"));
            File.WriteAllText(Path.Combine(root, ".cache", "faces.db"), "db");
            File.WriteAllText(Path.Combine(root, ".cache", "faces.db-wal"), "wal");
            Directory.CreateDirectory(Path.Combine(root, ".thumbnails"));
            File.WriteAllText(Path.Combine(root, ".thumbnails", "b.jpg"), "b");

            var locator = Locator(root, cacheRoot: root);

            Assert.Equal(Path.Combine(root, "faces.db"), locator.GetFilePath("faces.db"));
            Assert.Equal("wal", File.ReadAllText(Path.Combine(root, "faces.db-wal")));
            Assert.False(Directory.Exists(Path.Combine(root, ".cache")));
            Assert.Equal("b", File.ReadAllText(Path.Combine(locator.GetDirectory("thumbnails", ".thumbnails"), "b.jpg")));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void A_database_still_open_elsewhere_is_used_where_it_is()
    {
        // Windows will not move a file another handle holds open; elsewhere the move just works.
        if (!OperatingSystem.IsWindows()) return;
        var root = TempDir();
        try
        {
            Directory.CreateDirectory(Path.Combine(root, ".cache"));
            var former = Path.Combine(root, ".cache", "faces.db");
            File.WriteAllText(former, "db");
            var locator = Locator(root, cacheRoot: root);

            using (new FileStream(former, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                Assert.Equal(former, locator.GetFilePath("faces.db"));

            Assert.False(File.Exists(Path.Combine(root, "faces.db")));
            // Once the older copy lets go, the next start moves it.
            Assert.Equal(Path.Combine(root, "faces.db"), locator.GetFilePath("faces.db"));
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
