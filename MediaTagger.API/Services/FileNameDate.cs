using System.Globalization;
using System.Text.RegularExpressions;

namespace MediaTagger.API.Services;

/// <summary>
/// The moment a camera, phone, messenger or screenshot tool wrote into a file's name, for
/// files whose metadata has no date: IMG_20191006_142317, photo_2021-03-03_12-28-15 (Telegram),
/// Screenshot_2017-05-09-22-38-41, Screenshot 2023-06-20 233754, WhatsApp Image 2021-03-04 at
/// 10.15.00, 2021-10-19-102904141. The time is taken when it follows the date, otherwise the
/// date alone is midnight. Wall-clock time with no zone, as a camera records it.
/// </summary>
public static class FileNameDate
{
    // A date of eight digits, or year, month and day split by one and the same -, _ or .;
    // then, optionally, hours and minutes (and seconds, and milliseconds) split the same way.
    // No digit may touch it on either side, so a run of digits inside a longer number is not a date.
    private static readonly Regex Stamp = new(
        @"(?<!\d)(?<y>(?:19|20)\d\d)(?<s>[-_.]?)(?<mo>\d\d)\k<s>(?<d>\d\d)" +
        @"(?:(?:[-_ .t]| at )?(?<h>\d\d)(?<t>[-_.]?)(?<mi>\d\d)(?:\k<t>(?<se>\d\d)\d{0,3})?)?" +
        @"(?!\d)",
        RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase);

    /// <summary>The first real date in the name, with its time when there is one; null when there is none.</summary>
    public static DateTime? Parse(string fileName)
    {
        var name = Path.GetFileNameWithoutExtension(fileName);
        foreach (Match match in Stamp.Matches(name))
        {
            var day = match.Groups["y"].Value + match.Groups["mo"].Value + match.Groups["d"].Value;
            if (!DateTime.TryParseExact(day, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
                continue;
            return match.Groups["h"].Success && TimeOf(match) is { } time ? date + time : date;
        }
        return null;
    }

    /// <summary>Digits after the date that are no time of day (a counter, say) leave the date at midnight.</summary>
    private static TimeSpan? TimeOf(Match match)
    {
        var hours = int.Parse(match.Groups["h"].Value, CultureInfo.InvariantCulture);
        var minutes = int.Parse(match.Groups["mi"].Value, CultureInfo.InvariantCulture);
        var seconds = match.Groups["se"].Success ? int.Parse(match.Groups["se"].Value, CultureInfo.InvariantCulture) : 0;
        return hours < 24 && minutes < 60 && seconds < 60 ? new TimeSpan(hours, minutes, seconds) : null;
    }
}
