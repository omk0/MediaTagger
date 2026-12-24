using System.Security.Cryptography;
using System.Text;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class SecretCryptoTests
{
    private static readonly byte[] Key = RandomNumberGenerator.GetBytes(SecretCrypto.FileKeySize);

    private static byte[] Encrypt(byte[] plain, int chunk)
    {
        using var output = new MemoryStream();
        SecretCrypto.EncryptStream(new MemoryStream(plain), output, Key, "original", chunk);
        return output.ToArray();
    }

    private static byte[] Decrypt(byte[] cipher, string kind = "original")
    {
        using var output = new MemoryStream();
        SecretCrypto.DecryptStream(new MemoryStream(cipher), output, Key, kind);
        return output.ToArray();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(64)]
    [InlineData(65)]
    [InlineData(192)]
    [InlineData(200)]
    public void A_stream_comes_back_whole_whatever_its_length(int length)
    {
        var plain = RandomNumberGenerator.GetBytes(length);
        Assert.Equal(plain, Decrypt(Encrypt(plain, 64)));
    }

    [Fact]
    public void A_changed_cut_or_reordered_stream_does_not_decrypt()
    {
        const int header = 8, chunk = 64 + 16;
        var cipher = Encrypt(RandomNumberGenerator.GetBytes(192), 64);

        var changed = cipher.ToArray();
        changed[header + 5] ^= 1;
        Assert.ThrowsAny<CryptographicException>(() => Decrypt(changed));

        // Cut exactly between chunks, where each one left is still whole.
        Assert.ThrowsAny<CryptographicException>(() => Decrypt(cipher[..^chunk]));
        Assert.Throws<InvalidDataException>(() => Decrypt(cipher[..(header + 3)]));

        var swapped = cipher[..header].Concat(cipher[(header + chunk)..(header + 2 * chunk)])
            .Concat(cipher[header..(header + chunk)]).Concat(cipher[(header + 2 * chunk)..]).ToArray();
        Assert.ThrowsAny<CryptographicException>(() => Decrypt(swapped));

        // A thumbnail cannot be passed off as the original.
        Assert.ThrowsAny<CryptographicException>(() => Decrypt(cipher, "480"));
    }

    [Fact]
    public void A_description_opens_with_the_private_key_only()
    {
        using var rsa = RSA.Create(3072);
        using var other = RSA.Create(3072);
        var json = Encoding.UTF8.GetBytes("{\"name\":\"фото.jpg\"}");
        var sealedMeta = SecretCrypto.SealMeta(rsa, Key, json);

        var (key, opened) = SecretCrypto.OpenMeta(rsa, sealedMeta);
        Assert.Equal(Key, key);
        Assert.Equal(json, opened);
        Assert.ThrowsAny<CryptographicException>(() => SecretCrypto.OpenMeta(other, sealedMeta));
    }
}

public sealed class SecretVaultTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mt-vault-" + Guid.NewGuid().ToString("N"));
    private readonly RSA _rsa = RSA.Create(3072);
    private readonly SecretVault _vault;

    public SecretVaultTests()
    {
        Directory.CreateDirectory(_root);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_root, "settings", "settings.json")
        }).Build();
        _vault = new SecretVault(new SettingsService(config, NullLogger<SettingsService>.Instance));
    }

    public void Dispose()
    {
        _rsa.Dispose();
        try { Directory.Delete(_root, recursive: true); } catch { /* best effort */ }
    }

    /// <summary>The server only checks the shape of what is wrapped; nobody here unwraps it.</summary>
    internal static WrappedKey Wrapped(byte fill = 1, int iterations = 600_000) => new()
    {
        Salt = Convert.ToBase64String(new byte[16]), Iv = Convert.ToBase64String(new byte[12]),
        Data = Convert.ToBase64String(Enumerable.Repeat(fill, 1800).ToArray()), Iterations = iterations
    };

    internal static SecretVaultFile VaultOf(RSA rsa)
    {
        var key = Convert.ToBase64String(rsa.ExportSubjectPublicKeyInfo());
        return new SecretVaultFile { PublicKey = key, KeyId = SecretCrypto.KeyId(key), Password = Wrapped(), Recovery = Wrapped(2) };
    }

    private string Answer(SecretChallenge challenge)
    {
        var opened = _rsa.Decrypt(Convert.FromBase64String(challenge.Data), RSAEncryptionPadding.OaepSHA256);
        const string prefix = "mediatagger/challenge";
        Assert.StartsWith(prefix, Encoding.Latin1.GetString(opened));
        return Convert.ToBase64String(opened[prefix.Length..]);
    }

    [Fact]
    public void A_vault_is_made_once_and_its_key_stays()
    {
        Assert.Null(_vault.Load());
        Assert.Null(_vault.Create(VaultOf(_rsa)));
        using var other = RSA.Create(3072);
        Assert.Equal("exists", _vault.Create(VaultOf(other)));
        Assert.Equal(VaultOf(_rsa).KeyId, _vault.Load()!.KeyId);
    }

    [Fact]
    public void A_weak_or_inconsistent_vault_is_refused()
    {
        using var small = RSA.Create(2048);
        Assert.Equal("invalid", _vault.Create(VaultOf(small)));

        var quick = VaultOf(_rsa);
        quick.Password = Wrapped(iterations: 1000);
        Assert.Equal("invalid", _vault.Create(quick));

        var misnamed = VaultOf(_rsa);
        misnamed.KeyId = new string('0', 32);
        Assert.Equal("invalid", _vault.Create(misnamed));

        var noPhrase = VaultOf(_rsa);
        noPhrase.Recovery = null;
        Assert.Equal("invalid", _vault.Create(noPhrase));
        Assert.Null(_vault.Load());
    }

    [Fact]
    public void A_vault_that_cannot_be_read_is_not_taken_for_missing()
    {
        Directory.CreateDirectory(_vault.Folder);
        var path = Path.Combine(_vault.Folder, "secret-vault.json");
        File.WriteAllText(path, "{ \"version\"");
        Assert.Throws<IOException>(() => _vault.Load());
        Assert.Equal("exists", _vault.Create(VaultOf(_rsa)));
        Assert.Equal("{ \"version\"", File.ReadAllText(path));
    }

    [Fact]
    public void A_password_is_replaced_only_by_whoever_holds_the_private_key()
    {
        _vault.Create(VaultOf(_rsa));
        var next = Wrapped(9);

        var asked = _vault.Challenge(null)!;
        var wrong = Convert.ToBase64String(new byte[32]);
        Assert.Equal("refused", _vault.SetPassword(new() { ChallengeId = asked.Id, Answer = wrong, Password = next }));
        // One try each: the right answer comes too late for that challenge.
        Assert.Equal("refused", _vault.SetPassword(new() { ChallengeId = asked.Id, Answer = Answer(asked), Password = next }));
        Assert.Equal(Wrapped().Data, _vault.Load()!.Password!.Data);

        asked = _vault.Challenge(null)!;
        var request = new SecretPasswordRequest { ChallengeId = asked.Id, Answer = Answer(asked), Password = next };
        Assert.Null(_vault.SetPassword(request));
        Assert.Equal("refused", _vault.SetPassword(request));

        var saved = _vault.Load()!;
        Assert.Equal(next.Data, saved.Password!.Data);
        Assert.Equal(VaultOf(_rsa).PublicKey, saved.PublicKey);
        Assert.Equal(Wrapped(2).Data, saved.Recovery!.Data);
    }

    [Fact]
    public void A_lost_vault_comes_back_from_the_copy_in_a_folder()
    {
        var folder = Path.Combine(_root, "secret");
        Directory.CreateDirectory(folder);
        SecretVault.WriteMarker(folder, VaultOf(_rsa));

        var copy = _vault.For(folder)!;
        Assert.Null(copy.Password);
        Assert.NotNull(copy.Recovery);

        var asked = _vault.Challenge(folder)!;
        Assert.Null(_vault.SetPassword(new() { FolderPath = folder, ChallengeId = asked.Id, Answer = Answer(asked), Password = Wrapped(9) }));
        Assert.Equal(copy.KeyId, _vault.Load()!.KeyId);
        Assert.NotNull(_vault.For(folder)!.Password);
    }

    [Fact]
    public void A_folder_from_another_vault_does_not_replace_this_one()
    {
        using var mine = RSA.Create(3072);
        _vault.Create(VaultOf(mine));
        var folder = Path.Combine(_root, "foreign");
        Directory.CreateDirectory(folder);
        SecretVault.WriteMarker(folder, VaultOf(_rsa));

        Assert.Equal(VaultOf(_rsa).KeyId, _vault.For(folder)!.KeyId);
        var asked = _vault.Challenge(folder)!;
        Assert.Equal("other_vault", _vault.SetPassword(new() { FolderPath = folder, ChallengeId = asked.Id, Answer = Answer(asked), Password = Wrapped(9) }));
        Assert.Equal(VaultOf(mine).KeyId, _vault.Load()!.KeyId);
    }
}
