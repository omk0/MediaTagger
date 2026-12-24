using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediaTagger.API.Models;
using Microsoft.AspNetCore.Http.Features;

namespace MediaTagger.API.Services;

/// <summary>
/// Changes made from the old-browser pages: tags, favorites, names, folders and deleting. All of
/// them are forms, answered with a redirect, and each form carries a token: these browsers know
/// nothing of SameSite, so another site could otherwise post a form here with the cookie.
/// </summary>
public sealed partial class LegacyViewer
{
    private const int MaxTextBytes = 256 * 1024;
    /// <summary>Tags used most, listed before the rest so that the usual ones need no scrolling.</summary>
    private const int FrequentTags = 12;
    private const string DateField = "yyyy-MM-ddTHH:mm";

    /// <summary>What one tag page edits. Lists hold several values; a photographer and a place are one each.</summary>
    private static readonly Dictionary<string, (string Title, string Add, bool Many)> Kinds = new()
    {
        ["people"] = ("Люди", "Знайти або додати людину", true),
        ["photographer"] = ("Фотограф", "Хто знімав", false),
        ["place"] = ("Місце", "Знайти або додати місце", false),
        ["groups"] = ("Компанії", "Знайти або додати компанію", true),
        ["albums"] = ("Альбоми", "Знайти або додати альбом", true)
    };

    private async Task Change(HttpContext ctx, string path)
    {
        var form = await ReadForm(ctx, path == "/picked" ? MaxPickBytes : MaxTextBytes);
        if (form == null)
        {
            await Message(ctx, 400, "Забагато файлів", "Виберіть менше й спробуйте ще раз.");
            return;
        }
        if (!IsToken(ctx, form["token"]))
        {
            await Message(ctx, 403, "Сторінка застаріла", "Відкрийте її ще раз і повторіть.");
            return;
        }
        await (path switch
        {
            "/tag" => SaveTag(ctx, form),
            "/rename" => Rename(ctx, form),
            "/faces" => AnswerFaces(ctx, form),
            "/face" => AnswerFace(ctx, form),
            "/places" => AnswerPlaces(ctx, form),
            _ => Picked(ctx, form)
        });
    }

    /// <summary>The form, or null when it is larger than it may be or not a form at all.</summary>
    private static async Task<IFormCollection?> ReadForm(HttpContext ctx, long maxBytes)
    {
        if (ctx.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = maxBytes;
        try
        {
            return await new FormFeature(ctx.Request, new FormOptions
            {
                ValueCountLimit = MaxPicked, BufferBodyLengthLimit = maxBytes
            }).ReadFormAsync(ctx.RequestAborted);
        }
        catch (Exception ex) when (ex is InvalidOperationException or InvalidDataException or BadHttpRequestException) { return null; }
    }

    // ── One photo ────────────────────────────────────────────────────────────

    /// <summary>One field of one photo, on a page of its own as in the iOS settings.</summary>
    private Task Tag(HttpContext ctx, string path)
    {
        if (!IsLibraryMedia(path) || Find(path) is not { } file) return NotFound(ctx);
        var kind = ctx.Request.Query["kind"].ToString();
        var back = Local(ctx.Request.Query["back"], "/view?f=" + Uri.EscapeDataString(path));
        var tags = file.Tags;
        var fields = Open(ctx, "/tag") + Hidden("f", path) + Hidden("kind", kind) + Hidden("back", back);
        if (Kinds.TryGetValue(kind, out var about))
        {
            var current = kind switch
            {
                "people" => tags.People, "groups" => tags.Groups, "albums" => tags.Albums,
                "place" => One(tags.Place), _ => One(tags.Photographer)
            };
            var near = kind == "place" && tags.Coordinates is { } at
                ? _places.GetNearest(_scope.Roots(), at.Lat, at.Lng).Select(p => (p.Place, Distance(p.Distance))).ToList()
                : new List<(string, string)>();
            return Page(ctx, about.Title, Picker(kind, current, near, fields, back, true));
        }

        var page = new StringBuilder();
        string title;
        switch (kind)
        {
            case "notes":
                title = "Нотатки";
                page.Append("<ul class=\"group\"><li><textarea class=\"field\" name=\"value\" rows=\"7\">").Append(E(tags.Notes)).Append("</textarea></li></ul>");
                break;
            case "date":
                title = "Дата";
                page.Append("<ul class=\"group\"><li><input class=\"field\" type=\"datetime-local\" name=\"value\" value=\"")
                    .Append(file.Date.ToString(DateField, CultureInfo.InvariantCulture)).Append("\"></li></ul>")
                    .Append(Hidden("was", file.Date.ToString(DateField, CultureInfo.InvariantCulture)))
                    .Append("<p class=\"note\">Порожнє поле повертає дату з самого файлу.</p>");
                break;
            case "coordinates":
                title = "Координати";
                var was = tags.Coordinates is { } c ? Point(c) : "";
                page.Append("<ul class=\"group\"><li><input class=\"field\" type=\"text\" name=\"value\" placeholder=\"50.4501, 30.5234\" autocorrect=\"off\" value=\"")
                    .Append(E(was)).Append("\"></li></ul>").Append(Hidden("was", was)).Append("<p class=\"note\">Широта й довгота через кому.</p>");
                break;
            default:
                return NotFound(ctx);
        }
        var body = new StringBuilder(fields).Append(Nav(title, back, "Фото", Done)).Append(page).Append("</form>");
        return Page(ctx, title, body);
    }

    private async Task SaveTag(HttpContext ctx, IFormCollection form)
    {
        var path = form["f"].ToString();
        if (!IsLibraryMedia(path)) { await NotFound(ctx); return; }
        var kind = form["kind"].ToString();
        var value = form["value"].ToString();
        Action<FileTags>? edit = null;

        if (Kinds.TryGetValue(kind, out var about))
        {
            var chosen = Chosen(form, kind);
            // Only what was ticked or cleared here changes, so a tag added meanwhile on the PC stays.
            var before = form["was"].OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
            List<string> Merge(List<string> now) => now
                .Where(t => !before.Contains(t) || chosen.Contains(t, StringComparer.OrdinalIgnoreCase))
                .Concat(chosen).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            edit = kind switch
            {
                "people" => t => t.People = Merge(t.People),
                "groups" => t => t.Groups = Merge(t.Groups),
                "albums" => t => t.Albums = Merge(t.Albums),
                "place" => t => t.Place = chosen.FirstOrDefault() ?? "",
                // Blank means nobody on purpose, so the default one is not offered again.
                _ => t => t.Photographer = chosen.FirstOrDefault() ?? ""
            };
            // Nothing tapped and nothing typed on a page where one tap saves.
            if (!about.Many && chosen.Count == 0 && form["do"] != "clear") edit = null;
        }
        else if (kind == "notes") edit = t => t.Notes = value.Replace("\r\n", "\n").Trim();
        // Left as it was shown, a date is not written: it may only stand in for a missing one.
        else if (value.Trim() == form["was"].ToString()) edit = null;
        else if (value.Trim().Length == 0 && kind == "date") edit = t => t.DateTaken = null;
        else if (value.Trim().Length == 0 && kind == "coordinates") edit = t => t.Coordinates = null;
        else if (kind == "date" && ReadDate(value) is { } date) edit = t => t.DateTaken = date;
        else if (kind == "coordinates" && ReadPoint(value) is { } point) edit = t => t.Coordinates = point;
        else
        {
            await Message(ctx, 400, "Не вдалося зберегти", kind == "date"
                ? "Дату записують так: 2020-01-31T14:30." : "Координати записують так: 50.4501, 30.5234.");
            return;
        }

        if (edit != null) _tags.EditFileTags(path, edit);
        ctx.Response.Redirect(Local(form["back"], "/"));
    }

    /// <summary>What was ticked, tapped or typed. A name typed in another case is the one there already is.</summary>
    private List<string> Chosen(IFormCollection form, string kind)
    {
        if (form["do"] == "clear") return new List<string>();
        var many = Kinds[kind].Many;
        var typed = form["new"].ToString().Trim();
        var chosen = form["v"].OfType<string>().Select(v => v.Trim()).Where(v => v.Length > 0).ToList();
        if (typed.Length > 0 && (many || chosen.Count == 0))
        {
            var known = Options(kind);
            // Several names at once, as they are separated in the app. A place has commas of its own.
            foreach (var name in many ? typed.Split(',') : new[] { typed })
                if (name.Trim().Length > 0) chosen.Add(Spelling(name.Trim(), known));
        }
        return chosen.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    private List<string> Options(string kind)
    {
        var all = _files.GetAllTags(_scope.Roots());
        return kind switch { "groups" => all.Groups, "albums" => all.Albums, "place" => all.Places, _ => all.People };
    }

    private static string Spelling(string name, IEnumerable<string> known) =>
        known.FirstOrDefault(k => k.Equals(name, StringComparison.OrdinalIgnoreCase)) ?? name;

    /// <summary>
    /// The page to choose tags on: a field that finds a tag or makes a new one, then the tags.
    /// Several are ticked and saved with the button above; where there can be only one, a tap saves.
    /// </summary>
    private StringBuilder Picker(string kind, List<string> current, List<(string Name, string Note)> near, string fields, string back, bool single)
    {
        var (title, add, many) = Kinds[kind];
        var options = Options(kind);
        var stats = _files.GetLibraryStats(_scope.Roots());
        var frequent = (kind switch
        {
            "groups" => stats.Groups.OrderByDescending(x => x.Count).Select(x => x.Name),
            "albums" => stats.Albums.OrderByDescending(x => x.Count).Select(x => x.Name),
            "place" => stats.Places.Select(x => x.Name),
            _ => stats.People.Select(x => x.Name)
        }).Where(n => !current.Contains(n, StringComparer.OrdinalIgnoreCase)).Take(FrequentTags).ToList();

        var page = new StringBuilder(fields).Append(Nav(title, back, single ? "Фото" : "Назад", Done))
            .Append("<div class=\"search\"><input type=\"text\" name=\"new\" id=\"find\" autocorrect=\"off\" autocomplete=\"off\" placeholder=\"")
            .Append(E(add)).Append("\"></div><div id=\"options\">");
        var shown = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        void Section(string? heading, IEnumerable<(string Name, string Note)> names, bool on)
        {
            var rows = new StringBuilder();
            foreach (var (name, note) in names)
            {
                if (!shown.Add(name)) continue;
                var remark = note.Length > 0 ? $" <em class=\"number\">{E(note)}</em>" : "";
                if (many)
                    rows.Append("<li class=\"tick\"><label onclick=\"\"><input type=\"checkbox\" name=\"v\" value=\"").Append(E(name)).Append('"')
                        .Append(on ? " checked" : "").Append("><span>").Append(E(name)).Append("</span><b></b></label></li>");
                else
                    rows.Append(on ? "<li class=\"checked\">" : "<li>").Append("<button type=\"submit\" name=\"v\" value=\"").Append(E(name)).Append("\">")
                        .Append(E(name)).Append(remark).Append("<b></b></button></li>");
            }
            if (rows.Length == 0) return;
            if (heading != null) page.Append("<h2>").Append(heading).Append("</h2>");
            page.Append("<ul class=\"group\">").Append(rows).Append("</ul>");
        }
        static IEnumerable<(string, string)> Plain(IEnumerable<string> names) => names.Select(n => (n, ""));

        foreach (var name in current) page.Append(Hidden("was", name));
        Section(null, Plain(current), true);
        Section("Поруч", near, false);
        Section("Часті", Plain(frequent), false);
        Section("Усі", Plain(options), false);
        page.Append("</div>");
        if (!many && single && current.Count > 0)
        {
            page.Append("<ul class=\"group\">");
            Do(page, "clear", kind == "place" ? "Прибрати місце" : "Прибрати фотографа", "danger");
            page.Append("</ul>");
        }
        return page.Append("</form>");
    }

    private Task RenamePage(HttpContext ctx, string path)
    {
        if (!IsLibraryMedia(path)) return NotFound(ctx);
        var back = Local(ctx.Request.Query["back"], "/view?f=" + Uri.EscapeDataString(path));
        var page = new StringBuilder(Open(ctx, "/rename")).Append(Hidden("f", path)).Append(Hidden("back", back))
            .Append(Nav("Назва", back, "Фото", Done))
            .Append("<ul class=\"group\"><li><input class=\"field\" type=\"text\" name=\"name\" autocorrect=\"off\" autocapitalize=\"off\" value=\"")
            .Append(E(Path.GetFileNameWithoutExtension(path))).Append("\"></li></ul><p class=\"note\">Розширення ")
            .Append(E(Path.GetExtension(path))).Append(" лишиться. Теги й обличчя перейдуть разом із файлом.</p></form>");
        return Page(ctx, "Назва", page);
    }

    private Task Rename(HttpContext ctx, IFormCollection form)
    {
        var path = form["f"].ToString();
        if (!IsLibraryMedia(path)) return NotFound(ctx);
        var outcome = _rename.Rename(path, form["name"].ToString().Trim() + Path.GetExtension(path), merge: false);
        if (outcome.Code != null)
            return Message(ctx, 409, "Не перейменовано", outcome.Code == "exists"
                ? "Файл із такою назвою тут уже є." : "Така назва не підходить.");
        // The old address of the photo leads nowhere now, but the listing it was opened from is still there.
        var from = Listing.From(QueryOf(form["back"].ToString()));
        ctx.Response.Redirect(from.Url("/view", ("f", outcome.Path!)));
        return Task.CompletedTask;
    }

    // ── Picked photos ────────────────────────────────────────────────────────

    /// <summary>
    /// What to do with the photos picked in a list, or with the one that is open. They travel
    /// along in the form from page to page.
    /// </summary>
    private async Task Picked(HttpContext ctx, IFormCollection form)
    {
        var files = form["f"].OfType<string>().Where(IsLibraryMedia).Distinct(StoredPath.Comparer).ToList();
        var back = Local(form["back"], "/");
        if (files.Count == 0) { await Message(ctx, 404, "Нічого не вибрано", "Поверніться й виберіть фото."); return; }

        var fields = new StringBuilder(Open(ctx, "/picked")).Append(Hidden("back", back));
        if (form["after"].Count > 0) fields.Append(Hidden("after", Local(form["after"], back)));
        foreach (var file in files) fields.Append(Hidden("f", file));

        // A folder tapped on the way to where the photos should go.
        var act = form["at"].Count > 0 ? "move" : form["ungroup"].Count > 0 ? "ungroup" : form["do"].ToString();
        var kind = form["kind"].ToString();
        switch (act)
        {
            case "favorite" or "unfavorite":
                _tags.SetFavorite(files, act == "favorite");
                ctx.Response.Redirect(back);
                return;
            case "ungroup":
                _tags.RemoveGroups(files, form["ungroup"].OfType<string>().ToList());
                ctx.Response.Redirect(back);
                return;
            case "people" or "photographer" or "place" or "groups" or "albums":
                await Page(ctx, Kinds[act].Title,
                    Picker(act, new List<string>(), new(), fields.ToString() + Hidden("kind", act) + Hidden("do", "add"), back, false));
                return;
            case "add" when Kinds.ContainsKey(kind):
                var chosen = Chosen(form, kind);
                if (chosen.Count > 0)
                    _tags.AddTagsToFiles(files, new BulkTagsRequest
                    {
                        People = kind == "people" ? chosen : new(), Groups = kind == "groups" ? chosen : new(),
                        Albums = kind == "albums" ? chosen : new(), Place = kind == "place" ? chosen[0] : null,
                        Photographer = kind == "photographer" ? chosen[0] : null
                    });
                ctx.Response.Redirect(back);
                return;
            case "save":
                await SavePicked(ctx, form);
                return;
            case "move":
                await MovePage(ctx, files, form["at"].ToString(), fields, back);
                return;
            case "move-here":
                await Move(ctx, files, form["here"].ToString(), Local(form["after"], back));
                return;
            case "delete":
                await DeletePage(ctx, files, fields, back);
                return;
            case "delete-now":
                await Delete(ctx, files, Local(form["after"], back));
                return;
        }

        var page = Nav($"Вибрано: {files.Count}", back, "Назад").Append("<div class=\"strip\">");
        foreach (var file in files.Take(8)) Cover(page, file);
        if (files.Count > 8) page.Append($"<em>+{files.Count - 8}</em>");
        page.Append("</div>").Append(fields).Append("<ul class=\"group\">");
        Do(page, "favorite", "Додати до улюблених");
        Do(page, "unfavorite", "Прибрати з улюблених");
        page.Append("</ul><h2>Додати теги</h2><ul class=\"group\">");
        foreach (var (id, about) in Kinds)
            page.Append($"<li><button type=\"submit\" name=\"do\" value=\"{id}\">{about.Title}<i class=\"more\"></i></button></li>");
        page.Append("</ul><p class=\"note\">Теги додаються до наявних. Місце й фотограф замінюють попередні.</p>");
        var picked = files.ToHashSet(StoredPath.Comparer);
        var groups = _files.Across(_scope.Roots()).Where(f => picked.Contains(f.FilePath))
            .SelectMany(f => f.Tags.Groups.Select(g => g.Trim()).Where(g => g.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase))
            .GroupBy(g => g, StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.CurrentCultureIgnoreCase).ToList();
        if (groups.Count > 0)
        {
            page.Append("<h2>Прибрати компанію</h2><ul class=\"group\">");
            foreach (var group in groups)
                page.Append("<li><button type=\"submit\" name=\"ungroup\" value=\"").Append(E(group.Key)).Append("\">")
                    .Append(E(group.Key)).Append(files.Count > 1 ? $" ({group.Count()})" : "").Append("</button></li>");
            page.Append("</ul>");
        }
        page.Append("<ul class=\"group\">");
        Do(page, "save", "Зберегти копії…");
        Do(page, "move", "Перемістити…");
        Do(page, "delete", files.Count == 1 ? "Видалити…" : $"Видалити {files.Count}…", "danger");
        page.Append("</ul></form>");
        await Page(ctx, "Вибрані", page);
    }

    private Task MovePage(HttpContext ctx, List<string> files, string at, StringBuilder fields, string back)
    {
        // It starts beside the photos rather than at the top of the library.
        var folder = at == "/" ? null : at.Length > 0 && IsLibraryFolder(at) ? at : Path.GetDirectoryName(files[0]);
        var folders = folder == null ? _scope.Roots().ToList() : SubFolders(folder);
        var page = Nav(folder == null ? "Папки" : FolderName(folder), back, "Назад").Append(fields).Append("<ul class=\"group\">");
        void Go(string to, string text, string css) =>
            page.Append("<li class=\"iconed\"><button type=\"submit\" name=\"at\" value=\"").Append(E(to)).Append($"\"><i class=\"{css}\"></i>")
                .Append(E(text)).Append("<i class=\"more\"></i></button></li>");
        if (folder != null) Go(Parent(folder) ?? "/", "На рівень вище", "folder");
        foreach (var item in folders) Go(item, FolderName(item), "folder");
        page.Append("</ul>");
        if (folder != null)
        {
            page.Append(Hidden("here", folder)).Append("<ul class=\"group\">");
            Do(page, "move-here", files.Count == 1 ? "Перемістити сюди" : $"Перемістити сюди {files.Count}");
            page.Append("</ul>");
        }
        page.Append("</form>");
        return Page(ctx, "Перемістити", page);
    }

    private Task Move(HttpContext ctx, List<string> files, string to, string after)
    {
        if (!IsLibraryFolder(to)) return NotFound(ctx);
        var taken = files.Where(f => _rename.MoveInto(f, to, merge: false).Code != null).Select(f => Path.GetFileName(f)).ToList();
        if (taken.Count > 0)
            return Message(ctx, 409, $"Не переміщено: {taken.Count} з {files.Count}",
                "Файл із такою назвою там уже є: " + string.Join(", ", taken.Take(10)) + (taken.Count > 10 ? "…" : "."));
        ctx.Response.Redirect(after);
        return Task.CompletedTask;
    }

    private static Task DeletePage(HttpContext ctx, List<string> files, StringBuilder fields, string back)
    {
        var gone = files.Count(f => !MediaTrash.Keeps(f));
        var page = Nav("Видалити", back, "Назад").Append("<div class=\"strip\">");
        foreach (var file in files.Take(8)) Cover(page, file);
        if (files.Count > 8) page.Append($"<em>+{files.Count - 8}</em>");
        page.Append("</div><p class=\"note\">").Append(files.Count == 1 ? E(Path.GetFileName(files[0])) : $"Файлів: {files.Count}").Append("</p><p class=\"note")
            .Append(gone > 0 ? $" error\">Без кошика, назавжди: {gone}. Відновити їх не вдасться." : "\">Файли потраплять до кошика на ПК.")
            .Append("</p>").Append(fields).Append("<ul class=\"group\">");
        Do(page, "delete-now", files.Count == 1 ? "Видалити" : $"Видалити {files.Count}", "danger");
        return Page(ctx, "Видалити", page.Append("</ul></form>"));
    }

    private Task Delete(HttpContext ctx, List<string> files, string after)
    {
        var failed = new List<string>();
        foreach (var file in files)
        {
            try { _trash.Delete(file); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or OperationCanceledException)
            {
                _logger.LogWarning("Could not delete {Path}: {Msg}", file, ex.Message);
                failed.Add(Path.GetFileName(file));
            }
        }
        if (failed.Count > 0)
            return Message(ctx, 500, $"Не видалено: {failed.Count} з {files.Count}", string.Join(", ", failed.Take(10)));
        ctx.Response.Redirect(after);
        return Task.CompletedTask;
    }

    // ── Forms ────────────────────────────────────────────────────────────────

    private const string Done = "<button class=\"button right blue\" type=\"submit\">Готово</button>";

    /// <summary>
    /// A new one for every page. One that never changed could be guessed bit by bit from the
    /// size of the compressed pages, by someone who can add text to them.
    /// </summary>
    private static string Token(HttpContext ctx)
    {
        var salt = Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        return salt + "." + Sign((string)ctx.Items["secret"]!, "form:" + salt);
    }

    private static bool IsToken(HttpContext ctx, string? token)
    {
        var dot = token?.IndexOf('.') ?? -1;
        return dot > 0 && Same(token![(dot + 1)..], Sign((string)ctx.Items["secret"]!, "form:" + token[..dot]));
    }

    private static string Open(HttpContext ctx, string action) =>
        $"<form action=\"{action}\" method=\"post\">" + Hidden("token", Token(ctx));

    private static string Hidden(string name, string value) => $"<input type=\"hidden\" name=\"{name}\" value=\"{E(value)}\">";

    private static void Do(StringBuilder page, string act, string text, string css = "") =>
        page.Append($"<li class=\"action {css}\"><button type=\"submit\" name=\"do\" value=\"{act}\">").Append(E(text)).Append("</button></li>");

    private static void Cover(StringBuilder page, string file) =>
        page.Append("<span class=\"cover\" style=\"").Append(E($"background-image:url(\"{PictureUrl(file, Modified(file), CoverSize)}\")")).Append("\"></span>");

    /// <summary>An address on this site to go to next, whatever the form says.</summary>
    private static string Local(string? address, string otherwise) =>
        address is { Length: > 0 } && address[0] == '/' && !(address.Length > 1 && address[1] is '/' or '\\')
            && address.All(ch => ch is > ' ' and < (char)127) ? address : otherwise;

    private static IQueryCollection QueryOf(string address)
    {
        var start = address.IndexOf('?');
        return new QueryCollection(Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(start < 0 ? "" : address[start..]));
    }

    private MediaFile? Find(string path) =>
        _files.GetMediaFiles(Path.GetDirectoryName(path) ?? "").FirstOrDefault(f => StoredPath.Same(f.FilePath, path));

    private static List<string> One(string? value) => string.IsNullOrWhiteSpace(value) ? new() : new() { value.Trim() };

    private static string Point(Coordinates at) =>
        string.Create(CultureInfo.InvariantCulture, $"{at.Lat:0.######}, {at.Lng:0.######}");

    private static string Distance(double metres) =>
        metres < 1000 ? $"{metres:0} м" : (metres / 1000).ToString("0.#", CultureInfo.InvariantCulture).Replace('.', ',') + " км";

    /// <summary>iOS sends the field its own way in different versions: with seconds, with a Z, or as typed text.</summary>
    internal static DateTime? ReadDate(string text) =>
        DateTime.TryParseExact(text.Trim().TrimEnd('Z').Replace(' ', 'T'),
            new[] { DateField, "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-ddTHH:mm:ss.FFF", "yyyy-MM-dd" },
            CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) && date.Year >= 1800 ? date : null;

    internal static Coordinates? ReadPoint(string text)
    {
        var parts = text.Split(',');
        return parts.Length == 2
            && double.TryParse(parts[0].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var lat)
            && double.TryParse(parts[1].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var lng)
            && Math.Abs(lat) <= 90 && Math.Abs(lng) <= 180 ? new Coordinates { Lat = lat, Lng = lng } : null;
    }
}
