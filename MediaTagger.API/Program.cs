using MediaTagger.API.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers(options =>
{
    options.Filters.Add<MediaTagger.API.Controllers.ApiExceptionFilter>();
    options.Filters.Add<MediaTagger.API.Controllers.LibraryScopeFilter>();
})
// A listing of a whole library is mostly fields that are not there; leave them out of the answer.
.AddJsonOptions(options => options.JsonSerializerOptions.DefaultIgnoreCondition =
    System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull);
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();
builder.Services.AddSingleton<CacheLocator>();
builder.Services.AddSingleton<SettingsService>();
builder.Services.AddSingleton<LibraryScope>();
builder.Services.AddSingleton<GroupRulesService>();
builder.Services.AddSingleton<ScanProgress>();
builder.Services.AddSingleton<ExifCache>();
builder.Services.AddSingleton<PictureSizeReader>();
builder.Services.AddSingleton<LegacyViewer>();
builder.Services.AddSingleton<OldDeviceVideo>();
builder.Services.AddSingleton<MediaTrash>();
builder.Services.AddSingleton<TagsService>();
builder.Services.AddSingleton<LibraryIndex>();
builder.Services.AddSingleton<FileSystemService>();
builder.Services.AddSingleton<MediaRename>();
builder.Services.AddSingleton<MediaUpload>();
builder.Services.AddSingleton<MediaRotate>();
builder.Services.AddSingleton<ExifService>();
builder.Services.AddSingleton<ThumbnailService>();
builder.Services.AddSingleton<FaceStore>();
builder.Services.AddSingleton<FaceAnalyzer>();
builder.Services.AddSingleton<FaceIndexer>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<FaceIndexer>());
builder.Services.AddSingleton<FaceRecognitionService>();
builder.Services.AddSingleton<PlaceSuggestionService>();
builder.Services.AddSingleton<DuplicateStore>();
builder.Services.AddSingleton<DuplicateFinder>();
builder.Services.AddSingleton<SecretVault>();
builder.Services.AddSingleton<SecretFolders>();
builder.Services.AddSingleton<TagBackupService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<TagBackupService>());

// Only the app's own window may call the API from a browser context: a page the user
// happens to have open elsewhere must not be able to talk to it.
var clientOrigins = NetworkAccess.ClientOrigins(builder.Configuration["MediaTagger:ClientOrigins"]);
builder.Services.AddCors(options =>
{
    options.AddPolicy("ElectronPolicy", policy =>
        policy.WithOrigins(clientOrigins).AllowAnyHeader().AllowAnyMethod());
});

var clientRoot = ClientPage.ResolveRoot(
    builder.Environment.ContentRootPath,
    builder.Configuration["MediaTagger:ClientPath"]);

// A second port with plain pages for browsers too old for the React page; off unless given.
var legacyPort = builder.Configuration.GetValue("MediaTagger:LegacyPort", 0);

// Localhost stays open. Any other listen address (a NAS, or this PC for a phone): HTTPS plus one key.
var gate = NetworkAccess.Prepare(
    builder.Environment.ContentRootPath,
    builder.Configuration["MediaTagger:ListenUrl"],
    builder.Configuration["MediaTagger:CacheRoot"],
    builder.Configuration["MediaTagger:AccessKey"],
    ClientPage.Exists(clientRoot),
    legacyPort);

builder.WebHost.ConfigureKestrel(opts =>
{
    opts.Limits.MaxRequestBodySize = null;
    if (gate.Certificate != null)
        opts.ConfigureHttpsDefaults(https => https.ServerCertificateSelector = (connection, _) =>
            gate.LegacyCertificate != null && (connection?.LocalEndPoint as System.Net.IPEndPoint)?.Port == legacyPort
                ? gate.LegacyCertificate
                : gate.Certificate);
});
builder.WebHost.UseUrls(gate.LegacyUrl is null ? new[] { gate.ListenUrl } : new[] { gate.ListenUrl, gate.LegacyUrl });

// Across a network the listing of a big library is megabytes of JSON; compressed it is a
// fraction of that. On localhost there is no wire to save, only CPU to spend.
if (gate.Key is not null)
{
    builder.Services.AddResponseCompression(options =>
    {
        // The key travels in a header, never in a body, so compressing over HTTPS reveals nothing.
        options.EnableForHttps = true;
        options.MimeTypes = new[] { "application/json" };
    });
}

// A name that is not ours in the Host header is how a web page rebinds its own address
// onto this machine. On localhost only localhost names are served; on a network address
// the HTTPS certificate and the key already stand in the way.
var allowedHosts = builder.Configuration["AllowedHosts"];
if (gate.Key is null && (string.IsNullOrWhiteSpace(allowedHosts) || allowedHosts.Trim() == "*"))
    builder.Configuration["AllowedHosts"] = NetworkAccess.LoopbackHosts;

var app = builder.Build();

if (gate.LegacyUrl != null)
    LegacyViewer.Use(app, legacyPort, gate.Key,
        gate.LegacyCertificate?.Export(System.Security.Cryptography.X509Certificates.X509ContentType.Cert));

// Swagger is a map of every route. Keep it for the local app; the NAS does not serve it.
if (gate.Key is null)
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
if (gate.Key is not null) app.UseResponseCompression();
app.UseCors("ElectronPolicy");
// The page is public; everything it calls is behind the key.
ClientPage.Use(app, clientRoot);
NetworkAccess.UseKeyCheck(app, gate.Key);
app.UseStaticFiles();
app.MapGet("/health", () => Results.Ok(new { ok = true, auth = gate.Key != null, features = ApiFeatures.All }));
app.MapControllers();
app.Run();
