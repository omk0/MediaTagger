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

    /// <summary>How many photos each rule describes, and how many of them lack its group, for rules not saved yet.</summary>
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
}
