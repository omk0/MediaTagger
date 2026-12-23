using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Xunit;

namespace MediaTagger.API.Tests;

public class NearestPlaceTests
{
    // Metres north of a spot in Kyiv, so the expected distances can be read off.
    private const double Lat = 50.45, Lng = 30.52, MetersPerDegree = 111_320;

    private static FileTags At(string place, double metersNorth) => new()
    {
        Place = place, Coordinates = new Coordinates { Lat = Lat + metersNorth / MetersPerDegree, Lng = Lng }
    };

    private static PlaceSuggestionService Serve(LibraryWorld world, params FileTags[] photos)
    {
        world.Folder("all", photos.Select((tags, i) => ($"p{i}.jpg", tags)));
        return new PlaceSuggestionService(world.Files, world.Tags);
    }

    private static List<(string, double)> Nearest(PlaceSuggestionService service, LibraryWorld world,
        double lat = Lat, double lng = Lng) =>
        service.GetNearest(new[] { world.Library }, lat, lng).Select(p => (p.Place, p.Distance)).ToList();

    [Fact]
    public void Places_past_their_own_reach_are_offered_closest_first_with_the_distance()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("Дача", 12_000), At("Офіс", 2_000), At("Парк", 5_000), At("Парк", 4_000));

        Assert.Equal(new[] { ("Офіс", 2_000.0), ("Парк", 4_000), ("Дача", 12_000) }, Nearest(service, world));
        // The same spot has nothing "nearby": what that answers is unchanged.
        Assert.Empty(service.GetNearby(new[] { world.Library }, Lat, Lng));
    }

    [Fact]
    public void Another_region_is_not_offered()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("Поруч", 29_900), At("Далеко", 30_100), At("Інша країна", 900_000));

        Assert.Equal(new[] { ("Поруч", 29_900.0) }, Nearest(service, world));
        Assert.Empty(Nearest(service, world, lat: -33.86, lng: 151.21));
    }

    [Fact]
    public void Only_the_closest_three_are_offered_and_a_place_is_offered_once()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("Дім", 10), At("дім", 20), At("Дім", 30), At("Б", 400), At("В", 500), At("Г", 600));

        Assert.Equal(new[] { ("Дім", 10.0), ("Б", 400), ("В", 500) }, Nearest(service, world));
    }

    [Fact]
    public void At_the_same_point_the_place_with_more_photos_comes_first()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("Рідко", 0), At("Часто", 0), At("Часто", 0));

        Assert.Equal(new[] { ("Часто", 0.0), ("Рідко", 0) }, Nearest(service, world));
    }

    [Fact]
    public void Photos_without_a_place_or_without_coordinates_name_nothing()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("", 0), At("  ", 5), new FileTags { Place = "Без координат" });

        Assert.Empty(Nearest(service, world));
    }

    [Fact]
    public void A_place_just_written_is_offered_at_once()
    {
        using var world = new LibraryWorld();
        var service = Serve(world, At("", 0), At("Офіс", 700));
        Assert.Equal(new[] { ("Офіс", 700.0) }, Nearest(service, world));

        world.Tags.AddTagsToFiles(new[] { Path.Combine(world.Library, "all", "p0.jpg") }, new BulkTagsRequest { Place = "Дім" });
        Assert.Equal(new[] { ("Дім", 0.0), ("Офіс", 700) }, Nearest(service, world));
    }
}
