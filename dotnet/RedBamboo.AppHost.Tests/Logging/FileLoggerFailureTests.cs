using System.Text;
using RedBamboo.AppHost.Logging;
using Xunit;

namespace RedBamboo.AppHost.Tests.Logging;

/// <summary>
/// The file logger on a disk that refuses writes, driven through the stream seam and a manual clock: it never throws,
/// retries at most every interval, says what it missed, and never writes a line twice or glued to another.
/// </summary>
public sealed class FileLoggerFailureTests : IDisposable
{
    private static readonly TimeSpan Interval = TimeSpan.FromSeconds(2);
    private static readonly DateTimeOffset Day1 = new(new DateTime(2026, 12, 1, 23, 59, 0, DateTimeKind.Local));
    private static readonly DateTimeOffset Day2 = new(new DateTime(2026, 12, 2, 0, 1, 0, DateTimeKind.Local));

    private readonly string _logs = Path.Combine(Path.GetTempPath(), $"rb-filelogger-fail-{Guid.NewGuid():N}");
    private readonly ManualTime _time = new();
    private readonly FakeDisk _disk = new();

    public FileLoggerFailureTests() => Directory.CreateDirectory(_logs);

    public void Dispose()
    {
        if (Directory.Exists(_logs)) Directory.Delete(_logs, recursive: true);
    }

    private FileLogger NewLogger() =>
        new(_logs, 10, _time, Interval, _disk.Open, _disk.EndsWithNewline);

    private static LogEntry Entry(string message, DateTimeOffset? at = null) => new()
    {
        Id = "1", Source = "test", Timestamp = at ?? Day1, Level = LogLevel.Info, Category = "test", Message = message,
    };

    private static string Day(DateTimeOffset at) => $"{at.LocalDateTime:yyyy-MM-dd}.log";

    [Fact]
    public void A_failing_write_does_not_throw_out_of_Write_or_out_of_LogService_Log()
    {
        _disk.FailWrites = true;
        var logger = NewLogger();
        var log = new LogService(new LogServiceOptions { Source = "test", BufferCapacity = 16 });
        logger.AttachTo(log);

        Assert.Null(Record.Exception(() => logger.Write(Entry("direct"))));
        Assert.Null(Record.Exception(() => log.Warn("telemetry", "through the service")));

        Assert.False(logger.Writable);
        Assert.Equal(2, logger.Dropped);   // the first failed, the second sat inside the retry window
        Assert.Equal(2, logger.TotalDropped);
        Assert.Contains("No space left on device", logger.LastError);
        Assert.Single(log.Query());
    }

    [Fact]
    public void A_failing_open_does_not_throw()
    {
        _disk.FailOpen = true;
        var logger = NewLogger();

        Assert.Null(Record.Exception(() => logger.Write(Entry("x"))));
        Assert.False(logger.Writable);
        Assert.Contains("denied", logger.LastError);
    }

    [Fact]
    public void Lines_during_the_failure_are_counted_and_the_first_line_after_it_follows_a_notice_with_the_count()
    {
        var logger = NewLogger();
        logger.Write(Entry("before"));
        _disk.FailWrites = true;
        logger.Write(Entry("lost 1"));
        logger.Write(Entry("lost 2"));
        logger.Write(Entry("lost 3"));
        Assert.Equal(3, logger.Dropped);

        _disk.FailWrites = false;
        logger.Write(Entry("still inside the window"));   // not tried: the disk is back but the interval has not passed
        Assert.Equal(4, logger.Dropped);
        _time.Advance(Interval);
        logger.Write(Entry("after"));

        Assert.True(logger.Writable);
        Assert.Equal(0, logger.Dropped);
        Assert.Equal(4, logger.TotalDropped);
        var lines = _disk.Lines(Day(Day1));
        Assert.Equal(3, lines.Length);
        Assert.Contains("before", lines[0]);
        Assert.Contains("4 log line(s)", lines[1]);
        Assert.Contains("No space left on device", lines[1]);
        Assert.Contains("after", lines[2]);
        Assert.DoesNotContain(lines, l => l.Contains("lost"));
    }

    [Fact]
    public void The_notice_is_written_once_and_the_next_line_follows_without_one()
    {
        var logger = NewLogger();
        _disk.FailWrites = true;
        logger.Write(Entry("lost"));
        _disk.FailWrites = false;
        _time.Advance(Interval);
        logger.Write(Entry("one"));
        logger.Write(Entry("two"));

        var lines = _disk.Lines(Day(Day1));
        Assert.Equal(3, lines.Length);
        Assert.Single(lines, l => l.Contains("log line(s)"));
        Assert.Contains("two", lines[2]);
    }

    [Fact]
    public void A_lasting_failure_tries_the_file_at_most_once_per_interval()
    {
        _disk.FailWrites = true;
        var logger = NewLogger();

        for (var i = 0; i < 500; i++) logger.Write(Entry($"line {i}"));
        Assert.Equal(1, _disk.WriteAttempts);

        _time.Advance(Interval - TimeSpan.FromMilliseconds(1));
        for (var i = 0; i < 500; i++) logger.Write(Entry($"line {i}"));
        Assert.Equal(1, _disk.WriteAttempts);

        _time.Advance(TimeSpan.FromMilliseconds(1));
        for (var i = 0; i < 500; i++) logger.Write(Entry($"line {i}"));
        Assert.Equal(2, _disk.WriteAttempts);
        Assert.Equal(2, _disk.Opens);          // each attempt is a fresh stream, never the failed one
        Assert.Equal(1500, logger.TotalDropped);
    }

    [Fact]
    public void A_failure_when_rotating_to_a_new_day_is_survived_and_the_new_day_starts_with_the_notice()
    {
        var logger = NewLogger();
        logger.Write(Entry("day one", Day1));
        _disk.FailOpen = true;

        Assert.Null(Record.Exception(() => logger.Write(Entry("day two, lost", Day2))));
        Assert.False(logger.Writable);

        _disk.FailOpen = false;
        _time.Advance(Interval);
        logger.Write(Entry("day two, written", Day2));

        Assert.Single(_disk.Lines(Day(Day1)));
        var lines = _disk.Lines(Day(Day2));
        Assert.Equal(2, lines.Length);
        Assert.Contains("1 log line(s)", lines[0]);
        Assert.Contains("day two, written", lines[1]);
    }

    [Fact]
    public void Disposing_the_old_writer_at_rotation_can_throw_and_the_line_is_still_written()
    {
        var logger = NewLogger();
        logger.Write(Entry("day one", Day1));
        _disk.FailDispose = true;

        Assert.Null(Record.Exception(() => logger.Write(Entry("day two", Day2))));

        Assert.True(logger.Writable);
        Assert.Contains("day two", Assert.Single(_disk.Lines(Day(Day2))));
    }

    [Fact]
    public void The_retention_cleanup_at_rotation_cannot_fail_the_write()
    {
        var logger = NewLogger();
        logger.Write(Entry("day one", Day1));
        Directory.Delete(_logs, recursive: true);   // listing the folder now throws DirectoryNotFoundException

        Assert.Null(Record.Exception(() => logger.Write(Entry("day two", Day2))));

        Assert.True(logger.Writable);
        Assert.Contains("day two", Assert.Single(_disk.Lines(Day(Day2))));
    }

    [Fact]
    public void A_line_that_half_failed_is_neither_written_twice_nor_glued_to_the_next_one()
    {
        var logger = NewLogger();
        logger.Write(Entry("first"));
        _disk.PartialBytes = 12;   // the disk takes 12 bytes of the next line, then fills
        logger.Write(Entry("HALF-WRITTEN LINE"));
        Assert.False(logger.Writable);

        _disk.PartialBytes = null;
        _time.Advance(Interval);
        logger.Write(Entry("second"));
        logger.Write(Entry("third"));

        var text = _disk.Text(Day(Day1));
        Assert.DoesNotContain("HALF-WRITTEN LINE", text);   // dropped, not completed later
        var lines = _disk.Lines(Day(Day1));
        Assert.Contains("first", lines[0]);
        Assert.Equal(12, lines[1].Length);                   // the fragment sits on its own line
        Assert.DoesNotContain("second", lines[1]);
        Assert.Contains("1 log line(s)", lines[2]);
        Assert.Contains("second", lines[3]);
        Assert.Contains("third", lines[4]);
        Assert.Equal(5, lines.Length);
    }

    [Fact]
    public void Bytes_a_failed_stream_still_holds_are_never_written_when_the_disk_returns()
    {
        _disk.HoldFailedBytes = true;   // models a FileStream whose buffer keeps what its flush could not write
        var logger = NewLogger();
        logger.Write(Entry("held"));
        _disk.HoldFailedBytes = false;
        _time.Advance(Interval);
        logger.Write(Entry("next"));

        Assert.DoesNotContain("held", _disk.Text(Day(Day1)));
        Assert.Contains("next", _disk.Text(Day(Day1)));
    }

    [Fact]
    public async Task Disposing_after_a_failure_does_not_throw()
    {
        _disk.FailWrites = true;
        var logger = NewLogger();
        logger.Write(Entry("x"));

        await logger.DisposeAsync();
    }

    [Fact]
    public async Task On_a_real_file_system_it_logs_again_by_itself_once_the_other_handle_lets_go()
    {
        var logger = new FileLogger(_logs, 10, _time, Interval, null, null);
        var path = Path.Combine(_logs, Day(Day1));

        using (new FileStream(path, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None))
        {
            logger.Write(Entry("lost while held"));
            Assert.False(logger.Writable);
        }

        _time.Advance(Interval);
        logger.Write(Entry("back"));
        await logger.DisposeAsync();

        var lines = File.ReadAllLines(path);
        Assert.Equal(2, lines.Length);
        Assert.Contains("1 log line(s)", lines[0]);
        Assert.Contains("back", lines[1]);
    }

    private sealed class ManualTime : TimeProvider
    {
        private long _ticks;
        private DateTimeOffset _now = Day1;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => _ticks;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) { _ticks += by.Ticks; _now += by; }
    }

    /// <summary>An in-memory "disk": one byte list per file name, with switches for how it fails.</summary>
    private sealed class FakeDisk
    {
        private readonly Dictionary<string, List<byte>> _files = new();
        public bool FailWrites;
        public bool FailOpen;
        public bool FailDispose;
        public bool HoldFailedBytes;
        public int? PartialBytes;
        public int WriteAttempts;
        public int Opens;

        public Stream Open(string path)
        {
            Opens++;
            if (FailOpen) throw new UnauthorizedAccessException("Access to the path is denied.");
            var name = Path.GetFileName(path);
            if (!_files.TryGetValue(name, out var bytes)) _files[name] = bytes = [];
            return new FakeStream(this, bytes);
        }

        public bool EndsWithNewline(string path)
        {
            var bytes = _files[Path.GetFileName(path)];
            return bytes.Count == 0 || bytes[^1] == (byte)'\n';
        }

        public string Text(string name) => _files.TryGetValue(name, out var b) ? Encoding.UTF8.GetString(b.ToArray()) : "";

        public string[] Lines(string name) => Text(name).Split(["\r\n", "\n"], StringSplitOptions.RemoveEmptyEntries);
    }

    private sealed class FakeStream(FakeDisk disk, List<byte> file) : Stream
    {
        private readonly List<byte> _held = [];

        public override void Write(byte[] buffer, int offset, int count)
        {
            disk.WriteAttempts++;
            if (disk.PartialBytes is { } partial)
            {
                file.AddRange(buffer.Skip(offset).Take(Math.Min(partial, count)));
                throw new IOException("No space left on device");
            }
            if (disk.FailWrites || disk.HoldFailedBytes)
            {
                if (disk.HoldFailedBytes) _held.AddRange(buffer.Skip(offset).Take(count));
                throw new IOException("No space left on device");
            }
            file.AddRange(buffer.Skip(offset).Take(count));
        }

        public override void Write(ReadOnlySpan<byte> buffer) => Write(buffer.ToArray(), 0, buffer.Length);

        public override void Flush() { }

        protected override void Dispose(bool disposing)
        {
            // A buffered stream flushes what it still holds when it is disposed: the hazard being modelled.
            if (disposing && _held.Count > 0 && !disk.FailWrites && !disk.HoldFailedBytes) file.AddRange(_held);
            _held.Clear();
            if (disposing && disk.FailDispose) throw new IOException("flush on dispose failed");
            base.Dispose(disposing);
        }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
