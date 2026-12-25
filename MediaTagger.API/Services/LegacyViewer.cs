using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.RegularExpressions;
using System.Text.Unicode;
using MediaTagger.API.Models;
using Microsoft.AspNetCore.Http.Features;
using EntityTagHeaderValue = Microsoft.Net.Http.Headers.EntityTagHeaderValue;

namespace MediaTagger.API.Services;

/// <summary>
/// Looking through the library in a browser too old for the React page (Safari on iOS 6):
/// plain pages made here, on a port of their own, that look the way iOS 6 or iOS 7 did.
/// The API itself does not answer on it; what the pages can change is in LegacyViewer.Edit.cs.
/// </summary>
public sealed partial class LegacyViewer
{
    public const int PageSize = 60;
    private const int TileHeight = 96;
    /// <summary>A panorama gets a lower tile rather than one wider than a phone.</summary>
    private const int TileMaxWidth = 288;
    /// <summary>Twice the tile for a Retina screen, and small enough for 60 of them to fit an old phone's memory.</summary>
    private const int TileSize = 240;
    /// <summary>
    /// The same tile for a phone with a small screen, where a square is 80 points wide: cut square
    /// here, so nothing is sent or kept in memory that the page would only hide.
    /// </summary>
    private const int SquareSize = 160;
    /// <summary>For lists of names, which show hundreds of covers at once.</summary>
    private const int CoverSize = 100;
    /// <summary>A 4:3 photo stays under the 2 megapixels the oldest devices decode at full detail.</summary>
    private const int PhotoSize = 1600;
    /// <summary>The longest side of the screens of the iPhone 4 and 5; an iPad 2 takes the second. A larger screen gets <see cref="PhotoSize"/>.</summary>
    private const int SmallPhotoSize = 960, MediumPhotoSize = 1136;
    /// <summary>The script writes here how many pixels the longer side of the screen has.</summary>
    private const string ScreenCookie = "mediatagger_screen";
    /// <summary>Anything shorter fits one packet as it is.</summary>
    private const int MinZippedBytes = 1200;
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
    private static readonly Dictionary<string, (byte[] Content, string Type)> Assets = new()
    {
        ["/base.css"] = (Asset("base.css"), "text/css; charset=utf-8"),
        ["/ios6.css"] = (Asset("ios6.css"), "text/css; charset=utf-8"),
        ["/ios7.css"] = (Asset("ios7.css"), "text/css; charset=utf-8"),
        ["/viewer.js"] = (Asset("viewer.js"), "application/javascript; charset=utf-8"),
        ["/apple-touch-icon.png"] = (Asset("apple-touch-icon.png"), "image/png")
    };
    private static readonly string AssetVersion =
        Convert.ToHexString(SHA256.HashData(Assets.Values.SelectMany(a => a.Content).ToArray()))[..12];

    // Tab bar pictures, 30 by 30. Drawn in the page, so they take the colour of the look.
    private static readonly Dictionary<string, string> Glyphs = new()
    {
        ["photos"] = "M3 6h24v18H3zM5.5 8.5v11l6-6 4.5 4.5 3-3 5.5 5.5v-12zM20 10a2 2 0 1 0 .01 0z",
        ["folders"] = "M3 7q0-2 2-2h6l3 3h11q2 0 2 2v13q0 2-2 2H5q-2 0-2-2z",
        ["favorites"] = "M15 26C6 19 3 15.500 3 11a6 6 0 0 1 12-2.500A6 6 0 0 1 27 11c0 4.500-3 8-12 15z",
        ["library"] = "M7 3h16v2H7zM5 7h20v2H5zM3 11h24v14H3zM5.500 13.500v9l5-5 3 3 5-5 6 6v-8z",
        ["trash"] = "M12 3h6l1 2h6v3H5V5h6zM7 10h16l-1.500 17h-13zM11 13l.7 11h1.600l-.6-11zM17.300 13l-.6 11h1.600l.7-11z",
        ["search"] = "M13 4a9 9 0 1 0 5.200 16.300l5.800 5.700 2.200-2.200-5.700-5.800A9 9 0 0 0 13 4zm0 3a6 6 0 1 1 0 12 6 6 0 0 1 0-12z",
        ["settings"] = "M13 3h4l.7 3.200 2.300 1 2.800-1.800 2.800 2.800-1.800 2.800 1 2.300 3.200.7v4l-3.200.7-1 2.300 1.800 2.800-2.800 2.800-2.800-1.800-2.300 1-.7 3.200h-4l-.7-3.200-2.300-1-2.800 1.800-2.800-2.800 1.800-2.800-1-2.300L2 18v-4l3.200-.7 1-2.300-1.800-2.800 2.800-2.800 2.800 1.800 2.300-1zM15 11a5 5 0 1 0 .01 0z"
    };

    private readonly FileSystemService _files;
    private readonly LibraryScope _scope;
    private readonly SettingsService _settings;
    private readonly ThumbnailService _thumbnails;
    private readonly PictureSizeReader _sizes;
    private readonly TagsService _tags;
    private readonly FaceRecognitionService _faces;
    private readonly FaceStore _faceStore;
    private readonly PlaceSuggestionService _places;
    private readonly MediaRename _rename;
    private readonly MediaTrash _trash;
    private readonly OldDeviceVideo _video;
    private readonly MediaUpload _upload;
    /// <summary>Signs forms where there is no key to sign them with.</summary>
    private readonly string _secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
    private readonly ILogger<LegacyViewer> _logger;

    public LegacyViewer(FileSystemService files, LibraryScope scope, SettingsService settings, ThumbnailService thumbnails,
        PictureSizeReader sizes, TagsService tags, FaceRecognitionService faces, FaceStore faceStore, PlaceSuggestionService places,
        MediaRename rename, MediaTrash trash, OldDeviceVideo video, MediaUpload upload, ILogger<LegacyViewer> logger)
    {
        _files = files;
        _scope = scope;
        _settings = settings;
        _thumbnails = thumbnails;
        _sizes = sizes;
        _tags = tags;
        _faces = faces;
        _faceStore = faceStore;
        _places = places;
        _rename = rename;
        _trash = trash;
        _video = video;
        _upload = upload;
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
        catch (TagsFileUnreadableException ex)
        {
            _logger.LogWarning("Viewer edit refused: {Msg}", ex.Message);
            await Message(ctx, 409, "Теги не збережено", "Файл _tags.json у цій папці пошкоджено. Виправте його на ПК.");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException && !ctx.Response.HasStarted)
        {
            _logger.LogWarning("Viewer request failed: {Msg}", ex.Message);
            await Message(ctx, 500, "Не вдалося дістатися файлів", "Можливо, диск із фото не підключено або файл зайнятий.");
        }
    }

    private Task Route(HttpContext ctx, string? key, byte[]? certificate)
    {
        var path = ctx.Request.Path.Value ?? "/";
        // How the pages look is not a secret, and it is asked before the key.
        if (path == "/settings" && HttpMethods.IsPost(ctx.Request.Method)) return SaveLook(ctx);
        if (path == "/login" && HttpMethods.IsPost(ctx.Request.Method)) return Login(ctx, key, certificate != null);
        // Picked files come in a form because an address cannot hold hundreds of paths.
        var picked = path == "/save" && HttpMethods.IsPost(ctx.Request.Method);
        var change = path is "/tag" or "/rename" or "/picked" or "/faces" or "/face" or "/places" && HttpMethods.IsPost(ctx.Request.Method);
        var upload = path == "/upload" && HttpMethods.IsPost(ctx.Request.Method);
        if (!picked && !change && !upload && !HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
        {
            ctx.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return Task.CompletedTask;
        }

        if (Assets.TryGetValue(path, out var asset)) return Static(ctx, asset.Content, asset.Type);
        // Only the public half; the device needs it before it trusts this address.
        if (path == "/certificate.cer" && certificate != null)
            return Results.Bytes(certificate, "application/x-x509-ca-cert").ExecuteAsync(ctx);

        var file = ctx.Request.Query["f"].ToString();
        // iOS plays a video in another process, which may come without the page's cookie.
        var signed = path is "/video" or "/video.m3u8" or "/video.ts" && key != null
            && Same(ctx.Request.Query["s"].ToString(), Sign(key, "video:" + file));
        var known = key == null || signed || Same(ctx.Request.Cookies[CookieName], Sign(key, "session"));
        if (!Look.IsChosen(ctx) && path is "/" or "/list" or "/view" or "/search" or "/settings" or "/library")
            return Welcome(ctx, known ? StatusCodes.Status200OK : StatusCodes.Status401Unauthorized);
        if (!known)
            return LoginPage(ctx, StatusCodes.Status401Unauthorized, null, certificate != null);

        ctx.Items["secret"] = key ?? _secret;
        if (change) return Change(ctx, path);
        if (upload) return Upload(ctx);
        return path switch
        {
            "/" => Home(ctx),
            "/list" => List(ctx),
            "/search" => Search(ctx),
            "/settings" => Settings(ctx, certificate != null),
            "/view" => View(ctx, file, key, certificate != null),
            "/library" => Library(ctx),
            "/recaps" => Recaps(ctx),
            "/faces" => Faces(ctx),
            "/unnamed" => Unnamed(ctx),
            "/photo-faces" => PhotoFaces(ctx, file),
            "/places" => Places(ctx),
            "/tag" => Tag(ctx, file),
            "/rename" => RenamePage(ctx, file),
            "/crop" => Crop(ctx, file),
            "/video.m3u8" => Playlist(ctx, file, key),
            "/video.ts" => Piece(ctx, file),
            "/upload" => UploadPage(ctx),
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
        var page = Nav("Папки").Append("<ul class=\"group\">");
        foreach (var root in _scope.Roots())
            Row(page, new Listing(root, false, null, false, false).Url(), FolderName(root), "folder");
        page.Append("</ul>");
        return Page(ctx, "MediaTagger", page, tab: "folders");
    }

    private static Task Search(HttpContext ctx) =>
        Page(ctx, "Пошук", SearchBar(Nav("Пошук"), "")
            .Append("<p class=\"note\">Шукає за іменем, місцем, компанією, альбомом і назвою файлу. Списки імен і місць — у бібліотеці.</p>"), tab: "search");

    private static StringBuilder SearchBar(StringBuilder page, string text) =>
        page.Append("<form class=\"search\" action=\"/list\" method=\"get\"><input type=\"search\" name=\"q\" autocorrect=\"off\" ")
            .Append("placeholder=\"Пошук\" value=\"").Append(E(text)).Append("\"></form>");

    private async Task List(HttpContext ctx)
    {
        var listing = Listing.From(ctx.Request.Query);
        if (listing.Folder != null && !IsLibraryFolder(listing.Folder)) { await NotFound(ctx); return; }

        var files = Files(listing, out var hidden);
        var pages = Math.Max(1, (files.Count + PageSize - 1) / PageSize);
        var number = Math.Clamp(Number(ctx.Request.Query["page"]), 1, pages);
        var shown = files.Skip((number - 1) * PageSize).Take(PageSize).ToList();
        var folders = listing.Folder != null && !listing.Deep && number == 1
            ? SubFolders(listing.Folder) : new List<string>();
        var square = Look.Of(ctx).Square;
        var cut = square && Screen(ctx) is > 0 and <= MediumPhotoSize;
        // A tile that comes cut already needs no proportions.
        var sizes = cut ? new Dictionary<string, PictureSize>() : await SizesOf(shown, ctx.RequestAborted);

        // The script takes the blocks "less", "files" and "more" out of the next page and
        // puts them into this one; without it the links simply open that page.
        var blocks = new StringBuilder("<div id=\"less\">");
        if (number > 1)
        {
            blocks.Append("<ul class=\"group\">");
            Row(blocks, listing.Url("/list", ("page", $"{number - 1}")), "Показати попередні", null, "action");
            blocks.Append("</ul>");
        }
        else if (folders.Count > 0)
        {
            blocks.Append("<ul class=\"group folders\">");
            foreach (var folder in folders)
                Row(blocks, new Listing(folder, false, null, false, listing.Oldest).Url(), FolderName(folder), "folder");
            blocks.Append("</ul>");
        }
        blocks.Append("</div><div id=\"files\"").Append(square ? " class=\"square\"" : "").Append('>');
        DateTime? day = null;
        foreach (var file in shown)
        {
            if (day != file.Date.Date)
            {
                if (day != null) blocks.Append("</div></div>");
                day = file.Date.Date;
                blocks.Append("<div class=\"day\"><h3>").Append(DayLabel(file.Date)).Append("</h3><div class=\"tiles\">");
            }
            Tile(blocks, file, listing, sizes, square, cut);
        }
        if (day != null) blocks.Append("</div></div>");
        blocks.Append("</div><div id=\"more\">");
        if (number < pages)
        {
            blocks.Append("<ul class=\"group\">");
            Row(blocks, listing.Url("/list", ("page", $"{number + 1}")), "Показати ще", null, "action");
            blocks.Append("</ul>");
        }
        else if (files.Count > 0)
        {
            // The line Photos ends an album with.
            var videos = files.Count(f => f.Type == "video");
            blocks.Append($"<p class=\"count\">{files.Count - videos} фото, {videos} відео{(hidden > 0 ? $", приховано: {hidden}" : "")}</p>");
        }
        else if (hidden > 0) blocks.Append($"<p class=\"count\">Приховано: {hidden}. Ці фото є в бібліотеці, в альбомах</p>");
        else if (folders.Count == 0) blocks.Append("<p class=\"count\">Фото й відео тут немає</p>");
        // Its folders are in the left pane then, so this side would be empty.
        else blocks.Append("<p class=\"count aside\">Виберіть папку ліворуч</p>");
        blocks.Append("</div>");

        if (ctx.Request.Query.ContainsKey("part"))
        {
            await Page(ctx, Title(listing), blocks);
            return;
        }

        var parent = Parent(listing.Folder);
        var pick = files.Count > 0
            // The script shows it: picking on the page needs one.
            ? "<a class=\"button right\" id=\"pick\" href=\"#\" style=\"display:none\">Вибрати</a>" : "";
        var page = new StringBuilder();
        if (listing.Folder != null) Master(page, listing, folders);
        page.Append("<div id=\"detail\">");
        page.Append(listing.By != null || listing.Favorites ? Nav(Title(listing), Above(listing).Url, Above(listing).Text, pick)
            : listing.Folder == null ? Nav(Title(listing), right: pick)
            : Nav(Title(listing), parent != null ? new Listing(parent, false, null, false, listing.Oldest).Url() : "/",
                parent != null ? FolderName(parent) : "Папки", pick));
        if (listing.Query != null) SearchBar(page, listing.Query);

        page.Append("<div class=\"tools\"><div class=\"segments\">");
        Segment(page, listing with { Oldest = false }, "Нові", !listing.Oldest);
        Segment(page, listing with { Oldest = true }, "Старі", listing.Oldest);
        page.Append("</div>");
        if (listing.Folder != null)
        {
            page.Append(" <div class=\"segments\">");
            Segment(page, listing with { Deep = false }, "Папка", !listing.Deep);
            Segment(page, listing with { Deep = true }, "З підпапками", listing.Deep);
            page.Append("</div> <div class=\"segments\">");
            Link(page, "/upload?p=" + Uri.EscapeDataString(listing.Folder), "+", " title=\"Додати фото з цього пристрою\"");
            page.Append("</div>");
        }
        page.Append("</div>").Append(blocks);
        if (files.Count > 0)
        {
            var all = E(listing.Url("/save"));
            page.Append($"<noscript><p class=\"note\"><a href=\"{all}\">Зберегти всі ({files.Count})</a></p></noscript>")
                .Append("<form class=\"bottom\" id=\"tray\" action=\"/picked\" method=\"post\" style=\"display:none\" ")
                .Append($"data-all=\"{all}\" data-count=\"{files.Count}\">").Append(Hidden("token", Token(ctx))).Append("<input type=\"hidden\" name=\"back\" value=\"")
                .Append(E(listing.Url("/list", ("page", $"{number}")))).Append("\"><div id=\"picked\"></div>")
                .Append("<a class=\"button\" id=\"pick-all\" href=\"#\">Усі показані</a>")
                .Append("<button class=\"button blue right\" id=\"pick-save\" type=\"submit\">Зберегти</button></form>");
        }
        page.Append("</div>");
        await Page(ctx, Title(listing), page, listing.Folder != null ? "list split" : "list",
            listing.Folder != null ? "folders" : listing.Query != null ? "search" : listing.Favorites || listing.By != null ? "library" : "photos");
    }

    /// <summary>
    /// The left side of the iPad's split view: the folders at this level. Held sideways it is
    /// always there; upright it opens as a popover from the back button. A phone never shows it.
    /// </summary>
    private void Master(StringBuilder page, Listing listing, List<string> folders)
    {
        var level = folders.Count > 0 ? listing.Folder : Parent(listing.Folder);
        var items = folders.Count > 0 ? folders : level != null ? SubFolders(level) : _scope.Roots().ToList();
        var above = Parent(level);
        page.Append("<div id=\"master\">").Append(level == null ? Nav("Папки", id: "")
            : Nav(FolderName(level), above != null ? new Listing(above, false, null, false, listing.Oldest).Url() : "/",
                above != null ? FolderName(above) : "Папки", id: ""));
        page.Append("<ul class=\"plain\">");
        foreach (var item in items)
            Row(page, new Listing(item, false, null, false, listing.Oldest).Url(), FolderName(item), "folder",
                StoredPath.Same(item, listing.Folder!) ? "current" : null);
        page.Append("</ul></div>");
    }

    /// <summary>The library page a listing was opened from.</summary>
    private static (string Url, string Text) Above(Listing listing) =>
        listing.By == "recap" ? ("/recaps", "Спогади")
        : LibraryKinds.FirstOrDefault(k => k.By == listing.By) is { Kind: not null } kind ? ("/library?kind=" + kind.Kind, kind.Title)
        : ("/library", "Назад");

    /// <summary>The folder above, unless that is outside the library.</summary>
    private string? Parent(string? folder)
    {
        var parent = folder == null ? null : Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(folder));
        return parent != null && _scope.Allows(parent) ? parent : null;
    }

    private static void Tile(StringBuilder page, MediaFile file, Listing listing, Dictionary<string, PictureSize> sizes,
        bool square, bool cut)
    {
        page.Append("<a class=\"tile\" id=\"").Append(Anchor(file.FilePath)).Append("\" data-f=\"").Append(E(file.FilePath))
            .Append("\" href=\"").Append(E(listing.Url("/view", ("f", file.FilePath)))).Append("\"><span class=\"picture\"><img src=\"")
            .Append(E(PictureUrl(file.FilePath, file.Modified, cut ? SquareSize : TileSize))).Append('"');
        var known = sizes.TryGetValue(file.FilePath, out var size);
        if (square) page.Append($" style=\"{SquareCrop(known ? size : null)}\"");
        else if (known)
        {
            var (width, height) = TileBox(size!);
            page.Append($" width=\"{width}\" height=\"{height}\"");
        }
        else page.Append($" height=\"{TileHeight}\"");
        page.Append(" alt=\"").Append(E(file.FileName)).Append("\"></span>");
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

    /// <summary>
    /// Centres the picture in a square and lets the sides run over. Written out for each one,
    /// because the browsers this is for have no object-fit.
    /// </summary>
    public static string SquareCrop(PictureSize? size)
    {
        static string Percent(double value) => value.ToString("0.##", CultureInfo.InvariantCulture) + "%";
        if (size == null || size.Width == size.Height) return "width:100%;height:100%";
        var ratio = (double)size.Width / size.Height;
        return ratio > 1
            ? $"width:{Percent(ratio * 100)};height:100%;left:{Percent((1 - ratio) * 50)}"
            : $"width:100%;height:{Percent(100 / ratio)};top:{Percent((1 - 1 / ratio) * 50)}";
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
            // A tag taken off, and the photo is no longer in the listing it was opened from.
            if (Find(path) is not { } alone)
            {
                await Message(ctx, 404, "Файлу тут уже немає", "Поверніться до списку й відкрийте його ще раз.");
                return;
            }
            files = new List<MediaFile> { alone };
            index = 0;
        }

        var file = files[index];
        var before = index > 0 ? files[index - 1] : null;
        var after = index < files.Count - 1 ? files[index + 1] : null;
        var size = (await SizesOf(new[] { file }, ctx.RequestAborted)).GetValueOrDefault(file.FilePath);
        var back = listing.Url("/list", ("page", $"{index / PageSize + 1}")) + "#" + Anchor(file.FilePath);

        var here = listing.Url("/view", ("f", file.FilePath));
        var rest = after ?? before;
        var page = new StringBuilder(Open(ctx, "/picked")).Append(Hidden("f", file.FilePath)).Append(Hidden("back", here))
            .Append(Hidden("after", rest != null ? listing.Url("/view", ("f", rest.FilePath)) : listing.Url()))
            .Append(Nav($"{index + 1} з {files.Count}", back, Title(listing)));
        page.Append("<div class=\"stage\" id=\"stage\">");
        var box = size == null ? "" : $" data-w=\"{size.Width}\" data-h=\"{size.Height}\"";
        var fits = PhotoSizeFor(ctx);
        // The script loads it when the photo is zoomed into.
        var larger = fits < PhotoSize && (size == null || Math.Max(size.Width, size.Height) > fits);
        var picture = E(PictureUrl(file.FilePath, file.Modified, fits));
        var facts = file.Type == "video" ? await _video.FactsAsync(file.FilePath) : null;
        // Without FFmpeg nobody can look inside, and the name is all there is to go by.
        var original = file.Type == "video" && PlayableVideo.Contains(Path.GetExtension(file.FilePath)) && (facts?.PlaysAsIs ?? true);
        var playable = original || facts != null;
        var converted = facts != null && (!original || Look.Of(ctx).Convert || ctx.Request.Query["convert"] == "1");
        if (playable)
        {
            // The address holds a signature, and one that is the same every time must not be
            // compressed together with text from the request.
            ctx.Items["plain"] = true;
            var source = E((converted ? "/video.m3u8?" : "/video?") + VideoQuery(file.FilePath, key));
            page.Append($"<video id=\"media\" controls preload=\"none\" width=\"320\" height=\"240\"{box} poster=\"{picture}\" src=\"{source}\"");
            // Should the device refuse the original after all, the script goes over to this one.
            if (!converted && facts != null) page.Append($" data-alt=\"{E("/video.m3u8?" + VideoQuery(file.FilePath, key))}\"");
            page.Append("></video>");
        }
        else
        {
            if (larger) box += $" data-full=\"{E(PictureUrl(file.FilePath, file.Modified, PhotoSize))}\"";
            page.Append($"<img id=\"media\"{box} src=\"{picture}\" alt=\"{E(file.FileName)}\">");
        }
        page.Append("</div><div class=\"bottom\">");
        Arrow(page, "prev", "Попереднє", before, listing, fits);
        BarButton(page, file.Tags.Favorite ? "unfavorite" : "favorite", "favorites",
            file.Tags.Favorite ? "Прибрати з улюблених" : "До улюблених", file.Tags.Favorite);
        BarButton(page, "delete", "trash", "Видалити", false);
        Arrow(page, "next", "Наступне", after, listing, fits);
        page.Append("</div>");

        var tags = file.Tags;
        page.Append("<ul class=\"group\">");
        var way = $"?f={Uri.EscapeDataString(file.FilePath)}&back={Uri.EscapeDataString(here)}";
        void Edit(string kind, string name, string? value) => Fact(page, name, value, $"/tag{way}&kind={kind}");
        Edit("people", "Люди", string.Join(", ", tags.People));
        Edit("place", "Місце", tags.Place);
        Edit("groups", "Компанії", string.Join(", ", tags.Groups));
        Edit("albums", "Альбоми", string.Join(", ", tags.Albums));
        Edit("photographer", "Фотограф", tags.Photographer);
        Edit("notes", "Нотатки", tags.Notes);
        Edit("date", "Дата", DayLabel(file.Date) + file.Date.ToString(", HH:mm", CultureInfo.InvariantCulture));
        Edit("coordinates", "Координати", tags.Coordinates is { } at ? Point(at) : "");
        Fact(page, "Файл", file.FileName, "/rename" + way);
        if (!string.IsNullOrWhiteSpace(file.Exif?.Camera))
            page.Append("<li class=\"fact\"><em>Камера</em> ").Append(E(file.Exif.Camera)).Append("</li>");
        page.Append("</ul><ul class=\"group\">");
        Row(page, "/photo-faces" + way, "Обличчя на фото");
        // iOS opens this address in Maps by itself.
        if (tags.Coordinates is { } spot) Row(page, "http://maps.apple.com/?ll=" + Point(spot).Replace(" ", "") + "&q=" + Point(spot).Replace(" ", ""), "Показати на мапі");
        page.Append("<li><button type=\"submit\" name=\"do\" value=\"move\">Перемістити в папку<i class=\"more\"></i></button></li></ul>");
        if (file.Type == "image")
        {
            page.Append("<ul class=\"group\">");
            Row(page, OriginalUrl(file.FilePath), $"Оригінал ({SizeLabel(file.Size)})", null, "action");
            if (larger) Do(page, "save", "Зберегти копію для «Фото»");
            page.Append("</ul><p class=\"note\">").Append(larger
                ? $"Тут фото під розмір екрана. Копія для «Фото» більша, до {PhotoSize} точок."
                : "Щоб зберегти, утримуйте палець на фото й виберіть «Зберегти зображення».").Append("</p>");
        }
        else if (playable)
        {
            page.Append("<p class=\"note\">").Append(converted ? "Відео перетворюється на 720p під час перегляду, тож починається за кілька секунд."
                : facts != null ? $"Це оригінал. Не відтворюється? <a href=\"{E(here + "&convert=1")}\">Перетворити</a>."
                : "Старі пристрої відтворюють лише H.264 до 1080p.");
            if (offerCertificate)
                page.Append(" Якщо не йде жодне відео, <a href=\"/certificate.cer\">встановіть сертифікат</a>.");
            page.Append("</p>");
        }
        else page.Append("<p class=\"note\">Відео не вдалося прочитати, тож тут лише кадр.</p>");
        page.Append("</form>");
        await Page(ctx, file.FileName, page, "view", zoom: true);
    }

    // ── Look ─────────────────────────────────────────────────────────────────

    /// <summary>How the pages look on this device. It is kept there, in cookies, and nowhere else.</summary>
    private sealed record Look(bool Flat, bool Dark, bool Square, bool Convert)
    {
        public const string VideoCookie = "mediatagger_video";
        public const string LookCookie = "mediatagger_look", ThemeCookie = "mediatagger_theme", TilesCookie = "mediatagger_tiles";

        public static bool IsChosen(HttpContext ctx) => ctx.Request.Cookies[LookCookie] is "6" or "7";

        public static Look Of(HttpContext ctx) => new(
            IsChosen(ctx) ? ctx.Request.Cookies[LookCookie] == "7" : !IsOldSystem(ctx),
            ctx.Request.Cookies[ThemeCookie] == "dark",
            ctx.Request.Cookies[TilesCookie] != "whole", ctx.Request.Cookies[VideoCookie] == "convert");

        /// <summary>iOS 6 and before call themselves "CPU iPhone OS 6_1 like Mac OS X", on an iPad "CPU OS 6_1".</summary>
        public static bool IsOldSystem(HttpContext ctx) =>
            Regex.Match(ctx.Request.Headers.UserAgent.ToString(), @"\bOS (\d+)_") is { Success: true } match
            && Number(match.Groups[1].Value) < 7;
    }

    /// <summary>Stores one choice and goes back to the page it was made on.</summary>
    private static async Task SaveLook(HttpContext ctx)
    {
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = MaxLoginBytes;
        IFormCollection form;
        try { form = await ctx.Request.ReadFormAsync(ctx.RequestAborted); }
        catch (Exception ex) when (ex is InvalidOperationException or InvalidDataException or BadHttpRequestException)
        {
            ctx.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        void Keep(string field, string cookie, params string[] allowed)
        {
            var value = form[field].ToString();
            if (allowed.Contains(value)) ctx.Response.Cookies.Append(cookie, value, DeviceCookie(ctx));
        }
        Keep("look", Look.LookCookie, "6", "7");
        Keep("theme", Look.ThemeCookie, "light", "dark");
        Keep("tiles", Look.TilesCookie, "square", "whole");
        Keep("video", Look.VideoCookie, "original", "convert");
        var next = form["next"].ToString();
        // The first visit goes on to the start; nothing else may send the browser anywhere.
        ctx.Response.Redirect(next == "/" ? "/" : "/settings");
    }

    private static CookieOptions DeviceCookie(HttpContext ctx) => new()
    {
        HttpOnly = true, Secure = ctx.Request.IsHttps, SameSite = SameSiteMode.Lax,
        Path = "/", MaxAge = TimeSpan.FromDays(365), Expires = DateTimeOffset.UtcNow.AddDays(365)
    };

    /// <summary>The first visit: which of the two looks to use. Asked once, before anything else.</summary>
    private static Task Welcome(HttpContext ctx, int status)
    {
        ctx.Response.StatusCode = status;
        var old = Look.IsOldSystem(ctx);
        var page = Nav("MediaTagger").Append("<h2 class=\"ask\">Який вигляд вам більше до вподоби?</h2>")
            .Append("<form class=\"choices\" action=\"/settings\" method=\"post\"><input type=\"hidden\" name=\"next\" value=\"/\">");
        void Choice(string value, string name, string about)
        {
            page.Append($"<button class=\"choice look{value}\" type=\"submit\" name=\"look\" value=\"{value}\"><span class=\"phone\">")
                .Append("<span class=\"p-nav\">Папки</span><span class=\"p-row\">Відпустка</span><span class=\"p-row\">Родина</span>")
                .Append("<span class=\"p-row\">Котики</span><span class=\"p-tabs\"></span></span><strong>")
                .Append(name).Append("</strong><em>").Append(about).Append("</em></button>");
        }
        Choice("6", "iOS 6", "Об’ємні кнопки й текстури");
        Choice("7", "iOS 7–9", "Плаский і світлий");
        page.Append("</form><p class=\"note\">").Append(old ? "Ваш пристрій виглядає як iOS 6. " : "")
            .Append("Змінити можна будь-коли в параметрах.</p>");
        return Page(ctx, "MediaTagger", page, "welcome");
    }

    private static Task Settings(HttpContext ctx, bool offerCertificate)
    {
        var look = Look.Of(ctx);
        var page = Nav("Параметри").Append("<form action=\"/settings\" method=\"post\"><h2>Вигляд</h2><ul class=\"group\">");
        void Option(string value, string text, bool on) =>
            page.Append(on ? "<li class=\"checked\">" : "<li>").Append($"<button type=\"submit\" name=\"look\" value=\"{value}\">")
                .Append(text).Append("<b></b></button></li>");
        void Switch(string name, string text, bool on, string whenOn, string whenOff) =>
            page.Append("<li class=\"option\">").Append(text).Append($"<button class=\"switch{(on ? " on" : "")}\" type=\"submit\" ")
                .Append($"name=\"{name}\" value=\"{(on ? whenOff : whenOn)}\" title=\"{text}: {(on ? "увімкнено" : "вимкнено")}\"><i></i></button></li>");
        Option("6", "iOS 6", !look.Flat);
        Option("7", "iOS 7–9", look.Flat);
        page.Append("</ul><ul class=\"group\">");
        Switch("theme", "Темна тема", look.Dark, "dark", "light");
        Switch("tiles", "Квадратні мініатюри", look.Square, "square", "whole");
        page.Append("</ul><p class=\"note\">Без квадратних мініатюр фото у списку видно цілими.</p><h2>Відео</h2><ul class=\"group\">");
        Switch("video", "Завжди в 720p", look.Convert, "convert", "original");
        page.Append("</ul></form><p class=\"note\">Для iPhone 4, першого iPad і старіших, які не відтворюють 1080p, або для повільного Wi-Fi. ")
            .Append("HEVC, 4K та інші незнайомі формати перетворюються завжди. Параметри зберігаються лише на цьому пристрої.</p>");
        page.Append("<h2>Як застосунок</h2><p class=\"note\">У Safari натисніть кнопку «Поділитися» й виберіть «На початковий екран»: ")
            .Append("сторінка відкриватиметься з іконки на весь екран.</p>");
        if (offerCertificate)
        {
            page.Append("<ul class=\"group\">");
            Row(page, "/certificate.cer", "Встановити сертифікат");
            page.Append("</ul><p class=\"note\">Потрібен для відео і для запуску з початкового екрана.</p>");
        }
        return Page(ctx, "Параметри", page, tab: "settings");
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
    private async Task SavePicked(HttpContext ctx, IFormCollection? form = null)
    {
        form ??= await ReadForm(ctx, MaxPickBytes);
        if (form == null)
        {
            await Message(ctx, 400, "Забагато файлів", "Виберіть менше або збережіть увесь список.");
            return;
        }

        var files = form["f"].OfType<string>().Where(IsLibraryMedia).Select(p => new FileInfo(p))
            .Select(i => new Copy(i.FullName, i.Length, i.LastWriteTime)).ToList();
        var back = Local(form["back"], "/");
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
        var size = Number(ctx.Request.Query["size"]) switch
        {
            PhotoSize => PhotoSize, MediumPhotoSize => MediumPhotoSize, SmallPhotoSize => SmallPhotoSize,
            CoverSize => CoverSize, SquareSize => SquareSize, _ => TileSize
        };
        var picture = IsLibraryMedia(path)
            ? await _thumbnails.GetThumbnailPath(path, size, ctx.RequestAborted, square: size == SquareSize) : null;
        if (picture == null) { ctx.Response.StatusCode = StatusCodes.Status404NotFound; return; }
        // The address carries the file's modified time, so what is behind it does not change.
        ctx.Response.Headers.CacheControl = "private, max-age=31536000";
        var written = File.GetLastWriteTimeUtc(picture);
        await Results.File(picture, "image/jpeg", lastModified: written,
            entityTag: new EntityTagHeaderValue($"\"{written.Ticks:x}\"")).ExecuteAsync(ctx);
    }

    /// <summary>The longer side of the device's screen in its own pixels, or 0 before the script has said.</summary>
    private static int Screen(HttpContext ctx) => Number(ctx.Request.Cookies[ScreenCookie]);

    private static int PhotoSizeFor(HttpContext ctx) => Screen(ctx) switch
    {
        > 0 and <= SmallPhotoSize => SmallPhotoSize,
        > 0 and <= MediumPhotoSize => MediumPhotoSize,
        _ => PhotoSize
    };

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

    private static string VideoQuery(string path, string? key) =>
        "f=" + Uri.EscapeDataString(path) + (key == null ? "" : "&s=" + Sign(key, "video:" + path));

    /// <summary>The converted video, as a list of pieces that are made when they are asked for.</summary>
    private async Task Playlist(HttpContext ctx, string path, string? key)
    {
        if (!IsLibraryMedia(path) || await _video.FactsAsync(path) is not { } facts) { await NotFound(ctx); return; }
        ctx.Response.ContentType = "application/vnd.apple.mpegurl";
        ctx.Response.Headers.CacheControl = "private, no-cache";
        var query = VideoQuery(path, key);
        await ctx.Response.WriteAsync(OldDeviceVideo.Playlist(facts, n => $"video.ts?{query}&n={n}"), ctx.RequestAborted);
    }

    private async Task Piece(HttpContext ctx, string path)
    {
        var piece = IsLibraryMedia(path) && int.TryParse(ctx.Request.Query["n"], NumberStyles.None, CultureInfo.InvariantCulture, out var number)
            ? await _video.PieceAsync(path, number, ctx.RequestAborted) : null;
        if (piece == null) { ctx.Response.StatusCode = StatusCodes.Status404NotFound; return; }
        ctx.Response.Headers.CacheControl = "private, max-age=3600";
        await Results.File(piece, "video/MP2T", enableRangeProcessing: true).ExecuteAsync(ctx);
    }

    private List<MediaFile> Files(Listing listing) => Files(listing, out _);

    private List<MediaFile> Files(Listing listing, out int hidden)
    {
        var files = listing.By != null ? _files.Across(_scope.Roots()).Where(Keeps(listing)).ToList()
            : listing.Folder != null ? _files.GetMediaFiles(listing.Folder, listing.Deep)
            : _files.Search(new SearchRequest
            {
                RootPaths = _scope.Roots().ToList(),
                Query = listing.Query?.Trim(),
                Favorite = listing.Favorites ? true : null
            });
        // The same photos the gallery leaves out: a person, an album or a search shows them all.
        hidden = 0;
        if (listing is { By: null, Query: null, Favorites: false } && _settings.Get().HiddenAlbums is { Count: > 0 } albums)
        {
            var away = new HashSet<string>(albums, StringComparer.OrdinalIgnoreCase);
            var all = files.Count;
            files = files.Where(f => !f.Tags.Albums.Any(a => away.Contains(a.Trim()))).ToList();
            hidden = all - files.Count;
        }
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
                // These browsers cannot decrypt, so a secret folder is not offered at all.
                .Where(d => !LibraryIndex.IsSkippedFolder(Path.GetFileName(d)) && !SecretFolders.IsSecret(d))
                .OrderBy(d => d, StringComparer.CurrentCultureIgnoreCase).ToList();
        }
        catch (UnauthorizedAccessException) { return new List<string>(); }
    }

    private bool IsLibraryFolder(string path) =>
        !string.IsNullOrWhiteSpace(path) && _scope.Allows(path) && Directory.Exists(path) && !SecretFolders.IsSecret(path);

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
            ctx.Response.Cookies.Append(CookieName, Sign(key, "session"), DeviceCookie(ctx));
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
    private static StringBuilder Nav(string title, string? back = null, string backText = "", string right = "",
        string id = "bar")
    {
        var page = new StringBuilder(id.Length > 0 ? $"<div class=\"nav\" id=\"{id}\">" : "<div class=\"nav\">");
        if (back != null)
            page.Append("<a class=\"button back\" href=\"").Append(E(back)).Append("\"><b></b><span>").Append(E(backText)).Append("</span></a>");
        return page.Append(right).Append("<h1>").Append(E(title)).Append("</h1></div>");
    }

    private static void Row(StringBuilder page, string url, string text, string? icon = null, string? kind = null)
    {
        var css = icon != null ? $"iconed {kind}".TrimEnd() : kind;
        page.Append(css == null ? "<li>" : $"<li class=\"{css}\">").Append("<a href=\"").Append(E(url)).Append("\">");
        if (icon != null) page.Append($"<i class=\"{icon}\"></i>");
        page.Append(E(text)).Append(kind == "action" ? "</a></li>" : "<b></b></a></li>");
    }

    private static void Segment(StringBuilder page, Listing listing, string text, bool on) =>
        Link(page, listing.Url(), text, on ? " class=\"on\"" : "");

    private static void Arrow(StringBuilder page, string id, string title, MediaFile? to, Listing listing, int size)
    {
        if (to == null) { page.Append($"<span class=\"arrow {id}\"><i></i></span>"); return; }
        page.Append($"<a class=\"arrow {id}\" id=\"{id}\" title=\"{title}\" href=\"")
            .Append(E(listing.Url("/view", ("f", to.FilePath)))).Append('"');
        if (to.Type == "image")
            page.Append(" data-img=\"").Append(E(PictureUrl(to.FilePath, to.Modified, size))).Append('"');
        page.Append("><i></i></a>");
    }

    private static void BarButton(StringBuilder page, string act, string glyph, string title, bool on) =>
        page.Append($"<button class=\"tool{(on ? " lit" : "")}\" type=\"submit\" name=\"do\" value=\"{act}\" title=\"{title}\">")
            .Append($"<svg width=\"26\" height=\"26\" viewBox=\"0 0 30 30\"><path fill-rule=\"evenodd\" d=\"{Glyphs[glyph]}\"/></svg></button>");

    /// <summary>One thing known about the photo; a tap opens the page that changes it.</summary>
    private static void Fact(StringBuilder page, string name, string? value, string url) =>
        page.Append("<li class=\"tag\"><a href=\"").Append(E(url)).Append("\"><em>").Append(name).Append("</em>")
            .Append(string.IsNullOrWhiteSpace(value) ? "<span class=\"none\">—</span>" : E(value)).Append("<b></b></a></li>");

    private static string Title(Listing listing) =>
        listing.By == "recap" ? RecapBuilder.Kinds.FirstOrDefault(k => k.Id == listing.Name).Title ?? "Спогади"
        : listing.By != null ? listing.Name ?? ""
        : listing.Folder != null ? FolderName(listing.Folder)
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
        return Page(ctx, title, Nav("MediaTagger", "/", "Папки").Append("<h2>").Append(E(title))
            .Append("</h2><p class=\"note\">").Append(E(text)).Append("</p>"));
    }

    private static Task Page(HttpContext ctx, string title, StringBuilder body, string kind = "", string? tab = null, bool zoom = false)
    {
        var look = Look.Of(ctx);
        var css = look.Flat ? "ios7" : "ios6";
        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.CacheControl = "private, no-cache";
        // The script puts it into a page that has the rest already.
        if (ctx.Request.Query.ContainsKey("part")) return Send(ctx, Encoding.UTF8.GetBytes(body.ToString()));
        var page = new StringBuilder("<!DOCTYPE html><html lang=\"uk\"><head><meta charset=\"utf-8\"><title>").Append(E(title)).Append("</title>")
            // Only a photo is worth zooming; elsewhere a double tap would shift the bars.
            .Append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1").Append(zoom ? "" : ", maximum-scale=1, user-scalable=no").Append("\">")
            .Append("<meta name=\"format-detection\" content=\"telephone=no\">")
            .Append("<meta name=\"apple-mobile-web-app-capable\" content=\"yes\"><meta name=\"apple-mobile-web-app-title\" content=\"MediaTagger\">")
            .Append("<meta name=\"apple-mobile-web-app-status-bar-style\" content=\"").Append(look.Dark || !look.Flat ? "black" : "default").Append("\">")
            .Append($"<link rel=\"apple-touch-icon\" href=\"/apple-touch-icon.png?{AssetVersion}\">")
            .Append($"<link rel=\"stylesheet\" href=\"/base.css?{AssetVersion}\"><link rel=\"stylesheet\" href=\"/{css}.css?{AssetVersion}\"></head>")
            .Append($"<body class=\"{css}{(look.Dark ? " dark" : "")}{(tab != null ? " tabbed" : "")} {kind}\">").Append(body);
        if (tab != null) Tabs(page, tab, look);
        page.Append($"<script src=\"/viewer.js?{AssetVersion}\"></script></body></html>");
        return Send(ctx, Encoding.UTF8.GetBytes(page.ToString()));
    }

    /// <summary>
    /// Writes text, compressed for a browser that takes it. Safe over HTTPS because the one secret
    /// in it, the form token, is different every time; see <see cref="Token"/>.
    /// </summary>
    private static async Task Send(HttpContext ctx, byte[] text)
    {
        ctx.Response.Headers.Vary = "Accept-Encoding";
        if (text.Length >= MinZippedBytes && !ctx.Items.ContainsKey("plain")
            && ctx.Request.Headers.AcceptEncoding.ToString().Contains("gzip", StringComparison.OrdinalIgnoreCase))
        {
            using var zipped = new MemoryStream();
            using (var gzip = new GZipStream(zipped, CompressionLevel.Fastest, leaveOpen: true)) gzip.Write(text);
            text = zipped.ToArray();
            ctx.Response.Headers.ContentEncoding = "gzip";
        }
        ctx.Response.ContentLength = text.Length;
        if (!HttpMethods.IsHead(ctx.Request.Method)) await ctx.Response.Body.WriteAsync(text, ctx.RequestAborted);
    }

    private static void Tabs(StringBuilder page, string current, Look look)
    {
        // The selected picture of iOS 6 is a blue one with light from above.
        page.Append("<div class=\"tabs\"><svg width=\"0\" height=\"0\" style=\"position:absolute\"><defs>")
            .Append("<linearGradient id=\"lit\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#d5ecfc\"/>")
            .Append("<stop offset=\"1\" stop-color=\"#2084e4\"/></linearGradient><linearGradient id=\"unlit\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">")
            .Append("<stop offset=\"0\" stop-color=\"#a8a8a8\"/><stop offset=\"1\" stop-color=\"#6a6a6a\"/></linearGradient></defs></svg>");
        void Tab(string id, string url, string text)
        {
            var on = id == current;
            var fill = look.Flat ? "" : on ? " fill=\"url(#lit)\"" : " fill=\"url(#unlit)\"";
            page.Append(on ? "<a class=\"on\"" : "<a").Append($" href=\"{url}\"><svg width=\"30\" height=\"30\" viewBox=\"0 0 30 30\"{fill}>")
                .Append($"<path fill-rule=\"evenodd\" d=\"{Glyphs[id]}\"/></svg><span>{text}</span></a>");
        }
        Tab("photos", "/list", "Фото");
        Tab("folders", "/", "Папки");
        Tab("library", "/library", "Бібліотека");
        Tab("search", "/search", "Пошук");
        Tab("settings", "/settings", "Параметри");
        page.Append("</div>");
    }

    private static Task Static(HttpContext ctx, byte[] content, string type)
    {
        ctx.Response.Headers.CacheControl = "public, max-age=31536000";
        if (type.StartsWith("image/", StringComparison.Ordinal)) return Results.Bytes(content, type).ExecuteAsync(ctx);
        ctx.Response.ContentType = type;
        return Send(ctx, content);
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
        /// <summary>person, place, group, album or recap; <see cref="Name"/> says which one.</summary>
        public string? By { get; init; }
        public string? Name { get; init; }

        public static Listing From(IQueryCollection query)
        {
            var folder = query["p"].ToString();
            var search = query["q"].ToString();
            return new Listing(folder.Length > 0 ? folder : null, query["deep"] == "1",
                search.Length > 0 ? search : null, query["fav"] == "1", query["old"] == "1")
            {
                By = query["by"].ToString() is { Length: > 0 } by ? by : null, Name = query["name"]
            };
        }

        public string Url(string page = "/list", params (string Name, string Value)[] extra)
        {
            var parts = new List<(string Name, string Value)>();
            if (Folder != null) parts.Add(("p", Folder));
            if (Deep) parts.Add(("deep", "1"));
            if (Query != null) parts.Add(("q", Query));
            if (By != null) { parts.Add(("by", By)); parts.Add(("name", Name ?? "")); }
            if (Favorites) parts.Add(("fav", "1"));
            if (Oldest) parts.Add(("old", "1"));
            parts.AddRange(extra);
            return parts.Count == 0 ? page
                : page + "?" + string.Join("&", parts.Select(p => $"{p.Name}={Uri.EscapeDataString(p.Value)}"));
        }
    }
}
