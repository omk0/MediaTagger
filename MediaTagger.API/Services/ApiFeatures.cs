namespace MediaTagger.API.Services;

/// <summary>
/// What this API offers the UI. An older server omits the list; the UI then treats
/// every name here as missing instead of calling a route that answers 404.
/// The client does not answer: the server never changes behaviour based on what the UI uses.
/// </summary>
public static class ApiFeatures
{
    public const string Recaps = "recaps";
    public const string UnnamedFaces = "unnamed-faces";
    /// <summary>Rules that add a group by who is on a photo: <c>/api/group-rules</c>, and rule groups in tag write results.</summary>
    public const string GroupRules = "group-rules";
    /// <summary>
    /// Taking off groups a changed rule no longer gives: <c>/api/group-rules/reapply</c>, and
    /// <c>losing</c> and <c>unexplained</c> in the preview counts.
    /// </summary>
    public const string GroupRulesReapply = "group-rules-reapply";
    /// <summary>The faces answered "no", and taking that back: <c>/api/faces/rejections</c>, <c>/api/faces/unreject</c>.</summary>
    public const string FaceRejections = "face-rejections";
    /// <summary>A full or a closer rescan: <c>kind</c> on <c>/api/faces/scan</c>, and <c>/api/faces/plan</c>.</summary>
    public const string FaceRescan = "face-rescan";
    /// <summary>
    /// The favorite mark: <c>PUT /api/media/favorite</c>, <c>favorite</c> in the tags and in a
    /// search, and <c>favorites</c> in the library counts. An older API has no such route, and
    /// ignores the field in a search, which would then return every file.
    /// </summary>
    public const string Favorites = "favorites";
    /// <summary>The closest known places by distance, past their own reach: <c>/api/places/nearest</c>.</summary>
    public const string PlacesNearest = "places-nearest";
    public const string Backup = "backup";
    public const string ThumbnailCache = "thumbnail-cache";
    /// <summary><c>width</c> and <c>height</c> on files, and <c>/api/media/picture-sizes</c> for the ones cached without.</summary>
    public const string PictureSizes = "picture-sizes";
    /// <summary>Copies of one photo or video: <c>/api/duplicates</c>.</summary>
    public const string Duplicates = "duplicates";
    /// <summary>Files sent from a phone or another computer into a library folder: <c>POST /api/media/upload</c>.</summary>
    public const string Upload = "upload";

    /// <summary>Taking groups off several files at once: <c>PUT /api/media/tags/remove-groups</c>.</summary>
    public const string RemoveGroups = "remove-groups";

    /// <summary>Folders encrypted behind a password: <c>/api/secret</c>, and <c>secret</c> in the folder tree.</summary>
    public const string SecretFolders = "secret-folders";

    /// <summary>Turning photos by quarters on disk: <c>POST /api/media/rotate</c>.</summary>
    public const string Rotate = "rotate";

    /// <summary>Changing the date of several files at once: <c>PUT /api/media/dates</c>.</summary>
    public const string BulkDates = "bulk-dates";

    /// <summary>Albums left out of the gallery: <c>PUT /api/settings/hidden-albums</c>, <c>hiddenAlbums</c> in the settings.</summary>
    public const string HiddenAlbums = "hidden-albums";

    public static readonly string[] All =
    {
        Recaps, UnnamedFaces, GroupRules, GroupRulesReapply, FaceRejections, FaceRescan, Favorites,
        PlacesNearest, Backup, ThumbnailCache, PictureSizes, Duplicates, Upload, RemoveGroups, SecretFolders, Rotate,
        BulkDates, HiddenAlbums
    };
}
