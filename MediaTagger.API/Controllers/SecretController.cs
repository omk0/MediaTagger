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

    public SecretController(SecretVault vault) => _vault = vault;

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

    private ActionResult Answer(string? code) => code switch
    {
        null => Ok(),
        "invalid" => BadRequest(new { code }),
        "missing" => NotFound(new { code }),
        _ => Conflict(new { code })
    };
}
