using MediaTagger.API.Services;
using Xunit;

namespace MediaTagger.API.Tests;

public class ApiFeaturesTests
{
    [Fact]
    public void Offered_names_are_unique_and_cover_the_negotiated_screens()
    {
        Assert.Equal(ApiFeatures.All.Length, ApiFeatures.All.Distinct().Count());
        Assert.Contains(ApiFeatures.Recaps, ApiFeatures.All);
        Assert.Contains(ApiFeatures.UnnamedFaces, ApiFeatures.All);
        Assert.Contains(ApiFeatures.GroupRules, ApiFeatures.All);
        Assert.Contains(ApiFeatures.GroupRulesReapply, ApiFeatures.All);
        Assert.Contains(ApiFeatures.FaceRejections, ApiFeatures.All);
        Assert.Contains(ApiFeatures.FaceRescan, ApiFeatures.All);
        Assert.Contains(ApiFeatures.Favorites, ApiFeatures.All);
        Assert.Contains(ApiFeatures.PlacesNearest, ApiFeatures.All);
        Assert.Contains(ApiFeatures.Backup, ApiFeatures.All);
        Assert.Contains(ApiFeatures.ThumbnailCache, ApiFeatures.All);
        Assert.Contains(ApiFeatures.PictureSizes, ApiFeatures.All);
        Assert.Contains(ApiFeatures.Duplicates, ApiFeatures.All);
        Assert.Contains(ApiFeatures.Upload, ApiFeatures.All);
        Assert.Contains(ApiFeatures.RemoveGroups, ApiFeatures.All);
        Assert.Contains(ApiFeatures.SecretFolders, ApiFeatures.All);
        Assert.Contains(ApiFeatures.Rotate, ApiFeatures.All);
        Assert.Contains(ApiFeatures.BulkDates, ApiFeatures.All);
        Assert.Contains(ApiFeatures.HiddenAlbums, ApiFeatures.All);
        Assert.All(ApiFeatures.All, name => Assert.Matches("^[a-z0-9-]+$", name));
    }
}
