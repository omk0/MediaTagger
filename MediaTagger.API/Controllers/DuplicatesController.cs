using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.AspNetCore.Mvc;

namespace MediaTagger.API.Controllers;

/// <summary>
/// Copies in the library. Deleting them is the ordinary <c>DELETE /api/media/file</c>, one
/// by one and only as the user chose; <c>prepare</c> checks that choice right before it.
/// </summary>
[ApiController]
[Route("api/[controller]")]
public class DuplicatesController : ControllerBase
{
    private readonly DuplicateFinder _finder;
    private readonly LibraryScope _scope;

    public DuplicatesController(DuplicateFinder finder, LibraryScope scope)
    {
        _finder = finder;
        _scope = scope;
    }

    /// <summary>Starts a search in the background. What an earlier one worked out is not done again.</summary>
    [HttpPost("scan")]
    public ActionResult<DuplicateScanStatus> Scan([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        _finder.Start(roots);
        return Ok(_finder.Status());
    }

    [HttpPost("stop")]
    public ActionResult<DuplicateScanStatus> Stop()
    {
        _finder.Stop();
        return Ok(_finder.Status());
    }

    [HttpGet("status")]
    public ActionResult<DuplicateScanStatus> Status() => Ok(_finder.Status());

    /// <summary>What the last search of these folders found; exact copies come before it is all done.</summary>
    [HttpGet]
    public ActionResult<DuplicateResults> Results([FromQuery] string[] rootPath)
    {
        var roots = FileSystemService.Collapse(rootPath);
        if (roots.Length == 0) return BadRequest("Folder not found");
        return Ok(_finder.Results(roots));
    }

    /// <summary>
    /// Asked right before copies are deleted. Refuses (409, <c>duplicates_changed</c>) when a
    /// file that stays or goes is not as the search saw it, and otherwise carries the tags over.
    /// </summary>
    [HttpPost("prepare")]
    public ActionResult<PrepareDuplicatesResponse> Prepare([FromBody] PrepareDuplicatesRequest request)
    {
        if (_finder.FirstChanged(request.Items) is { } path)
            return Conflict(new { code = "duplicates_changed", path });
        return Ok(request.MergeTags ? _finder.MergeTags(_scope.Roots(), request.Items) : new PrepareDuplicatesResponse());
    }
}
