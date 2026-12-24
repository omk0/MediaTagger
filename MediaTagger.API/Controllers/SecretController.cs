using Microsoft.AspNetCore.Mvc;
using MediaTagger.API.Models;
using MediaTagger.API.Services;

namespace MediaTagger.API.Controllers;

/// <summary>
/// Secret folders. Nothing readable comes out of here: files and their names are encrypted, and
/// the key to them is wrapped under a password this side never sees.
/// </summary>
[ApiController]
[Route("api/[controller]")]
public class SecretController : ControllerBase
{
    private readonly SecretVault _vault;
    private readonly SecretFolders _folders;

    public SecretController(SecretVault vault, SecretFolders folders)
    {
        _vault = vault;
        _folders = folders;
    }

    /// <summary>
    /// The vault, or the one that opens <paramref name="folderPath"/>. Without a <c>password</c>
    /// in it, only the recovery phrase opens it.
    /// </summary>
    [HttpGet("vault")]
    public ActionResult<SecretVaultResponse> GetVault([FromQuery] string? folderPath = null) =>
        Ok(new SecretVaultResponse { Vault = _vault.For(folderPath) });

    /// <summary>Saves the vault the window made. Only the first one is taken.</summary>
    [HttpPost("vault")]
    public ActionResult CreateVault([FromBody] SecretVaultFile vault) => Answer(_vault.Create(vault));

    [HttpGet("challenge")]
    public ActionResult<SecretChallenge> GetChallenge([FromQuery] string? folderPath = null) =>
        _vault.Challenge(folderPath) is { } challenge ? Ok(challenge) : NotFound();

    /// <summary>Sets a new password, for whoever can answer a challenge.</summary>
    [HttpPut("vault/password")]
    public ActionResult SetPassword([FromBody] SecretPasswordRequest request) => Answer(_vault.SetPassword(request));

    /// <summary>Encrypts a folder for good. Goes on to the end even if the window stops waiting.</summary>
    [HttpPost("folders")]
    public async Task<ActionResult<SealResult>> MakeSecret([FromBody] MakeSecretRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Path)) return BadRequest();
        var result = await _folders.MakeSecretAsync(request.Path);
        return result.Code == null ? Ok(result) : Answer(result.Code);
    }

    /// <summary>What is in a secret folder, encrypted. Files put there since the last time are encrypted first.</summary>
    [HttpGet("items")]
    public async Task<ActionResult<SecretItemsResponse>> GetItems([FromQuery] string folderPath) =>
        await _folders.ListAsync(folderPath) is { } items ? Ok(items) : NotFound();

    /// <summary>One encrypted file: <c>original</c>, or a preview: <c>480</c>, <c>160</c>, <c>full</c>.</summary>
    [HttpGet("blob")]
    public IActionResult GetBlob([FromQuery] string folderPath, [FromQuery] string id, [FromQuery] string kind)
    {
        if (SecretFolders.BlobPath(folderPath, id, kind) is not { } path) return NotFound();
        Response.Headers.CacheControl = "no-store";
        return PhysicalFile(Path.GetFullPath(path), "application/octet-stream");
    }

    private ActionResult Answer(string? code) => code switch
    {
        null => Ok(),
        "invalid" => BadRequest(new { code }),
        "missing" => NotFound(new { code }),
        _ => Conflict(new { code })
    };
}
