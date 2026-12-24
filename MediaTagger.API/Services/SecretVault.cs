using System.Security.Cryptography;
using System.Text.Json;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Keeps the vault of the secret folders beside the settings, and a copy that opens with the
/// recovery phrase in every secret folder. The key pair is made once and never replaced: files
/// encrypted with it would be lost.
/// </summary>
public sealed class SecretVault
{
    /// <summary>The file that makes a folder secret.</summary>
    public const string MarkerName = ".mediatagger-secret";
    private const string FileName = "secret-vault.json";
    private const int MinIterations = 600_000;
    private const int MaxIterations = 10_000_000;
    private const int MaxOpenChallenges = 100;
    private static readonly TimeSpan ChallengeLife = TimeSpan.FromMinutes(2);
    /// <summary>
    /// What a challenge starts with. The window answers nothing else, or this could be used to
    /// have it unwrap the key of a photo.
    /// </summary>
    private static readonly byte[] ChallengePrefix = "mediatagger/challenge"u8.ToArray();

    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly string _path;
    private readonly object _gate = new();
    private readonly Dictionary<string, (string KeyId, byte[] Answer, DateTime Until)> _challenges = new();

    public SecretVault(SettingsService settings)
    {
        Folder = settings.Folder;
        _path = Path.Combine(Folder, FileName);
    }

    public string Folder { get; }

    /// <summary>Null when there is none yet. One that cannot be read throws, so it is never taken for missing and replaced.</summary>
    public SecretVaultFile? Load() => Read(_path);

    /// <summary>The copy a secret folder carries, or null when the folder is not secret.</summary>
    public static SecretVaultFile? ReadMarker(string folder) => Read(Path.Combine(folder, MarkerName));

    /// <summary>The vault that opens a folder: the saved one, or the folder's own copy when that is another or gone.</summary>
    public SecretVaultFile? For(string? folder)
    {
        var vault = Load();
        var marker = string.IsNullOrWhiteSpace(folder) ? null : ReadMarker(folder);
        return marker == null || marker.KeyId == vault?.KeyId ? vault : marker;
    }

    /// <summary>Saves a new vault. Returns why not (exists, invalid), or null when it is saved.</summary>
    public string? Create(SecretVaultFile vault)
    {
        using var rsa = SecretCrypto.ImportPublicKey(vault.PublicKey);
        if (rsa == null || vault.Version != 1 || vault.KeyId != SecretCrypto.KeyId(vault.PublicKey)
            || !IsSound(vault.Password) || !IsSound(vault.Recovery))
            return "invalid";
        lock (_gate)
        {
            if (File.Exists(_path)) return "exists";
            Save(vault);
            return null;
        }
    }

    /// <summary>Something only the holder of the private key can read. Null without a vault.</summary>
    public SecretChallenge? Challenge(string? folder)
    {
        if (For(folder) is not { } vault) return null;
        using var rsa = SecretCrypto.ImportPublicKey(vault.PublicKey) ?? throw new IOException("The vault's key cannot be read");
        var answer = RandomNumberGenerator.GetBytes(32);
        var id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        lock (_gate)
        {
            foreach (var old in _challenges.Where(c => c.Value.Until < DateTime.UtcNow).Select(c => c.Key).ToList())
                _challenges.Remove(old);
            if (_challenges.Count >= MaxOpenChallenges) _challenges.Clear();
            _challenges[id] = (vault.KeyId, answer, DateTime.UtcNow + ChallengeLife);
        }
        return new SecretChallenge
        {
            Id = id,
            Data = Convert.ToBase64String(rsa.Encrypt(ChallengePrefix.Concat(answer).ToArray(), RSAEncryptionPadding.OaepSHA256))
        };
    }

    /// <summary>
    /// Replaces the private key wrapped under the password, for whoever answered a challenge.
    /// Returns why not (invalid, refused, missing, other_vault), or null when it is saved.
    /// </summary>
    public string? SetPassword(SecretPasswordRequest request)
    {
        if (!IsSound(request.Password)) return "invalid";
        lock (_gate)
        {
            // Good for one try, right or wrong.
            if (!_challenges.Remove(request.ChallengeId, out var asked) || asked.Until < DateTime.UtcNow
                || !CryptographicOperations.FixedTimeEquals(asked.Answer, Decode(request.Answer) ?? Array.Empty<byte>()))
                return "refused";

            var vault = Load();
            if (vault == null)
            {
                vault = string.IsNullOrWhiteSpace(request.FolderPath) ? null : ReadMarker(request.FolderPath);
                if (vault == null) return "missing";
            }
            // The folder came from another installation; its password cannot take this vault's place.
            if (vault.KeyId != asked.KeyId) return "other_vault";
            vault.Password = request.Password;
            Save(vault);
            return null;
        }
    }

    /// <summary>Makes a folder secret, as far as everything that lists folders is concerned.</summary>
    public static void WriteMarker(string folder, SecretVaultFile vault) =>
        AtomicFile.WriteAllText(Path.Combine(folder, MarkerName), JsonSerializer.Serialize(new SecretVaultFile
        {
            Version = vault.Version, KeyId = vault.KeyId, PublicKey = vault.PublicKey, Recovery = vault.Recovery
        }, Json));

    private void Save(SecretVaultFile vault)
    {
        Directory.CreateDirectory(Folder);
        AtomicFile.WriteAllText(_path, JsonSerializer.Serialize(vault, Json));
    }

    private static SecretVaultFile? Read(string path)
    {
        if (!File.Exists(path)) return null;
        try
        {
            if (JsonSerializer.Deserialize<SecretVaultFile>(File.ReadAllText(path), Json) is { KeyId.Length: > 0 } vault) return vault;
        }
        catch (JsonException) { /* reported below */ }
        throw new IOException($"{path} cannot be read");
    }

    private static bool IsSound(WrappedKey? key) =>
        key is { Iterations: >= MinIterations and <= MaxIterations }
        && Decode(key.Salt)?.Length == 16 && Decode(key.Iv)?.Length == 12
        && Decode(key.Data)?.Length is > 1000 and < 20_000;

    private static byte[]? Decode(string? base64)
    {
        try { return Convert.FromBase64String(base64 ?? ""); }
        catch (FormatException) { return null; }
    }
}
