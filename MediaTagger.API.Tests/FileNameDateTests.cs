using MediaTagger.API.Services;
using Xunit;

namespace MediaTagger.API.Tests;

public class FileNameDateTests
{
    [Theory]
    [InlineData("IMG_20191006_142317.jpg", 2019, 10, 6, 14, 23, 17)]
    [InlineData("img_20211005_105946_912.jpg", 2021, 10, 5, 10, 59, 46)]
    [InlineData("VID_20201205_165850_x264.mp4", 2020, 12, 5, 16, 58, 50)]
    [InlineData("Screenshot_2017-05-09-22-38-41.png", 2017, 5, 9, 22, 38, 41)]
    [InlineData("Screenshot_2017-05-09-22-38-41.png.jpg", 2017, 5, 9, 22, 38, 41)]
    [InlineData("Screenshot_2021-05-07-10-26-40-801_com.riotgames.league.wildrift.jpg", 2021, 5, 7, 10, 26, 40)]
    [InlineData("photo_2021-03-03_12-28-15.jpg", 2021, 3, 3, 12, 28, 15)]
    [InlineData("photo_2021-12-31_13-54-41 (2).jpg", 2021, 12, 31, 13, 54, 41)]
    [InlineData("Screenshot 2023-06-20 233754.png", 2023, 6, 20, 23, 37, 54)]
    [InlineData("WhatsApp Image 2021-03-04 at 10.15.00.jpeg", 2021, 3, 4, 10, 15, 0)]
    [InlineData("2021-10-19-102904141.mp4", 2021, 10, 19, 10, 29, 4)]
    [InlineData("2025_10_02_10_10_img_0741.jpg", 2025, 10, 2, 10, 10, 0)]
    [InlineData("lv_7310554496516508935_20240115170305.mp4", 2024, 1, 15, 17, 3, 5)]
    public void A_date_and_time_in_the_name_are_read(string name, int y, int mo, int d, int h, int mi, int s)
    {
        Assert.Equal(new DateTime(y, mo, d, h, mi, s), FileNameDate.Parse(name));
    }

    [Theory]
    [InlineData("IMG-20191006-WA0001.jpg", 2019, 10, 6)]
    [InlineData("2019.10.06 trip.jpg", 2019, 10, 6)]
    [InlineData("2021-10-19-01.jpg", 2021, 10, 19)]
    // Digits after the date that are no time of day leave it at midnight.
    [InlineData("IMG_20191006_997788.jpg", 2019, 10, 6)]
    public void A_date_alone_is_midnight(string name, int y, int mo, int d)
    {
        Assert.Equal(new DateTime(y, mo, d), FileNameDate.Parse(name));
    }

    [Theory]
    [InlineData("IMG_142317.jpg")]
    [InlineData("IMG_20191340.jpg")]
    [InlineData("img_0779.mp4")]
    [InlineData("239518642_185236.jpg")]
    [InlineData("1452496734162234435.jpg")]
    [InlineData("2021-03_04.jpg")]
    [InlineData("201910061.jpg")]
    public void A_name_without_a_real_date_has_none(string name)
    {
        Assert.Null(FileNameDate.Parse(name));
    }
}
