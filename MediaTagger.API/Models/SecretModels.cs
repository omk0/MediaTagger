namespace MediaTagger.API.Models;

/// <summary>
/// The key pair of the secret folders. The private key is here only wrapped: once under the
/// password, once under the recovery phrase. Neither of those ever reaches the API.
/// </summary>
public class SecretVaultFile
{
    public int Version { get; set; } = 1;
    public string KeyId { get; set; } = "";
    /// <summary>Base64 SPKI.</summary>
    public string PublicKey { get; set; } = "";
    /// <summary>Null in the copy a secret folder carries: that one opens with the recovery phrase.</summary>
    public WrappedKey? Password { get; set; }
    public WrappedKey? Recovery { get; set; }
}

/// <summary>A private key encrypted with AES-GCM under PBKDF2-SHA256 of a secret; all parts are base64.</summary>
public class WrappedKey
{
    public string Salt { get; set; } = "";
    public string Iv { get; set; } = "";
    public string Data { get; set; } = "";
    public int Iterations { get; set; }
}

public class SecretVaultResponse
{
    /// <summary>Absent until a vault is set up.</summary>
    public SecretVaultFile? Vault { get; set; }
}

public class SecretChallenge
{
    public string Id { get; set; } = "";
    /// <summary>Base64. Only the holder of the private key can answer with what is inside.</summary>
    public string Data { get; set; } = "";
}

public class MakeSecretRequest
{
    public string Path { get; set; } = "";
}

/// <summary>What encrypting a folder did.</summary>
public class SealResult
{
    public int Sealed { get; set; }
    /// <summary>Files left readable, relative to the folder: in use, a link, or gone wrong some other way.</summary>
    public List<string> Failed { get; set; } = new();
    /// <summary>Why nothing was done at all.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public string? Code { get; set; }
}

public class SecretItemsResponse
{
    public List<SecretItem> Items { get; set; } = new();
    /// <summary>Files in the folder that are still readable, for the album to warn about.</summary>
    public List<string> Failed { get; set; } = new();
}

public class SecretItem
{
    public string Id { get; set; } = "";
    /// <summary>Base64: the file's key and its name, dates and tags, encrypted.</summary>
    public string Meta { get; set; } = "";
}

public class SecretPasswordRequest
{
    /// <summary>A secret folder to take the vault from, when the vault's own file is gone.</summary>
    public string? FolderPath { get; set; }
    public string ChallengeId { get; set; } = "";
    public string Answer { get; set; } = "";
    public WrappedKey? Password { get; set; }
}
