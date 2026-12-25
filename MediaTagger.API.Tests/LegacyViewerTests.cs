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
    private FaceStore _faces = null!;
    private SettingsService _settings = null!;
    private OldDeviceVideo _video = null!;
    private readonly List<string> _deleted = new();

    /// <summary>Keeps test files out of the real recycle bin.</summary>
    private sealed class TestTrash : MediaTrash
    {
        private readonly List<string> _deleted;
        public TestTrash(TagsService tags, FileSystemService files, List<string> deleted) : base(tags, files) => _deleted = deleted;
        protected override void Send(string filePath) { File.Delete(filePath); _deleted.Add(filePath); }
    }

    public async Task InitializeAsync()
    {
        var port = FreePort();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_world.Library, "..", "settings.json")
        }).Build();
        var settings = _settings = new SettingsService(config, NullLogger<SettingsService>.Instance);
        settings.Save(new AppSettings { LibraryFolders = { _world.Library } });
        var thumbnails = new ThumbnailService(NullLogger<ThumbnailService>.Instance, _world.Locator, config, settings);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");
        _faces = new FaceStore(_world.Locator, NullLogger<FaceStore>.Instance);
        _video = new OldDeviceVideo(thumbnails, _world.Locator, NullLogger<OldDeviceVideo>.Instance);
        var indexer = new FaceIndexer(_world.Files, _faces, new FaceAnalyzer(thumbnails, settings, NullLogger<FaceAnalyzer>.Instance),
            settings, NullLogger<FaceIndexer>.Instance);
        builder.Services.AddSingleton(new LegacyViewer(_world.Files, new LibraryScope(settings), settings, thumbnails,
            new PictureSizeReader(_world.Exif, new ExifService(), thumbnails), _world.Tags,
            new FaceRecognitionService(_world.Files, _faces, indexer, _world.Tags), _faces,
            new PlaceSuggestionService(_world.Files, _world.Tags),
            new MediaRename(_world.Tags, _faces, _world.Exif, new ExifService(), settings, _world.Files),
            new TestTrash(_world.Tags, _world.Files, _deleted), _video,
            new MediaUpload(new ExifService(), _world.Tags, _world.Files), NullLogger<LegacyViewer>.Instance));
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
        _video.Dispose();
        _faces.Dispose();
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
    public async Task Photos_of_a_hidden_album_are_left_out_of_folders_but_not_of_the_album_or_a_search()
    {
        await SignIn(Key);
        var receipt = Photo("a", "receipt.jpg", 40, 30);
        Photo("a", "beach.jpg", 40, 30);
        _world.Tags.UpdateFileTags(receipt, new FileTags { Albums = { "Чеки", "Літо" } });
        _settings.HideAlbum("чеки", true);

        var folder = "/list?p=" + Uri.EscapeDataString(Path.Combine(_world.Library, "a"));
        foreach (var url in new[] { "/list", folder })
        {
            var html = await _http.GetStringAsync(url);
            Assert.Contains("beach.jpg", html);
            Assert.DoesNotContain("receipt.jpg", html);
            Assert.Contains("1 фото, 0 відео, приховано: 1", html);
        }
        foreach (var url in new[] { "/list?by=album&name=" + Uri.EscapeDataString("Чеки"), "/list?q=receipt" })
            Assert.Contains("receipt.jpg", await _http.GetStringAsync(url));

        _settings.HideAlbum("Чеки", false);
        Assert.Contains("receipt.jpg", await _http.GetStringAsync(folder));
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

    /// <summary>Asks as a device whose screen has that many pixels on its longer side.</summary>
    private async Task<HttpResponseMessage> On(int screen, string url, string? encoding = null)
    {
        // The handler adds the cookies it keeps to the ones given here.
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Add("Cookie", $"mediatagger_screen={screen}");
        if (encoding != null) request.Headers.Add("Accept-Encoding", encoding);
        return await _http.SendAsync(request);
    }

    [Theory]
    [InlineData(960, 960, true)]
    [InlineData(1024, 1136, true)]
    [InlineData(1136, 1136, true)]
    [InlineData(1334, 1600, false)]
    [InlineData(0, 1600, false)]
    public async Task Pictures_come_in_the_size_of_the_screen(int screen, int expected, bool small)
    {
        await SignIn(Key);
        Photo("a", "IMG_20200101_100000.jpg", 2000, 1500);
        Photo("a", "IMG_20200102_100000.jpg", 2000, 1500);
        async Task<(uint Width, uint Height)> SizeOf(string url)
        {
            using var picture = new MagickImage(await _http.GetByteArrayAsync(url));
            return (picture.Width, picture.Height);
        }
        var list = await (await On(screen, "/list")).Content.ReadAsStringAsync();
        var tile = Links(list, "/img?")[0];
        Assert.Equal(small ? (160u, 160u) : (240u, 180u), await SizeOf(tile));
        Assert.Equal(small, !list.Contains("width:133.33%"));

        var view = await (await On(screen, Links(list, "/view?")[0])).Content.ReadAsStringAsync();
        var pictures = Links(view, "/img?");
        // The photo and the one behind the arrow, which is fetched ahead and has to be the same file.
        Assert.Equal(2, pictures.Count);
        foreach (var url in pictures) Assert.Equal((uint)expected, (await SizeOf(url)).Width);
        // What is saved by hand and zoomed into stays large.
        Assert.Equal(small, view.Contains("data-full=\"") && view.Contains("size=1600"));
        Assert.Equal(small, view.Contains("value=\"save\""));
    }

    [Fact]
    public async Task The_middle_of_the_picture_is_what_a_square_tile_shows()
    {
        await SignIn(Key);
        var path = Path.Combine(_world.Library, "wide.png");
        using (var image = new MagickImage(MagickColors.Red, 900, 300))
        {
            using var middle = new MagickImage(MagickColors.Blue, 300, 300);
            image.Composite(middle, 300, 0, CompositeOperator.Over);
            image.Write(path);
        }
        using var tile = new MagickImage(await _http.GetByteArrayAsync($"/img?size=160&f={Uri.EscapeDataString(path)}"));
        Assert.Equal((160u, 160u), (tile.Width, tile.Height));
        foreach (var x in new[] { 8, 80, 152 })
        {
            var color = tile.GetPixels().GetPixel(x, 80).ToColor()!.ToByteArray();
            Assert.True(color[2] > 200 && color[0] < 60, $"at {x}: {string.Join(",", color)}");
        }
    }

    [Fact]
    public async Task A_copy_to_save_leads_back_to_the_photo_and_nowhere_else()
    {
        await SignIn(Key);
        var photo = Photo("a", "one.jpg", 40, 30);
        var page = await (await Post("/picked", ("f", photo), ("do", "save"), ("back", "/view?f=x"))).Content.ReadAsStringAsync();
        Assert.Contains("href=\"/view?f=x\"", page);
        Assert.Contains("size=1600", page);
        Assert.DoesNotContain("evil", await (await Post("/picked", ("f", photo), ("do", "save"), ("back", "//evil.example"))).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Pages_are_compressed_unless_they_hold_a_video_address()
    {
        await SignIn(Key);
        Photo("a", "one.jpg", 40, 30);
        var plain = await _http.GetStringAsync("/list?q=one");
        var zipped = await On(0, "/list?q=one", "gzip, deflate");
        Assert.Equal("gzip", Assert.Single(zipped.Content.Headers.ContentEncoding));
        using var unzipped = new StreamReader(new GZipStream(await zipped.Content.ReadAsStreamAsync(), CompressionMode.Decompress));
        static string Untokened(string html) => Regex.Replace(html, "name=\"token\" value=\"[^\"]+", "");
        Assert.Equal(Untokened(plain), Untokened(await unzipped.ReadToEndAsync()));
        Assert.Equal("gzip", Assert.Single((await On(0, "/viewer.js", "gzip")).Content.Headers.ContentEncoding));
        Assert.Empty((await On(0, "/list?q=one")).Content.Headers.ContentEncoding);

        _world.Folder("v", new[] { ("clip.mov", new FileTags()) });
        var video = await On(0, "/view?f=" + Uri.EscapeDataString(Path.Combine(_world.Library, "v", "clip.mov")), "gzip");
        Assert.Empty(video.Content.Headers.ContentEncoding);
        Assert.Contains("&amp;s=", await video.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Every_page_has_a_token_of_its_own_and_only_a_signed_one_is_taken()
    {
        await SignIn(Key);
        var photo = Photo("a", "one.jpg", 40, 30);
        async Task<string> Fresh() => Regex.Match(await _http.GetStringAsync("/list"), "name=\"token\" value=\"([^\"]+)").Groups[1].Value;
        var one = await Fresh();
        var two = await Fresh();
        Assert.NotEqual(one, two);
        foreach (var bad in new[] { "", ".", "x", one[..^1], one.Split('.')[0] + "." + two.Split('.')[1], one.Split('.')[1] })
            Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsync("/tag", new FormUrlEncodedContent(new Dictionary<string, string>
                { ["f"] = photo, ["kind"] = "notes", ["value"] = "x", ["token"] = bad }))).StatusCode);
        Assert.Equal("", TagsOf(photo).Notes);
        // An older page still works.
        _token = one;
        await Post("/tag", ("f", photo), ("kind", "notes"), ("value", "x"));
        Assert.Equal("x", TagsOf(photo).Notes);
    }

    [Fact]
    public async Task The_script_gets_only_what_goes_into_the_page()
    {
        await SignIn(Key);
        var photo = Photo("a", "one.jpg", 40, 30);
        var part = await _http.GetStringAsync($"/view?f={Uri.EscapeDataString(photo)}&part=1");
        Assert.StartsWith("<form", part);
        Assert.EndsWith("</form>", part);
        Assert.Contains("id=\"media\"", part);
        Assert.DoesNotContain("part=1", part);
        part = await _http.GetStringAsync("/list?part=1");
        Assert.StartsWith("<div id=\"less\">", part);
        Assert.DoesNotContain("<script", part);
    }

    [Fact]
    public async Task Covers_far_down_a_list_of_names_wait_for_the_script()
    {
        await SignIn(Key);
        _world.Folder("l", Enumerable.Range(0, 20).Select(i => ($"p{i:00}.jpg", new FileTags { People = { $"Людина {i:00}" } })));
        var page = await _http.GetStringAsync("/library?kind=people");
        Assert.Equal(16, Regex.Matches(page, "background-image").Count);
        Assert.Equal(4, Regex.Matches(page, "data-cover=\"/img").Count);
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

    // ── Changes ──

    private string? _token;

    /// <summary>Posts a form the way a page does, with the token the pages carry.</summary>
    private async Task<HttpResponseMessage> Post(string url, params (string Name, string Value)[] fields)
    {
        _token ??= Regex.Match(await _http.GetStringAsync("/list"), "name=\"token\" value=\"([^\"]+)").Groups[1].Value;
        return await _http.PostAsync(url, new FormUrlEncodedContent(fields.Append(("token", _token))
            .Select(f => KeyValuePair.Create(f.Item1, f.Item2))));
    }

    private FileTags TagsOf(string path) => _world.Tags.GetFileTags(path);

    [Fact]
    public async Task Changes_need_the_key_and_the_token_of_a_page()
    {
        var photo = Photo("a", "one.jpg", 40, 30);
        var fields = new Dictionary<string, string> { ["f"] = photo, ["do"] = "favorite" };
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.PostAsync("/picked", new FormUrlEncodedContent(fields))).StatusCode);
        await SignIn(Key);
        foreach (var url in new[] { "/picked", "/tag", "/rename", "/faces", "/face", "/places" })
            Assert.Equal(HttpStatusCode.Forbidden, (await _http.PostAsync(url, new FormUrlEncodedContent(fields))).StatusCode);
        Assert.False(TagsOf(photo).Favorite);
        Assert.Equal(HttpStatusCode.Redirect, (await Post("/picked", ("f", photo), ("do", "favorite"))).StatusCode);
        Assert.True(TagsOf(photo).Favorite);
        // Nothing outside the library, and no address that is not here.
        var outside = Path.Combine(_world.Library, "..", "outside.jpg");
        File.WriteAllBytes(outside, new byte[] { 1 });
        Assert.Equal(HttpStatusCode.NotFound, (await Post("/picked", ("f", outside), ("do", "delete-now"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Post("/tag", ("f", outside), ("kind", "notes"), ("value", "x"))).StatusCode);
        Assert.True(File.Exists(outside));
        foreach (var bad in new[] { "//evil.example", "/\\evil.example", "https://evil.example" })
            Assert.Equal("/", (await Post("/picked", ("f", photo), ("do", "favorite"), ("back", bad))).Headers.Location?.ToString());
    }

    // ── From the device ──

    /// <summary>Sends the form the way a browser does: the fields in order, then the files.</summary>
    private async Task<HttpResponseMessage> SendFiles(string folder, (string Name, byte[] Bytes)[] files, params (string Name, string Value)[] fields)
    {
        var form = new MultipartFormDataContent();
        foreach (var (name, value) in fields.Prepend(("p", folder))) form.Add(new StringContent(value), name);
        foreach (var (name, bytes) in files) form.Add(new ByteArrayContent(bytes), "\"file\"", $"\"{name}\"");
        return await _http.PostAsync("/upload", form);
    }

    private async Task<string> TokenOf(string folder)
    {
        var page = await _http.GetStringAsync(Assert.Single(Links(await _http.GetStringAsync("/list?p=" + Uri.EscapeDataString(folder)), "/upload")));
        Assert.Contains("multipart/form-data", page);
        return Regex.Match(page, "name=\"token\" value=\"([^\"]+)").Groups[1].Value;
    }

    [Fact]
    public async Task Photos_from_the_device_land_in_the_folder_they_were_sent_to()
    {
        await SignIn(Key);
        var folder = Path.GetDirectoryName(Photo("trip", "old.jpg", 40, 30))!;
        var token = await TokenOf(folder);
        // As an old iPhone sends them: every one is image.jpg.
        var first = UploadTests.Shot("2013:05:24 18:30:00", MagickColors.Red);
        var second = UploadTests.Shot("2013:05:24 18:30:20", MagickColors.Blue);

        var done = await SendFiles(folder, new[] { ("image.jpg", first), ("image.jpg", second), ("x.txt", new byte[] { 1 }) },
            ("token", token), ("bydate", "1"));
        Assert.Equal(HttpStatusCode.OK, done.StatusCode);
        Assert.Contains("Додано: 2", await done.Content.ReadAsStringAsync());
        Assert.Equal(first, File.ReadAllBytes(Path.Combine(folder, "2013_05_24_18_30_image.jpg")));
        Assert.Equal(second, File.ReadAllBytes(Path.Combine(folder, "2013_05_24_18_30_image (2).jpg")));
        Assert.Equal(3, Directory.GetFiles(folder).Length);
        Assert.Contains("24 травня 2013", await _http.GetStringAsync("/list?p=" + Uri.EscapeDataString(folder)));

        // The script sends one at a time and reads a word back.
        async Task<string> One(byte[] bytes, string name, params (string, string)[] more) =>
            await (await SendFiles(folder, new[] { (name, bytes) }, more.Concat(new[] { ("token", token), ("script", "1") }).ToArray())).Content.ReadAsStringAsync();
        Assert.Equal("existed", await One(first, "image.jpg", ("bydate", "1")));
        Assert.Equal("added", await One(first, "image.jpg"));
        Assert.Equal("undated", await One(UploadTests.Shot(null), "shot.jpg", ("bydate", "1")));
        Assert.Equal("refused", await One(new byte[] { 1 }, "_tags.json"));
        Assert.Contains("Нічого не вибрано", await (await SendFiles(folder, new[] { ("", Array.Empty<byte>()) }, ("token", token))).Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Files_are_taken_only_with_the_key_the_token_and_a_library_folder()
    {
        var folder = Path.GetDirectoryName(Photo("trip", "old.jpg", 40, 30))!;
        var file = new[] { ("new.jpg", UploadTests.Shot(null)) };
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendFiles(folder, file)).StatusCode);
        await SignIn(Key);
        var token = await TokenOf(folder);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendFiles(folder, file)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await SendFiles(folder, file, ("token", "x"))).StatusCode);
        var outside = Path.GetDirectoryName(_world.Library)!;
        Assert.Equal(HttpStatusCode.NotFound, (await SendFiles(outside, file, ("token", token))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/upload?p=" + Uri.EscapeDataString(outside))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PostAsync("/upload", new StringContent("x"))).StatusCode);
        Assert.Single(Directory.GetFiles(folder));
        Assert.False(File.Exists(Path.Combine(outside, "new.jpg")));
    }

    [Fact]
    public async Task One_field_changes_and_the_rest_stays()
    {
        await SignIn(Key);
        var dir = _world.Folder("t", new[]
        {
            ("one.jpg", new FileTags { People = { "Олег", "Марія" }, Place = "Київ", Notes = "було", Favorite = true }),
            ("two.jpg", new FileTags { People = { "Ірина" } })
        });
        var photo = Path.Combine(dir, "one.jpg");
        var page = await _http.GetStringAsync($"/tag?kind=people&f={Uri.EscapeDataString(photo)}");
        Assert.Contains("value=\"Олег\" checked", page);
        Assert.Contains("value=\"Ірина\">", page);

        // Someone tagged on the PC while the page was open is not lost.
        _world.Tags.EditFileTags(photo, t => t.People.Add("Петро"));
        var saved = await Post("/tag", ("f", photo), ("kind", "people"), ("was", "Олег"), ("was", "Марія"), ("v", "Марія"),
            ("new", "ірина, Новий"), ("back", "/view?f=x"));
        Assert.Equal("/view?f=x", saved.Headers.Location?.ToString());
        Assert.Equal(new[] { "Марія", "Петро", "Ірина", "Новий" }, TagsOf(photo).People);

        await Post("/tag", ("f", photo), ("kind", "place"), ("v", "Львів, Ринок"));
        await Post("/tag", ("f", photo), ("kind", "notes"), ("value", "рядок\r\nдругий"));
        await Post("/tag", ("f", photo), ("kind", "coordinates"), ("value", "50.45, 30.5"), ("was", ""));
        await Post("/tag", ("f", photo), ("kind", "date"), ("value", "2012-03-04T05:06"), ("was", "2020-01-01T00:00"));
        var tags = TagsOf(photo);
        Assert.Equal(("Львів, Ринок", "рядок\nдругий", 50.45, 30.5), (tags.Place, tags.Notes, tags.Coordinates!.Lat, tags.Coordinates.Lng));
        Assert.Equal(new DateTime(2012, 3, 4, 5, 6, 0), tags.DateTaken);
        Assert.True(tags.Favorite);

        // The date shown is not saved unless it was changed, and nonsense is refused.
        await Post("/tag", ("f", Path.Combine(dir, "two.jpg")), ("kind", "date"), ("value", "2020-01-01T00:00"), ("was", "2020-01-01T00:00"));
        Assert.Null(TagsOf(Path.Combine(dir, "two.jpg")).DateTaken);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post("/tag", ("f", photo), ("kind", "coordinates"), ("value", "95, 1"))).StatusCode);
        // Done with nothing chosen leaves the place; only its own button takes it off.
        await Post("/tag", ("f", photo), ("kind", "place"), ("new", ""));
        Assert.Equal("Львів, Ринок", TagsOf(photo).Place);
        await Post("/tag", ("f", photo), ("kind", "place"), ("do", "clear"));
        Assert.Equal("", TagsOf(photo).Place);
    }

    [Fact]
    public async Task Picked_photos_are_tagged_moved_and_deleted_together()
    {
        await SignIn(Key);
        var one = Photo("a", "one.jpg", 40, 30);
        var two = Photo("a", "two.jpg", 40, 30);
        Photo("b", "two.jpg", 30, 40);
        var actions = await (await Post("/picked", ("f", one), ("f", two), ("back", "/list?old=1"))).Content.ReadAsStringAsync();
        Assert.Contains("Вибрано: 2", actions);
        Assert.Contains("name=\"kind\" value=\"people\"", await (await Post("/picked", ("f", one), ("do", "people"))).Content.ReadAsStringAsync());
        await Post("/picked", ("f", one), ("f", two), ("do", "add"), ("kind", "people"), ("new", "Олег"));
        Assert.Equal("Олег", Assert.Single(TagsOf(one).People));
        Assert.Equal("Олег", Assert.Single(TagsOf(two).People));

        await Post("/picked", ("f", one), ("do", "add"), ("kind", "groups"), ("new", "Друзі, Робота"));
        Assert.Contains("name=\"ungroup\" value=\"Друзі\"", await (await Post("/picked", ("f", one), ("f", two))).Content.ReadAsStringAsync());
        Assert.Equal("/list", (await Post("/picked", ("f", one), ("f", two), ("ungroup", "Друзі"), ("back", "/list"))).Headers.Location?.ToString());
        Assert.Equal("Робота", Assert.Single(TagsOf(one).Groups));
        Assert.DoesNotContain("ungroup", await (await Post("/picked", ("f", two))).Content.ReadAsStringAsync());

        // A name taken there stays where it was; the other one goes with its tags.
        var b = Path.Combine(_world.Library, "b");
        Assert.Contains("two.jpg", await (await Post("/picked", ("f", one), ("f", two), ("do", "move-here"), ("here", b))).Content.ReadAsStringAsync());
        Assert.True(File.Exists(two));
        Assert.Equal("Олег", Assert.Single(TagsOf(Path.Combine(b, "one.jpg")).People));
        Assert.Equal(HttpStatusCode.NotFound, (await Post("/picked", ("f", two), ("do", "move-here"), ("here", Path.GetTempPath()))).StatusCode);

        Assert.Contains("Видалити", await (await Post("/picked", ("f", two), ("do", "delete"))).Content.ReadAsStringAsync());
        Assert.True(File.Exists(two));
        Assert.Equal("/list", (await Post("/picked", ("f", two), ("do", "delete-now"), ("after", "/list"))).Headers.Location?.ToString());
        Assert.Equal(two, Assert.Single(_deleted));

        var renamed = await Post("/rename", ("f", Path.Combine(b, "one.jpg")), ("name", "море"), ("back", "/view?by=person&name=x&f=y"));
        Assert.Contains("by=person", renamed.Headers.Location?.ToString());
        Assert.Equal("Олег", Assert.Single(TagsOf(Path.Combine(b, "море.jpg")).People));
        Assert.Equal(HttpStatusCode.Conflict, (await Post("/rename", ("f", Path.Combine(b, "море.jpg")), ("name", "two"))).StatusCode);
    }

    [Fact]
    public async Task A_damaged_tags_file_is_left_alone()
    {
        await SignIn(Key);
        var photo = Photo("a", "one.jpg", 40, 30);
        var tags = Path.Combine(_world.Library, "a", "_tags.json");
        File.WriteAllText(tags, "{ broken");
        Assert.Equal(HttpStatusCode.Conflict, (await Post("/tag", ("f", photo), ("kind", "notes"), ("value", "x"))).StatusCode);
        Assert.Equal("{ broken", File.ReadAllText(tags));
    }

    [Fact]
    public async Task The_library_leads_to_photos_by_person_place_album_and_memory()
    {
        await SignIn(Key);
        var today = DateTime.Now;
        _world.Folder("l", new[]
        {
            ("p1.jpg", new FileTags { People = { "Олег" }, Place = "Київ", Albums = { "Літо" }, DateTaken = today.AddDays(-1) }),
            ("p2.jpg", new FileTags { People = { "Олег", "Анна" }, Place = "Київ, Поділ", Groups = { "Друзі" }, DateTaken = today.AddYears(-3) })
        });
        Assert.Contains("/library?kind=people", Links(await _http.GetStringAsync("/library"), "/library"));
        async Task<int> Count(string kind, string name)
        {
            var link = Links(await _http.GetStringAsync("/library?kind=" + kind), "/list?").Single(l => l.EndsWith("name=" + Uri.EscapeDataString(name)));
            return Links(await _http.GetStringAsync(link), "/view?").Count;
        }
        Assert.Equal(2, await Count("people", "Олег"));
        Assert.Equal(1, await Count("people", "Анна"));
        // The place itself, not every place whose name starts the same.
        Assert.Equal(1, await Count("places", "Київ"));
        Assert.Equal(1, await Count("groups", "Друзі"));
        Assert.Equal(1, await Count("albums", "Літо"));
        var week = Links(await _http.GetStringAsync("/recaps"), "/list?").Single(l => l.EndsWith("last-week"));
        var view = Links(await _http.GetStringAsync(week), "/view?");
        // The neighbours on the photo page are those of the memory.
        Assert.Contains("1 з 1", await _http.GetStringAsync(Assert.Single(view)));
    }

    [Fact]
    public async Task Suggested_faces_are_named_or_turned_down()
    {
        await SignIn(Key);
        var files = Enumerable.Range(0, 5).Select(i => Photo("f", $"p{i}.jpg", 80, 80)).ToList();
        var ids = files.Select(path =>
        {
            var info = new FileInfo(path);
            return _faces.Save(path, info.Length, info.LastWriteTimeUtc.Ticks, 1, 80, 80,
                new[] { new DetectedFace(0.2f, 0.2f, 0.5f, 0.5f, 0.95f, new[] { 1f, 0f, 0f }) }).Faces[0].Id;
        }).ToList();
        await Post("/face", ("f", files[0]), ("id", $"{ids[0]}"), ("name", "Олег"), ("next", "/unnamed"));
        Assert.Equal("Олег", Assert.Single(TagsOf(files[0]).People));
        Assert.Equal("Олег", _faces.GetLabel(ids[0]));
        Assert.Equal(HttpStatusCode.Redirect, (await Post("/faces", ("person", "Олег"), ("do", "yes"), ("i", $"{ids[1]}|{files[1]}"))).StatusCode);
        Assert.Equal("Олег", Assert.Single(TagsOf(files[1]).People));
        await Post("/faces", ("person", "Олег"), ("do", "no"), ("i", $"{ids[2]}|{files[2]}"));
        Assert.True(_faces.IsRejected(ids[2], "Олег"));
        Assert.Empty(TagsOf(files[2]).People);
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/faces")).StatusCode);
        Assert.Equal("image/jpeg", (await _http.GetAsync($"/crop?f={Uri.EscapeDataString(files[0])}&x=0.2&y=0.2&w=0.5&h=0.5")).Content.Headers.ContentType?.MediaType);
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
