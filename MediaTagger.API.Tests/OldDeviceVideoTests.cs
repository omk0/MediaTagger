using System.Diagnostics;
using System.Globalization;
using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public sealed class OldDeviceVideoTests : IDisposable
{
    private readonly LibraryWorld _world = new();
    private readonly ThumbnailService _tools;
    private readonly OldDeviceVideo _video;

    public OldDeviceVideoTests()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["MediaTagger:SettingsPath"] = Path.Combine(_world.Library, "..", "settings.json")
        }).Build();
        _tools = new ThumbnailService(NullLogger<ThumbnailService>.Instance, _world.Locator, config,
            new SettingsService(config, NullLogger<SettingsService>.Instance));
        _video = new OldDeviceVideo(_tools, _world.Locator, NullLogger<OldDeviceVideo>.Instance);
    }

    public void Dispose()
    {
        _video.Dispose();
        _world.Dispose();
    }

    private static string Probe(string codec, int width, int height, string rate, string extra = "", string audio = "aac") => $$"""
        { "streams": [
            { "index": 0, "codec_name": "mjpeg", "codec_type": "video", "width": 9, "height": 9, "disposition": { "attached_pic": 1 } },
            { "index": 1, "codec_type": "audio", "disposition": { "attached_pic": 0 } },
            { "index": 2, "codec_name": "{{audio}}", "codec_type": "audio" },
            { "index": 3, "codec_name": "{{codec}}", "codec_type": "video", "pix_fmt": "yuv420p", "level": 40, "width": {{width}},
              "height": {{height}}, "avg_frame_rate": "{{rate}}", "duration": "13.2"{{extra}} } ],
          "format": { "duration": "14" } }
        """;

    [Fact]
    public void Only_what_an_old_device_decodes_is_left_as_it_is()
    {
        Assert.True(OldDeviceVideo.Parse(Probe("h264", 1080, 1920, "30000/1001"))!.PlaysAsIs);
        Assert.False(OldDeviceVideo.Parse(Probe("hevc", 1280, 720, "30/1"))!.PlaysAsIs);
        Assert.False(OldDeviceVideo.Parse(Probe("h264", 3840, 2160, "30/1"))!.PlaysAsIs);
        Assert.False(OldDeviceVideo.Parse(Probe("h264", 1280, 720, "240/1"))!.PlaysAsIs);
        Assert.False(OldDeviceVideo.Parse(Probe("h264", 1280, 720, "30/1", audio: "pcm_s16le"))!.PlaysAsIs);
        Assert.True(OldDeviceVideo.Parse(Probe("hevc", 9, 9, "30/1", ", \"color_transfer\": \"arib-std-b67\""))!.Hdr);

        // The cover and the sound without a name are not what is converted.
        var facts = OldDeviceVideo.Parse(Probe("hevc", 3840, 2160, "60/1"))!;
        Assert.Equal((3, 2, 13.2), (facts.VideoStream, facts.AudioStream, facts.Duration));
        Assert.Null(OldDeviceVideo.Parse("{\"streams\":[]}"));
        Assert.Null(OldDeviceVideo.Parse(""));
    }

    [Fact]
    public void The_playlist_promises_only_pieces_there_will_be()
    {
        Assert.Equal(new[] { 6, 6, 1.2 }, OldDeviceVideo.Pieces(13.2).Select(p => Math.Round(p, 3)));
        Assert.Equal(new double[] { 6, 6 }, OldDeviceVideo.Pieces(12.3));
        Assert.Equal(new[] { 0.2 }, OldDeviceVideo.Pieces(0.2));
        var list = OldDeviceVideo.Playlist(OldDeviceVideo.Parse(Probe("hevc", 9, 9, "30/1"))!, n => $"piece{n}");
        Assert.Contains("#EXTINF:1.200,\npiece2\n#EXT-X-ENDLIST", list);
    }

    private string Run(string tool, string arguments)
    {
        using var process = Process.Start(new ProcessStartInfo(Path.Combine(_tools.FfmpegDirectory!, tool), arguments)
            { RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true })!;
        var output = process.StandardOutput.ReadToEnd();
        process.WaitForExit();
        Assert.Equal(0, process.ExitCode);
        return output.Trim();
    }

    [Fact]
    public async Task A_jump_to_the_end_converts_from_there_and_keeps_the_time()
    {
        // A machine without FFmpeg has nothing to convert with.
        if (_tools.FfmpegDirectory == null) return;
        var clip = Path.Combine(_world.Library, "clip.mkv");
        Run("ffmpeg", "-v error -f lavfi -i testsrc2=s=720x1600:r=60:d=45 -f lavfi -i sine=d=45 -c:v libx264 -preset ultrafast "
            + $"-pix_fmt yuv444p -c:a flac \"{clip}\"");
        Assert.False((await _video.FactsAsync(clip))!.PlaysAsIs);

        double Starts(string piece) => double.Parse(Run("ffprobe",
            $"-v error -select_streams v -show_entries stream=start_time -of csv=p=0 \"{piece}\"").Split('\n')[0], CultureInfo.InvariantCulture);
        var last = await _video.PieceAsync(clip, 7, default);
        var first = await _video.PieceAsync(clip, 0, default);
        var second = await _video.PieceAsync(clip, 1, default);
        Assert.Equal(42, Starts(last!) - Starts(first!), 2);
        Assert.Equal(6, Starts(second!) - Starts(first!), 2);
        Assert.Null(await _video.PieceAsync(clip, 8, default));
        Assert.Equal("h264,Main,576,1280,yuv420p,31", Run("ffprobe",
            $"-v error -select_streams v -show_entries stream=codec_name,profile,width,height,pix_fmt,level -of csv=p=0 \"{first}\"").Split('\n')[0].Trim());
    }

    [Fact]
    public async Task What_is_not_a_video_is_said_to_be_none()
    {
        var fake = Path.Combine(_world.Library, "fake.mov");
        File.WriteAllText(fake, "not a video");
        Assert.Null(await _video.FactsAsync(fake));
        Assert.Null(await _video.PieceAsync(fake, 0, default));
    }
}
