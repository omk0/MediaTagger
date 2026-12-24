using System.Globalization;
using System.Text;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>The library by people, places, companies, albums and memories, and the suggestions to go through.</summary>
public sealed partial class LegacyViewer
{
    /// <summary>Faces or photos to confirm on one page: few enough for an old phone, and to look at each.</summary>
    private const int ConfirmBatch = 48;
    /// <summary>People offered as buttons under a face; the rest are typed.</summary>
    private const int OfferedPeople = 40;
    private const int CropSize = 160;
    /// <summary>Rows whose covers come with the page; the script fetches the rest little by little.</summary>
    private const int EarlyCovers = 16;

    private static readonly (string Kind, string By, string Title)[] LibraryKinds =
    {
        ("people", "person", "Люди"), ("places", "place", "Місця"), ("groups", "group", "Компанії"), ("albums", "album", "Альбоми")
    };

    private Task Library(HttpContext ctx)
    {
        var stats = _files.GetLibraryStats(_scope.Roots());
        var kind = ctx.Request.Query["kind"].ToString();
        if (LibraryKinds.FirstOrDefault(k => k.Kind == kind) is { Kind: not null } chosen) return LibraryKind(ctx, chosen, stats);

        var page = Nav("Бібліотека").Append("<ul class=\"group\">");
        CountRow(page, "/list?fav=1", "Улюблені", stats.Favorites.Count);
        CountRow(page, "/recaps", "Спогади");
        page.Append("</ul><ul class=\"group\">");
        var counts = new[] { stats.People.Count, stats.Places.Count, stats.Groups.Count, stats.Albums.Count };
        for (var i = 0; i < LibraryKinds.Length; i++)
            CountRow(page, "/library?kind=" + LibraryKinds[i].Kind, LibraryKinds[i].Title, counts[i]);
        page.Append("</ul><h2>Підказки</h2><ul class=\"group\">");
        CountRow(page, "/faces", "Назад");
        CountRow(page, "/unnamed", "Безіменні обличчя");
        CountRow(page, "/places", "Місця за координатами");
        page.Append("</ul>");
        return Page(ctx, "Бібліотека", page, tab: "library");
    }

    private Task LibraryKind(HttpContext ctx, (string Kind, string By, string Title) kind, LibraryStats stats)
    {
        var items = kind.Kind switch
        {
            "people" => stats.People.Select(x => (x.Name, x.Count, x.CoverPath)),
            "places" => stats.Places.Select(x => (x.Name, x.Count, x.CoverPath)),
            "groups" => stats.Groups.Select(x => (x.Name, x.Count, x.CoverPath)),
            _ => stats.Albums.Select(x => (x.Name, x.Count, x.CoverPath))
        };
        var rows = new StringBuilder();
        var row = 0;
        foreach (var (name, count, cover) in items)
            CountRow(rows, new Listing(null, false, null, false, false) { By = kind.By, Name = name }.Url(), name, count,
                cover == null ? null : PictureUrl(cover, Modified(cover), CoverSize), row++ >= EarlyCovers);
        var page = Nav(kind.Title, "/library", "Назад");
        if (rows.Length == 0) page.Append("<p class=\"count\">Тут поки порожньо</p>");
        else page.Append("<ul class=\"group\" id=\"names\">").Append(rows).Append("</ul>");
        return Page(ctx, kind.Title, page, tab: "library");
    }

    private Task Recaps(HttpContext ctx)
    {
        var shots = _files.Across(_scope.Roots()).Select(f => new RecapBuilder.Shot(f.FilePath, f.FileName, f.Type, f.Date));
        var page = Nav("Спогади", "/library", "Назад");
        var groups = RecapBuilder.Build(shots, DateTime.Now);
        if (groups.Count == 0) page.Append("<p class=\"count\">На сьогодні спогадів немає</p>");
        else
        {
            page.Append("<ul class=\"group\">");
            foreach (var group in groups)
                CountRow(page, new Listing(null, false, null, false, false) { By = "recap", Name = group.Id }.Url(), group.Title,
                    group.Count, PictureUrl(group.Items[0].FilePath, Modified(group.Items[0].FilePath), CoverSize));
            page.Append("</ul>");
        }
        return Page(ctx, "Спогади", page, tab: "library");
    }

    /// <summary>What a listing by person, place, company, album or memory keeps.</summary>
    private static Func<MediaFile, bool> Keeps(Listing listing)
    {
        var name = listing.Name ?? "";
        bool Same(string? value) => string.Equals(value?.Trim(), name.Trim(), StringComparison.OrdinalIgnoreCase);
        if (listing.By == "recap")
        {
            var rule = RecapBuilder.Rule(name, DateTime.Now);
            return f => rule != null && f.Date != default && rule(f.Date.Date);
        }
        return listing.By switch
        {
            "person" => f => f.Tags.People.Any(Same),
            "place" => f => Same(f.Tags.Place),
            "group" => f => f.Tags.Groups.Any(Same),
            "album" => f => f.Tags.Albums.Any(Same),
            _ => _ => false
        };
    }

    // ── Faces ────────────────────────────────────────────────────────────────

    private async Task Faces(HttpContext ctx)
    {
        var person = ctx.Request.Query["person"].ToString();
        var roots = _scope.Roots();
        var found = await _faces.GetSuggestionsAsync(roots, person.Length > 0 ? 1000 : 1);
        if (person.Length == 0)
        {
            var page = Nav("Обличчя", "/library", "Назад");
            if (found.People.Count == 0)
                page.Append("<p class=\"count\">").Append(found.FacesTotal == 0
                    ? "Обличчя ще не шукали. Запустіть пошук у застосунку на ПК." : "Нових підказок немає").Append("</p>");
            else
            {
                page.Append("<p class=\"note\">Фото, де, схоже, є ці люди, а тегу ще немає.</p><ul class=\"group\">");
                var row = 0;
                foreach (var group in found.People)
                    CountRow(page, "/faces?person=" + Uri.EscapeDataString(group.Person), group.Person, group.Total, CropUrl(group.Items[0]),
                        row++ >= EarlyCovers);
                page.Append("</ul>");
            }
            await Page(ctx, "Обличчя", page, tab: "library");
            return;
        }

        var items = found.People.FirstOrDefault(p => p.Person.Equals(person, StringComparison.OrdinalIgnoreCase))?.Items ?? new();
        var body = Nav(person, "/faces", "Назад");
        if (items.Count == 0) body.Append("<p class=\"count\">Усе переглянуто</p>");
        else
        {
            body.Append("<p class=\"note\">Зніміть позначку з тих, кому потрібна інша відповідь.</p>").Append(Open(ctx, "/faces")).Append(Hidden("person", person))
                .Append("<div class=\"picks\">");
            foreach (var item in items.Take(ConfirmBatch))
                Confirm(body, $"{item.FaceId}|{item.FilePath}", CropUrl(item), item.FilePath, true);
            body.Append("</div>").Append("<ul class=\"group\">");
            Do(body, "yes", $"Так, це {person}");
            Do(body, "no", $"Ні, не {person}", "danger");
            body.Append("</ul></form>");
            if (items.Count > ConfirmBatch) body.Append($"<p class=\"note\">Показано {ConfirmBatch} з {items.Count}</p>");
        }
        await Page(ctx, person, body, tab: "library");
    }

    private Task AnswerFaces(HttpContext ctx, IFormCollection form)
    {
        var person = form["person"].ToString().Trim();
        var decisions = form["i"].OfType<string>().Select(i => i.Split('|', 2))
            .Where(i => i.Length == 2 && long.TryParse(i[0], out _) && IsLibraryMedia(i[1]))
            .Select(i => new FaceDecision { FaceId = long.Parse(i[0], CultureInfo.InvariantCulture), FilePath = i[1], Person = person })
            .ToList();
        if (person.Length > 0 && form["do"] == "yes") _faces.Accept(decisions);
        else if (person.Length > 0 && form["do"] == "no")
            foreach (var item in decisions) _faceStore.Reject(item.FaceId, person);
        ctx.Response.Redirect("/faces?person=" + Uri.EscapeDataString(person));
        return Task.CompletedTask;
    }

    /// <summary>The next face nobody has named.</summary>
    private async Task Unnamed(HttpContext ctx)
    {
        var face = (await _faces.UnnamedAsync(_scope.Roots(), 1)).FirstOrDefault();
        if (face == null)
        {
            await Page(ctx, "Безіменні", Nav("Безіменні", "/library", "Назад")
                .Append("<p class=\"count\">Безіменних облич немає</p>"), tab: "library");
            return;
        }
        await NameFace(ctx, face.FaceId, face.FilePath, CropUrl(face, 320), null, "/library", "Назад", "/unnamed", true);
    }

    /// <summary>Everyone found on one photo.</summary>
    private async Task PhotoFaces(HttpContext ctx, string path)
    {
        if (!IsLibraryMedia(path) || Find(path) is not { } file) { await NotFound(ctx); return; }
        var back = Local(ctx.Request.Query["back"], "/view?f=" + Uri.EscapeDataString(path));
        var here = $"/photo-faces?f={Uri.EscapeDataString(path)}&back={Uri.EscapeDataString(back)}";
        var found = await _faces.GetFileFacesAsync(_scope.Roots(), file);
        if (long.TryParse(ctx.Request.Query["id"], out var id) && found.Faces.FirstOrDefault(f => f.FaceId == id) is { } chosen)
        {
            await NameFace(ctx, id, path, CropUrl(path, chosen, 320), chosen.Suggestion, here, "Назад", here, false);
            return;
        }

        var page = Nav("Обличчя", back, "Фото");
        if (found.Faces.Count == 0) page.Append("<p class=\"count\">Облич не знайдено</p>");
        else
        {
            page.Append("<ul class=\"group\">");
            foreach (var face in found.Faces)
            {
                var text = face.Person ?? (face.Suggestion != null ? $"Це {face.Suggestion}?" : "Хто це?");
                CountRow(page, face.Person != null ? new Listing(null, false, null, false, false) { By = "person", Name = face.Person }.Url()
                    : $"{here}&id={face.FaceId}", text, null, CropUrl(path, face, CropSize));
            }
            page.Append("</ul>");
        }
        await Page(ctx, "Обличчя на фото", page);
    }

    private Task NameFace(HttpContext ctx, long id, string path, string crop, string? suggestion, string back, string backText,
        string next, bool queue)
    {
        var page = Nav("Хто це?", back, backText).Append("<p class=\"portrait\"><a href=\"")
            .Append(E("/view?f=" + Uri.EscapeDataString(path))).Append("\"><img width=\"160\" height=\"160\" alt=\"\" src=\"")
            .Append(E(crop)).Append("\"></a></p>").Append(Open(ctx, "/face"))
            .Append(Hidden("id", $"{id}")).Append(Hidden("f", path)).Append(Hidden("next", next));
        page.Append("<ul class=\"group\"><li><input class=\"field\" type=\"text\" name=\"name\" placeholder=\"Ім’я\" autocorrect=\"off\" ")
            .Append("autocomplete=\"off\" autocapitalize=\"words\"></li></ul><ul class=\"group\">")
            .Append("<li class=\"action\"><button type=\"submit\">Зберегти ім’я</button></li>");
        if (queue) Do(page, "skip", "Пропустити");
        page.Append("</ul><h2>Або виберіть</h2><ul class=\"group\" id=\"names\">");
        var people = _files.GetLibraryStats(_scope.Roots()).People.Select(p => p.Name).Take(OfferedPeople).ToList();
        if (suggestion != null) people = people.Where(p => p != suggestion).Prepend(suggestion).ToList();
        foreach (var name in people)
            page.Append("<li><button type=\"submit\" name=\"pick\" value=\"").Append(E(name)).Append("\">").Append(E(name)).Append("</button></li>");
        page.Append("</ul></form>");
        return Page(ctx, "Хто це?", page, tab: queue ? "library" : null);
    }

    private async Task AnswerFace(HttpContext ctx, IFormCollection form)
    {
        var path = form["f"].ToString();
        if (!IsLibraryMedia(path) || !long.TryParse(form["id"], out var id)) { await NotFound(ctx); return; }
        // A name tapped in the list wins over what was typed to find it.
        var name = form["pick"].ToString().Trim();
        if (name.Length == 0) name = form["name"].ToString().Trim();
        if (form["do"] == "skip") _faceStore.SkipUnnamed(new[] { id });
        else if (name.Length > 0)
            _faces.Accept(new[] { new FaceDecision { FaceId = id, FilePath = path, Person = Spelling(name, _files.GetAllTags(_scope.Roots()).People) } });
        ctx.Response.Redirect(Local(form["next"], "/library"));
    }

    // ── Places ───────────────────────────────────────────────────────────────

    /// <summary>Photos with coordinates and no place, by the known place they were most likely taken at.</summary>
    private Task Places(HttpContext ctx)
    {
        var found = _places.GetSuggestions(_scope.Roots());
        var place = ctx.Request.Query["name"].ToString();
        if (place.Length == 0)
        {
            var page = Nav("Місця", "/library", "Назад");
            if (found.Places.Count == 0) page.Append("<p class=\"count\">Підказок немає</p>");
            else
            {
                page.Append("<p class=\"note\">Фото без місця, зняті поруч із уже відомими.</p><ul class=\"group\">");
                var row = 0;
                foreach (var group in found.Places)
                    CountRow(page, "/places?name=" + Uri.EscapeDataString(group.Place), group.Place, group.Items.Count,
                        PictureUrl(group.Items[0].FilePath, Modified(group.Items[0].FilePath), CoverSize), row++ >= EarlyCovers);
                page.Append("</ul>");
            }
            return Page(ctx, "За координатами", page, tab: "library");
        }

        var items = found.Places.FirstOrDefault(p => p.Place.Equals(place, StringComparison.OrdinalIgnoreCase))?.Items ?? new();
        var body = Nav(place, "/places", "Місця");
        if (items.Count == 0) body.Append("<p class=\"count\">Усе переглянуто</p>");
        else
        {
            body.Append("<p class=\"note\">Позначено ті, що точно поруч.</p>").Append(Open(ctx, "/places")).Append(Hidden("name", place))
                .Append("<div class=\"picks\">");
            foreach (var item in items.Take(ConfirmBatch))
                Confirm(body, item.FilePath, PictureUrl(item.FilePath, Modified(item.FilePath), TileSize), item.FilePath, item.Confident);
            body.Append("</div><ul class=\"group\">");
            Do(body, "yes", $"Поставити місце «{place}»");
            body.Append("</ul></form>");
            if (items.Count > ConfirmBatch) body.Append($"<p class=\"note\">Показано {ConfirmBatch} з {items.Count}</p>");
        }
        return Page(ctx, place, body, tab: "library");
    }

    private Task AnswerPlaces(HttpContext ctx, IFormCollection form)
    {
        var place = form["name"].ToString().Trim();
        var files = form["i"].OfType<string>().Where(IsLibraryMedia).ToList();
        if (place.Length > 0 && files.Count > 0) _tags.AddTagsToFiles(files, new BulkTagsRequest { Place = place });
        ctx.Response.Redirect("/places?name=" + Uri.EscapeDataString(place));
        return Task.CompletedTask;
    }

    // ── Pieces ───────────────────────────────────────────────────────────────

    private async Task Crop(HttpContext ctx, string path)
    {
        static float Part(string? text) =>
            float.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var part) ? Math.Clamp(part, 0, 1) : 0;
        var query = ctx.Request.Query;
        var width = Part(query["w"]);
        var height = Part(query["h"]);
        double? at = double.TryParse(query["t"], NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) && seconds >= 0
            && double.IsFinite(seconds) ? seconds : null;
        var picture = IsLibraryMedia(path) && width > 0 && height > 0
            ? await _thumbnails.GetFaceCropAsync(path, Part(query["x"]), Part(query["y"]), width, height,
                query["size"] == "320" ? 320 : CropSize, at, ctx.RequestAborted)
            : null;
        if (picture == null) { ctx.Response.StatusCode = StatusCodes.Status404NotFound; return; }
        ctx.Response.Headers.CacheControl = "private, max-age=86400";
        await Results.Bytes(picture, "image/jpeg").ExecuteAsync(ctx);
    }

    private static string CropUrl(FaceSuggestion face, int size = CropSize) =>
        CropUrl(face.FilePath, face.X, face.Y, face.W, face.H, face.Time, size);

    private static string CropUrl(string path, FileFace face, int size) =>
        CropUrl(path, face.X, face.Y, face.W, face.H, face.Time, size);

    private static string CropUrl(string path, float x, float y, float w, float h, double? time, int size) =>
        string.Create(CultureInfo.InvariantCulture, $"/crop?f={Uri.EscapeDataString(path)}&x={x:0.####}&y={y:0.####}&w={w:0.####}&h={h:0.####}&size={size}")
        + (time is { } at ? string.Create(CultureInfo.InvariantCulture, $"&t={at:0.###}") : "");

    /// <summary>A picture that is a checkbox. It works without a script.</summary>
    private static void Confirm(StringBuilder page, string value, string picture, string path, bool on) =>
        page.Append("<div class=\"confirm\"><label onclick=\"\"><input type=\"checkbox\" name=\"i\" value=\"").Append(E(value)).Append('"')
            .Append(on ? " checked" : "").Append("><span class=\"cover\" style=\"").Append(E($"background-image:url(\"{picture}\")"))
            .Append("\"></span><b></b></label><a href=\"").Append(E("/view?f=" + Uri.EscapeDataString(path))).Append("\">фото</a></div>");

    /// <summary>A row with a number on the right and, if given, a small picture on the left.</summary>
    private static void CountRow(StringBuilder page, string url, string text, int? count = null, string? cover = null,
        bool late = false)
    {
        page.Append(cover != null ? "<li class=\"covered\">" : "<li>").Append("<a href=\"").Append(E(url)).Append("\">");
        // A background, because these browsers have no other way to fill a square with a picture.
        if (cover != null && late) page.Append("<span class=\"cover\" data-cover=\"").Append(E(cover)).Append("\"></span>");
        else if (cover != null) page.Append("<span class=\"cover\" style=\"").Append(E($"background-image:url(\"{cover}\")")).Append("\"></span>");
        page.Append(E(text));
        if (count is { } number) page.Append(" <em class=\"number\">").Append(number).Append("</em>");
        page.Append("<b></b></a></li>");
    }

    private static DateTime Modified(string path) => File.GetLastWriteTime(path);
}
