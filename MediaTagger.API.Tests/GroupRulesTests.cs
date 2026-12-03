using MediaTagger.API.Models;
using MediaTagger.API.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace MediaTagger.API.Tests;

public class GroupRulesTests
{
    private static GroupRulesService Open(string folder) => new(
        new SettingsService(
            new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                    { ["MediaTagger:SettingsPath"] = Path.Combine(folder, "settings.json") })
                .Build(),
            NullLogger<SettingsService>.Instance),
        NullLogger<GroupRulesService>.Instance);

    private static string TempFolder()
    {
        var folder = Path.Combine(Path.GetTempPath(), "mt-rules-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        return folder;
    }

    private static FileTags On(params string[] people) => new() { People = people.ToList() };

    [Fact]
    public void Match_modes_count_the_rule_people_on_the_photo()
    {
        var family = new[] { "Мама", "Тато", "Оля" };
        var any = new GroupRule { Group = "Сім'я", People = family.ToList() };
        var all = new GroupRule { Group = "Сім'я", People = family.ToList(), Match = GroupRuleMatch.All };
        var two = new GroupRule { Group = "Сім'я", People = family.ToList(), Match = GroupRuleMatch.AtLeast, MinCount = 2 };

        Assert.True(GroupRulesService.Matches(any, On("мама", "Петро")));
        Assert.False(GroupRulesService.Matches(any, On("Петро")));

        Assert.False(GroupRulesService.Matches(all, On("Мама", "Тато")));
        Assert.True(GroupRulesService.Matches(all, On("Оля", "Тато", "Мама", "Петро")));

        Assert.False(GroupRulesService.Matches(two, On("Мама", "Петро")));
        Assert.True(GroupRulesService.Matches(two, On("Мама", "Оля")));

        // More than the rule lists is read as all of them.
        var five = new GroupRule { Group = "Сім'я", People = family.ToList(), Match = GroupRuleMatch.AtLeast, MinCount = 5 };
        Assert.True(GroupRulesService.Matches(five, On("Мама", "Тато", "Оля")));
    }

    [Fact]
    public void Only_these_and_places_narrow_a_rule_down()
    {
        var onlyFamily = new GroupRule { Group = "Сім'я", People = new() { "Мама", "Тато" }, OnlyThese = true };
        Assert.True(GroupRulesService.Matches(onlyFamily, On("Мама")));
        Assert.False(GroupRulesService.Matches(onlyFamily, On("Мама", "Петро")));

        var atWork = new GroupRule { Group = "Колеги", People = new() { "Петро" }, Places = new() { "офіс" } };
        Assert.True(GroupRulesService.Matches(atWork, new FileTags { People = new() { "Петро" }, Place = "Київ, Офіс на Подолі" }));
        Assert.False(GroupRulesService.Matches(atWork, new FileTags { People = new() { "Петро" }, Place = "Львів" }));

        // Half-written rules never match.
        Assert.False(GroupRulesService.Matches(new GroupRule { Group = "", People = new() { "Петро" } }, On("Петро")));
        Assert.False(GroupRulesService.Matches(new GroupRule { Group = "Друзі" }, On("Петро")));
    }

    [Fact]
    public void Saving_tags_adds_the_group_only_when_the_people_change()
    {
        var root = TempFolder();
        try
        {
            var rules = Open(root);
            rules.Save(new[] { new GroupRule { Group = "Сім'я", People = new() { "Мама", "Тато" } } });
            var tags = new TagsService(rules);
            var photo = Path.Combine(root, "a.jpg");

            var first = tags.UpdateFileTags(photo, new FileTags { People = new() { "Мама" } });
            Assert.Equal(new[] { "Сім'я" }, first.RuleGroups[photo]);
            Assert.Equal(new[] { "Сім'я" }, tags.GetFileTags(photo).Groups);

            // Taken off by hand, it stays off while nobody new is tagged.
            var removed = tags.UpdateFileTags(photo, new FileTags { People = new() { "Мама" }, Notes = "море" });
            Assert.Empty(removed.RuleGroups);
            Assert.Empty(tags.GetFileTags(photo).Groups);

            var again = tags.UpdateFileTags(photo, new FileTags { People = new() { "Мама", "Тато" } });
            Assert.Equal(new[] { "Сім'я" }, again.RuleGroups[photo]);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void A_favorite_mark_does_not_run_the_rules()
    {
        var root = TempFolder();
        try
        {
            var rules = Open(root);
            rules.Save(new[] { new GroupRule { Group = "Сім'я", People = new() { "Мама" } } });
            var tags = new TagsService(rules);
            var photo = Path.Combine(root, "a.jpg");
            tags.UpdateFileTags(photo, new FileTags { People = new() { "Мама" } });
            // The group taken off by hand.
            tags.UpdateFileTags(photo, new FileTags { People = new() { "Мама" } });
            Assert.Empty(tags.GetFileTags(photo).Groups);

            var result = tags.SetFavorite(new[] { photo }, true);

            Assert.Empty(result.RuleGroups);
            Assert.Empty(tags.GetFileTags(photo).Groups);
            Assert.False(GroupRulesService.InputsChanged(
                new FileTags { People = new() { "Мама" } },
                new FileTags { People = new() { "Мама" }, Favorite = true }));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Bulk_tags_report_the_groups_rules_added_and_skip_disabled_rules()
    {
        var root = TempFolder();
        try
        {
            var rules = Open(root);
            rules.Save(new[]
            {
                new GroupRule { Group = "Друзі", People = new() { "Петро", "Іра" }, Match = GroupRuleMatch.AtLeast, MinCount = 2 },
                new GroupRule { Group = "Вимкнене", People = new() { "Петро" }, Enabled = false }
            });
            var tags = new TagsService(rules);
            var a = Path.Combine(root, "a.jpg");
            var b = Path.Combine(root, "b.jpg");
            tags.UpdateFileTags(a, new FileTags { People = new() { "Іра" } });

            var result = tags.AddTagsToFiles(new[] { a, b }, new BulkTagsRequest { People = new() { "Петро" } });

            Assert.Equal(2, result.Updated);
            Assert.Equal(new[] { "Друзі" }, result.RuleGroups[a]);
            Assert.False(result.RuleGroups.ContainsKey(b));
            Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(a).Groups);
            Assert.Empty(tags.GetFileTags(b).Groups);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Applying_rules_reaches_photos_tagged_before_them()
    {
        var root = TempFolder();
        try
        {
            File.WriteAllText(Path.Combine(root, "_tags.json"), """
                { "files": {
                    "a.jpg": { "people": ["Мама"], "groups": [], "albums": [], "place": "", "notes": "" },
                    "b.jpg": { "people": ["Мама"], "groups": ["сім'я"], "albums": [], "place": "", "notes": "" },
                    "c.jpg": { "people": ["Петро"], "groups": [], "albums": [], "place": "", "notes": "" }
                } }
                """);
            var rules = Open(root).Save(new[] { new GroupRule { Group = "Сім'я", People = new() { "Мама" } } });
            var tags = new TagsService();
            var paths = new[] { "a.jpg", "b.jpg", "c.jpg", "d.jpg" }.Select(n => Path.Combine(root, n)).ToList();

            var result = tags.ApplyGroupRules(paths, rules);

            Assert.Equal(1, result.Updated);
            Assert.Equal(new[] { "Сім'я" }, result.RuleGroups[paths[0]]);
            var file = tags.ReadTagsFile(root);
            Assert.Equal(new[] { "сім'я" }, file.Files["b.jpg"].Groups);
            Assert.Empty(file.Files["c.jpg"].Groups);
            Assert.False(file.Files.ContainsKey("d.jpg"));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Rules_are_kept_tidy_and_follow_a_rename()
    {
        var root = TempFolder();
        try
        {
            var rules = Open(root);
            var saved = rules.Save(new[]
            {
                new GroupRule { Id = "x", Group = " Сім'я ", People = new() { "Анна", " анна", "", "Олег" }, MinCount = 0 },
                new GroupRule { Id = "x", Group = "Друзі", People = new() { "Петро" } }
            });
            Assert.Equal("Сім'я", saved[0].Group);
            Assert.Equal(new[] { "Анна", "Олег" }, saved[0].People);
            Assert.Equal(1, saved[0].MinCount);
            Assert.NotEqual(saved[0].Id, saved[1].Id);

            Assert.True(rules.RenamePeople(new[] { "олег", "Анна" }, "Анна К"));
            Assert.False(rules.RenamePeople(new[] { "Нікого" }, "Хтось"));

            var reopened = Open(root).Get();
            Assert.Equal(new[] { "Анна К" }, reopened[0].People);
            Assert.Equal(new[] { "Петро" }, reopened[1].People);
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
