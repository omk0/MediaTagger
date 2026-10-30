using Microsoft.Extensions.FileProviders;

namespace MediaTagger.API.Services;

/// <summary>
/// The built React page, served by the API itself so a browser on a phone or tablet
/// needs nothing but the address. It is public on purpose: the page holds no data, and
/// it is what asks for the key.
/// </summary>
public static class ClientPage
{
    /// <summary>A configured folder wins; otherwise the Vite build beside the API in the solution.</summary>
    public static string ResolveRoot(string contentRoot, string? configured) =>
        !string.IsNullOrWhiteSpace(configured)
            ? Path.GetFullPath(configured)
            : Path.Combine(Directory.GetParent(contentRoot)?.FullName ?? contentRoot, "mediaTagger.client", "build");

    public static bool Exists(string root) => File.Exists(Path.Combine(root, "index.html"));

    /// <summary>Goes ahead of the key check. Only files in the build answer; anything else falls through to it.</summary>
    public static void Use(WebApplication app, string root)
    {
        if (!Exists(root)) return;
        var files = new PhysicalFileProvider(root);
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = files,
            OnPrepareResponse = ctx =>
            {
                // The page names its hashed scripts. A stale copy points at files a rebuild deleted.
                if (ctx.File.Name == "index.html")
                    ctx.Context.Response.Headers.CacheControl = "no-cache";
            }
        });
    }
}
