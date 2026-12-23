using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Unicode;
using MediaTagger.API.Models;
using Microsoft.AspNetCore.Http.Features;
using EntityTagHeaderValue = Microsoft.Net.Http.Headers.EntityTagHeaderValue;

namespace MediaTagger.API.Services;

/// <summary>
/// Looking through the library in a browser too old for the React page (Safari on iOS 6):
/// plain pages made here, on a port of their own. It only shows. Nothing on this port
/// changes a file or a tag, and the API itself does not answer on it.
/// </summary>
public sealed class LegacyViewer
{
    public const int PageSize = 60;
    private const int TileHeight = 96;
    /// <summary>A panorama gets a lower tile rather than one wider than a phone.</summary>
    private const int TileMaxWidth = 288;
    /// <summary>Twice the tile for a Retina screen, and small enough for 60 of them to fit an old phone's memory.</summary>
    private const int TileSize = 240;
    /// <summary>A 4:3 photo stays under the 2 megapixels the oldest devices decode at full detail.</summary>
    private const int PhotoSize = 1600;
    private const string CookieName = "mediatagger_viewer";
    private const long MaxLoginBytes = 4096;

    private static readonly HashSet<string> PlayableVideo = new(StringComparer.OrdinalIgnoreCase)
        { ".mp4", ".m4v", ".mov", ".3gp" };
    private static readonly string[] Months =
    {
        "січня", "лютого", "березня", "квітня", "травня", "червня",
        "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"
    };
    // Escapes what HTML needs and leaves Ukrainian readable.
    private static readonly HtmlEncoder Html = HtmlEncoder.Create(UnicodeRanges.All);
    private static readonly byte[] Css = Asset("viewer.css");
    private static readonly byte[] Script = Asset("viewer.js");
    private static readonly string AssetVersion =
        Convert.ToHexString(SHA256.HashData(Css.Concat(Script).ToArray()))[..12];

    private readonly FileSystemService _files;
    private readonly LibraryScope _scope;
    private readonly ThumbnailService _thumbnails;
    private readonly PictureSizeReader _sizes;
    private readonly ILogger<LegacyViewer> _logger;

    public LegacyViewer(FileSystemService files, LibraryScope scope, ThumbnailService thumbnails,
        PictureSizeReader sizes, ILogger<LegacyViewer> logger)
    {
        _files = files;
        _scope = scope;
        _thumbnails = thumbnails;
        _sizes = sizes;
        _logger = logger;
    }

    /// <summary>
    /// Takes over every request that came in on <paramref name="port"/>. Goes first, so
    /// nothing else in the pipeline ever answers there.
    /// </summary>
    public static void Use(WebApplication app, int port, string? key, byte[]? certificate)
    {
        var viewer = app.Services.GetRequiredService<LegacyViewer>();
        app.MapWhen(ctx => ctx.Connection.LocalPort == port,
            branch => branch.Run(ctx => viewer.Handle(ctx, key, certificate)));
    }

    private async Task Handle(HttpContext ctx, string? key, byte[]? certificate)
    {
        ctx.Response.Headers.XContentTypeOptions = "nosniff";
        try { await Route(ctx, key, certificate); }
        // The page was left before its pictures arrived.
        catch (OperationCanceledException) when (ctx.RequestAborted.IsCancellationRequested) { }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException && !ctx.Response.HasStarted)
        {
            _logger.LogWarning("Viewer request failed: {Msg}", ex.Message);
            await Message(ctx, 500, "Не вдалося прочитати файли", "Можливо, диск із фото не підключено.");
        }
    }

    private Task Route(HttpContext ctx, string? key, byte[]? certificate)
    {
        var path = ctx.Request.Path.Value ?? "/";
        if (path == "/login" && HttpMethods.IsPost(ctx.Request.Method)) return Login(ctx, key, certificate != null);
        if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
        {
            ctx.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return Task.CompletedTask;
        }

        switch (path)
        {
            case "/viewer.css": return Static(ctx, Css, "text/css; charset=utf-8");
            case "/viewer.js": return Static(ctx, Script, "application/javascript; charset=utf-8");
            // Only the public half; the device needs it before it trusts this address.
            case "/certificate.cer" when certificate != null:
                return Results.Bytes(certificate, "application/x-x509-ca-cert").ExecuteAsync(ctx);
        }

        var file = ctx.Request.Query["f"].ToString();
        // iOS plays a video in another process, which may come without the page's cookie.
        var signed = path == "/video" && key != null
            && Same(ctx.Request.Query["s"].ToString(), Sign(key, "video:" + file));
        if (key != null && !signed && !Same(ctx.Request.Cookies[CookieName], Sign(key, "session")))
            return LoginPage(ctx, StatusCodes.Status401Unauthorized, null, certificate != null);

        return path switch
        {
            "/" => Home(ctx),
            "/list" => List(ctx),
            "/view" => View(ctx, file, key, certificate != null),
            "/img" => Picture(ctx, file),
            "/video" => Video(ctx, file),
            _ => NotFound(ctx)
        };
    }

    // ── Pages ────────────────────────────────────────────────────────────────

    private Task Home(HttpContext ctx)
    {
        var page = new StringBuilder("<div class=\"bar\"><span>MediaTagger</span></div>");
        page.Append("<form action=\"/list\" method=\"get\"><input class=\"text\" type=\"text\" name=\"q\" ")
            .Append("placeholder=\"Ім’я, місце, альбом, файл\"> <input class=\"button\" type=\"submit\" value=\"Знайти\"></form>");
        page.Append("<ul class=\"rows\">");
        Row(page, "/list", "Усі фото й відео");
        Row(page, new Listing(null, false, null, true, false).Url(), "Улюблені");
        page.Append("</ul><h2>Папки</h2><ul class=\"rows\">");
        foreach (var root in _scope.Roots())
            Row(page, new Listing(root, false, null, false, false).Url(), FolderName(root));
        page.Append("</ul>");
        return Page(ctx, "MediaTagger", page);
    }

    private async Task List(HttpContext ctx)
    {
        var listing = Listing.From(ctx.Request.Query);
        if (listing.Folder != null && !IsLibraryFolder(listing.Folder)) { await NotFound(ctx); return; }

        var files = Files(listing);
        var pages = Math.Max(1, (files.Count + PageSize - 1) / PageSize);
        _ = int.TryParse(ctx.Request.Query["page"], NumberStyles.None, CultureInfo.InvariantCulture, out var number);
        number = Math.Clamp(number, 1, pages);
        var shown = files.Skip((number - 1) * PageSize).Take(PageSize).ToList();
        var sizes = await SizesOf(shown, ctx.RequestAborted);

        var title = listing.Folder != null ? FolderName(listing.Folder)
            : !string.IsNullOrWhiteSpace(listing.Query) ? $"Пошук: {listing.Query}"
            : listing.Favorites ? "Улюблені" : "Усі фото й відео";
        var parent = listing.Folder == null ? null : Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(listing.Folder));
        var up = parent != null && _scope.Allows(parent) ? new Listing(parent, false, null, false, listing.Oldest).Url() : "/";

        var page = new StringBuilder("<div class=\"bar\">");
        Link(page, up, "‹ Назад");
        if (up != "/") Link(page, "/", "Початок", " class=\"right\"");
        page.Append("</div><h1>").Append(E(title)).Append("</h1><p class=\"tools\">");
        Link(page, (listing with { Oldest = !listing.Oldest }).Url(),
            listing.Oldest ? "Спершу нові" : "Спершу старі");
        if (listing.Folder != null)
            Link(page, (listing with { Deep = !listing.Deep }).Url(),
                listing.Deep ? "Лише ця папка" : "Разом із підпапками");
        page.Append("</p>");

        if (listing.Folder != null && !listing.Deep && number == 1)
        {
            var folders = SubFolders(listing.Folder);
            if (folders.Count > 0)
            {
                page.Append("<ul class=\"rows\">");
                foreach (var folder in folders)
                    Row(page, new Listing(folder, false, null, false, listing.Oldest).Url(), FolderName(folder));
                page.Append("</ul>");
            }
        }

        if (files.Count == 0) page.Append("<p>Фото й відео тут немає.</p>");
        DateTime? day = null;
        foreach (var file in shown)
        {
            if (day != file.Date.Date)
            {
                if (day != null) page.Append("</div>");
                day = file.Date.Date;
                page.Append("<h2>").Append(DayLabel(file.Date)).Append("</h2><div class=\"tiles\">");
            }
            Tile(page, file, listing, sizes);
        }
        if (day != null) page.Append("</div>");

        if (pages > 1)
        {
            page.Append("<div class=\"pages\">");
            if (number > 2) Link(page, listing.Url("/list", ("page", "1")), "« 1");
            if (number > 1) Link(page, listing.Url("/list", ("page", $"{number - 1}")), "‹ Попередня");
            page.Append($"<span>{number} з {pages}</span>");
            if (number < pages) Link(page, listing.Url("/list", ("page", $"{number + 1}")), "Наступна ›");
            if (number < pages - 1) Link(page, listing.Url("/list", ("page", $"{pages}")), $"{pages} »");
            page.Append("</div>");
        }
        await Page(ctx, title, page);
    }

    private static void Tile(StringBuilder page, MediaFile file, Listing listing, Dictionary<string, PictureSize> sizes)
    {
        page.Append("<a class=\"tile\" id=\"").Append(Anchor(file.FilePath)).Append("\" href=\"")
            .Append(E(listing.Url("/view", ("f", file.FilePath)))).Append("\"><img src=\"")
            .Append(E(PictureUrl(file, TileSize))).Append('"');
        if (sizes.TryGetValue(file.FilePath, out var size))
        {
            var (width, height) = TileBox(size);
            page.Append($" width=\"{width}\" height=\"{height}\"");
        }
        else page.Append($" height=\"{TileHeight}\"");
        page.Append(" alt=\"").Append(E(file.FileName)).Append("\">");
        if (file.Type == "video") page.Append("<span class=\"play\"></span>");
        page.Append("</a>");
    }

    /// <summary>The tile in the picture's own proportions: one height for all, except where that is too wide.</summary>
    public static (int Width, int Height) TileBox(PictureSize size)
    {
        var width = (double)TileHeight * size.Width / size.Height;
        return width <= TileMaxWidth
            ? (Math.Max(1, (int)Math.Round(width)), TileHeight)
            : (TileMaxWidth, Math.Max(1, (int)Math.Round((double)TileMaxWidth * size.Height / size.Width)));
    }

    private async Task View(HttpContext ctx, string path, string? key, bool offerCertificate)
    {
        var listing = Listing.From(ctx.Request.Query);
        if (!IsLibraryMedia(path) || (listing.Folder != null && !IsLibraryFolder(listing.Folder)))
        {
            await NotFound(ctx);
            return;
        }

        var files = Files(listing);
        var index = files.FindIndex(f => StoredPath.Same(f.FilePath, path));
        if (index < 0)
        {
            await Message(ctx, 404, "Файлу тут уже немає", "Поверніться до списку й відкрийте його ще раз.");
            return;
        }

        var file = files[index];
        var before = index > 0 ? files[index - 1] : null;
        var after = index < files.Count - 1 ? files[index + 1] : null;
        var size = (await SizesOf(new[] { file }, ctx.RequestAborted)).GetValueOrDefault(file.FilePath);
        var back = listing.Url("/list", ("page", $"{index / PageSize + 1}")) + "#" + Anchor(file.FilePath);

        var page = new StringBuilder("<div class=\"bar\" id=\"bar\">");
        Link(page, back, "‹ Назад");
        page.Append($"<span>{index + 1} з {files.Count}</span>");
        if (after != null)
            Link(page, listing.Url("/view", ("f", after.FilePath)), "Далі ›", " class=\"right\" id=\"next\""
                + (after.Type == "image" ? $" data-img=\"{E(PictureUrl(after, PhotoSize))}\"" : ""));
        if (before != null)
            Link(page, listing.Url("/view", ("f", before.FilePath)), "‹", " class=\"right\" id=\"prev\"");
        page.Append("</div><div class=\"stage\">");

        var box = size == null ? "" : $" data-w=\"{size.Width}\" data-h=\"{size.Height}\"";
        var picture = E(PictureUrl(file, PhotoSize));
        var playable = file.Type == "video" && PlayableVideo.Contains(Path.GetExtension(file.FilePath));
        if (playable)
        {
            var source = $"/video?f={Uri.EscapeDataString(file.FilePath)}"
                + (key == null ? "" : "&s=" + Sign(key, "video:" + file.FilePath));
            page.Append($"<video id=\"media\" controls preload=\"none\" width=\"320\" height=\"240\"{box} poster=\"{picture}\" src=\"{E(source)}\"></video>");
        }
        else page.Append($"<img id=\"media\"{box} src=\"{picture}\" alt=\"{E(file.FileName)}\">");
        page.Append("</div>");

        if (playable)
        {
            page.Append("<p class=\"hint\">Старі пристрої відтворюють лише H.264 до 1080p; HEVC і 4K — ні.");
            if (offerCertificate)
                page.Append(" Якщо не йде жодне відео, <a href=\"/certificate.cer\">встановіть сертифікат</a>.");
            page.Append("</p>");
        }
        else if (file.Type == "video") page.Append("<p class=\"hint\">Safari не відтворює відео цього формату, тож тут лише кадр.</p>");

        var tags = file.Tags;
        page.Append("<h1>").Append(E(file.FileName)).Append("</h1><p>").Append(DayLabel(file.Date))
            .Append(file.Date.ToString(", HH:mm", CultureInfo.InvariantCulture)).Append("</p>");
        Fact(page, "Люди", string.Join(", ", tags.People));
        Fact(page, "Фотограф", tags.Photographer);
        Fact(page, "Місце", tags.Place);
        Fact(page, "Компанії", string.Join(", ", tags.Groups));
        Fact(page, "Альбоми", string.Join(", ", tags.Albums));
        Fact(page, "Нотатки", tags.Notes);
        page.Append($"<script src=\"/viewer.js?{AssetVersion}\"></script>");
        await Page(ctx, file.FileName, page, "view");
    }

    // ── Files ────────────────────────────────────────────────────────────────

    private async Task Picture(HttpContext ctx, string path)
    {
        var size = ctx.Request.Query["size"] == $"{PhotoSize}" ? PhotoSize : TileSize;
        var picture = IsLibraryMedia(path) ? await _thumbnails.GetThumbnailPath(path, size, ctx.RequestAborted) : null;
        if (picture == null) { ctx.Response.StatusCode = StatusCodes.Status404NotFound; return; }
        // The address carries the file's modified time, so what is behind it does not change.
        ctx.Response.Headers.CacheControl = "private, max-age=31536000";
        var written = File.GetLastWriteTimeUtc(picture);
        await Results.File(picture, "image/jpeg", lastModified: written,
            entityTag: new EntityTagHeaderValue($"\"{written.Ticks:x}\"")).ExecuteAsync(ctx);
    }

    private async Task Video(HttpContext ctx, string path)
    {
        var ext = Path.GetExtension(path).ToLowerInvariant();
        if (!IsLibraryMedia(path) || !PlayableVideo.Contains(ext)) { await NotFound(ctx); return; }
        var type = ext switch { ".mov" => "video/quicktime", ".3gp" => "video/3gpp", ".m4v" => "video/x-m4v", _ => "video/mp4" };
        // Safari does not start a video without byte ranges.
        await Results.File(Path.GetFullPath(path), type, enableRangeProcessing: true).ExecuteAsync(ctx);
    }

    private List<MediaFile> Files(Listing listing)
    {
        var files = listing.Folder != null ? _files.GetMediaFiles(listing.Folder, listing.Deep)
            : _files.Search(new SearchRequest
            {
                RootPaths = _scope.Roots().ToList(),
                Query = listing.Query?.Trim(),
                Favorite = listing.Favorites ? true : null
            });
        // The path settles photos of the same second, so the neighbours are the same on every page.
        return (listing.Oldest
            ? files.OrderBy(f => f.Date).ThenBy(f => f.FilePath, StoredPath.Comparer)
            : files.OrderByDescending(f => f.Date).ThenByDescending(f => f.FilePath, StoredPath.Comparer)).ToList();
    }

    private async Task<Dictionary<string, PictureSize>> SizesOf(IReadOnlyCollection<MediaFile> files, CancellationToken cancel)
    {
        var known = new Dictionary<string, PictureSize>(StoredPath.Comparer);
        foreach (var file in files)
            if (file.Picture?.Size is { } size) known[file.FilePath] = size;
        var unknown = files.Select(f => f.FilePath).Where(p => !known.ContainsKey(p)).ToList();
        if (unknown.Count > 0)
            foreach (var read in await _sizes.ReadAsync(unknown, cancel))
                known[read.FilePath] = new PictureSize(read.Width, read.Height);
        return known;
    }

    private static List<string> SubFolders(string folder)
    {
        try
        {
            return Directory.EnumerateDirectories(folder)
                .Where(d => !LibraryIndex.IsSkippedFolder(Path.GetFileName(d)))
                .OrderBy(d => d, StringComparer.CurrentCultureIgnoreCase).ToList();
        }
        catch (UnauthorizedAccessException) { return new List<string>(); }
    }

    private bool IsLibraryFolder(string path) =>
        !string.IsNullOrWhiteSpace(path) && _scope.Allows(path) && Directory.Exists(path);

    /// <summary>A photo or video in the library, and nothing else kept beside them.</summary>
    private bool IsLibraryMedia(string path) =>
        !string.IsNullOrWhiteSpace(path) && LibraryIndex.IsMediaFile(path) && _scope.Allows(path) && File.Exists(path);

    // ── Access ───────────────────────────────────────────────────────────────

    private static async Task Login(HttpContext ctx, string? key, bool offerCertificate)
    {
        if (key != null)
        {
            // The server has no limit of its own, and this is the one body read without a key.
            if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
                limit.MaxRequestBodySize = MaxLoginBytes;
            string presented;
            try { presented = (await ctx.Request.ReadFormAsync(ctx.RequestAborted))["key"].ToString(); }
            catch (Exception ex) when (ex is InvalidOperationException or InvalidDataException or BadHttpRequestException)
            {
                presented = "";
            }
            if (!NetworkAccess.KeysMatch(key, presented))
            {
                await LoginPage(ctx, StatusCodes.Status401Unauthorized, "Ключ не підходить.", offerCertificate);
                return;
            }
            // Derived from the key, not the key itself: a new key signs every device out.
            ctx.Response.Cookies.Append(CookieName, Sign(key, "session"), new CookieOptions
            {
                HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Lax,
                Path = "/", MaxAge = TimeSpan.FromDays(365), Expires = DateTimeOffset.UtcNow.AddDays(365)
            });
        }
        ctx.Response.Redirect("/");
    }

    private static Task LoginPage(HttpContext ctx, int status, string? error, bool offerCertificate)
    {
        ctx.Response.StatusCode = status;
        var page = new StringBuilder("<div class=\"bar\"><span>MediaTagger</span></div><form action=\"/login\" method=\"post\">");
        page.Append("<p>Ключ доступу з консолі на ПК:</p><input class=\"text\" type=\"text\" name=\"key\" autocapitalize=\"characters\" ")
            .Append("autocorrect=\"off\" autocomplete=\"off\"> <input class=\"button\" type=\"submit\" value=\"Увійти\"></form>");
        if (error != null) page.Append("<p class=\"error\">").Append(E(error)).Append("</p>");
        if (offerCertificate)
            page.Append("<p class=\"hint\">Щоб відтворювалися відео, один раз <a href=\"/certificate.cer\">встановіть сертифікат</a> цього ПК.</p>");
        return Page(ctx, "MediaTagger", page);
    }

    private static string Sign(string key, string what)
    {
        // Typed with or without dashes it is the same key, so it signs the same.
        var secret = Encoding.UTF8.GetBytes(NetworkAccess.NormalizeKey(key));
        return Convert.ToHexString(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes("viewer:" + what)));
    }

    private static bool Same(string? presented, string expected) =>
        presented != null && CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(presented), Encoding.UTF8.GetBytes(expected));

    // ── HTML ─────────────────────────────────────────────────────────────────

    private static string E(string text) => Html.Encode(text);

    private static void Link(StringBuilder page, string url, string text, string attributes = "") =>
        page.Append("<a").Append(attributes).Append(" href=\"").Append(E(url)).Append("\">").Append(E(text)).Append("</a> ");

    private static void Row(StringBuilder page, string url, string text)
    {
        page.Append("<li>");
        Link(page, url, text);
        page.Append("</li>");
    }

    private static void Fact(StringBuilder page, string name, string? value)
    {
        if (!string.IsNullOrWhiteSpace(value))
            page.Append("<p>").Append(name).Append(": ").Append(E(value)).Append("</p>");
    }

    private static string DayLabel(DateTime date) => $"{date.Day} {Months[date.Month - 1]} {date.Year}";

    private static string FolderName(string path)
    {
        var name = Path.GetFileName(Path.TrimEndingDirectorySeparator(path));
        return name.Length > 0 ? name : path;
    }

    private static string PictureUrl(MediaFile file, int size) =>
        $"/img?f={Uri.EscapeDataString(file.FilePath)}&size={size}&v={file.Modified.Ticks:x}";

    private static string Anchor(string path) =>
        "p" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path)))[..12];

    private static Task NotFound(HttpContext ctx) =>
        Message(ctx, 404, "Не знайдено", "Такої папки чи файлу в бібліотеці немає.");

    private static Task Message(HttpContext ctx, int status, string title, string text)
    {
        ctx.Response.StatusCode = status;
        var page = new StringBuilder("<div class=\"bar\">");
        Link(page, "/", "‹ Початок");
        return Page(ctx, title, page.Append("</div><h1>").Append(E(title)).Append("</h1><p>").Append(E(text)).Append("</p>"));
    }

    private static Task Page(HttpContext ctx, string title, StringBuilder body, string? bodyClass = null)
    {
        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.CacheControl = "private, no-cache";
        return ctx.Response.WriteAsync(
            "<!DOCTYPE html><html lang=\"uk\"><head><meta charset=\"utf-8\"><title>" + E(title) + "</title>"
            + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            + "<meta name=\"format-detection\" content=\"telephone=no\">"
            + $"<link rel=\"stylesheet\" href=\"/viewer.css?{AssetVersion}\"></head>"
            + (bodyClass == null ? "<body>" : $"<body class=\"{bodyClass}\">")
            + body + "</body></html>", ctx.RequestAborted);
    }

    private static Task Static(HttpContext ctx, byte[] content, string type)
    {
        ctx.Response.Headers.CacheControl = "public, max-age=31536000";
        return Results.Bytes(content, type).ExecuteAsync(ctx);
    }

    private static byte[] Asset(string name)
    {
        using var stream = typeof(LegacyViewer).Assembly.GetManifestResourceStream("legacy/" + name)
            ?? throw new InvalidOperationException($"{name} is missing from the build");
        using var copy = new MemoryStream();
        stream.CopyTo(copy);
        return copy.ToArray();
    }

    /// <summary>What is being looked through. It travels in every address, so the server keeps no state.</summary>
    private sealed record Listing(string? Folder, bool Deep, string? Query, bool Favorites, bool Oldest)
    {
        public static Listing From(IQueryCollection query)
        {
            var folder = query["p"].ToString();
            var search = query["q"].ToString();
            return new Listing(folder.Length > 0 ? folder : null, query["deep"] == "1",
                search.Length > 0 ? search : null, query["fav"] == "1", query["old"] == "1");
        }

        public string Url(string page = "/list", params (string Name, string Value)[] extra)
        {
            var parts = new List<(string Name, string Value)>();
            if (Folder != null) parts.Add(("p", Folder));
            if (Deep) parts.Add(("deep", "1"));
            if (Query != null) parts.Add(("q", Query));
            if (Favorites) parts.Add(("fav", "1"));
            if (Oldest) parts.Add(("old", "1"));
            parts.AddRange(extra);
            return parts.Count == 0 ? page
                : page + "?" + string.Join("&", parts.Select(p => $"{p.Name}={Uri.EscapeDataString(p.Value)}"));
        }
    }
}
