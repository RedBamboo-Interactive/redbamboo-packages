using RedBamboo.AppHost.Logging;
using Xunit;

namespace RedBamboo.AppHost.Tests.Logging;

/// <summary>
/// The failure on a real file system without filling a volume: another handle holds today's file exclusively, so the
/// open fails with a sharing violation. Uses only the public surface, so it also runs against the old logger.
/// </summary>
public sealed class FileLoggerRealFileSystemTests : IDisposable
{
    private readonly string _logs = Path.Combine(Path.GetTempPath(), $"rb-filelogger-real-{Guid.NewGuid():N}");

    public FileLoggerRealFileSystemTests() => Directory.CreateDirectory(_logs);

    public void Dispose()
    {
        if (Directory.Exists(_logs)) Directory.Delete(_logs, recursive: true);
    }

    private static LogEntry Entry(string message) => new()
    {
        Id = "1", Source = "test", Timestamp = DateTimeOffset.Now, Level = LogLevel.Info, Category = "test", Message = message,
    };

    private string TodayFile => Path.Combine(_logs, $"{DateTime.Now:yyyy-MM-dd}.log");

    [Fact]
    public async Task A_file_held_by_another_handle_does_not_make_write_or_log_throw()
    {
        await using var logger = FileLogger.ForDirectory(_logs);
        var log = new LogService(new LogServiceOptions { Source = "test", BufferCapacity = 16 });
        logger.AttachTo(log);

        using (new FileStream(TodayFile, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None))
        {
            var ex = Record.Exception(() => logger.Write(Entry("direct")));
            Assert.Null(ex);
            ex = Record.Exception(() => log.Warn("telemetry", "through the log service"));
            Assert.Null(ex);
        }

        Assert.Single(log.Query()); // the in-memory log kept its entry
    }
}
