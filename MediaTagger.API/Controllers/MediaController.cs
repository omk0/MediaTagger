using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;
using MediaTagger.API.Models;
using MediaTagger.API.Services;

namespace MediaTagger.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class MediaController : ControllerBase
{
    private readonly FileSystemService _fs;
    private readonly TagsService _tags;
    private readonly ThumbnailService _thumbnails;
    private readonly ScanProgress _progress;
    private readonly MediaRename _rename;
    private readonly PictureSizeReader _sizes;
    private readonly MediaTrash _trash;
    private readonly MediaUpload _upload;
    private readonly MediaRotate _rotate;

    public MediaController(FileSystemService fs, TagsService tags, ThumbnailService thumbnails, ScanProgress progress,
        MediaRename rename, PictureSizeReader sizes, MediaTrash trash, MediaUpload upload, MediaRotate rotate)
    {
        _fs = fs;
        _tags = tags;
        _thumbnails = thumbnails;
        _progress = progress;
        _rename = rename;
        _sizes = sizes;
        _trash = trash;
        _upload = upload;
        _rotate = rotate;
    }

    [HttpGet("files")]
    public ActionResult<List<MediaFile>> GetFiles([FromQuery] string folderPath, [FromQuery] bool recursive = false)
    {
        if (!Directory.Exists(folderPath)) return BadRequest("Folder not found");
        return Ok(_fs.GetMediaFiles(folderPath, recursive));
    }

    /// <summary>
    /// Width and height of files listed without them, for tiles in the original proportions.
    /// Meant to be asked in small batches, the files on screen first. Files that cannot be
    /// measured are left out of the answer.
    /// </summary>
    [HttpPost("picture-sizes")]
    public async Task<ActionResult<List<PictureSizeResult>>> GetPictureSizes([FromBody] PictureSizesRequest request,
        CancellationToken cancel)
    {
        if (request.FilePaths.Count > PictureSizeReader.MaxBatch) return BadRequest("Too many files at once");
        try { return Ok(await _sizes.ReadAsync(request.FilePaths, cancel)); }
        catch (OperationCanceledException) { return new EmptyResult(); }
    }

    [HttpGet("folder-tree")]
    public ActionResult<FolderNode> GetFolderTree([FromQuery] string rootPath)
    {
        if (!Directory.Exists(rootPath)) return BadRequest("Folder not found");
        return Ok(_fs.GetFolderTree(rootPath));
    }

    /// <summary>Saves one file's tags. Groups the rules added on top come back, for the panel to show.</summary>
    [HttpPut("tags")]
    public ActionResult<TagsWriteResult> UpdateTags([FromBody] UpdateTagsRequest request)
    {
        if (!System.IO.File.Exists(request.FilePath)) return BadRequest("File not found");
        return Ok(_tags.UpdateFileTags(request.FilePath, request.Tags));
    }

    /// <summary>Adds tags to a whole selection without disturbing their other fields.</summary>
    [HttpPut("tags/bulk")]
    public ActionResult<TagsWriteResult> BulkAddTags([FromBody] BulkTagsRequest request)
    {
        var existing = request.FilePaths.Where(System.IO.File.Exists).ToList();
        if (existing.Count == 0) return BadRequest("None of the files exist");
        return Ok(_tags.AddTagsToFiles(existing, request));
    }

    /// <summary>Takes groups off a whole selection; the rest of the tags stay as they are.</summary>
    [HttpPut("tags/remove-groups")]
    public ActionResult<TagsWriteResult> RemoveGroups([FromBody] RemoveGroupsRequest request)
    {
        var existing = request.FilePaths.Where(System.IO.File.Exists).ToList();
        if (existing.Count == 0) return BadRequest("None of the files exist");
        return Ok(_tags.RemoveGroups(existing, request.Groups));
    }

    /// <summary>Sets when files were taken, each to its own date; the rest of their tags stay as they are.</summary>
    [HttpPut("dates")]
    public ActionResult<TagsWriteResult> SetDates([FromBody] SetDatesRequest request)
    {
        var existing = request.Files.Where(f => System.IO.File.Exists(f.FilePath)).ToList();
        if (existing.Count == 0) return BadRequest("None of the files exist");
        return Ok(_tags.SetDates(existing));
    }

    /// <summary>Marks files as favorites, or takes the mark off; the rest of their tags stay as they are.</summary>
    [HttpPut("favorite")]
    public ActionResult<TagsWriteResult> SetFavorite([FromBody] FavoriteRequest request)
    {
        var existing = request.FilePaths.Where(System.IO.File.Exists).ToList();
        if (existing.Count == 0) return BadRequest("None of the files exist");
        return Ok(_tags.SetFavorite(existing, request.Favorite));
    }

    /// <summary>
    /// Turns photos on disk clockwise by quarters, without loss of quality. Files that could
    /// not be turned come back with the reason; the rest are turned all the same.
    /// </summary>
    [HttpPost("rotate")]
    public ActionResult<RotateResult> Rotate([FromBody] RotateRequest request)
    {
        if (request.Degrees is not (90 or 180 or 270)) return BadRequest("Degrees must be 90, 180 or 270");
        return Ok(_rotate.Rotate(request.FilePaths, request.Degrees));
    }

    /// <summary>How far the running scan has got, for the indexing bar.</summary>
    [HttpGet("scan-progress")]
    public ActionResult<ScanProgressSnapshot> GetScanProgress() => Ok(_progress.Snapshot());

    /// <summary>
    /// Memories such as this day in other years. A file with no capture date goes by the date
    /// in its name, else when it was last modified: the date the gallery shows and sorts it by.
    /// </summary>
    [HttpGet("recaps")]
    public ActionResult<IReadOnlyList<RecapBuilder.Group>> GetRecaps([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        var shots = new List<RecapBuilder.Shot>();
        foreach (var root in roots)
        {
            if (!Directory.Exists(root)) continue;
            foreach (var file in _fs.GetMediaFiles(root, recursive: true))
            {
                shots.Add(new RecapBuilder.Shot(file.FilePath, file.FileName, file.Type, file.Date));
            }
        }
        return Ok(RecapBuilder.Build(shots, DateTime.Now));
    }

    /// <summary>Lets the client skip a remembered folder whose drive is not plugged in.</summary>
    [HttpGet("folder-exists")]
    [OutsideLibraryScope]
    public ActionResult<bool> FolderExists([FromQuery] string folderPath)
        => Ok(!string.IsNullOrWhiteSpace(folderPath) && Directory.Exists(folderPath));

    /// <summary>Renames a file or folder. A folder whose new name exists is not touched until <c>merge</c> is set.</summary>
    [HttpPost("rename")]
    public ActionResult<RenameResponse> Rename([FromBody] RenameRequest request)
    {
        var outcome = _rename.Rename(request.Path, request.NewName ?? "", request.Merge);
        if (outcome.Code == "merge") return Conflict(new { code = "merge", destination = outcome.Destination });
        if (outcome.Code == "exists") return Conflict(new { code = "exists", name = outcome.Name });
        if (outcome.Code == "missing") return NotFound();
        if (outcome.Code != null) return BadRequest("Invalid name");
        return Ok(new RenameResponse { Path = outcome.Path!, Merged = outcome.Merged, Settings = outcome.Settings! });
    }

    /// <summary>Moves a file or folder into another folder. A name clash on a folder waits for <c>merge</c>.</summary>
    [HttpPost("move")]
    public ActionResult<RenameResponse> Move([FromBody] MoveRequest request)
    {
        var outcome = _rename.MoveInto(request.Path, request.Destination ?? "", request.Merge);
        if (outcome.Code == "merge") return Conflict(new { code = "merge", destination = outcome.Destination });
        if (outcome.Code == "exists") return Conflict(new { code = "exists", name = outcome.Name });
        if (outcome.Code == "missing") return NotFound();
        if (outcome.Code == "cross_volume") return Conflict(new { code = "cross_volume" });
        if (outcome.Code == "not_sealed") return Conflict(new { code = "not_sealed", name = outcome.Name });
        if (outcome.Code != null) return BadRequest("Invalid move");
        return Ok(new RenameResponse { Path = outcome.Path!, Merged = outcome.Merged, Sealed = outcome.Sealed, Settings = outcome.Settings! });
    }

    /// <summary>Sorts the photos and videos under a folder into year/month, or 0000 when no date can be found.</summary>
    [HttpPost("sort-by-date")]
    public ActionResult<SortByDateResponse> SortByDate([FromBody] SortByDateRequest request)
    {
        var outcome = _rename.SortByDate(request.Path);
        if (outcome.Code == "missing") return NotFound();
        if (outcome.Code != null) return BadRequest("Invalid folder");
        return Ok(new SortByDateResponse
        {
            Moved = outcome.Moved,
            Skipped = outcome.Skipped,
            Undated = outcome.Undated,
            Settings = outcome.Settings!
        });
    }

    /// <summary>
    /// Adds one file to a library folder; the request body is the file itself.
    /// <paramref name="modified"/> is its time on the device, in milliseconds since 1970.
    /// </summary>
    [HttpPost("upload")]
    public async Task<ActionResult<UploadResult>> Upload([FromQuery] string folderPath, [FromQuery] string fileName,
        [FromQuery] bool nameByDate = false, [FromQuery] long? modified = null, CancellationToken cancel = default)
    {
        // Any page can post a form or plain text here without asking. This type it cannot send
        // without the browser checking with us first, and CORS then turns it away.
        if (Request.ContentType != "application/octet-stream") return StatusCode(StatusCodes.Status415UnsupportedMediaType);
        if (!Directory.Exists(folderPath)) return BadRequest("Folder not found");
        // It would lie there readable until somebody unlocks the folder.
        if (SecretFolders.IsSecret(folderPath)) return Conflict(new { code = "secret" });
        try
        {
            DateTime? time = modified is > 0 and < 253402300800000 ? DateTime.UnixEpoch.AddMilliseconds(modified.Value) : null;
            var saved = await _upload.SaveAsync(Request.Body, Path.GetFullPath(folderPath), fileName, time, nameByDate, cancel);
            return saved == null ? BadRequest(new { code = "not_media" }) : Ok(saved);
        }
        // The sender stopped or went out of reach; what had arrived is dropped.
        catch (OperationCanceledException) { return new EmptyResult(); }
    }

    [HttpDelete("file")]
    public ActionResult DeleteFile([FromQuery] string filePath)
    {
        if (!System.IO.File.Exists(filePath)) return NotFound();
        try
        {
            _trash.Delete(filePath);
            return Ok();
        }
        catch (Exception ex) { return StatusCode(500, ex.Message); }
    }

    /// <summary>
    /// How many of these files a delete would remove for good rather than move to the
    /// recycle bin, so the confirmation can say so before anything is lost.
    /// </summary>
    [HttpPost("delete-check")]
    public ActionResult<int> DeleteCheck([FromBody] List<string> filePaths)
        => Ok(filePaths.Count(p => !MediaTrash.Keeps(p)));

    [HttpPost("search")]
    public ActionResult<List<MediaFile>> Search([FromBody] SearchRequest request)
    {
        if (FileSystemService.Collapse(
                request.RootPaths is { Count: > 0 } ? request.RootPaths : new[] { request.RootPath }).Length == 0)
            return BadRequest("Root path not found");
        return Ok(_fs.Search(request));
    }

    [HttpGet("all-tags")]
    public ActionResult<AllTagsResponse> GetAllTags([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(_fs.GetAllTags(roots));
    }

    /// <summary>
    /// Preview image for a file. <paramref name="maxSize"/> bounds the longest edge —
    /// grids should always pass it so a 20 MB photo is not shipped for a 200 px tile.
    /// Omit it (or pass 0) to get the original, which is what the lightbox wants.
    /// For a video, <paramref name="t"/> picks the frame (seconds in) instead of the cover.
    /// </summary>
    [HttpGet("thumbnail")]
    public async Task<IActionResult> GetThumbnail([FromQuery] string filePath, [FromQuery] int maxSize = 0,
        [FromQuery] double? t = null, CancellationToken cancel = default)
    {
        if (!System.IO.File.Exists(filePath)) return NotFound();

        if (maxSize > 0) maxSize = Math.Clamp(maxSize, 64, 4096);

        // A version in the address (the file's modified time) says the picture behind it cannot change.
        var versioned = Request.Query.ContainsKey("v");
        string? cached;
        try { cached = await _thumbnails.GetThumbnailPath(filePath, maxSize, cancel, t); }
        // The tile this was for is gone; nobody is waiting on an answer.
        catch (OperationCanceledException) { return new EmptyResult(); }
        if (cached != null) return CacheableFile(cached, "image/jpeg", versioned);

        // Nothing cached: fine for JPEG/PNG (the browser decodes the original),
        // but HEIC and video are unreadable without the conversion that just failed.
        if (_thumbnails.NeedsConversion(filePath)) return NotFound("Thumbnail unavailable");

        var ext = Path.GetExtension(filePath).ToLower();
        var contentType = ext switch
        {
            ".jpg" or ".jpeg" => "image/jpeg",
            ".png"  => "image/png",
            ".gif"  => "image/gif",
            ".webp" => "image/webp",
            ".bmp"  => "image/bmp",
            _       => "image/jpeg"
        };
        return CacheableFile(filePath, contentType, versioned);
    }

    /// <summary>Serves a file with validators so revisits come back as 304 instead of a re-download.</summary>
    private IActionResult CacheableFile(string path, string contentType, bool immutable = false)
    {
        FileInfo info;
        try { info = new FileInfo(path); if (!info.Exists) return NotFound(); }
        catch { return NotFound(); }

        var etag = new EntityTagHeaderValue($"\"{info.Length:x}-{info.LastWriteTimeUtc.Ticks:x}\"");
        // Without a version a revisit asks again (a 304 if nothing changed), or a photo turned since
        // would be shown the old way up; with one it does not ask at all.
        Response.Headers.CacheControl = immutable ? "private, max-age=31536000, immutable" : "private, no-cache";
        return PhysicalFile(path, contentType, lastModified: info.LastWriteTimeUtc, entityTag: etag);
    }

    [HttpGet("stream")]
    public IActionResult Stream([FromQuery] string filePath)
    {
        if (!System.IO.File.Exists(filePath)) return NotFound();

        var ext = Path.GetExtension(filePath).ToLower();
        var contentType = ext switch
        {
            ".mp4"            => "video/mp4",
            ".mov"            => "video/mp4",
            ".webm"           => "video/webm",
            ".avi"            => "video/x-msvideo",
            ".mkv"            => "video/x-matroska",
            ".m4v"            => "video/mp4",
            ".wmv"            => "video/x-ms-wmv",
            ".mts" or ".m2ts" => "video/mp2t",
            ".3gp"            => "video/3gpp",
            _                 => "video/mp4"
        };

        return PhysicalFile(filePath, contentType, enableRangeProcessing: true);
    }

    [HttpGet("map-files")]
    public ActionResult<List<MediaFile>> GetFilesWithCoordinates([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        var files = _fs.Across(roots).Where(f => f.Tags.Coordinates != null).ToList();
        return Ok(files);
    }

    [HttpGet("library-stats")]
    public ActionResult<LibraryStats> GetLibraryStats([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(_fs.GetLibraryStats(roots));
    }
}
