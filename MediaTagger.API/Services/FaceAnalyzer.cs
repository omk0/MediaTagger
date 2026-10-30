using FaceAiSharp;
using ImageMagick;
using MediaTagger.API.Models;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using SixLabors.ImageSharp.Processing;
using SixLabors.ImageSharp.Processing.Processors.Normalization;

namespace MediaTagger.API.Services;

/// <summary>
/// Finds faces in a picture and turns each into an embedding — a vector that lands
/// close to other photos of the same person. Detection is SCRFD, embeddings are
/// ArcFace, both run locally through ONNX Runtime; nothing leaves the machine.
/// </summary>
public class FaceAnalyzer : IDisposable
{
    /// <summary>
    /// Longest edge the picture is decoded at. Big enough that a face across the room
    /// still has some pixels, small enough that decoding stays the cheap part.
    /// </summary>
    private const int AnalysisSize = 1280;
    /// <summary>
    /// The deep scan decodes bigger: <see cref="MinFaceSide"/> counts real pixels, so a face
    /// in the back of a group shot gets through once there are more of them.
    /// </summary>
    private const int DeepAnalysisSize = 2560;
    /// <summary>Faces smaller than this (px, at analysis size) give embeddings too noisy to trust.</summary>
    private const float MinFaceSide = 36;
    private const float MinConfidence = 0.6f;
    private const int MinFrames = 3;
    /// <summary>Two boxes overlapping this much (intersection over union) are one face seen twice.</summary>
    private const float SameFaceOverlap = 0.4f;

    /// <summary>
    /// Method of the deep scan, above every video mode: whatever the settings, a file
    /// looked at this way is not redone by an ordinary scan.
    /// </summary>
    public const int DeepMethod = 4;

    private static readonly RotateMode[] Turns = { RotateMode.Rotate90, RotateMode.Rotate180, RotateMode.Rotate270 };

    /// <summary>Contrast evened out tile by tile, so a face in shadow stands out as much as the sky beside it.</summary>
    private static readonly HistogramEqualizationOptions EvenLight = new()
    {
        Method = HistogramEqualizationMethod.AdaptiveTileInterpolation,
        ClipHistogram = true,
        NumberOfTiles = 8
    };

    /// <summary>
    /// How a file was analysed; a higher number saw more of it. A video stored with a
    /// lower method than the chosen mode is analysed again. Cover-frame analysis is 1,
    /// the same as every video stored before modes existed.
    /// </summary>
    public static int MethodFor(bool isVideo, VideoFaceMode mode) => !isVideo ? 1 : mode switch
    {
        VideoFaceMode.Detailed => 3,
        VideoFaceMode.Frames => 2,
        _ => 1
    };

    /// <summary>
    /// Seconds between frames, so someone who shows up halfway is seen too, and a cap on
    /// frames per video; on long videos the frames simply spread further apart.
    /// </summary>
    private static (double Spacing, int MaxFrames) Sampling(VideoFaceMode mode) =>
        mode == VideoFaceMode.Detailed ? (1, 48) : (2, 16);

    /// <summary>
    /// How the work is spread for a given number of CPU threads. Decoding a photo takes
    /// longer than finding its faces, so the threads go to files decoded side by side,
    /// with a copy of the models per four of them to keep up. More threads inside one
    /// model stop paying off after a few, and past the core count they make it slower.
    /// Embeddings stay on the CPU even with the graphics card on, so it needs the same
    /// copies.
    /// </summary>
    public sealed record Plan(int Threads, int Workers, int Copies, int ModelThreads, bool Gpu);

    public static Plan PlanFor(int threads, bool gpu, int processors)
    {
        var n = threads > 0 ? Math.Clamp(threads, 1, processors) : AutoThreads(processors);
        return new Plan(n, Workers: n, Copies: Math.Max(1, n / 4), ModelThreads: Math.Min(n, 2), gpu);
    }

    /// <summary>Leaves most of the machine to whoever is using it while the scan runs.</summary>
    public static int AutoThreads(int processors) => Math.Clamp(processors / 4, 2, 4);

    private readonly ThumbnailService _thumbnails;
    private readonly SettingsService _settings;
    private readonly ILogger<FaceAnalyzer> _logger;

    private readonly object _poolGate = new();
    private FaceModelPool? _pool;
    private (int Copies, int Threads, bool Gpu) _poolKey;

    public FaceAnalyzer(ThumbnailService thumbnails, SettingsService settings, ILogger<FaceAnalyzer> logger)
    {
        _thumbnails = thumbnails;
        _settings = settings;
        _logger = logger;
    }

    public Plan CurrentPlan()
    {
        var settings = _settings.Get();
        return PlanFor(settings.FaceThreads, settings.FaceGpu, Environment.ProcessorCount);
    }

    public bool Available => Pool().Available;

    /// <summary>Whether detection ended up on the graphics card, and why not when it was meant to.</summary>
    public (bool UsingGpu, string? GpuError) Device()
    {
        var pool = Pool();
        return (pool.UsingGpu, pool.GpuError);
    }

    /// <summary>
    /// The models as the settings currently ask for them. A change of settings builds a
    /// new pool on first use; copies of the old one are freed as their pictures finish.
    /// </summary>
    private FaceModelPool Pool()
    {
        var plan = CurrentPlan();
        var key = (plan.Copies, plan.ModelThreads, plan.Gpu);
        lock (_poolGate)
        {
            if (_pool != null && _poolKey == key) return _pool;
            _pool?.Retire();
            _pool = new FaceModelPool(plan.Copies, plan.ModelThreads, plan.Gpu, _logger);
            _poolKey = key;
            return _pool;
        }
    }

    private async Task<FaceModelPool.Lease> RentAsync(CancellationToken cancel)
    {
        // A pool retired between asking for it and borrowing from it hands out nothing.
        while (true)
        {
            var lease = await Pool().RentAsync(cancel);
            if (lease != null) return lease;
        }
    }

    public sealed record Result(int Width, int Height, List<DetectedFace> Faces);

    /// <summary>
    /// Faces in the file, or an empty result when it cannot be read at all. A
    /// <paramref name="deep"/> look takes several times longer; see <see cref="DetectDeepAsync"/>.
    /// </summary>
    public async Task<Result> AnalyzeAsync(string filePath, bool isVideo, VideoFaceMode mode, bool deep,
        CancellationToken cancel)
    {
        if (!Available) throw new InvalidOperationException("Face models are not available");
        if (isVideo && (deep || mode is VideoFaceMode.Frames or VideoFaceMode.Detailed))
        {
            var video = await AnalyzeVideoAsync(filePath, deep ? VideoFaceMode.Detailed : mode, deep, cancel);
            if (video != null) return video;
        }

        using var image = await LoadAsync(filePath, isVideo, deep ? DeepAnalysisSize : AnalysisSize, cancel);
        if (image == null) return new Result(0, 0, new());
        var faces = deep
            ? await DetectDeepAsync(image, null, turns: !isVideo, cancel)
            : await DetectAsync(image, null, cancel);
        return new Result(image.Width, image.Height, faces);
    }

    /// <summary>
    /// Frames spread evenly over the whole clip, with the faces in them folded into one
    /// per person. Null when no frame could be grabbed, so the caller can fall back to
    /// the cover frame the grid shows.
    /// </summary>
    private async Task<Result?> AnalyzeVideoAsync(string filePath, VideoFaceMode mode, bool deep, CancellationToken cancel)
    {
        var duration = await _thumbnails.GetVideoDurationAsync(filePath);
        if (duration <= 0) return null;

        var frames = new List<IReadOnlyList<DetectedFace>>();
        int width = 0, height = 0;
        foreach (var seconds in SampleTimes(duration, mode))
        {
            cancel.ThrowIfCancellationRequested();
            var jpeg = await _thumbnails.GrabVideoFrameAsync(filePath, seconds, deep ? DeepAnalysisSize : AnalysisSize, cancel);
            if (jpeg == null) continue;

            Image<Rgb24> image;
            try { image = await Task.Run(() => Decode(jpeg), cancel); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogDebug("Could not read frame {Seconds}s of {Path}: {Msg}", seconds, filePath, ex.Message);
                continue;
            }
            using (image)
            {
                (width, height) = (image.Width, image.Height);
                // Phones store which way up a clip goes and FFmpeg applies it; turning
                // every frame three more ways would cost a lot for little.
                frames.Add(deep
                    ? await DetectDeepAsync(image, seconds, turns: false, cancel)
                    : await DetectAsync(image, seconds, cancel));
            }
        }

        return frames.Count == 0 ? null : new Result(width, height, VideoFaceTracks.Merge(frames));
    }

    /// <summary>Seconds into a clip of <paramref name="duration"/> to look at, evenly spaced, clear of the very end.</summary>
    public static double[] SampleTimes(double duration, VideoFaceMode mode)
    {
        if (duration <= 0) return new[] { 0.0 };
        var (spacing, maxFrames) = Sampling(mode);
        var count = Math.Clamp((int)Math.Ceiling(duration / spacing), MinFrames, maxFrames);
        // Some containers cannot seek right up to the duration they report.
        var last = Math.Max(0, duration - 0.5);
        return Enumerable.Range(0, count)
            .Select(i => Math.Round(Math.Min(last, (i + 0.5) * duration / count), 3))
            .Distinct()
            .ToArray();
    }

    private async Task<List<DetectedFace>> DetectAsync(Image<Rgb24> image, double? seconds, CancellationToken cancel)
    {
        using var lease = await RentAsync(cancel);
        var models = lease.Models;

        var faces = new List<DetectedFace>();
        foreach (var face in models.Detector.DetectFaces(image).Where(IsWorthDescribing))
        {
            cancel.ThrowIfCancellationRequested();
            faces.Add(Describe(models, image, face, seconds));
        }
        return faces;
    }

    /// <summary>
    /// Several looks at one picture, for files where the usual one found nobody: at a
    /// bigger size, for faces too small to survive the shrink to 640 px; with its
    /// brightness evened out, for dark rooms and faces against the light; and turned on
    /// its side and upside down, for photos stored sideways and people lying down. A
    /// face seen by several looks is kept once, from the surest of them.
    /// </summary>
    private async Task<List<DetectedFace>> DetectDeepAsync(Image<Rgb24> image, double? seconds, bool turns,
        CancellationToken cancel)
    {
        using var lease = await RentAsync(cancel);
        var models = lease.Models;
        using var even = image.Clone(x => x.HistogramEqualization(EvenLight));

        // Each face with the picture it was seen on, which is the one it is described from.
        var seen = new List<(FaceDetectorResult Face, Image<Rgb24> Picture)>();
        void Look(IFaceDetectorWithLandmarks detector, Image<Rgb24> picture)
        {
            cancel.ThrowIfCancellationRequested();
            seen.AddRange(detector.DetectFaces(picture).Select(face => (face, picture)));
        }

        Look(models.Detector, image);
        Look(models.DetailDetector, image);
        Look(models.Detector, even);
        if (turns)
            foreach (var turn in Turns)
            {
                cancel.ThrowIfCancellationRequested();
                using var turned = image.Clone(x => x.Rotate(turn));
                // Alignment goes by the landmarks, so the upright picture describes the face just as well.
                seen.AddRange(models.Detector.DetectFaces(turned)
                    .Select(face => (Unturn(face, turn, image.Width, image.Height), image)));
            }

        var kept = new List<(FaceDetectorResult Face, Image<Rgb24> Picture)>();
        foreach (var candidate in seen.Where(s => IsWorthDescribing(s.Face)).OrderByDescending(s => s.Face.Confidence))
            if (kept.All(k => Overlap(k.Face.Box, candidate.Face.Box) < SameFaceOverlap))
                kept.Add(candidate);

        var faces = new List<DetectedFace>();
        foreach (var (face, picture) in kept)
        {
            cancel.ThrowIfCancellationRequested();
            faces.Add(Describe(models, picture, face, seconds));
        }
        return faces;
    }

    private static bool IsWorthDescribing(FaceDetectorResult face) =>
        (face.Confidence ?? 0) >= MinConfidence && face.Landmarks != null
        && Math.Min(face.Box.Width, face.Box.Height) >= MinFaceSide;

    /// <summary>The face's embedding, and its box relative to the picture.</summary>
    private static DetectedFace Describe(FaceModelPool.Models models, Image<Rgb24> image, FaceDetectorResult face,
        double? seconds)
    {
        float[] embedding;
        using (var aligned = image.Clone())
        {
            models.Embedder.AlignFaceUsingLandmarks(aligned, face.Landmarks!);
            embedding = models.Embedder.GenerateEmbedding(aligned);
        }

        // Boxes may poke past the edge; clamp them so crops in the UI stay inside the picture.
        var x = Math.Clamp(face.Box.X / image.Width, 0, 1);
        var y = Math.Clamp(face.Box.Y / image.Height, 0, 1);
        var w = Math.Clamp(face.Box.Right / image.Width, 0, 1) - x;
        var h = Math.Clamp(face.Box.Bottom / image.Height, 0, 1) - y;
        return new DetectedFace(x, y, w, h, face.Confidence ?? 0, Normalize(embedding), seconds);
    }

    /// <summary>
    /// A point seen on the picture turned clockwise by <paramref name="turn"/>, put back
    /// where it is on the upright <paramref name="width"/> × <paramref name="height"/> one.
    /// </summary>
    public static PointF Unturn(PointF point, RotateMode turn, int width, int height) => turn switch
    {
        // A quarter turn puts (x, y) at (height - y, x).
        RotateMode.Rotate90 => new PointF(point.Y, height - point.X),
        RotateMode.Rotate180 => new PointF(width - point.X, height - point.Y),
        RotateMode.Rotate270 => new PointF(width - point.Y, point.X),
        _ => point
    };

    private static FaceDetectorResult Unturn(FaceDetectorResult face, RotateMode turn, int width, int height)
    {
        var a = Unturn(new PointF(face.Box.Left, face.Box.Top), turn, width, height);
        var b = Unturn(new PointF(face.Box.Right, face.Box.Bottom), turn, width, height);
        var box = RectangleF.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
        var landmarks = face.Landmarks?.Select(p => Unturn(p, turn, width, height)).ToList();
        return new FaceDetectorResult(box, landmarks, face.Confidence);
    }

    /// <summary>Intersection over union of two boxes.</summary>
    private static float Overlap(RectangleF a, RectangleF b)
    {
        var shared = RectangleF.Intersect(a, b);
        if (shared.Width <= 0 || shared.Height <= 0) return 0;
        var common = shared.Width * shared.Height;
        return common / (a.Width * a.Height + b.Width * b.Height - common);
    }

    /// <summary>
    /// Decodes in process when Magick can, which is most photos. Videos, and anything it
    /// refuses, go through the thumbnail service — the same converter the grid relies on.
    /// </summary>
    private async Task<Image<Rgb24>?> LoadAsync(string filePath, bool isVideo, int size, CancellationToken cancel)
    {
        if (!isVideo)
        {
            try { return await Task.Run(() => Decode(filePath, size, hintJpegSize: true), cancel); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogDebug("In-process decode of {Path} failed: {Msg}", filePath, ex.Message);
            }
        }

        // The usual size even for a deep look: the grid has made this one already, and a
        // bigger one would only be cached for nothing.
        var converted = await _thumbnails.GetThumbnailPath(filePath, AnalysisSize, cancel);
        if (converted == null) return null;

        try { return await Task.Run(() => Decode(converted, AnalysisSize, hintJpegSize: false), cancel); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogDebug("Could not read converted frame of {Path}: {Msg}", filePath, ex.Message);
            return null;
        }
    }

    private static Image<Rgb24> Decode(string path, int size, bool hintJpegSize)
    {
        var settings = new MagickReadSettings();
        // Lets the JPEG decoder skip detail that the resize below would discard.
        if (hintJpegSize) settings.SetDefine(MagickFormat.Jpeg, "size", $"{size}x{size}");

        using var magick = new MagickImage(path, settings);
        return ToAnalysisImage(magick, size);
    }

    /// <summary>A video frame, which FFmpeg already scaled to the size asked for.</summary>
    private static Image<Rgb24> Decode(byte[] jpeg)
    {
        using var magick = new MagickImage(jpeg);
        return ToAnalysisImage(magick, int.MaxValue);
    }

    private static Image<Rgb24> ToAnalysisImage(MagickImage magick, int size)
    {
        // Face boxes are stored against the upright picture, the same one thumbnails show.
        magick.AutoOrient();
        if (magick.Width > size || magick.Height > size)
            magick.Thumbnail((uint)size, (uint)size);
        if (magick.HasAlpha) magick.Alpha(AlphaAction.Remove);

        var pixels = magick.ToByteArray(MagickFormat.Rgb);
        return Image.LoadPixelData<Rgb24>(pixels, (int)magick.Width, (int)magick.Height);
    }

    /// <summary>Unit length, so a plain dot product is the cosine similarity.</summary>
    private static float[] Normalize(float[] vector)
    {
        var norm = MathF.Sqrt(System.Numerics.Tensors.TensorPrimitives.Dot<float>(vector, vector));
        if (norm > 0) System.Numerics.Tensors.TensorPrimitives.Divide(vector, norm, vector);
        return vector;
    }

    public void Dispose()
    {
        lock (_poolGate) _pool?.Retire();
        GC.SuppressFinalize(this);
    }
}
