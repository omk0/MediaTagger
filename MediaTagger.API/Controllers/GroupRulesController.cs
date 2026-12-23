using Microsoft.AspNetCore.Mvc;
using MediaTagger.API.Models;
using MediaTagger.API.Services;

namespace MediaTagger.API.Controllers;

/// <summary>Rules that put photos into groups by who is on them.</summary>
[ApiController]
[Route("api/group-rules")]
public class GroupRulesController : ControllerBase
{
    private readonly GroupRulesService _rules;
    private readonly FileSystemService _fs;
    private readonly TagsService _tags;

    public GroupRulesController(GroupRulesService rules, FileSystemService fs, TagsService tags)
    {
        _rules = rules;
        _fs = fs;
        _tags = tags;
    }

    [HttpGet]
    public ActionResult<IReadOnlyList<GroupRule>> Get() => Ok(_rules.Get());

    /// <summary>Replaces every rule. Saving does not touch any photo; applying does.</summary>
    [HttpPut]
    public ActionResult<IReadOnlyList<GroupRule>> Put([FromBody] List<GroupRule> rules) => Ok(_rules.Save(rules));

    /// <summary>
    /// How many photos each rule describes, how many of them lack its group, and how many would
    /// lose one if the rule were re-applied — for rules not saved yet.
    /// </summary>
    [HttpPost("preview")]
    public ActionResult<List<GroupRuleCount>> Preview([FromBody] GroupRulesPreviewRequest request)
    {
        var roots = FileSystemService.Collapse(request.RootPaths);
        if (roots.Length == 0) return BadRequest("Folder not found");

        var rules = GroupRulesService.Normalize(request.Rules);
        var counts = rules.Select(r => new GroupRuleCount { Id = r.Id }).ToList();
        foreach (var file in _fs.Across(roots))
        {
            for (var i = 0; i < rules.Count; i++)
            {
                if (GroupRulesService.Loses(rules, rules[i], file.Tags)) counts[i].Losing++;
                if (GroupRulesService.Unexplained(rules, rules[i], file.Tags)) counts[i].Unexplained++;
                if (!GroupRulesService.Matches(rules[i], file.Tags)) continue;
                counts[i].Matches++;
                if (!GroupRulesService.HasGroup(file.Tags, rules[i].Group)) counts[i].Missing++;
            }
        }
        return Ok(counts);
    }

    /// <summary>Adds the groups of saved, enabled rules to the photos under the roots that meet them.</summary>
    [HttpPost("apply")]
    public ActionResult<TagsWriteResult> Apply([FromBody] ApplyGroupRulesRequest request)
    {
        var roots = FileSystemService.Collapse(request.RootPaths);
        if (roots.Length == 0) return BadRequest("Folder not found");

        var wanted = request.RuleIds is { } ids ? new HashSet<string>(ids) : null;
        var rules = _rules.Get().Where(r => r.Enabled && (wanted == null || wanted.Contains(r.Id))).ToList();

        // The index narrows it down to the photos that will change; the write reads each
        // folder's tags again, so nothing goes by a listing that is out of date.
        var candidates = _fs.Across(roots)
            .Where(f => rules.Any(r => GroupRulesService.Matches(r, f.Tags) && !GroupRulesService.HasGroup(f.Tags, r.Group)))
            .Select(f => f.FilePath);
        return Ok(_tags.ApplyGroupRules(candidates, rules));
    }

    /// <summary>
    /// Brings the photos under the roots in line with saved, enabled rules as they are now: adds
    /// their groups, and takes off the ones they added and no longer give. Groups of unknown
    /// origin come off only when asked for. A dry run only counts.
    /// </summary>
    [HttpPost("reapply")]
    public ActionResult<GroupRulesReapplyResult> Reapply([FromBody] ReapplyGroupRulesRequest request)
    {
        var roots = FileSystemService.Collapse(request.RootPaths);
        if (roots.Length == 0) return BadRequest("Folder not found");

        var rules = _rules.Get();
        var ids = (request.RuleIds ?? rules.Select(r => r.Id)).ToHashSet();

        var counted = new GroupRulesReapplyResult();
        var candidates = new List<string>();
        foreach (var file in _fs.Across(roots))
        {
            // On a copy: the index holds these tags for everyone.
            var tags = new FileTags
            {
                People = file.Tags.People,
                Place = file.Tags.Place,
                Groups = new List<string>(file.Tags.Groups ?? new()),
                GroupsByRule = file.Tags.GroupsByRule is { } records ? new(records) : null
            };
            if (!GroupRulesService.Reapply(rules, ids, tags, request.Unexplained, out var added, out var removed)) continue;
            candidates.Add(file.FilePath);
            if (added.Count > 0) counted.Gaining++;
            if (removed.Count > 0) counted.Losing++;
        }
        return Ok(request.DryRun ? counted : _tags.ReapplyGroupRules(candidates, rules, ids, request.Unexplained));
    }
}
