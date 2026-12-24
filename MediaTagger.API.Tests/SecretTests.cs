using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ImageMagick;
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

public sealed class SecretFolderTests : IDisposable
{
    private readonly LibraryWorld _world = new();
    private readonly RSA _rsa = RSA.Create(3072);
    private readonly SettingsService _settings;
    private readonly FaceStore _faces;
    private readonly DuplicateStore _duplicates;
    private readonly ThumbnailService _thumbnails;
    private readonly OldDeviceVideo _videos;
    private readonly SecretVault _vault;
    private readonly SecretFolders _secrets;
    private readonly MediaRename _rename;

    public SecretFolderTests()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_world.CacheRoot, "..", "settings", "settings.json")
        }).Build();
        _settings = new SettingsService(config, NullLogger<SettingsService>.Instance);
        _faces = new FaceStore(_world.Locator, NullLogger<FaceStore>.Instance);
        _duplicates = new DuplicateStore(_world.Locator, NullLogger<DuplicateStore>.Instance);
        _thumbnails = new ThumbnailService(NullLogger<ThumbnailService>.Instance, _world.Locator, config, _settings);
        _videos = new OldDeviceVideo(_thumbnails, _world.Locator, NullLogger<OldDeviceVideo>.Instance);
        _vault = new SecretVault(_settings);
        _secrets = new SecretFolders(_vault, _world.Tags, new ExifService(), _world.Exif, _faces, _duplicates, _thumbnails,
            _videos, _world.Files, NullLogger<SecretFolders>.Instance);
        _rename = new MediaRename(_world.Tags, _faces, _world.Exif, new ExifService(), _settings, _world.Files, _duplicates, _secrets);
        Assert.Null(_vault.Create(SecretVaultTests.VaultOf(_rsa)));
    }

    public void Dispose()
    {
        _videos.Dispose();
        _faces.Dispose();
        _duplicates.Dispose();
        _world.Dispose();
        _rsa.Dispose();
    }

    private string Dir(string name) => Directory.CreateDirectory(Path.Combine(_world.Library, name)).FullName;

    private static string Photo(string folder, string name)
    {
        var path = Path.Combine(folder, name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        using var image = new MagickImage(MagickColors.Teal, 700, 500);
        image.Write(path);
        return path;
    }

    private async Task<string> SecretDir(string name)
    {
        var folder = Dir(name);
        Assert.Null((await _secrets.MakeSecretAsync(folder)).Code);
        return folder;
    }

    private async Task<List<(string Id, byte[] Key, SecretFolders.Meta Meta)>> Open(string folder) =>
        (await _secrets.ListAsync(folder))!.Items.Select(item =>
        {
            var (key, json) = SecretCrypto.OpenMeta(_rsa, Convert.FromBase64String(item.Meta));
            return (item.Id, key, JsonSerializer.Deserialize<SecretFolders.Meta>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))!);
        }).ToList();

    private static byte[] Decrypt(string folder, string id, byte[] key, string kind)
    {
        using var source = File.OpenRead(SecretFolders.BlobPath(folder, id, kind)!);
        using var plain = new MemoryStream();
        SecretCrypto.DecryptStream(source, plain, key, kind);
        return plain.ToArray();
    }

    /// <summary>Databases with this path anywhere in their files, deleted rows and the journal included.</summary>
    private List<string> DatabasesNaming(string path)
    {
        var bytes = Encoding.UTF8.GetBytes(path.Replace('\\', Path.DirectorySeparatorChar));
        return Directory.GetFiles(_world.CacheRoot, "*.db*").Where(file => !file.EndsWith("-shm")).Where(file =>
        {
            // The database has it open.
            using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var copy = new MemoryStream();
            stream.CopyTo(copy);
            return copy.ToArray().AsSpan().IndexOf(bytes) >= 0;
        }).Select(file => Path.GetFileName(file).Split('.')[0]).Distinct().ToList();
    }

    [Fact]
    public async Task Everything_in_the_folder_is_encrypted_and_nothing_readable_is_left_anywhere()
    {
        var folder = Dir("trip");
        var a = Photo(folder, "a.jpg");
        var b = Photo(folder, Path.Combine("sub", "b.png"));
        File.WriteAllText(Path.Combine(folder, "notes.txt"), "hello");
        Directory.CreateDirectory(Path.Combine(folder, "@eaDir", "a.jpg"));
        File.WriteAllBytes(Path.Combine(folder, "@eaDir", "a.jpg", "SYNOPHOTO_THUMB_M.jpg"), new byte[] { 1 });
        File.SetAttributes(b, FileAttributes.ReadOnly);
        _world.Tags.UpdateFileTags(a, new FileTags { People = { "Анна" } });
        _world.Tags.UpdateFileTags(a, new FileTags { People = { "Анна" }, Place = "Київ" });
        Assert.True(File.Exists(Path.Combine(folder, "_tags.json.bak")));
        var original = File.ReadAllBytes(a);

        // Everything that remembers a file has seen this one.
        var info = new FileInfo(a);
        _faces.Save(a, info.Length, info.LastWriteTimeUtc.Ticks, 1, 8, 8, new[] { new DetectedFace(0, 0, 1, 1, 1, new[] { 1f }) });
        _faces.SetLabel(_faces.TryGet(a, info.Length, info.LastWriteTimeUtc.Ticks)!.Faces[0].Id, "Анна");
        _duplicates.Save(a, info.Length, info.LastWriteTimeUtc.Ticks, new DuplicateFacts { Content = new byte[] { 1 } });
        foreach (var size in new[] { 100, 160, 480, 1280, 1600, 2560 }) Assert.NotNull(await _thumbnails.GetThumbnailPath(a, size));
        Assert.Equal(2, _world.Files.GetMediaFiles(folder, recursive: true).Count);
        Assert.Equal(3, DatabasesNaming(@"trip\a.jpg").Count);

        var result = await _secrets.MakeSecretAsync(folder);
        Assert.Empty(DatabasesNaming(@"trip\a.jpg"));

        Assert.Null(result.Code);
        Assert.Empty(result.Failed);
        Assert.Equal(3, result.Sealed);
        Assert.Equal(new[] { ".mtthumbs" }, Directory.GetDirectories(folder).Select(Path.GetFileName));
        Assert.All(Directory.GetFiles(folder, "*", SearchOption.AllDirectories).Select(f => Path.GetFileName(f)!),
            name => Assert.Matches(@"^(\.mediatagger-secret|[0-9a-f]{32}\.(mtm|mtx|480|160|full))$", name));
        Assert.Null(_faces.TryGet(a, info.Length, info.LastWriteTimeUtc.Ticks));
        Assert.Null(_duplicates.Load(new[] { (a, info.Length, info.LastWriteTimeUtc.Ticks) })[0].Content);
        Assert.Empty(Directory.GetFiles(Path.Combine(_world.CacheRoot, "thumbnails")));
        var read = false;
        _world.Exif.GetOrRead(a, new FileInfo(Path.Combine(folder, SecretVault.MarkerName)), _ => { read = true; return null; });
        Assert.True(read);

        var items = await Open(folder);
        Assert.Equal(3, items.Count);
        var (id, key, meta) = items.Single(i => i.Meta.Name == "a.jpg");
        Assert.Equal(original, Decrypt(folder, id, key, "original"));
        Assert.Equal(new[] { "Анна" }, meta.Tags.People);
        Assert.Equal("Київ", meta.Tags.Place);
        Assert.Equal(new[] { "480", "160" }, meta.Thumbs);
        using var thumb = new MagickImage(Decrypt(folder, id, key, "480"));
        Assert.Equal(480u, thumb.Width);
        Assert.Equal("sub/b.png", items.Single(i => i.Meta.Name == "b.png").Meta.Path);
        Assert.Equal("file", items.Single(i => i.Meta.Name == "notes.txt").Meta.Type);
    }

    [Fact]
    public async Task A_file_that_cannot_be_deleted_stays_with_its_tags_and_is_reported()
    {
        if (!OperatingSystem.IsWindows()) return;
        var folder = Dir("busy");
        var held = Photo(folder, "held.jpg");
        Photo(folder, "free.jpg");
        _world.Tags.UpdateFileTags(held, new FileTags { People = { "Анна" } });
        _world.Tags.UpdateFileTags(Path.Combine(folder, "free.jpg"), new FileTags { People = { "Олег" } });

        using (new FileStream(held, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            var result = await _secrets.MakeSecretAsync(folder);
            Assert.Equal(1, result.Sealed);
            Assert.Equal(new[] { "held.jpg" }, result.Failed);
        }
        Assert.True(File.Exists(held));
        Assert.Single(Directory.GetFiles(folder, "*.mtx"));
        Assert.Equal(new[] { "held.jpg" }, _world.Tags.ReadTagsFile(folder).Files.Keys);
        Assert.False(File.Exists(Path.Combine(folder, "_tags.json.bak")));
        // Still readable on the disk, but not through the API.
        Assert.False(LibraryScope.Allows(held, new[] { _world.Library }));
        Assert.Empty(_world.Files.GetMediaFiles(folder));

        // The next look at the folder finishes the job.
        var items = await Open(folder);
        Assert.Equal(new[] { "Анна" }, items.Single(i => i.Meta.Name == "held.jpg").Meta.Tags.People);
        Assert.False(File.Exists(held));
        Assert.False(File.Exists(Path.Combine(folder, "_tags.json")));
    }

    [Fact]
    public async Task Nothing_is_touched_when_the_folder_cannot_be_made_secret()
    {
        var folder = Dir("plain");
        var photo = Photo(folder, "a.jpg");
        File.WriteAllText(Path.Combine(folder, "_tags.json"), "{ \"files\": {");
        await Assert.ThrowsAsync<TagsFileUnreadableException>(() => _secrets.MakeSecretAsync(folder));
        Assert.True(File.Exists(photo));
        Assert.False(SecretFolders.IsSecret(folder));

        await SecretDir(Path.Combine("outer", "inner"));
        Assert.Equal("nested", (await _secrets.MakeSecretAsync(Path.Combine(_world.Library, "outer"))).Code);
        Assert.Equal("missing", (await _secrets.MakeSecretAsync(Path.Combine(_world.Library, "nowhere"))).Code);
        // The settings, and the vault with them, are under this one.
        Assert.Equal("nested", (await _secrets.MakeSecretAsync(Path.GetDirectoryName(_vault.Folder)!)).Code);

        File.Delete(Path.Combine(_vault.Folder, "secret-vault.json"));
        Assert.Equal("no_vault", (await _secrets.MakeSecretAsync(Dir("other"))).Code);
    }

    [Fact]
    public async Task What_a_crash_left_half_written_is_cleared_away()
    {
        var folder = await SecretDir("crashed");
        var part = Path.Combine(folder, new string('a', 32) + ".mtx.part");
        File.WriteAllBytes(part, new byte[] { 1 });
        var mine = Path.Combine(folder, "film.part");
        File.WriteAllBytes(mine, new byte[] { 2 });

        var items = await Open(folder);
        Assert.False(File.Exists(part));
        Assert.Equal("film.part", Assert.Single(items).Meta.Name);
    }

    [Fact]
    public async Task A_photo_moved_into_a_secret_folder_is_encrypted_with_its_tags()
    {
        var folder = await SecretDir("hidden");
        var inbox = Dir("inbox");
        var photo = Photo(inbox, "a.jpg");
        _world.Tags.UpdateFileTags(photo, new FileTags { People = { "Анна" } });

        var outcome = _rename.MoveInto(photo, folder, merge: false);
        Assert.Null(outcome.Code);
        Assert.True(outcome.Sealed);

        Assert.False(File.Exists(photo));
        Assert.False(File.Exists(Path.Combine(folder, "a.jpg")));
        Assert.DoesNotContain("a.jpg", File.ReadAllText(Path.Combine(inbox, "_tags.json.bak")));
        var item = Assert.Single(await Open(folder));
        Assert.Equal("a.jpg", item.Meta.Name);
        Assert.Equal(new[] { "Анна" }, item.Meta.Tags.People);

        var trip = Path.GetDirectoryName(Photo(Dir("trip"), "b.jpg"))!;
        Assert.Null(_rename.MoveInto(trip, folder, merge: false).Code);
        Assert.Contains("trip/b.jpg", (await Open(folder)).Select(i => i.Meta.Path));
        Assert.False(Directory.Exists(Path.Combine(folder, "trip")));
    }

    [Fact]
    public async Task Secret_folders_are_not_merged_or_nested_but_can_be_renamed()
    {
        var one = await SecretDir("one");
        var two = await SecretDir("two");
        Photo(Dir("open"), "a.jpg");
        var open = Path.Combine(_world.Library, "open");

        Assert.Equal("invalid", _rename.Rename(open, "one", merge: true).Code);
        Assert.Equal("invalid", _rename.Rename(one, "open", merge: true).Code);
        Assert.Equal("invalid", _rename.MoveInto(one, two, merge: true).Code);
        // The same one level down, where the folders around them are ordinary.
        await SecretDir(Path.Combine("left", "same"));
        Dir(Path.Combine("right", "same"));
        Assert.Equal("exists", _rename.Rename(Path.Combine(_world.Library, "left"), "right", merge: true).Code);

        Assert.Null(_rename.Rename(one, "renamed", merge: false).Code);
        Assert.True(SecretFolders.IsSecret(Path.Combine(_world.Library, "renamed")));
    }

    [Fact]
    public async Task Sorting_by_date_neither_looks_into_a_secret_folder_nor_puts_anything_there()
    {
        await SecretDir(Path.Combine("2019", "10"));
        var photo = Photo(_world.Library, "IMG_20191006_142317.jpg");

        var outcome = _rename.SortByDate(_world.Library);

        Assert.Equal(0, outcome.Moved);
        Assert.Equal(1, outcome.Skipped);
        Assert.True(File.Exists(photo));
        Assert.Equal("invalid", _rename.SortByDate(Path.Combine(_world.Library, "2019", "10")).Code);
    }

    [Fact]
    public async Task The_library_lists_a_secret_folder_as_empty_and_the_tree_marks_it()
    {
        var folder = Dir("hidden");
        Photo(folder, Path.Combine("deep", "a.jpg"));
        await _secrets.MakeSecretAsync(folder);
        Photo(folder, "stray.jpg");

        Assert.Empty(_world.Files.Across(new[] { _world.Library }));
        Assert.Empty(_world.Files.GetMediaFiles(folder, recursive: true));
        var tree = _world.Files.GetFolderTree(_world.Library);
        Assert.False(tree.Secret);
        var node = Assert.Single(tree.Children);
        Assert.True(node.Secret);
        Assert.Empty(node.Children);
    }

    [Fact]
    public async Task A_blob_is_found_by_a_real_id_and_kind_only()
    {
        var folder = Dir("hidden");
        Photo(folder, "a.jpg");
        await _secrets.MakeSecretAsync(folder);
        var id = (await Open(folder)).Single().Id;

        Assert.NotNull(SecretFolders.BlobPath(folder, id, "original"));
        Assert.NotNull(SecretFolders.BlobPath(folder, id, "160"));
        Assert.Null(SecretFolders.BlobPath(folder, id, "full"));
        Assert.Null(SecretFolders.BlobPath(folder, id, "../" + id));
        Assert.Null(SecretFolders.BlobPath(folder, "../" + id, "original"));
        Assert.Null(SecretFolders.BlobPath(folder, id + "\n", "original"));
        Assert.Null(SecretFolders.BlobPath(_world.Library, id, "original"));

        Assert.True(LibraryScope.Allows(folder, new[] { _world.Library }));
        Assert.False(LibraryScope.Allows(Path.Combine(folder, id + ".mtx"), new[] { _world.Library }));
    }

    /// <summary>
    /// Writes the file the client's tests decrypt, to prove both sides agree on the format. Run it
    /// after changing the format: set MEDIATAGGER_WRITE_SECRET_FIXTURE=1 and run this test.
    /// </summary>
    [Fact]
    public void Writes_the_fixture_for_the_client_when_asked()
    {
        if (Environment.GetEnvironmentVariable("MEDIATAGGER_WRITE_SECRET_FIXTURE") != "1") return;
        var key = RandomNumberGenerator.GetBytes(SecretCrypto.FileKeySize);
        var plain = RandomNumberGenerator.GetBytes(200);
        using var stream = new MemoryStream();
        SecretCrypto.EncryptStream(new MemoryStream(plain), stream, key, "original", 64);
        var meta = new SecretFolders.Meta("фото.jpg", "літо/фото.jpg", "image", 200, new DateTime(2024, 7, 1, 10, 0, 0, DateTimeKind.Utc),
            new DateTime(2024, 6, 30, 9, 0, 0), new FileTags { People = { "Анна" }, Place = "Київ" }, new() { "480" });
        var json = JsonSerializer.SerializeToUtf8Bytes(meta, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        File.WriteAllText(FixturePath(), JsonSerializer.Serialize(new
        {
            privateKey = Convert.ToBase64String(_rsa.ExportPkcs8PrivateKey()),
            publicKey = Convert.ToBase64String(_rsa.ExportSubjectPublicKeyInfo()),
            keyId = _vault.Load()!.KeyId,
            challenge = _vault.Challenge(null)!.Data,
            meta = Convert.ToBase64String(SecretCrypto.SealMeta(_rsa, key, json)),
            original = Convert.ToBase64String(stream.ToArray()),
            plain = Convert.ToBase64String(plain)
        }, new JsonSerializerOptions { WriteIndented = true }) + "\n");
    }

    private static string FixturePath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "..", "mediaTagger.client", "src", "secret", "secretFixture.json");
}
