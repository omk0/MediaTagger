using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace MediaTagger.API.Services;

/// <summary>
/// The format of files in a secret folder; <c>secret/secretCrypto.ts</c> in the client reads the same.
/// Every file has a random key of its own, wrapped with the vault's public key, so this side can
/// encrypt and never decrypt. The decrypting half is here to check a file before its original is
/// deleted, while its key is still in memory, and for tests.
/// </summary>
public static class SecretCrypto
{
    public const int FileKeySize = 32;
    public const int MinRsaBits = 3072;
    private const int ChunkSize = 1 << 20;
    private const int MaxChunkSize = 1 << 24;
    private const int NonceSize = 12;
    private const int TagSize = 16;
    private const int StreamHeaderSize = 8;

    private static readonly byte[] MetaMagic = "MTM1"u8.ToArray();
    private static readonly byte[] StreamMagic = "MTX1"u8.ToArray();

    /// <summary>Reads a base64 SPKI key; null when it is not an RSA key of at least <see cref="MinRsaBits"/>.</summary>
    public static RSA? ImportPublicKey(string? base64)
    {
        var rsa = RSA.Create();
        try
        {
            var spki = Convert.FromBase64String(base64 ?? "");
            rsa.ImportSubjectPublicKeyInfo(spki, out var read);
            if (read == spki.Length && rsa.KeySize >= MinRsaBits) return rsa;
        }
        catch (Exception ex) when (ex is FormatException or CryptographicException) { /* not a key */ }
        rsa.Dispose();
        return null;
    }

    /// <summary>Names a key by what it is, so a folder can be matched to the vault that opens it.</summary>
    public static string KeyId(string publicKeyBase64) =>
        Convert.ToHexStringLower(SHA256.HashData(Convert.FromBase64String(publicKeyBase64)))[..32];

    /// <summary>"MTM1", the length of the wrapped key, the wrapped key, and the encrypted description.</summary>
    public static byte[] SealMeta(RSA publicKey, byte[] fileKey, byte[] json)
    {
        var wrapped = publicKey.Encrypt(fileKey, RSAEncryptionPadding.OaepSHA256);
        var result = new byte[MetaMagic.Length + 2 + wrapped.Length + json.Length + TagSize];
        MetaMagic.CopyTo(result, 0);
        BinaryPrimitives.WriteUInt16BigEndian(result.AsSpan(MetaMagic.Length), (ushort)wrapped.Length);
        wrapped.CopyTo(result, MetaMagic.Length + 2);
        var body = result.AsSpan(MetaMagic.Length + 2 + wrapped.Length);

        using var aes = new AesGcm(SubKey(fileKey, "meta"), TagSize);
        // The key encrypts this one message only, so a fixed nonce never repeats under it.
        aes.Encrypt(new byte[NonceSize], json, body[..json.Length], body[json.Length..]);
        return result;
    }

    public static (byte[] FileKey, byte[] Json) OpenMeta(RSA privateKey, byte[] sealedMeta)
    {
        var data = sealedMeta.AsSpan();
        if (data.Length < MetaMagic.Length + 2 || !data[..MetaMagic.Length].SequenceEqual(MetaMagic))
            throw new InvalidDataException("Not a secret description");
        var keyLength = BinaryPrimitives.ReadUInt16BigEndian(data[MetaMagic.Length..]);
        var body = data[(MetaMagic.Length + 2)..];
        if (body.Length < keyLength + TagSize) throw new InvalidDataException("The secret description is cut short");

        var fileKey = privateKey.Decrypt(body[..keyLength], RSAEncryptionPadding.OaepSHA256);
        body = body[keyLength..];
        var json = new byte[body.Length - TagSize];
        using var aes = new AesGcm(SubKey(fileKey, "meta"), TagSize);
        aes.Decrypt(new byte[NonceSize], body[..json.Length], body[json.Length..], json);
        return (fileKey, json);
    }

    /// <summary>
    /// "MTX1", the chunk size, then chunks. Each is numbered by its nonce and says whether it is the
    /// last, so chunks that are reordered, or missing from the end, do not decrypt.
    /// </summary>
    public static void EncryptStream(Stream source, Stream target, byte[] fileKey, string kind, int chunkSize = ChunkSize)
    {
        var header = new byte[StreamHeaderSize];
        StreamMagic.CopyTo(header, 0);
        BinaryPrimitives.WriteUInt32BigEndian(header.AsSpan(StreamMagic.Length), (uint)chunkSize);
        target.Write(header);

        using var aes = new AesGcm(SubKey(fileKey, kind), TagSize);
        var output = new byte[chunkSize + TagSize];
        ForEachChunk(source, chunkSize, (nonce, chunk, last) =>
        {
            aes.Encrypt(nonce, chunk.Span, output.AsSpan(0, chunk.Length), output.AsSpan(chunk.Length, TagSize), last);
            target.Write(output, 0, chunk.Length + TagSize);
        });
    }

    public static void DecryptStream(Stream source, Stream target, byte[] fileKey, string kind)
    {
        var header = new byte[StreamHeaderSize];
        if (source.ReadAtLeast(header, header.Length, throwOnEndOfStream: false) < header.Length
            || !header.AsSpan(0, StreamMagic.Length).SequenceEqual(StreamMagic))
            throw new InvalidDataException("Not a secret file");
        var chunkSize = BinaryPrimitives.ReadUInt32BigEndian(header.AsSpan(StreamMagic.Length));
        if (chunkSize is 0 or > MaxChunkSize) throw new InvalidDataException("The secret file has a wrong chunk size");

        using var aes = new AesGcm(SubKey(fileKey, kind), TagSize);
        var output = new byte[chunkSize];
        ForEachChunk(source, (int)chunkSize + TagSize, (nonce, chunk, last) =>
        {
            var length = chunk.Length - TagSize;
            if (length < 0) throw new InvalidDataException("The secret file is cut short");
            aes.Decrypt(nonce, chunk.Span[..length], chunk.Span[length..], output.AsSpan(0, length), last);
            target.Write(output, 0, length);
        });
    }

    /// <summary>Reads one chunk ahead, to know which is the last. An empty source has one empty chunk.</summary>
    private static void ForEachChunk(Stream source, int size, Action<byte[], ReadOnlyMemory<byte>, byte[]> action)
    {
        var (current, next) = (new byte[size], new byte[size]);
        var nonce = new byte[NonceSize];
        var length = source.ReadAtLeast(current, size, throwOnEndOfStream: false);
        for (uint index = 0; ; index = checked(index + 1))
        {
            var ahead = length == size ? source.ReadAtLeast(next, size, throwOnEndOfStream: false) : 0;
            BinaryPrimitives.WriteUInt32BigEndian(nonce.AsSpan(NonceSize - 4), index);
            action(nonce, current.AsMemory(0, length), new[] { (byte)(ahead == 0 ? 1 : 0) });
            if (ahead == 0) return;
            (current, next, length) = (next, current, ahead);
        }
    }

    private static byte[] SubKey(byte[] fileKey, string kind) =>
        HKDF.DeriveKey(HashAlgorithmName.SHA256, fileKey, FileKeySize, info: Encoding.UTF8.GetBytes("mediatagger/" + kind));
}
