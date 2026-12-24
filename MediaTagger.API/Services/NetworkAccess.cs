using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace MediaTagger.API.Services;

/// <summary>
/// Local use (localhost) stays open. Binding any other address means the API is on a
/// LAN, so it speaks HTTPS with its own certificate and requires one shared key.
/// </summary>
public static class NetworkAccess
{
    public static NetworkGate Prepare(string contentRoot, string? listenUrl, string? cacheRoot, string? accessKey, bool servesPage = false,
        int legacyPort = 0)
    {
        if (string.IsNullOrWhiteSpace(listenUrl))
            listenUrl = "http://localhost:5001";
        if (!Uri.TryCreate(listenUrl, UriKind.Absolute, out var uri) || uri.Port <= 0)
            throw new InvalidOperationException($"MediaTagger:ListenUrl is not an absolute URL with a port: {listenUrl}");

        if (legacyPort is < 0 or > 65535 || legacyPort == uri.Port)
            throw new InvalidOperationException($"MediaTagger:LegacyPort must be a free port of its own: {legacyPort}");

        if (IsLoopbackHost(uri.Host))
            return new NetworkGate(listenUrl, null, null,
                legacyPort > 0 ? $"{Uri.UriSchemeHttp}://{FormatHost(uri)}:{legacyPort}" : null);

        var root = CacheLocator.ResolveRoot(contentRoot, cacheRoot);
        var key = LoadOrCreateKey(root, accessKey);
        var cert = EnsureCertificate(root);
        var listen = $"{Uri.UriSchemeHttps}://{FormatHost(uri)}:{uri.Port}";
        var hosts = IsWildcardHost(uri.Host) ? LanAddresses().ToList() : new List<string> { FormatHost(uri) };
        if (hosts.Count == 0) hosts.Add("<this-machine-ip>");
        Console.WriteLine($"MediaTagger is listening on the network: {string.Join(", ", hosts.Select(h => $"{Uri.UriSchemeHttps}://{h}:{uri.Port}"))}");
        if (servesPage)
            Console.WriteLine("  On a phone or tablet, open it in the browser and accept the certificate warning.");
        if (legacyPort > 0)
            Console.WriteLine($"  In an old browser (Safari on iOS 6), open {string.Join(", ", hosts.Select(h => $"{Uri.UriSchemeHttps}://{h}:{legacyPort}"))}");
        Console.WriteLine("  On another PC, set MEDIATAGGER_API_URL to it.");
        Console.WriteLine($"  Access key: {key}");
        Console.WriteLine($"  A copy of the key is in {Path.Combine(root, "access-key.txt")}");
        if (legacyPort == 0) return new NetworkGate(listen, key, cert);
        return new NetworkGate(listen, key, cert,
            $"{Uri.UriSchemeHttps}://{FormatHost(uri)}:{legacyPort}", EnsureLegacyCertificate(root, hosts));
    }

    /// <summary>Host names that mean this machine, in the form the AllowedHosts setting takes.</summary>
    public const string LoopbackHosts = "localhost;127.0.0.1;[::1]";

    /// <summary>
    /// Origins allowed to call the API from a browser context: the dev server, and the
    /// packaged window's own scheme. A configured list (comma or semicolon separated) replaces them.
    /// </summary>
    public static string[] ClientOrigins(string? configured)
    {
        var listed = (configured ?? "")
            .Split(new[] { ',', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(o => o.TrimEnd('/'))
            .Where(o => o.Length > 0)
            .ToArray();
        return listed.Length > 0
            ? listed
            : new[] { "http://localhost:3000", "http://127.0.0.1:3000", "app://mediatagger" };
    }

    public static bool IsLoopbackHost(string host)
    {
        host = host.Trim().Trim('[', ']');
        return host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            || host == "127.0.0.1"
            || host.Equals("::1", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsWildcardHost(string host)
    {
        host = host.Trim().Trim('[', ']');
        return host == "0.0.0.0" || host == "::" || host == "*" || host == "+";
    }

    /// <summary>This machine's IPv4 addresses that other devices on the LAN can reach.</summary>
    public static IEnumerable<string> LanAddresses()
    {
        // An adapter without a gateway is a virtual switch (Hyper-V, VirtualBox), not the LAN.
        return NetworkInterface.GetAllNetworkInterfaces()
            .Where(ni => ni.OperationalStatus == OperationalStatus.Up
                && ni.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .Select(ni => ni.GetIPProperties())
            .Where(ip => ip.GatewayAddresses.Any(g => !g.Address.Equals(IPAddress.Any)))
            .SelectMany(ip => ip.UnicastAddresses)
            .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork)
            .Select(a => a.Address.ToString())
            .Distinct();
    }

    /// <summary>Configured key wins. Otherwise the file, or a new one written into the cache folder.</summary>
    public static string LoadOrCreateKey(string directory, string? configured)
    {
        if (!string.IsNullOrWhiteSpace(configured))
            return configured.Trim();

        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "access-key.txt");
        if (File.Exists(path))
        {
            var existing = File.ReadAllText(path).Trim();
            if (existing.Length > 0) return existing;
        }

        var key = CreateKey();
        File.WriteAllText(path, key + Environment.NewLine);
        TryRestrict(path);
        return key;
    }

    public static string CreateKey()
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        Span<char> chars = stackalloc char[19];
        Span<byte> bytes = stackalloc byte[16];
        RandomNumberGenerator.Fill(bytes);
        var n = 0;
        for (var i = 0; i < bytes.Length; i++)
        {
            if (i > 0 && i % 4 == 0) chars[n++] = '-';
            chars[n++] = alphabet[bytes[i] % alphabet.Length];
        }
        return new string(chars);
    }

    public static bool KeysMatch(string expected, string? presented)
    {
        if (string.IsNullOrEmpty(presented)) return false;
        var a = System.Text.Encoding.UTF8.GetBytes(NormalizeKey(expected));
        var b = System.Text.Encoding.UTF8.GetBytes(NormalizeKey(presented));
        return a.Length > 0 && a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    public static X509Certificate2 EnsureCertificate(string directory)
    {
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "api-cert.pfx");
        if (!File.Exists(path)) SaveCertificate(path, Array.Empty<string>());
        return LoadCertificate(path);
    }

    /// <summary>
    /// The certificate of the old-browser port. iOS plays video only from an address it
    /// trusts, so this one names the machine's addresses and is made again when they change.
    /// The main certificate stays as it is: the desktop window remembers it.
    /// </summary>
    public static X509Certificate2 EnsureLegacyCertificate(string directory, IReadOnlyCollection<string> hosts)
    {
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "legacy-cert.pfx");
        var names = hosts.Where(h => Uri.CheckHostName(h) is UriHostNameType.Dns or UriHostNameType.IPv4).ToList();
        if (File.Exists(path))
        {
            var kept = LoadCertificate(path);
            var covered = kept.Extensions.OfType<X509SubjectAlternativeNameExtension>()
                .SelectMany(e => e.EnumerateDnsNames()).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (kept.NotAfter > DateTime.Now.AddDays(30) && names.All(covered.Contains)) return kept;
            kept.Dispose();
        }
        SaveCertificate(path, names);
        return LoadCertificate(path);
    }

    private static void SaveCertificate(string path, IReadOnlyList<string> hosts)
    {
        File.WriteAllBytes(path, CreateCertificate(hosts));
        TryRestrict(path);
    }

    private static X509Certificate2 LoadCertificate(string path)
    {
        // Bytes, not a path, so the file is not locked. Windows TLS (Schannel) cannot use
        // an in-memory key; Linux and macOS can, and a NAS has no certificate store.
        var flags = OperatingSystem.IsWindows()
            ? X509KeyStorageFlags.Exportable
            : X509KeyStorageFlags.EphemeralKeySet;
        return X509CertificateLoader.LoadPkcs12(File.ReadAllBytes(path), "", flags);
    }

    public static void UseKeyCheck(WebApplication app, string? key)
    {
        if (key is null) return;
        app.Use(async (ctx, next) =>
        {
            if (HttpMethods.IsOptions(ctx.Request.Method)
                || ctx.Request.Path.Equals("/health", StringComparison.OrdinalIgnoreCase))
            {
                await next();
                return;
            }

            // shortcut: img and video tags cannot send a header, so the key is also
            // accepted on the query string. It can land in a proxy access log.
            var presented = ctx.Request.Headers["X-MediaTagger-Key"].ToString();
            if (presented.Length == 0)
                presented = ctx.Request.Query["access_key"].ToString();
            if (!KeysMatch(key, presented))
            {
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                ctx.Response.ContentType = "application/json";
                await ctx.Response.WriteAsync("{\"error\":\"access_key_required\"}");
                return;
            }
            await next();
        });
    }

    internal static string NormalizeKey(string key)
    {
        var chars = key.Trim().ToUpperInvariant().Where(c => c != '-' && !char.IsWhiteSpace(c)).ToArray();
        return new string(chars);
    }

    private static string FormatHost(Uri uri)
    {
        var host = uri.Host;
        if (host.Contains(':') && !host.StartsWith('[')) return $"[{host}]";
        return host;
    }

    private static byte[] CreateCertificate(IReadOnlyList<string> hosts)
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest($"CN={(hosts.Count > 0 ? hosts[0] : "MediaTagger")}", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var san = new SubjectAlternativeNameBuilder();
        san.AddDnsName("MediaTagger");
        san.AddDnsName("localhost");
        foreach (var host in hosts)
        {
            // Old systems look for an address among the names.
            san.AddDnsName(host);
            if (IPAddress.TryParse(host, out var address)) san.AddIpAddress(address);
        }
        request.CertificateExtensions.Add(san.Build());
        request.CertificateExtensions.Add(new X509KeyUsageExtension(
            X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, false));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
            new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
        using var issued = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddYears(5));
        return issued.Export(X509ContentType.Pfx);
    }

    private static void TryRestrict(string path)
    {
        try
        {
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
        catch { /* a world-readable key file is still better than an open API */ }
    }
}

/// <summary>Where the API listens. The legacy part is the viewer for old browsers, when it is on.</summary>
public sealed record NetworkGate(string ListenUrl, string? Key, X509Certificate2? Certificate,
    string? LegacyUrl = null, X509Certificate2? LegacyCertificate = null);
