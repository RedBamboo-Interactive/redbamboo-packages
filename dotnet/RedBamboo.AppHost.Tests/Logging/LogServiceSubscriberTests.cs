using RedBamboo.AppHost.Logging;
using Xunit;

namespace RedBamboo.AppHost.Tests.Logging;

/// <summary>Logging must never throw into the code that logs, and one bad subscriber must not starve the others.</summary>
public sealed class LogServiceSubscriberTests
{
    private static LogService NewLog() => new(new LogServiceOptions { Source = "test", BufferCapacity = 64 });

    [Fact]
    public void A_throwing_subscriber_does_not_reach_the_caller_and_does_not_stop_the_ones_after_it()
    {
        var log = NewLog();
        var before = new List<string>();
        var after = new List<string>();
        log.OnLogEntry += e => before.Add(e.Message);
        log.OnLogEntry += _ => throw new IOException("No space left on device");
        log.OnLogEntry += e => after.Add(e.Message);

        var entry = log.Warn("telemetry", "a catch block that wanted to report a failure");

        Assert.Equal("a catch block that wanted to report a failure", entry.Message);
        Assert.Single(before);
        Assert.Single(after);
        Assert.Single(log.Query());
    }

    [Fact]
    public void Every_entry_reaches_the_subscribers_after_a_failing_one_not_just_the_first()
    {
        var log = NewLog();
        var seen = 0;
        log.OnLogEntry += _ => throw new InvalidOperationException("boom");
        log.OnLogEntry += _ => seen++;

        for (var i = 0; i < 5; i++) log.Info("a", $"line {i}");

        Assert.Equal(5, seen);
    }
}
