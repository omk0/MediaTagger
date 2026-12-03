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
    /// <summary>The faces answered "no", and taking that back: <c>/api/faces/rejections</c>, <c>/api/faces/unreject</c>.</summary>
    public const string FaceRejections = "face-rejections";
    /// <summary>A full or a closer rescan: <c>kind</c> on <c>/api/faces/scan</c>, and <c>/api/faces/plan</c>.</summary>
    public const string FaceRescan = "face-rescan";

    public static readonly string[] All = { Recaps, UnnamedFaces, GroupRules, FaceRejections, FaceRescan };
}
