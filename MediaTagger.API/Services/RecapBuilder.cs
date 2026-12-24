namespace MediaTagger.API.Services;

/// <summary>Groups a library the way a photo app’s memories do. Dates are calendar days.</summary>
public static class RecapBuilder
{
    /// <summary>Enough to fill a row or two; the rest is only a count.</summary>
    public const int Shown = 40;

    public sealed record Shot(string FilePath, string FileName, string Type, DateTime Taken);
    public sealed record Group(string Id, string Title, int Count, IReadOnlyList<Shot> Items);

    public static readonly IReadOnlyList<(string Id, string Title)> Kinds = new[]
    {
        ("on-this-day", "Цей день у різні роки"), ("last-week", "Останній тиждень"), ("last-month", "Минулий місяць"),
        ("month-last-year", "Цей місяць рік тому"), ("a-year-ago", "Рік тому")
    };

    /// <summary>Which calendar days belong to a memory; null when there is no such memory.</summary>
    public static Func<DateTime, bool>? Rule(string? id, DateTime today)
    {
        var day = today.Date;
        var monthStart = new DateTime(day.Year, day.Month, 1);
        var lastMonthStart = monthStart.AddMonths(-1);
        var anniversary = day.AddYears(-1);
        return id switch
        {
            "on-this-day" => d => d.Month == day.Month && d.Day == day.Day && d.Year != day.Year,
            "last-week" => d => d >= day.AddDays(-6) && d <= day,
            "last-month" => d => d >= lastMonthStart && d < monthStart,
            "month-last-year" => d => d.Year == day.Year - 1 && d.Month == day.Month,
            "a-year-ago" => d => d >= anniversary.AddDays(-3) && d <= anniversary.AddDays(3)
                && !(d.Month == day.Month && d.Day == day.Day),
            _ => null
        };
    }

    public static IReadOnlyList<Group> Build(IEnumerable<Shot> shots, DateTime today)
    {
        var day = today.Date;
        var dated = shots.Where(s => s.Taken != default).ToList();
        var groups = Kinds.Select(kind =>
        {
            var match = Rule(kind.Id, day)!;
            var all = dated.Where(s => match(s.Taken.Date)).OrderByDescending(s => s.Taken).ToList();
            return new Group(kind.Id, kind.Title, all.Count, all.Take(Shown).ToList());
        });
        return groups.Where(g => g.Count > 0).ToList();
    }
}
