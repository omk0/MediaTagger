using System.Text;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Net.Http.Headers;

namespace MediaTagger.API.Services;

/// <summary>
/// Photos and videos from the device into a library folder. The form works by itself; the
/// script sends the files one at a time, to show how far it has got and to repeat only what failed.
/// </summary>
public sealed partial class LegacyViewer
{
    private const string NamesCookie = "mediatagger_names";
    private const int MaxFieldLength = 4096;

    private Task UploadPage(HttpContext ctx)
    {
        var folder = ctx.Request.Query["p"].ToString();
        if (!IsLibraryFolder(folder)) return NotFound(ctx);
        var byDate = ctx.Request.Cookies[NamesCookie] != "keep";
        var page = Nav("Додати", FolderUrl(folder), FolderName(folder))
            .Append("<p class=\"note\">Фото й відео з цього пристрою потраплять у папку «").Append(E(FolderName(folder))).Append("».</p>")
            // The files go last: everything about them has to be known before they arrive.
            .Append("<form id=\"upload\" action=\"/upload\" method=\"post\" enctype=\"multipart/form-data\">")
            .Append(Hidden("token", Token(ctx))).Append(Hidden("p", folder))
            .Append("<ul class=\"group\"><li class=\"tick\"><label onclick=\"\"><input type=\"checkbox\" name=\"bydate\" value=\"1\"")
            .Append(byDate ? " checked" : "").Append("><span>Дата зйомки в назві</span><b></b></label></li></ul>")
            .Append("<p class=\"note\">Наприклад, 2013_05_24_18_30_image.jpg. Без дати в метаданих файл збереже свою назву.</p>")
            .Append("<ul class=\"group\"><li><input class=\"field\" id=\"upload-files\" type=\"file\" name=\"file\" multiple accept=\"image/*,video/*\"></li></ul>")
            .Append("<ul class=\"group\"><li class=\"action\"><button id=\"upload-go\" type=\"submit\">Додати</button></li></ul>")
            .Append("<p class=\"note\" id=\"upload-note\">Не закривайте сторінку й не блокуйте екран, поки файли передаються.</p></form>");
        return Page(ctx, "Додати", page);
    }

    /// <summary>Reads the form as it arrives: a video goes straight to the disk, whatever its size.</summary>
    private async Task Upload(HttpContext ctx)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        if (!MediaTypeHeaderValue.TryParse(ctx.Request.ContentType, out var type) || type.MediaType != "multipart/form-data"
            || HeaderUtilities.RemoveQuotes(type.Boundary) is not { Length: > 0 } boundary)
        {
            await Message(ctx, 400, "Не вдалося додати", "Відкрийте сторінку ще раз і повторіть.");
            return;
        }

        var fields = new Dictionary<string, string>();
        var results = new List<UploadResult>();
        var refused = 0;
        var allowed = false;
        try
        {
            var reader = new MultipartReader(boundary.ToString(), ctx.Request.Body);
            while (await reader.ReadNextSectionAsync(ctx.RequestAborted) is { } section)
            {
                if (section.GetContentDispositionHeader() is not { } about) continue;
                if (!about.IsFileDisposition())
                {
                    using var text = new StreamReader(section.Body, Encoding.UTF8);
                    var value = new char[MaxFieldLength];
                    fields[HeaderUtilities.RemoveQuotes(about.Name).ToString()] = new string(value, 0, await text.ReadBlockAsync(value));
                    continue;
                }

                if (!allowed)
                {
                    if (!IsToken(ctx, fields.GetValueOrDefault("token")))
                    {
                        await Message(ctx, 403, "Сторінка застаріла", "Відкрийте її ще раз і повторіть.");
                        return;
                    }
                    if (!IsLibraryFolder(fields.GetValueOrDefault("p", ""))) { await NotFound(ctx); return; }
                    allowed = true;
                }
                // A field left empty is still sent, as a file without a name.
                var name = HeaderUtilities.RemoveQuotes(about.FileNameStar.HasValue ? about.FileNameStar : about.FileName).ToString();
                if (name.Length == 0) continue;
                if (await _upload.SaveAsync(section.Body, Path.GetFullPath(fields["p"]), name, null, fields.ContainsKey("bydate"), ctx.RequestAborted) is { } saved)
                    results.Add(saved);
                else refused++;
            }
        }
        catch (InvalidDataException)
        {
            await Message(ctx, 400, "Не вдалося додати", "Файли дійшли пошкодженими. Спробуйте ще раз.");
            return;
        }

        if (!allowed) { await Message(ctx, 400, "Не вдалося додати", "Відкрийте сторінку ще раз і повторіть."); return; }
        ctx.Response.Cookies.Append(NamesCookie, fields.ContainsKey("bydate") ? "date" : "keep", DeviceCookie(ctx));
        if (fields.ContainsKey("script"))
        {
            ctx.Response.ContentType = "text/plain; charset=utf-8";
            await ctx.Response.WriteAsync(results.Count == 0 ? "refused" : results[0].Existed ? "existed"
                : results[0].Undated ? "undated" : "added", ctx.RequestAborted);
            return;
        }

        var added = results.Count(r => !r.Existed);
        var page = Nav("Додати", FolderUrl(fields["p"]), FolderName(fields["p"])).Append("<h2>")
            .Append(results.Count + refused == 0 ? "Нічого не вибрано" : $"Додано: {added}").Append("</h2><p class=\"note\">");
        if (results.Count > added) page.Append($"Уже були в папці: {results.Count - added}. ");
        if (results.Count(r => r.Undated) is > 0 and var undated) page.Append($"Без дати, тож зі своєю назвою: {undated}. ");
        if (refused > 0) page.Append($"Не фото й не відео: {refused}.");
        await Page(ctx, "Додати", page.Append("</p>"));
    }

    private static string FolderUrl(string folder) => new Listing(folder, false, null, false, false).Url();
}
