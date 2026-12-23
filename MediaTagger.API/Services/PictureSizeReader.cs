using System.Collections.Concurrent;
using MediaTagger.API.Models;

namespace MediaTagger.API.Services;

/// <summary>
/// Finds the size of pictures that were cached before sizes were kept. New files get theirs
/// with the rest of their metadata; going back over a whole library for the old ones would
/// hold up its first listing for minutes, so they are read when a gallery needs them, a
/// screenful at a time, and remembered.
/// </summary>
public class PictureSizeReader
{
    /// <summary>The most files one request may name.</summary>
    public const int MaxBatch = 1000;
    // The previews of the same photos are usually being read at that moment.
    private const int Readers = 4;

    private readonly ExifCache _cache;
    private readonly ExifService _exif;
    private readonly ThumbnailService _thumbnails;

    public PictureSizeReader(ExifCache cache, ExifService exif, ThumbnailService thumbnails)
    {
        _cache = cache;
        _exif = exif;
        _thumbnails = thumbnails;
    }

    public async Task<List<PictureSizeResult>> ReadAsync(IReadOnlyCollection<string> filePaths, CancellationToken cancel = default)
    {
        var results = new ConcurrentBag<PictureSizeResult>();
        var found = new ConcurrentBag<(string FilePath, FileInfo Info, PictureSize Size)>();
        try
        {
            await Parallel.ForEachAsync(filePaths.Distinct(StoredPath.Comparer),
                new ParallelOptions { MaxDegreeOfParallelism = Readers, CancellationToken = cancel },
                async (path, token) =>
                {
                    if (!LibraryIndex.IsMediaFile(path)) return;
                    var info = new FileInfo(path);
                    if (!info.Exists) return;

                    var size = _cache.SizeOf(path, info);
                    if (size == null)
                    {
                        size = _exif.ReadSize(path) ?? await _thumbnails.MeasureAsync(path, token);
                        if (size == null) return;
                        found.Add((path, info, size));
                    }
                    results.Add(new PictureSizeResult { FilePath = path, Width = size.Width, Height = size.Height });
                });
        }
        finally
        {
            // What was read before the asker left is worth keeping all the same.
            if (!found.IsEmpty) _cache.RememberSizes(found);
        }
        return results.ToList();
    }
}
