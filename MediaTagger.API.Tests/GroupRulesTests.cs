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
    public void A_group_taken_off_several_photos_stays_off_and_leaves_the_rest()
    {
        var root = TempFolder();
        try
        {
            var rules = Open(root);
            rules.Save(new[] { new GroupRule { Group = "Сім'я", People = new() { "Мама" } } });
            var tags = new TagsService(rules);
            string Photo(string name) => Path.Combine(root, name);
            tags.UpdateFileTags(Photo("a.jpg"), new FileTags { People = new() { "Мама" }, Groups = new() { "Робота" }, Notes = "дача" });
            tags.UpdateFileTags(Photo("b.jpg"), new FileTags { Groups = new() { "сім'я " } });
            tags.UpdateFileTags(Photo("c.jpg"), new FileTags { Groups = new() { "Робота" } });
            Assert.Equal(new[] { "Робота", "Сім'я" }, tags.GetFileTags(Photo("a.jpg")).Groups);

            var all = new[] { "a.jpg", "b.jpg", "c.jpg", "untagged.jpg" }.Select(Photo).ToList();
            var result = tags.RemoveGroups(all, new[] { "Сім'я" });

            Assert.Equal(2, result.Updated);
            Assert.Empty(result.RuleGroups);
            var a = tags.GetFileTags(Photo("a.jpg"));
            Assert.Equal(new[] { "Робота" }, a.Groups);
            Assert.Equal(new[] { "Мама" }, a.People);
            Assert.Equal("дача", a.Notes);
            Assert.Null(a.GroupsByRule);
            Assert.Empty(tags.GetFileTags(Photo("b.jpg")).Groups);
            Assert.Equal(new[] { "Робота" }, tags.GetFileTags(Photo("c.jpg")).Groups);
            Assert.False(tags.ReadTagsFile(root).Files.ContainsKey("untagged.jpg"));

            // Nothing left to take off: the file is not written again.
            var written = 0;
            tags.FolderChanged += _ => written++;
            Assert.Equal(0, tags.RemoveGroups(all, new[] { "Сім'я" }).Updated);
            Assert.Equal(0, written);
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

    /// <summary>A library where the rule "r" put "Друзі" on photos of Яна or Олег, through ordinary writes.</summary>
    private static (GroupRulesService Rules, TagsService Tags, string Yana, string Oleg) Tagged(string root)
    {
        var rules = Open(root);
        rules.Save(new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Яна", "Олег" } } });
        var tags = new TagsService(rules);
        var yana = Path.Combine(root, "yana.jpg");
        var oleg = Path.Combine(root, "oleg.jpg");
        tags.UpdateFileTags(yana, On("Яна"));
        tags.AddTagsToFiles(new[] { oleg }, new BulkTagsRequest { People = new() { "Олег" } });
        Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(yana).Groups);
        Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(oleg).Groups);
        return (rules, tags, yana, oleg);
    }

    /// <summary>Re-applies as after a restart: the rules and the tags are read from disk again.</summary>
    private static GroupRulesReapplyResult Reapply(string root, params string[] ids) => Reapply(root, false, ids);

    private static GroupRulesReapplyResult Reapply(string root, bool unexplained, params string[] ids)
    {
        var rules = Open(root);
        return new TagsService(rules).ReapplyGroupRules(
            new TagsService().ReadTagsFile(root).Files.Keys
                .Select(name => Path.Combine(root, name)).ToList(),
            rules.Get(), (ids.Length > 0 ? ids : rules.Get().Select(r => r.Id)).ToHashSet(), unexplained);
    }

    [Fact]
    public void Reapplying_a_narrowed_rule_takes_its_group_off_what_no_longer_matches()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            var narrowed = new GroupRule { Id = "r", Group = "Друзі", People = new() { "Яна" } };
            // Two saves in between, as the dialog does: what counts is what the rule added.
            rules.Save(new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Яна", "Іра" } } });
            rules.Save(new[] { narrowed });
            Assert.True(GroupRulesService.Loses(rules.Get(), rules.Get()[0], tags.GetFileTags(oleg)));
            Assert.False(GroupRulesService.Loses(rules.Get(), rules.Get()[0], tags.GetFileTags(yana)));

            // An ordinary write and a plain apply only ever add.
            tags.UpdateFileTags(oleg, new FileTags { People = new() { "Олег", "Петро" }, Groups = new() { "Друзі" } });
            tags.ApplyGroupRules(new[] { yana, oleg }, rules.Get());
            Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(oleg).Groups);

            var result = Reapply(root);

            Assert.Equal((0, 1, 1), (result.Gaining, result.Losing, result.Updated));
            Assert.Equal(new[] { "Друзі" }, result.RemovedGroups[oleg]);
            Assert.Empty(tags.GetFileTags(oleg).Groups);
            Assert.Null(tags.GetFileTags(oleg).GroupsByRule);
            Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(yana).Groups);
            Assert.Equal(0, Reapply(root).Updated);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Reapplying_a_rule_with_another_group_moves_its_photos_there()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            rules.Save(new[] { new GroupRule { Id = "r", Group = "Колеги", People = new() { "Яна" } } });

            var result = Reapply(root, "r");

            Assert.Equal((1, 2), (result.Gaining, result.Losing));
            Assert.Equal(new[] { "Колеги" }, tags.GetFileTags(yana).Groups);
            Assert.Empty(tags.GetFileTags(oleg).Groups);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Reapplying_keeps_groups_set_by_hand_and_ones_from_before_the_record()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            // Set by hand before the person was tagged, so the rule had nothing to add.
            var first = Path.Combine(root, "first.jpg");
            tags.UpdateFileTags(first, new FileTags { Groups = new() { "Друзі" } });
            tags.UpdateFileTags(first, new FileTags { People = new() { "Олег" }, Groups = new() { "друзі" } });
            // Added by the rule, taken off by hand, then put back by hand.
            tags.UpdateFileTags(yana, On("Яна"));
            tags.UpdateFileTags(yana, new FileTags { People = new() { "Яна" }, Groups = new() { "Друзі" } });
            // Added by the rule, then given to the selection by hand as well.
            tags.AddTagsToFiles(new[] { oleg }, new BulkTagsRequest { Groups = new() { "друзі" } });
            // A client cannot pass a group off as a rule's.
            var claimed = Path.Combine(root, "claimed.jpg");
            tags.UpdateFileTags(claimed, new FileTags { Groups = new() { "Друзі" }, GroupsByRule = new() { ["Друзі"] = "r" } });

            rules.Save(new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Іра" } } });
            var result = Reapply(root);

            Assert.Equal((0, 0), (result.Updated, result.Losing));
            foreach (var photo in new[] { first, yana, oleg, claimed })
            {
                Assert.Single(tags.GetFileTags(photo).Groups);
                Assert.True(GroupRulesService.Unexplained(rules.Get(), rules.Get()[0], tags.GetFileTags(photo)));
            }
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Reapplying_keeps_a_group_another_enabled_rule_still_gives()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            var narrowed = new GroupRule { Id = "r", Group = "Друзі", People = new() { "Іра" } };
            GroupRule Other(params string[] people) => new() { Id = "o", Group = "друзі", People = people.ToList() };
            rules.Save(new[] { narrowed, Other("Олег") });

            var result = Reapply(root, "r");

            Assert.Equal(new[] { yana }, result.RemovedGroups.Keys);
            Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(oleg).Groups);

            // It is the other rule's group now, and goes when that one lets go of it.
            rules.Save(new[] { narrowed, Other("Марія") });
            Assert.Equal(0, Reapply(root, "r").Updated);
            Assert.Equal(new[] { oleg }, Reapply(root, "o").RemovedGroups.Keys);

            // A rule that is switched off gives nothing.
            tags.UpdateFileTags(yana, On());
            rules.Save(new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Яна" } } });
            tags.UpdateFileTags(yana, On("Яна"));
            var off = Other("Яна");
            off.Enabled = false;
            rules.Save(new[] { narrowed, off });
            Assert.Equal(new[] { yana }, Reapply(root).RemovedGroups.Keys);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Groups_of_unknown_origin_come_off_only_when_asked_and_only_where_no_rule_gives_them()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            string Photo(string name, FileTags with)
            {
                var path = Path.Combine(root, name);
                tags.UpdateFileTags(path, with);
                return path;
            }
            var byHand = Photo("hand.jpg", new FileTags { People = new() { "Іван" }, Groups = new() { "друзі", "Робота" } });
            var matching = Photo("matching.jpg", new FileTags { Groups = new() { "Друзі" } });
            tags.UpdateFileTags(matching, new FileTags { People = new() { "Яна" }, Groups = new() { "Друзі" } });
            var elsewhere = Photo("elsewhere.jpg", new FileTags { People = new() { "Петро" }, Groups = new() { "Друзі" } });
            rules.Save(new[]
            {
                new GroupRule { Id = "r", Group = "Друзі", People = new() { "Яна" } },
                new GroupRule { Id = "o", Group = "Друзі", People = new() { "Петро" } },
                new GroupRule { Id = "w", Group = "Робота", People = new() { "Марія" } }
            });

            Assert.Equal(new[] { oleg }, Reapply(root, "r").RemovedGroups.Keys);
            var result = Reapply(root, true, "r");

            // Only the group of the rule asked about, whatever its case, and not where a rule gives it.
            Assert.Equal(new[] { byHand }, result.RemovedGroups.Keys);
            Assert.Equal(new[] { "Робота" }, tags.GetFileTags(byHand).Groups);
            foreach (var kept in new[] { yana, matching, elsewhere })
                Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(kept).Groups);

            // What a deleted rule had added is of unknown origin too; its record goes with it.
            rules.Save(new[] { new GroupRule { Id = "new", Group = "Друзі", People = new() { "Іра" } } });
            Assert.Equal(0, Reapply(root).Losing);
            Assert.Equal(3, Reapply(root, true).Losing);
            Assert.Null(tags.GetFileTags(yana).GroupsByRule);

            // Switched off, a rule takes nothing off even so.
            rules.Save(new[] { new GroupRule { Id = "w", Group = "Робота", People = new() { "Марія" }, Enabled = false } });
            Assert.Equal(0, Reapply(root, true).Updated);
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void A_rule_switched_off_half_written_or_deleted_takes_nothing_off()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, _) = Tagged(root);
            foreach (var saved in new[]
                     {
                         new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Іра" }, Enabled = false } },
                         new[] { new GroupRule { Id = "r", Group = "Друзі" } },
                         new[] { new GroupRule { Id = "r", People = new() { "Іра" } } },
                         new[] { new GroupRule { Id = "new", Group = "Друзі", People = new() { "Іра" } } }
                     })
            {
                rules.Save(saved);
                Assert.Equal(0, Reapply(root).Updated);
            }
            Assert.Equal(new[] { "Друзі" }, tags.GetFileTags(yana).Groups);
            // The new rule says the group stays though it does not give it.
            Assert.True(GroupRulesService.Unexplained(rules.Get(), rules.Get()[0], tags.GetFileTags(yana)));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void The_record_of_a_rule_moves_with_the_file_and_is_left_out_when_empty()
    {
        var root = TempFolder();
        try
        {
            var (rules, tags, yana, oleg) = Tagged(root);
            var moved = Path.Combine(root, "moved.jpg");
            tags.MoveFileEntry(yana, moved);
            tags.RemoveFileTags(oleg);
            // Back from the recycle bin.
            tags.SetFavorite(new[] { oleg }, true);
            rules.Save(new[] { new GroupRule { Id = "r", Group = "Друзі", People = new() { "Іра" } } });

            Assert.Equal(2, Reapply(root).Losing);
            Assert.Empty(tags.GetFileTags(moved).Groups);
            Assert.DoesNotContain("groupsByRule", File.ReadAllText(Path.Combine(root, "_tags.json")));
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
