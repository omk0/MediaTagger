using System.Collections.Concurrent;
using FaceAiSharp;
using Microsoft.ML.OnnxRuntime;
using SessionOptions = Microsoft.ML.OnnxRuntime.SessionOptions;

namespace MediaTagger.API.Services;

/// <summary>
/// Copies of the face models, lent out one picture at a time. A copy runs one picture
/// at a time, so more copies let more files be analysed side by side. Copies are made
/// as they are first needed; settings that change how they are made retire the pool,
/// and each copy is freed once whoever borrowed it is done.
/// </summary>
public sealed class FaceModelPool
{
    public sealed class Models : IDisposable
    {
        public required IFaceDetectorWithLandmarks Detector { get; init; }
        public required IFaceEmbeddingsGenerator Embedder { get; init; }
        public required Func<IFaceDetectorWithLandmarks> CreateDetailDetector { get; init; }

        private IFaceDetectorWithLandmarks? _detail;

        /// <summary>
        /// The same detector, fed a bigger picture: <see cref="Detector"/> shrinks every
        /// picture to 640 px first, which loses faces a few dozen pixels across. Only the
        /// deep scan needs it, so it is made on first use. A copy is used by one picture
        /// at a time, so this needs no lock.
        /// </summary>
        public IFaceDetectorWithLandmarks DetailDetector => _detail ??= CreateDetailDetector();

        public void Dispose()
        {
            (Detector as IDisposable)?.Dispose();
            (Embedder as IDisposable)?.Dispose();
            if (!ReferenceEquals(_detail, Detector)) (_detail as IDisposable)?.Dispose();
        }
    }

    /// <summary>
    /// Longest edge <see cref="Models.DetailDetector"/> looks at. Past this it found no
    /// more faces on sample photos, and took as long as at 2560.
    /// </summary>
    public const int DetailInputSize = 1920;

    /// <summary>A borrowed copy; disposing it gives it back.</summary>
    public sealed class Lease : IDisposable
    {
        private readonly FaceModelPool _pool;
        private Models? _models;

        internal Lease(FaceModelPool pool, Models models) { _pool = pool; _models = models; }

        public Models Models => _models ?? throw new ObjectDisposedException(nameof(Lease));

        public void Dispose()
        {
            var models = Interlocked.Exchange(ref _models, null);
            if (models != null) _pool.Return(models);
        }
    }

    private readonly ConcurrentBag<Models> _idle = new();
    private readonly SemaphoreSlim _free;
    private readonly object _gate = new();
    private readonly int _modelThreads;
    private readonly ILogger _logger;
    private int _created;
    private int _size;
    private bool _retired;

    public bool Available { get; }
    /// <summary>True when detection runs on the graphics card; false when asked for it but it failed, too.</summary>
    public bool UsingGpu { get; }
    /// <summary>Why the graphics card could not be used, when it was asked for.</summary>
    public string? GpuError { get; }

    public FaceModelPool(int copies, int modelThreads, bool gpu, ILogger logger)
    {
        _modelThreads = modelThreads;
        _logger = logger;

        // The first copy is made straight away: it tells whether the models load at
        // all, and whether the graphics card takes them.
        Models? first = null;
        if (gpu)
        {
            try
            {
                first = Create(gpu: true);
                UsingGpu = true;
            }
            catch (Exception ex)
            {
                GpuError = ex.Message;
                _logger.LogWarning("Face models could not use the graphics card, falling back to the CPU: {Msg}", ex.Message);
            }
        }
        if (first == null)
        {
            try { first = Create(gpu: false); }
            catch (Exception ex)
            {
                _logger.LogWarning("Face recognition is unavailable, models failed to load: {Msg}", ex.Message);
            }
        }

        _size = first == null ? 0 : Math.Max(1, copies);
        _free = new SemaphoreSlim(_size);
        if (first == null) return;

        _idle.Add(first);
        _created = 1;
        Available = true;
        _logger.LogInformation("Face recognition models loaded, detection on the {Device}, up to {Copies} copies with {Threads} threads each",
            UsingGpu ? "graphics card" : "CPU", _size, modelThreads);
    }

    /// <summary>A copy to use for one picture, or null when this pool was retired meanwhile.</summary>
    public async Task<Lease?> RentAsync(CancellationToken cancel)
    {
        if (!Available) throw new InvalidOperationException("Face models are not available");

        while (true)
        {
            await _free.WaitAsync(cancel);
            bool create;
            lock (_gate)
            {
                if (_retired)
                {
                    _free.Release();
                    return null;
                }
                if (_idle.TryTake(out var idle)) return new Lease(this, idle);
                // Every copy made so far is out, and there is room for one more.
                create = _created < _size;
                if (create) _created++;
            }

            if (create)
            {
                try { return new Lease(this, Create(UsingGpu)); }
                catch (Exception ex)
                {
                    // Out of memory, most likely. Keep the copies there are; this
                    // permit stays taken, so the pool simply stays that size.
                    _logger.LogWarning("Could not load another copy of the face models, staying at {Count}: {Msg}", _created - 1, ex.Message);
                    lock (_gate) { _created--; _size = _created; }
                }
            }
            else
            {
                // A copy is on its way back; the permit we hold belongs to it.
                _free.Release();
                await Task.Yield();
            }
        }
    }

    /// <summary>No more lending; idle copies are freed now, the rest as they come back.</summary>
    public void Retire()
    {
        lock (_gate)
        {
            _retired = true;
            while (_idle.TryTake(out var models)) models.Dispose();
        }
    }

    private void Return(Models models)
    {
        lock (_gate)
        {
            if (_retired) models.Dispose();
            else _idle.Add(models);
        }
        _free.Release();
    }

    /// <summary>
    /// Only detection goes to the graphics card. The embedding model is quantised to
    /// int8, and DirectML rounds those operations differently: the same face comes out
    /// as much as 0.16 apart from its CPU embedding. Embeddings must stay comparable
    /// with every face already stored, so they are always made on the CPU. Detection
    /// gives the same result either way.
    /// </summary>
    private Models Create(bool gpu)
    {
        using var cpu = CpuOptions();
        using var detection = gpu ? CardOptions() : CpuOptions();

        var detector = FaceAiSharpBundleFactory.CreateFaceDetectorWithLandmarks(detection);
        try
        {
            return new Models
            {
                Detector = detector,
                Embedder = FaceAiSharpBundleFactory.CreateFaceEmbeddingsGenerator(cpu),
                CreateDetailDetector = () => CreateDetailDetector(detector, gpu)
            };
        }
        catch
        {
            (detector as IDisposable)?.Dispose();
            throw;
        }
    }

    private IFaceDetectorWithLandmarks CreateDetailDetector(IFaceDetectorWithLandmarks detector, bool gpu)
    {
        // The bundle only makes the 640 px kind; the model takes any size, so the
        // same file is opened again with a bigger limit.
        if (detector is not ScrfdDetector scrfd) return detector;
        using var options = gpu ? CardOptions() : CpuOptions();
        return new ScrfdDetector(scrfd.Options with { MaximumInputSize = new SixLabors.ImageSharp.Size(DetailInputSize) },
            options);
    }

    private SessionOptions CpuOptions() => new() { IntraOpNumThreads = _modelThreads, InterOpNumThreads = 1 };

    private static SessionOptions CardOptions()
    {
        var card = new SessionOptions
        {
            // DirectML runs the graph itself; ONNX Runtime's memory planning and
            // parallel execution get in its way.
            EnableMemoryPattern = false,
            ExecutionMode = ExecutionMode.ORT_SEQUENTIAL
        };
        card.AppendExecutionProvider_DML(0);
        return card;
    }
}
