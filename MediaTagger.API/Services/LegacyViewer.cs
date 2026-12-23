using System.Globalization;
using System.IO.Compression;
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
/// plain pages made here, on a port of their own, that look the way iOS 6 did. It only
/// shows and hands out copies. Nothing on this port changes a file or a tag, and the API
/// itself does not answer on it.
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
    /// <summary>Photos on one page of the ones to save by hand; each is <see cref="PhotoSize"/>.</summary>
    public const int SaveBatch = 10;
    private const int MaxPicked = 5000;
    private const long MaxPickBytes = 8 * 1024 * 1024;
    /// <summary>A long listing is saved as several archives, each small enough to finish and to open.</summary>
    private const int ZipMaxFiles = 500;
    private const long ZipMaxBytes = 1024L * 1024 * 1024;

    private static readonly HashSet<string> PlayableVideo = new(StringComparer.OrdinalIgnoreCase)
        { ".mp4", ".m4v", ".mov", ".3gp" };
    private static readonly Dictionary<string, string> PhotoTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".png"] = "image/png", [".gif"] = "image/gif",
        [".webp"] = "image/webp", [".bmp"] = "image/bmp", [".tif"] = "image/tiff", [".tiff"] = "image/tiff",
        [".heic"] = "image/heic", [".heif"] = "image/heif"
    };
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

    private static readonly string ScriptTag = $"<script src=\"/viewer.js?{AssetVersion}\"></script>";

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
        // Picked files come in a form because an address cannot hold hundreds of paths.
        var picked = path == "/save" && HttpMethods.IsPost(ctx.Request.Method);
        if (!picked && !HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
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
            "/save" => picked ? SavePicked(ctx) : SaveListing(ctx),
            "/img" => Picture(ctx, file),
            "/file" => Original(ctx, file),
            "/video" => Video(ctx, file),
            _ => NotFound(ctx)
        };
    }

    // ── Pages ────────────────────────────────────────────────────────────────

    private Task Home(HttpContext ctx)
    {
        var page = Nav("MediaTagger");
        page.Append("<form class=\"search\" action=\"/list\" method=\"get\"><input type=\"search\" name=\"q\" ")
            .Append("placeholder=\"Ім’я, місце, альбом, файл\"></form>");
        page.Append("<ul class=\"group\">");
        Row(page, "/list", "Усі фото й відео", "photos");
        Row(page, new Listing(null, false, null, true, false).Url(), "Улюблені", "heart");
        page.Append("</ul><h2>Папки</h2><ul class=\"group\">");
        foreach (var root in _scope.Roots())
            Row(page, new Listing(root, false, null, false, false).Url(), FolderName(root), "folder");
        page.Append("</ul>");
        return Page(ctx, "MediaTagger", page);
    }

    private async Task List(HttpContext ctx)
    {
        var listing = Listing.From(ctx.Request.Query);
        if (listing.Folder != null && !IsLibraryFolder(listing.Folder)) { await NotFound(ctx); return; }

        var files = Files(listing);
        var pages = Math.Max(1, (files.Count + PageSize - 1) / PageSize);
        var number = Math.Clamp(Number(ctx.Request.Query["page"]), 1, pages);
        var shown = files.Skip((number - 1) * PageSize).Take(PageSize).ToList();
        var sizes = await SizesOf(shown, ctx.RequestAborted);

        var parent = listing.Folder == null ? null : Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(listing.Folder));
        var up = parent != null && _scope.Allows(parent);
        var page = Nav(Title(listing),
            up ? new Listing(parent, false, null, false, listing.Oldest).Url() : "/", up ? FolderName(parent!) : "Початок",
            // The script shows it: picking on the page needs one.
            files.Count > 0 ? "<a class=\"button right\" id=\"pick\" href=\"#\" style=\"display:none\">Вибрати</a>" : "");

        page.Append("<div class=\"tools\"><div class=\"segments\">");
        Segment(page, listing with { Oldest = false }, "Нові", !listing.Oldest);
        Segment(page, listing with { Oldest = true }, "Старі", listing.Oldest);
        page.Append("</div>");
        if (listing.Folder != null)
        {
            page.Append(" <div class=\"segments\">");
            Segment(page, listing with { Deep = false }, "Папка", !listing.Deep);
            Segment(page, listing with { Deep = true }, "З підпапками", listing.Deep);
            page.Append("</div>");
        }
        page.Append("</div>");

        // The script takes the blocks "less", "files" and "more" out of the next page and
        // puts them into this one; without it the links simply open that page.
        var folders = listing.Folder != null && !listing.Deep && number == 1
            ? SubFolders(listing.Folder) : new List<string>();
        page.Append("<div id=\"less\">");
        if (number > 1)
        {
            page.Append("<ul class=\"group\">");
            Row(page, listing.Url("/list", ("page", $"{number - 1}")), "Показати попередні", null, "action");
            page.Append("</ul>");
        }
        else if (folders.Count > 0)
        {
            page.Append("<ul class=\"group\">");
            foreach (var folder in folders)
                Row(page, new Listing(folder, false, null, false, listing.Oldest).Url(), FolderName(folder), "folder");
            page.Append("</ul>");
        }
        page.Append("</div><div id=\"files\">");
        if (files.Count == 0 && folders.Count == 0) page.Append("<p class=\"note\">Фото й відео тут немає.</p>");
        DateTime? day = null;
        foreach (var file in shown)
        {
            if (day != file.Date.Date)
            {
                if (day != null) page.Append("</div></div>");
                day = file.Date.Date;
                page.Append("<div class=\"day\"><h3>").Append(DayLabel(file.Date)).Append("</h3><div class=\"tiles\">");
            }
            Tile(page, file, listing, sizes);
        }
        if (day != null) page.Append("</div></div>");
        page.Append("</div><div id=\"more\">");
        if (files.Count > 0)
        {
            var last = Math.Min(number * PageSize, files.Count);
            page.Append("<ul class=\"group\">");
            if (number < pages)
                Row(page, listing.Url("/list", ("page", $"{number + 1}")),
                    $"Показати ще {Math.Min(PageSize, files.Count - last)}", null, "action");
            Row(page, listing.Url("/save"), $"Зберегти всі ({files.Count})", null, "action");
            page.Append($"</ul><p class=\"note\">{last} з {files.Count}</p>");
        }
        page.Append("</div>");

        page.Append("<form class=\"bottom\" id=\"tray\" action=\"/save\" method=\"post\" style=\"display:none\">")
            .Append("<input type=\"hidden\" name=\"back\" value=\"").Append(E(listing.Url("/list", ("page", $"{number}")))).Append("\">")
            .Append("<div id=\"picked\"></div><a class=\"button\" id=\"pick-all\" href=\"#\">Усі показані</a>")
            .Append("<button class=\"button blue right\" id=\"pick-save\" type=\"submit\">Зберегти</button></form>");
        page.Append(ScriptTag);
        await Page(ctx, Title(listing), page, "list");
    }

    private static void Tile(StringBuilder page, MediaFile file, Listing listing, Dictionary<string, PictureSize> sizes)
    {
        page.Append("<a class=\"tile\" id=\"").Append(Anchor(file.FilePath)).Append("\" data-f=\"").Append(E(file.FilePath))
            .Append("\" href=\"").Append(E(listing.Url("/view", ("f", file.FilePath)))).Append("\"><img src=\"")
            .Append(E(PictureUrl(file.FilePath, file.Modified, TileSize))).Append('"');
        if (sizes.TryGetValue(file.FilePath, out var size))
        {
            var (width, height) = TileBox(size);
            page.Append($" width=\"{width}\" height=\"{height}\"");
        }
        else page.Append($" height=\"{TileHeight}\"");
        page.Append(" alt=\"").Append(E(file.FileName)).Append("\">");
        if (file.Type == "video") page.Append("<span class=\"play\"></span>");
        page.Append("<span class=\"check\"></span></a>");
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

        var page = Nav($"{index + 1} з {files.Count}", back, Title(listing));
        page.Append("<div class=\"stage\" id=\"stage\">");
        var box = size == null ? "" : $" data-w=\"{size.Width}\" data-h=\"{size.Height}\"";
        var picture = E(PictureUrl(file.FilePath, file.Modified, PhotoSize));
        var playable = file.Type == "video" && PlayableVideo.Contains(Path.GetExtension(file.FilePath));
        if (playable)
        {
            var source = $"/video?f={Uri.EscapeDataString(file.FilePath)}"
                + (key == null ? "" : "&s=" + Sign(key, "video:" + file.FilePath));
            page.Append($"<video id=\"media\" controls preload=\"none\" width=\"320\" height=\"240\"{box} poster=\"{picture}\" src=\"{E(source)}\"></video>");
        }
        else page.Append($"<img id=\"media\"{box} src=\"{picture}\" alt=\"{E(file.FileName)}\">");
        page.Append("</div><div class=\"bottom\">");
        Arrow(page, "prev", "Попереднє", before, listing);
        Arrow(page, "next", "Наступне", after, listing);
        page.Append("</div>");

        var tags = file.Tags;
        page.Append("<ul class=\"group\">");
        Fact(page, "Файл", file.FileName);
        Fact(page, "Дата", DayLabel(file.Date) + file.Date.ToString(", HH:mm", CultureInfo.InvariantCulture));
        Fact(page, "Люди", string.Join(", ", tags.People));
        Fact(page, "Фотограф", tags.Photographer);
        Fact(page, "Місце", tags.Place);
        Fact(page, "Компанії", string.Join(", ", tags.Groups));
        Fact(page, "Альбоми", string.Join(", ", tags.Albums));
        Fact(page, "Нотатки", tags.Notes);
        page.Append("</ul>");
        if (file.Type == "image")
        {
            page.Append("<ul class=\"group\">");
            Row(page, OriginalUrl(file.FilePath), $"Оригінал ({SizeLabel(file.Size)})", null, "action");
            page.Append("</ul><p class=\"note\">Щоб зберегти, утримуйте палець на фото й виберіть «Зберегти зображення».</p>");
        }
        else if (playable)
        {
            page.Append("<p class=\"note\">Старі пристрої відтворюють лише H.264 до 1080p; HEVC і 4K — ні.");
            if (offerCertificate)
                page.Append(" Якщо не йде жодне відео, <a href=\"/certificate.cer\">встановіть сертифікат</a>.");
            page.Append("</p>");
        }
        else page.Append("<p class=\"note\">Safari не відтворює відео цього формату, тож тут лише кадр.</p>");
        page.Append(ScriptTag);
        await Page(ctx, file.FileName, page, "view");
    }

    // ── Saving ───────────────────────────────────────────────────────────────

    /// <summary>One file to hand out.</summary>
    private sealed record Copy(string Path, long Size, DateTime Modified)
    {
        public string Name => System.IO.Path.GetFileName(Path);
    }

    /// <summary>Everything in a listing. Its address says what that is, so the pages are plain links.</summary>
    private Task SaveListing(HttpContext ctx)
    {
        var listing = Listing.From(ctx.Request.Query);
        if (listing.Folder != null && !IsLibraryFolder(listing.Folder)) return NotFound(ctx);
        var files = Files(listing).Select(f => new Copy(f.FilePath, f.Size, f.Modified)).ToList();
        return Save(ctx, files, ctx.Request.Query["zip"], ctx.Request.Query["from"], listing.Url(), Title(listing),
            (page, name, value, text) => Row(page, listing.Url("/save", (name, value)), text, null, "action"), "", "");
    }

    /// <summary>The files picked on the page. They travel along in the form from step to step.</summary>
    private async Task SavePicked(HttpContext ctx)
    {
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = MaxPickBytes;
        IFormCollection form;
        try
        {
            form = await new FormFeature(ctx.Request, new FormOptions
            {
                ValueCountLimit = MaxPicked, BufferBodyLengthLimit = MaxPickBytes
            }).ReadFormAsync(ctx.RequestAborted);
        }
        catch (Exception ex) when (ex is InvalidOperationException or InvalidDataException or BadHttpRequestException)
        {
            await Message(ctx, 400, "Забагато файлів", "Виберіть менше або збережіть увесь список.");
            return;
        }

        var files = form["f"].OfType<string>().Where(IsLibraryMedia).Select(p => new FileInfo(p))
            .Select(i => new Copy(i.FullName, i.Length, i.LastWriteTime)).ToList();
        var back = form["back"].ToString();
        // Only ever a listing of this site, whatever the form says.
        if (!back.StartsWith("/list", StringComparison.Ordinal)) back = "/";
        var fields = new StringBuilder("<form action=\"/save\" method=\"post\"><input type=\"hidden\" name=\"back\" value=\"")
            .Append(E(back)).Append("\">");
        foreach (var file in files)
            fields.Append("<input type=\"hidden\" name=\"f\" value=\"").Append(E(file.Path)).Append("\">");
        await Save(ctx, files, form["zip"], form["from"], back, "Назад",
            (page, name, value, text) => page.Append($"<li class=\"action\"><button type=\"submit\" name=\"{name}\" value=\"{value}\">")
                .Append(E(text)).Append("</button></li>"),
            fields.ToString(), "</form>");
    }

    private Task Save(HttpContext ctx, List<Copy> files, string? zip, string? from, string back, string backText,
        Action<StringBuilder, string, string, string> step, string open, string close)
    {
        if (files.Count == 0) return Message(ctx, 404, "Немає що зберігати", "Поверніться й виберіть фото.");
        var parts = Parts(files);
        var part = Number(zip);
        if (part > 0 && part <= parts.Count)
            return Zip(ctx, parts[part - 1], parts.Count == 1 ? "MediaTagger.zip" : $"MediaTagger-{part}.zip");

        var photos = files.Where(f => LibraryIndex.GetMediaType(f.Path) == "image").ToList();
        var start = Math.Clamp(Number(from), 0, Math.Max(0, photos.Count - 1)) / SaveBatch * SaveBatch;
        var page = Nav("Зберегти", back, backText).Append(open);

        if (photos.Count > 0)
        {
            page.Append("<h2>У «Фото» на цьому пристрої</h2><p class=\"note\">Утримуйте палець на фото й виберіть «Зберегти зображення».</p>");
            foreach (var photo in photos.Skip(start).Take(SaveBatch))
            {
                page.Append("<div class=\"print\"><img src=\"").Append(E(PictureUrl(photo.Path, photo.Modified, PhotoSize)))
                    .Append("\" alt=\"").Append(E(photo.Name)).Append("\"><p>").Append(E(photo.Name)).Append(" · ");
                Link(page, OriginalUrl(photo.Path), $"оригінал, {SizeLabel(photo.Size)}");
                page.Append("</p></div>");
            }
            var end = Math.Min(start + SaveBatch, photos.Count);
            page.Append($"<p class=\"note\">{start + 1}–{end} з {photos.Count}</p>");
            if (photos.Count > SaveBatch)
            {
                page.Append("<ul class=\"group\">");
                if (end < photos.Count) step(page, "from", $"{end}", $"Наступні {Math.Min(SaveBatch, photos.Count - end)}");
                if (start > 0) step(page, "from", $"{start - SaveBatch}", $"Попередні {SaveBatch}");
                page.Append("</ul>");
            }
        }

        page.Append("<h2>Оригінали одним ZIP</h2><ul class=\"group\">");
        for (var i = 0; i < parts.Count; i++)
            step(page, "zip", $"{i + 1}", (parts.Count == 1 ? "Завантажити" : $"Частина {i + 1}")
                + $" — файлів: {parts[i].Count}, {SizeLabel(parts[i].Sum(f => f.Size))}");
        page.Append("</ul><p class=\"note\">");
        if (photos.Count < files.Count) page.Append("Відео є лише тут. ");
        page.Append("Для комп’ютера чи новішого телефона. Safari на iOS 6 сам архів не розпакує.</p>").Append(close);
        return Page(ctx, "Зберегти", page);
    }

    /// <summary>Splits files into archives in order; a file over the limit gets one of its own.</summary>
    private static List<List<Copy>> Parts(List<Copy> files)
    {
        var parts = new List<List<Copy>>();
        long bytes = 0;
        foreach (var file in files)
        {
            if (parts.Count == 0 || parts[^1].Count >= ZipMaxFiles || (parts[^1].Count > 0 && bytes + file.Size > ZipMaxBytes))
            {
                parts.Add(new List<Copy>());
                bytes = 0;
            }
            parts[^1].Add(file);
            bytes += file.Size;
        }
        return parts;
    }

    /// <summary>Writes the archive straight into the answer: nothing is kept on this side.</summary>
    private async Task Zip(HttpContext ctx, List<Copy> files, string name)
    {
        ctx.Response.ContentType = "application/zip";
        ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"{name}\"";
        ctx.Response.Headers.CacheControl = "private, no-store";
        if (HttpMethods.IsHead(ctx.Request.Method)) return;
        // ZipArchive writes its headers synchronously and has no other way.
        if (ctx.Features.Get<IHttpBodyControlFeature>() is { } body) body.AllowSynchronousIO = true;

        using var zip = new ZipArchive(ctx.Response.Body, ZipArchiveMode.Create, leaveOpen: true);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in files)
        {
            FileStream source;
            try { source = new FileStream(file.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16, useAsync: true); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.LogWarning("Left out of the archive: {Path}: {Msg}", file.Path, ex.Message);
                continue;
            }
            await using (source)
            {
                // Photos are compressed already; packing them again only costs time.
                var entry = zip.CreateEntry(FreeName(names, file.Name), CompressionLevel.NoCompression);
                if (file.Modified.Year is >= 1980 and <= 2107) entry.LastWriteTime = file.Modified;
                await using var target = entry.Open();
                await source.CopyToAsync(target, ctx.RequestAborted);
            }
        }
    }

    /// <summary>Photos from different folders may share a name; the later one gets a number.</summary>
    private static string FreeName(HashSet<string> taken, string name)
    {
        var free = name;
        for (var n = 2; !taken.Add(free); n++)
            free = $"{Path.GetFileNameWithoutExtension(name)} ({n}){Path.GetExtension(name)}";
        return free;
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

    /// <summary>The photo's own file, for saving it at full size.</summary>
    private async Task Original(HttpContext ctx, string path)
    {
        if (!IsLibraryMedia(path) || !PhotoTypes.TryGetValue(Path.GetExtension(path), out var type)) { await NotFound(ctx); return; }
        ctx.Response.Headers.CacheControl = "private, no-cache";
        await Results.File(Path.GetFullPath(path), type).ExecuteAsync(ctx);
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
        var page = Nav("MediaTagger").Append("<form action=\"/login\" method=\"post\"><h2>Ключ доступу</h2><ul class=\"group\"><li>")
            .Append("<input class=\"field\" type=\"text\" name=\"key\" placeholder=\"XXXX-XXXX-XXXX-XXXX\" autocapitalize=\"characters\" ")
            .Append("autocorrect=\"off\" autocomplete=\"off\"></li></ul>");
        if (error != null) page.Append("<p class=\"note error\">").Append(E(error)).Append("</p>");
        page.Append("<ul class=\"group\"><li class=\"action\"><button type=\"submit\">Увійти</button></li></ul></form>")
            .Append("<p class=\"note\">Ключ написано в консолі на ПК.");
        if (offerCertificate)
            page.Append(" Щоб відтворювалися відео, один раз <a href=\"/certificate.cer\">встановіть сертифікат</a> цього ПК.");
        page.Append("</p>");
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

    /// <summary>The bar at the top: where Back leads, the title, and an optional button on the right.</summary>
    private static StringBuilder Nav(string title, string? back = null, string backText = "", string right = "")
    {
        var page = new StringBuilder("<div class=\"nav\" id=\"bar\">");
        if (back != null)
            page.Append("<a class=\"button back\" href=\"").Append(E(back)).Append("\"><b></b><span>").Append(E(backText)).Append("</span></a>");
        return page.Append(right).Append("<h1>").Append(E(title)).Append("</h1></div>");
    }

    private static void Row(StringBuilder page, string url, string text, string? icon = null, string? kind = null)
    {
        page.Append(kind == null ? "<li>" : $"<li class=\"{kind}\">").Append("<a href=\"").Append(E(url)).Append("\">");
        if (icon != null) page.Append($"<i class=\"{icon}\"></i>");
        page.Append(E(text)).Append(kind == null ? "<b></b></a></li>" : "</a></li>");
    }

    private static void Segment(StringBuilder page, Listing listing, string text, bool on) =>
        Link(page, listing.Url(), text, on ? " class=\"on\"" : "");

    private static void Arrow(StringBuilder page, string id, string title, MediaFile? to, Listing listing)
    {
        if (to == null) { page.Append($"<span class=\"arrow {id}\"><i></i></span>"); return; }
        page.Append($"<a class=\"arrow {id}\" id=\"{id}\" title=\"{title}\" href=\"")
            .Append(E(listing.Url("/view", ("f", to.FilePath)))).Append('"');
        if (to.Type == "image")
            page.Append(" data-img=\"").Append(E(PictureUrl(to.FilePath, to.Modified, PhotoSize))).Append('"');
        page.Append("><i></i></a>");
    }

    private static void Fact(StringBuilder page, string name, string? value)
    {
        if (!string.IsNullOrWhiteSpace(value))
            page.Append("<li class=\"fact\"><em>").Append(name).Append("</em> ").Append(E(value)).Append("</li>");
    }

    private static string Title(Listing listing) =>
        listing.Folder != null ? FolderName(listing.Folder)
        : !string.IsNullOrWhiteSpace(listing.Query) ? listing.Query.Trim()
        : listing.Favorites ? "Улюблені" : "Усі фото";

    private static int Number(string? text) =>
        int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : 0;

    private static string SizeLabel(long bytes)
    {
        if (bytes < 100 * 1024) return $"{Math.Max(1, bytes / 1024)} КБ";
        var mb = bytes / 1048576.0;
        var text = mb >= 1000 ? (mb / 1024).ToString("0.0", CultureInfo.InvariantCulture) + " ГБ"
            : mb.ToString(mb >= 10 ? "0" : "0.0", CultureInfo.InvariantCulture) + " МБ";
        return text.Replace('.', ',');
    }

    private static string DayLabel(DateTime date) => $"{date.Day} {Months[date.Month - 1]} {date.Year}";

    private static string FolderName(string path)
    {
        var name = Path.GetFileName(Path.TrimEndingDirectorySeparator(path));
        return name.Length > 0 ? name : path;
    }

    private static string PictureUrl(string path, DateTime modified, int size) =>
        $"/img?f={Uri.EscapeDataString(path)}&size={size}&v={modified.Ticks:x}";

    private static string OriginalUrl(string path) => $"/file?f={Uri.EscapeDataString(path)}";

    private static string Anchor(string path) =>
        "p" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path)))[..12];

    private static Task NotFound(HttpContext ctx) =>
        Message(ctx, 404, "Не знайдено", "Такої папки чи файлу в бібліотеці немає.");

    private static Task Message(HttpContext ctx, int status, string title, string text)
    {
        ctx.Response.StatusCode = status;
        return Page(ctx, title, Nav("MediaTagger", "/", "Початок").Append("<h2>").Append(E(title))
            .Append("</h2><p class=\"note\">").Append(E(text)).Append("</p>"));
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
