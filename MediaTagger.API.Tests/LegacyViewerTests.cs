using System.IO.Compression;
using System.Net;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using ImageMagick;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public sealed class LegacyViewerTests : IAsyncLifetime
{
    private const string Key = "ABCD-EFGH-JKLM-NPQR";
    private readonly LibraryWorld _world = new();
    private WebApplication _app = null!;
    private HttpClient _http = null!;

    public async Task InitializeAsync()
    {
        var port = FreePort();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_world.Library, "..", "settings.json")
        }).Build();
        var settings = new SettingsService(config, NullLogger<SettingsService>.Instance);
        settings.Save(new AppSettings { LibraryFolders = { _world.Library } });
        var thumbnails = new ThumbnailService(NullLogger<ThumbnailService>.Instance, _world.Locator, config, settings);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");
        builder.Services.AddSingleton(new LegacyViewer(_world.Files, new LibraryScope(settings), thumbnails,
            new PictureSizeReader(_world.Exif, new ExifService(), thumbnails), NullLogger<LegacyViewer>.Instance));
        _app = builder.Build();
        LegacyViewer.Use(_app, port, Key, new byte[] { 1, 2, 3 });
        _app.MapGet("/api/settings", () => "the API");
        await _app.StartAsync();
        _http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        await Choose(("look", "6"));
    }

    public async Task DisposeAsync()
    {
        _http.Dispose();
        await _app.DisposeAsync();
        _world.Dispose();
    }

    private static int FreePort()
    {
        using var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private Task<HttpResponseMessage> Choose(params (string Name, string Value)[] settings) =>
        _http.PostAsync("/settings", new FormUrlEncodedContent(settings.Select(s => KeyValuePair.Create(s.Name, s.Value))));

    private Task<HttpResponseMessage> SignIn(string key) =>
        _http.PostAsync("/login", new FormUrlEncodedContent(new Dictionary<string, string> { ["key"] = key }));

    private string Photo(string folder, string name, uint width, uint height)
    {
        var path = Path.Combine(_world.Library, folder, name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using var image = new MagickImage(MagickColors.Teal, width, height);
        image.Write(path, MagickFormat.Jpeg);
        return path;
    }

    private static List<string> Links(string html, string start) =>
        Regex.Matches(html, "(?:href|src|data-img)=\"(" + Regex.Escape(start) + "[^\"]*)\"")
            .Select(m => WebUtility.HtmlDecode(m.Groups[1].Value)).ToList();

    [Fact]
    public async Task Nothing_but_the_sign_in_page_is_shown_without_the_key()
    {
        var photo = Uri.EscapeDataString(Photo("a", "one.jpg", 40, 30));
        foreach (var url in new[] { "/", "/list", "/save", "/save?zip=1", $"/view?f={photo}", $"/img?f={photo}", $"/file?f={photo}", $"/video?f={photo}&s=00" })
        {
            var refused = await _http.GetAsync(url);
            Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
            Assert.DoesNotContain("one.jpg", await refused.Content.ReadAsStringAsync());
        }

        Assert.Equal(HttpStatusCode.Unauthorized, (await SignIn("ABCD-EFGH-JKLM-NPQS")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.PostAsync("/login", new StringContent("x"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/list")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Pick(("f", Path.Combine(_world.Library, "a", "one.jpg")), ("zip", "1"))).StatusCode);

        var entered = await SignIn("abcdefghjklmnpqr");
        Assert.Equal(HttpStatusCode.Redirect, entered.StatusCode);
        var cookie = Assert.Single(entered.Headers.GetValues("Set-Cookie"));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("abcdefgh", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/list")).StatusCode);
    }

    [Fact]
    public async Task The_port_only_shows_and_the_api_is_not_on_it()
    {
        await SignIn(Key);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/settings")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await _http.DeleteAsync("/api/media/file?filePath=x")).StatusCode);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await _http.PostAsync("/list", null)).StatusCode);
    }

    [Fact]
    public async Task Only_media_inside_the_library_is_served()
    {
        await SignIn(Key);
        Photo("a", "one.jpg", 40, 30);
        var secret = Path.Combine(_world.Library, "a", "_tags.json");
        File.WriteAllText(secret, "{\"files\":{}}");
        var outside = Path.Combine(_world.Library, "..", "outside.mp4");
        File.WriteAllBytes(outside, new byte[] { 1 });

        foreach (var path in new[] { secret, outside, Path.GetFullPath(outside) })
            foreach (var route in new[] { "img", "video", "view", "file" })
                Assert.Equal(HttpStatusCode.NotFound,
                    (await _http.GetAsync($"/{route}?f={Uri.EscapeDataString(path)}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Pick(("f", secret), ("f", outside), ("zip", "1"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync("/save?zip=1&p=" + Uri.EscapeDataString(Path.GetDirectoryName(_world.Library)!))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync("/list?p=" + Uri.EscapeDataString(Path.GetDirectoryName(_world.Library)!))).StatusCode);
    }

    [Fact]
    public async Task Tiles_keep_the_proportions_and_lead_to_the_photo_and_its_neighbours()
    {
        await SignIn(Key);
        Photo("a", "IMG_20200101_100000.jpg", 400, 300);
        Photo("a", "IMG_20200102_100000.jpg", 300, 400);
        Photo("a", "IMG_20200103_100000.jpg", 2000, 200);

        var list = await _http.GetStringAsync("/list?p=" + Uri.EscapeDataString(Path.Combine(_world.Library, "a")));
        Assert.Contains("width:133.33%;height:100%;left:-16.67%", list);
        await Choose(("tiles", "whole"));
        list = await _http.GetStringAsync("/list?p=" + Uri.EscapeDataString(Path.Combine(_world.Library, "a")));
        Assert.Contains("width=\"128\" height=\"96\"", list);
        Assert.Contains("width=\"72\" height=\"96\"", list);
        Assert.Contains("width=\"288\" height=\"29\"", list);
        Assert.Contains("2 січня 2020", list);

        var views = Links(list, "/view?");
        Assert.Equal(3, views.Count);
        Assert.Contains("20200103", views[0]);
        var middle = await _http.GetStringAsync(views[1]);
        Assert.Contains("2 з 3", middle);
        var neighbours = Links(middle, "/view?");
        Assert.Contains(neighbours, l => l.Contains("20200103"));
        Assert.Contains(neighbours, l => l.Contains("20200101"));
        Assert.Contains(Links(middle, "/list"), l => l.Contains('#'));

        foreach (var url in Links(list, "/img").Concat(Links(middle, "/img")))
        {
            var picture = await _http.GetAsync(url);
            Assert.Equal("image/jpeg", picture.Content.Headers.ContentType?.MediaType);
            Assert.NotEmpty(await picture.Content.ReadAsByteArrayAsync());
        }
    }

    [Fact]
    public async Task Long_listings_come_in_pages_and_names_are_escaped()
    {
        await SignIn(Key);
        _world.Folder("many", Enumerable.Range(0, LegacyViewer.PageSize + 5)
            .Select(i => ($"p{i:000}.jpg", new FileTags { Place = "<b>Київ</b> & \"Львів\"", Favorite = i == 3 })));

        var first = await _http.GetStringAsync("/list");
        Assert.Equal(LegacyViewer.PageSize, Links(first, "/view?").Count);
        var next = Links(first, "/list").First(l => l.EndsWith("page=2"));
        Assert.Equal(5, Links(await _http.GetStringAsync(next), "/view?").Count);

        var favorite = Assert.Single(Links(await _http.GetStringAsync("/list?fav=1"), "/view?"));
        Assert.Contains("p003.jpg", favorite);
        var view = await _http.GetStringAsync(favorite);
        Assert.Contains("&lt;b&gt;Київ&lt;/b&gt; &amp;", view);
        Assert.DoesNotContain("<b>Київ", view);
        Assert.Contains("&lt;i&gt;", await _http.GetStringAsync("/list?q=%3Ci%3E"));
        Assert.Equal(LegacyViewer.PageSize, Links(await _http.GetStringAsync("/list?q=" + Uri.EscapeDataString("львів")), "/view?").Count);
    }

    private Task<HttpResponseMessage> Pick(params (string Name, string Value)[] fields) =>
        _http.PostAsync("/save", new FormUrlEncodedContent(fields.Select(f => KeyValuePair.Create(f.Name, f.Value))));

    private static async Task<ZipArchive> Archive(HttpResponseMessage answer)
    {
        Assert.Equal("application/zip", answer.Content.Headers.ContentType?.MediaType);
        return new ZipArchive(new MemoryStream(await answer.Content.ReadAsByteArrayAsync()));
    }

    [Fact]
    public async Task Picked_files_come_as_one_archive_of_the_originals()
    {
        await SignIn(Key);
        var first = Photo("a", "фото.jpg", 40, 30);
        var second = Photo("b", "фото.jpg", 30, 40);
        Photo("b", "other.jpg", 30, 40);

        var page = await (await Pick(("f", first), ("f", second), ("back", "/list?page=2"))).Content.ReadAsStringAsync();
        Assert.Equal(2, Links(page, "/img?").Count);
        Assert.Equal(2, Links(page, "/file?").Count);
        Assert.Contains("/list?page=2", Links(page, "/list"));
        Assert.DoesNotContain("evil", await (await Pick(("f", first), ("back", "//evil.example"))).Content.ReadAsStringAsync());

        using var zip = await Archive(await Pick(("f", first), ("f", second), ("zip", "1")));
        Assert.Equal(new[] { "фото.jpg", "фото (2).jpg" }, zip.Entries.Select(e => e.FullName));
        using var copy = new MemoryStream();
        using (var entry = zip.Entries[1].Open()) entry.CopyTo(copy);
        Assert.Equal(File.ReadAllBytes(second), copy.ToArray());
        Assert.Equal(File.ReadAllBytes(first), await _http.GetByteArrayAsync("/file?f=" + Uri.EscapeDataString(first)));
    }

    [Fact]
    public async Task A_whole_listing_is_saved_in_batches()
    {
        await SignIn(Key);
        _world.Folder("many", Enumerable.Range(0, 505).Select(i => ($"p{i:000}.jpg", new FileTags { Favorite = i < 12 })));

        var page = await _http.GetStringAsync("/save?fav=1");
        Assert.Equal(LegacyViewer.SaveBatch, Links(page, "/img?").Count);
        Assert.Equal(2, Links(await _http.GetStringAsync(Assert.Single(Links(page, "/save"), l => l.Contains("from="))), "/img?").Count);
        using (var favorites = await Archive(await _http.GetAsync(Assert.Single(Links(page, "/save"), l => l.Contains("zip=")))))
            Assert.Equal(12, favorites.Entries.Count);

        var parts = Links(await _http.GetStringAsync("/save"), "/save").Where(l => l.Contains("zip=")).ToList();
        Assert.Equal(2, parts.Count);
        var names = new List<string>();
        foreach (var part in parts)
            using (var zip = await Archive(await _http.GetAsync(part))) names.AddRange(zip.Entries.Select(e => e.Name));
        Assert.Equal(505, names.Distinct().Count());
    }

    [Fact]
    public async Task A_video_plays_in_ranges_from_its_signed_address_without_the_cookie()
    {
        await SignIn(Key);
        _world.Folder("v", new[] { ("clip.mov", new FileTags()), ("other.mov", new FileTags()), ("old.avi", new FileTags()) });
        var dir = Path.Combine(_world.Library, "v");
        File.WriteAllBytes(Path.Combine(dir, "clip.mov"), Enumerable.Range(0, 100).Select(i => (byte)i).ToArray());

        string View(string name) => $"/view?p={Uri.EscapeDataString(dir)}&f={Uri.EscapeDataString(Path.Combine(dir, name))}";
        var source = Assert.Single(Links(await _http.GetStringAsync(View("clip.mov")), "/video"));
        Assert.DoesNotContain("<video", await _http.GetStringAsync(View("old.avi")));

        using var player = new HttpClient { BaseAddress = _http.BaseAddress };
        var request = new HttpRequestMessage(HttpMethod.Get, source);
        request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(10, 19);
        var part = await player.SendAsync(request);
        Assert.Equal(HttpStatusCode.PartialContent, part.StatusCode);
        Assert.Equal("video/quicktime", part.Content.Headers.ContentType?.MediaType);
        Assert.Equal(Enumerable.Range(10, 10).Select(i => (byte)i), await part.Content.ReadAsByteArrayAsync());
        // The signature is for that one file.
        Assert.Equal(HttpStatusCode.Unauthorized, (await player.GetAsync(source.Replace("clip", "other"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await player.GetAsync(source.Replace("/video", "/img"))).StatusCode);
    }

    [Fact]
    public async Task The_script_and_styles_use_nothing_newer_than_ios_6()
    {
        var script = Regex.Replace(await _http.GetStringAsync("/viewer.js"), @"//[^\n]*", "");
        Assert.DoesNotMatch(@"=>|`|\b(let|const|class|async|await|of|fetch|Promise)\b(?!=)|classList|closest|\?\.|\?\?", script);
        foreach (var file in new[] { "base", "ios6", "ios7" })
        {
            var css = Regex.Replace(await _http.GetStringAsync($"/{file}.css"), @"/\*.*?\*/", "", RegexOptions.Singleline);
            Assert.Equal(css.Count(ch => ch == '{'), css.Count(ch => ch == '}'));
            Assert.Equal(Regex.Matches(css, @"-webkit-linear-gradient\(").Count, Regex.Matches(css, @"[^-]linear-gradient\(").Count);
            Assert.DoesNotMatch(@"flex|grid|calc\(|var\(|\d(vh|vw)\b|object-fit|aspect-ratio|\bgap\b", css);
        }
    }

    [Fact]
    public async Task The_first_visit_asks_for_a_look_and_the_device_remembers_it()
    {
        using var fresh = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = _http.BaseAddress };
        var asked = await fresh.GetAsync("/");
        Assert.Equal(HttpStatusCode.Unauthorized, asked.StatusCode);
        var question = await asked.Content.ReadAsStringAsync();
        Assert.Contains("name=\"look\" value=\"6\"", question);
        Assert.Contains("name=\"look\" value=\"7\"", question);
        Assert.DoesNotContain("name=\"key\"", question);
        // Until it is answered the page goes by the device.
        Assert.Contains("/ios7.css", question);
        var old = new HttpRequestMessage(HttpMethod.Get, "/");
        old.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (iPad; CPU OS 6_1_3 like Mac OS X) AppleWebKit/536.26");
        Assert.Contains("/ios6.css", await (await fresh.SendAsync(old)).Content.ReadAsStringAsync());

        var saved = await fresh.PostAsync("/settings", new FormUrlEncodedContent(new Dictionary<string, string> { ["look"] = "7", ["next"] = "/" }));
        Assert.Equal("/", saved.Headers.Location?.ToString());
        Assert.Contains("max-age", Assert.Single(saved.Headers.GetValues("Set-Cookie")));
        var signIn = await (await fresh.GetAsync("/")).Content.ReadAsStringAsync();
        Assert.Contains("name=\"key\"", signIn);
        Assert.Contains("class=\"ios7", signIn);
    }

    [Fact]
    public async Task Look_and_theme_change_later_and_only_to_what_there_is()
    {
        await SignIn(Key);
        Assert.Contains("class=\"ios6 tabbed", await _http.GetStringAsync("/settings"));
        Assert.Equal("/settings", (await Choose(("look", "7"), ("theme", "dark"))).Headers.Location?.ToString());
        Assert.Contains("class=\"ios7 dark tabbed", await _http.GetStringAsync("/list"));
        Assert.False((await Choose(("look", "8\"><script>"), ("next", "//evil.example"))).Headers.Contains("Set-Cookie"));
        Assert.Equal("/settings", (await Choose(("next", "//evil.example"))).Headers.Location?.ToString());
        Assert.Contains("class=\"ios7 dark tabbed", await _http.GetStringAsync("/"));
    }

    [Fact]
    public async Task The_split_view_lists_the_folders_at_the_same_level()
    {
        await SignIn(Key);
        Photo("a", "one.jpg", 40, 30);
        Photo("b", "two.jpg", 40, 30);
        string Url(string folder) => "/list?p=" + Uri.EscapeDataString(folder);
        var inside = await _http.GetStringAsync(Url(Path.Combine(_world.Library, "a")));
        var pane = inside[inside.IndexOf("id=\"master\"", StringComparison.Ordinal)..inside.IndexOf("id=\"detail\"", StringComparison.Ordinal)];
        Assert.Contains(Url(Path.Combine(_world.Library, "b")), Links(pane, "/list?"));
        Assert.Single(Regex.Matches(pane, "class=\"iconed current\""));
        // Up from a library folder there is only the list of them, never the disk above.
        Assert.DoesNotContain(Url(Path.GetDirectoryName(_world.Library)!), Links(await _http.GetStringAsync(Url(_world.Library)), "/list?"));
        Assert.DoesNotContain("id=\"master\"", await _http.GetStringAsync(Url(Path.Combine(_world.Library, "a")) + "&page=1&part=1"));
    }

    [Fact]
    public void The_viewer_gets_its_own_port_and_a_certificate_naming_the_address()
    {
        var dir = Directory.CreateTempSubdirectory("mediatagger-legacy-").FullName;
        var local = NetworkAccess.Prepare(dir, "http://localhost:5001", dir, null, legacyPort: 5002);
        Assert.Equal("http://localhost:5002", local.LegacyUrl);
        Assert.Null(local.LegacyCertificate);
        Assert.Null(NetworkAccess.Prepare(dir, "http://localhost:5001", dir, null).LegacyUrl);
        Assert.Throws<InvalidOperationException>(() => NetworkAccess.Prepare(dir, "http://localhost:5001", dir, null, legacyPort: 5001));

        var lan = NetworkAccess.Prepare(dir, "http://192.168.7.7:5001", dir, Key, legacyPort: 5002);
        Assert.Equal("https://192.168.7.7:5002", lan.LegacyUrl);
        Assert.True(lan.LegacyCertificate!.HasPrivateKey);
        Assert.True(lan.LegacyCertificate.MatchesHostname("192.168.7.7"));
        Assert.NotEqual(lan.Certificate!.Thumbprint, lan.LegacyCertificate.Thumbprint);

        using var same = NetworkAccess.EnsureLegacyCertificate(dir, new[] { "192.168.7.7" });
        Assert.Equal(lan.LegacyCertificate.Thumbprint, same.Thumbprint);
        using var moved = NetworkAccess.EnsureLegacyCertificate(dir, new[] { "192.168.7.8" });
        Assert.NotEqual(same.Thumbprint, moved.Thumbprint);
        Assert.True(moved.MatchesHostname("192.168.7.8"));
    }
}
