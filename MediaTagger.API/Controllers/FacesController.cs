using Microsoft.AspNetCore.Mvc;
using MediaTagger.API.Models;
using MediaTagger.API.Services;

namespace MediaTagger.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class FacesController : ControllerBase
{
    private const int DefaultPerPerson = 120;

    private readonly FileSystemService _fs;
    private readonly TagsService _tags;
    private readonly FaceStore _store;
    private readonly FaceIndexer _indexer;
    private readonly FaceRecognitionService _recognition;
    private readonly ThumbnailService _thumbnails;
    private readonly FaceAnalyzer _analyzer;
    private readonly GroupRulesService _rules;

    public FacesController(FileSystemService fs, TagsService tags, FaceStore store,
        FaceIndexer indexer, FaceRecognitionService recognition, ThumbnailService thumbnails, FaceAnalyzer analyzer,
        GroupRulesService rules)
    {
        _analyzer = analyzer;
        _rules = rules;
        _thumbnails = thumbnails;
        _fs = fs;
        _tags = tags;
        _store = store;
        _indexer = indexer;
        _recognition = recognition;
    }

    /// <summary>
    /// Starts finding faces across the library. By default files already done are skipped;
    /// <c>kind=All</c> redoes every one, <c>kind=Deep</c> looks closer where nobody was found.
    /// </summary>
    [HttpPost("scan")]
    public ActionResult<FaceScanStatus> Scan([FromQuery] string[] rootPath, [FromQuery] FaceScanKind kind = FaceScanKind.New)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        _indexer.Start(roots, kind);
        return Ok(_indexer.Status());
    }

    /// <summary>How many files a full rescan and a deep look would each go over.</summary>
    [HttpGet("plan")]
    public async Task<ActionResult<FaceScanPlan>> Plan([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(await Task.Run(() => _indexer.Plan(roots)));
    }

    [HttpPost("stop")]
    public ActionResult<FaceScanStatus> Stop()
    {
        _indexer.Stop();
        return Ok(_indexer.Status());
    }

    [HttpGet("status")]
    public ActionResult<FaceScanStatus> Status() => Ok(_indexer.Status());

    /// <summary>What the face scan runs on, for the settings. Loads the models if they are not yet.</summary>
    [HttpGet("device")]
    public ActionResult<FaceDeviceInfo> Device()
    {
        var plan = _analyzer.CurrentPlan();
        var (usingGpu, gpuError) = _analyzer.Device();
        return Ok(new FaceDeviceInfo
        {
            ProcessorCount = Environment.ProcessorCount,
            AutoThreads = FaceAnalyzer.AutoThreads(Environment.ProcessorCount),
            Threads = plan.Threads,
            GpuSupported = OperatingSystem.IsWindows(),
            UsingGpu = usingGpu,
            GpuError = gpuError
        });
    }

    /// <summary>Photos where a known person seems to appear but is not tagged.</summary>
    [HttpGet("suggestions")]
    public async Task<ActionResult<FaceSuggestionsResponse>> Suggestions([FromQuery] string[] rootPath,
        [FromQuery] int perPerson = DefaultPerPerson)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(await _recognition.GetSuggestionsAsync(roots, Math.Clamp(perPerson, 1, 1000)));
    }

    /// <summary>People the face model knows, each with a face from their recent photos.</summary>
    [HttpGet("people")]
    public async Task<ActionResult<List<LearnedPerson>>> People([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(await _recognition.GetPeopleAsync(roots));
    }

    /// <summary>Faces in one file, analysed on the spot if the scan has not got to it yet.</summary>
    [HttpGet("file")]
    public async Task<ActionResult<FileFacesResponse>> FileFaces([FromQuery] string[] rootPath, [FromQuery] string filePath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        var folder = Path.GetDirectoryName(filePath) ?? "";
        if (!System.IO.File.Exists(filePath) || roots.Length == 0) return NotFound();

        var file = _fs.GetMediaFiles(folder)
            .FirstOrDefault(f => string.Equals(f.FilePath, filePath, StringComparison.OrdinalIgnoreCase));
        if (file == null) return NotFound();

        return Ok(await _recognition.GetFileFacesAsync(roots, file));
    }

    /// <summary>A square picture of one face, cut from the file's thumbnail — or for a video, from frame <paramref name="t"/>.</summary>
    [HttpGet("crop")]
    public async Task<IActionResult> Crop([FromQuery] string filePath, [FromQuery] float x, [FromQuery] float y,
        [FromQuery] float w, [FromQuery] float h, [FromQuery] int size = 96, [FromQuery] double? t = null,
        CancellationToken cancel = default)
    {
        if (!System.IO.File.Exists(filePath)) return NotFound();
        byte[]? bytes;
        try { bytes = await _thumbnails.GetFaceCropAsync(filePath, x, y, w, h, Math.Clamp(size, 32, 512), t, cancel); }
        catch (OperationCanceledException) { return new EmptyResult(); }
        if (bytes == null) return NotFound();

        // The query names the file and the box; it only changes when the file does.
        Response.Headers.CacheControl = "private, max-age=86400";
        return File(bytes, "image/jpeg");
    }

    /// <summary>
    /// Confirms suggestions: remembers each face as that person, and tags the files.
    /// <see cref="TagsWriteResult.Updated"/> counts the faces.
    /// </summary>
    [HttpPost("accept")]
    public ActionResult<TagsWriteResult> Accept([FromBody] AcceptFacesRequest request)
    {
        var items = request.Items
            .Where(i => !string.IsNullOrWhiteSpace(i.Person) && System.IO.File.Exists(i.FilePath))
            .ToList();
        if (items.Count == 0) return BadRequest("Nothing to accept");

        foreach (var item in items) _store.SetLabel(item.FaceId, item.Person.Trim());

        var result = new TagsWriteResult { Updated = items.Count };
        if (request.ApplyTags)
        {
            foreach (var group in items.GroupBy(i => i.Person.Trim(), StringComparer.OrdinalIgnoreCase))
            {
                var written = _tags.AddTagsToFiles(group.Select(i => i.FilePath).Distinct(StringComparer.OrdinalIgnoreCase),
                    new BulkTagsRequest { People = new List<string> { group.Key } });
                foreach (var (path, added) in written.RuleGroups)
                    result.RuleGroups[path] = result.RuleGroups.TryGetValue(path, out var had)
                        ? had.Union(added, StringComparer.OrdinalIgnoreCase).ToList()
                        : added;
            }
        }

        return Ok(result);
    }

    /// <summary>Renames people, or folds several names into one. Tags under the roots and confirmed faces both move.</summary>
    [HttpPost("people")]
    public ActionResult<int> RenamePeople([FromBody] RenamePeopleRequest request)
    {
        var to = request.To?.Trim() ?? "";
        var from = (request.From ?? new List<string>())
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (to.Length == 0 || from.Count == 0) return BadRequest("Name required");
        if (from.All(n => n.Equals(to, StringComparison.Ordinal))) return Ok(0);

        var folders = _tags.RenamePeople(request.RootPaths ?? new List<string>(), from, to);
        _store.RenamePeople(from, to);
        _rules.RenamePeople(from, to);
        return Ok(folders);
    }

    /// <summary>Unnamed faces from photos in the library. Not called until the user opens that queue.</summary>
    [HttpGet("unnamed")]
    public async Task<ActionResult<List<FaceSuggestion>>> Unnamed([FromQuery] string[] rootPath, [FromQuery] int limit = 12)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        var files = new List<(string Path, long Size, long Mtime)>();
        foreach (var root in roots)
        {
            if (!Directory.Exists(root)) continue;
            foreach (var file in _fs.GetMediaFiles(root, recursive: true))
            {
                if (file.Type != "image") continue;
                files.Add((file.FilePath, file.Size, FaceIndexer.MtimeOf(file)));
            }
        }
        var namedOrProposed = await _recognition.NamedOrProposedFaceIdsAsync(roots);
        var faces = _store.UnnamedPhotos(files, namedOrProposed, Math.Clamp(limit, 1, 24));
        return Ok(faces.Select(item => new FaceSuggestion
        {
            FaceId = item.Face.Id,
            FilePath = item.FilePath,
            FileName = Path.GetFileName(item.FilePath),
            Type = "image",
            X = item.Face.X,
            Y = item.Face.Y,
            W = item.Face.W,
            H = item.Face.H,
            Width = item.Width,
            Height = item.Height
        }).ToList());
    }

    /// <summary>Drops faces from the unnamed queue without naming them.</summary>
    [HttpPost("unnamed/skip")]
    public ActionResult SkipUnnamed([FromBody] List<long> faceIds)
    {
        _store.SkipUnnamed(faceIds ?? new List<long>());
        return Ok();
    }

    /// <summary>Turns down suggestions, so the same face is not offered as that person again.</summary>
    [HttpPost("reject")]
    public ActionResult<int> Reject([FromBody] List<FaceDecision> items)
    {
        foreach (var item in items.Where(i => !string.IsNullOrWhiteSpace(i.Person)))
            _store.Reject(item.FaceId, item.Person.Trim());
        return Ok(items.Count);
    }

    /// <summary>Every face turned down as someone, grouped by person.</summary>
    [HttpGet("rejections")]
    public async Task<ActionResult<List<PersonSuggestions>>> Rejections([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(await _recognition.GetRejectionsAsync(roots));
    }

    /// <summary>Takes back rejections: the faces may be suggested as those people again.</summary>
    [HttpPost("unreject")]
    public ActionResult<int> Unreject([FromBody] List<FaceDecision> items)
    {
        foreach (var item in items.Where(i => !string.IsNullOrWhiteSpace(i.Person)))
            _store.Unreject(item.FaceId, item.Person.Trim());
        return Ok(items.Count);
    }
}
