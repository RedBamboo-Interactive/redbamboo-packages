using System.Globalization;
using System.Text;

namespace RedBamboo.AppHost.Logging;

/// <summary>
/// The daily log file. <see cref="Write"/> never throws: a disk that refuses writes (full, a handle held by another
/// process, a vanished folder) must not reach the code that logs. A <c>catch</c> block that meant to report a failure
/// would otherwise throw instead, which stops a hosted service's host and aborts a raw thread's process, and the line that
/// would have said why goes to the same disk (1 December 2026, a full 100 GB disk).
/// <para>
/// On failure the stream is discarded, never reused: each line is encoded and handed to an unbuffered stream in a single
/// write, so nothing is left in a buffer that a later flush or dispose could write a second time, or glue to the next line.
/// The file is retried at most every <see cref="RetryInterval"/> (each failed attempt is a system call under the lock);
/// lines in between are dropped and counted. The first line written after a gap is preceded by one notice saying how
/// many were lost, since when, and the last error.
/// </para>
/// </summary>
public class FileLogger : IAsyncDisposable
{
    private static readonly TimeSpan DefaultRetryInterval = TimeSpan.FromSeconds(2);
    private static readonly UTF8Encoding Utf8 = new(encoderShouldEmitUTF8Identifier: false);

    private readonly string _logDirectory;
    private readonly int _maxFiles;
    private readonly TimeProvider _time;
    private readonly TimeSpan _retryAfter;
    private readonly Func<string, Stream> _openStream;
    private readonly Func<string, bool> _endsWithNewline;
    private readonly Lock _lock = new();
    private Stream? _stream;
    private string? _currentDate;

    private bool _failing;
    private long _failedAt;
    private bool _checkTail;
    private long _dropped;
    private long _totalDropped;
    private DateTimeOffset? _firstDroppedAt;
    private string? _lastError;

    /// <summary>Logs to <c>%LOCALAPPDATA%\{appName}\Logs</c>, as every host did before it could choose.</summary>
    public FileLogger(string appName, int maxFiles = 10)
        : this(DefaultLogDirectory(appName), maxFiles, null, null, null, null)
    {
    }

    /// <summary>The seam for tests: the clock, the retry interval, how a file is opened and whether it ends on a line break.</summary>
    internal FileLogger(string logDirectory, int maxFiles, TimeProvider? time, TimeSpan? retryAfter,
        Func<string, Stream>? openStream, Func<string, bool>? endsWithNewline)
    {
        _logDirectory = logDirectory;
        _maxFiles = maxFiles;
        _time = time ?? TimeProvider.System;
        _retryAfter = retryAfter ?? DefaultRetryInterval;
        _openStream = openStream ?? OpenFile;
        _endsWithNewline = endsWithNewline ?? FileEndsWithNewline;
        Directory.CreateDirectory(_logDirectory);
    }

    /// <summary>
    /// Logs to <paramref name="logDirectory"/>, for a host that decides where its data lives (RedLeaf's
    /// data location). The folder must be an absolute path; it is created when missing.
    /// </summary>
    public static FileLogger ForDirectory(string logDirectory, int maxFiles = 10)
    {
        if (string.IsNullOrWhiteSpace(logDirectory) || !Path.IsPathFullyQualified(logDirectory))
            throw new ArgumentException($"The log directory '{logDirectory}' is not an absolute path.", nameof(logDirectory));
        return new FileLogger(logDirectory, maxFiles, null, null, null, null);
    }

    /// <summary>The folder the daily <c>yyyy-MM-dd.log</c> files go to.</summary>
    public string LogDirectory => _logDirectory;

    /// <summary>How long the file is left alone after a failure before the next attempt.</summary>
    internal TimeSpan RetryInterval => _retryAfter;

    /// <summary>False while the file refuses writes (from a failed write until the next one succeeds).</summary>
    public bool Writable { get { lock (_lock) return !_failing; } }

    /// <summary>Lines not written since the file last took a write (or since the start).</summary>
    public long Dropped { get { lock (_lock) return _dropped; } }

    /// <summary>Lines not written over the process lifetime.</summary>
    public long TotalDropped { get { lock (_lock) return _totalDropped; } }

    /// <summary>The last error the file gave (type and message), kept after recovery; null if it never failed.</summary>
    public string? LastError { get { lock (_lock) return _lastError; } }

    private static string DefaultLogDirectory(string appName)
        => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), appName, "Logs");

    /// <summary>Writes the line. Never throws, whatever the file system does.</summary>
    public void Write(LogEntry entry)
    {
        try
        {
            WriteCore(entry);
        }
        catch (Exception)
        {
            // Formatting or the clock failing is no reason to take the caller down either; the line is simply lost.
            try { lock (_lock) CountDrop(entry.Timestamp); } catch (Exception) { /* nothing left to do */ }
        }
    }

    private void WriteCore(LogEntry entry)
    {
        var dateStr = entry.Timestamp.LocalDateTime.ToString("yyyy-MM-dd");
        lock (_lock)
        {
            // While the disk refuses, try again only every few seconds: each failed attempt is a syscall nobody can use.
            if (_failing && _time.GetElapsedTime(_failedAt) < _retryAfter)
            {
                CountDrop(entry.Timestamp);
                return;
            }

            try
            {
                var text = FormatEntry(entry);
                if (_failing && _dropped > 0)
                    text = FormatEntry(GapNotice(entry)) + Environment.NewLine + text;
                var stream = EnsureStream(dateStr, out var prefix);
                var bytes = Utf8.GetBytes(prefix + text + Environment.NewLine);
                stream.Write(bytes, 0, bytes.Length);
                stream.Flush();
            }
            catch (Exception error)
            {
                Fail(error);
                CountDrop(entry.Timestamp);
                return;
            }

            // Only now is the gap closed: a notice that failed along with its line stays owed.
            _failing = false;
            _dropped = 0;
            _firstDroppedAt = null;
        }
    }

    public void AttachTo(LogService logService)
    {
        logService.OnLogEntry += Write;
    }

    public async ValueTask DisposeAsync()
    {
        lock (_lock)
        {
            DiscardStream();
        }
        await ValueTask.CompletedTask;
        GC.SuppressFinalize(this);
    }

    /// <summary>
    /// The stream for <paramref name="dateStr"/>, opened if need be. <paramref name="prefix"/> is a line break when the
    /// file was left mid-line by a write that failed part way, so the next line does not start glued to that fragment.
    /// </summary>
    private Stream EnsureStream(string dateStr, out string prefix)
    {
        prefix = "";
        if (_currentDate == dateStr && _stream is not null) return _stream;

        DiscardStream();
        var filePath = Path.Combine(_logDirectory, $"{dateStr}.log");
        var stream = _openStream(filePath);
        _stream = stream;
        _currentDate = dateStr;

        if (_checkTail)
        {
            // An unreadable tail is not a reason to fail: a spare line break is the cheaper mistake.
            bool clean;
            try { clean = _endsWithNewline(filePath); } catch (Exception) { clean = false; }
            if (!clean) prefix = Environment.NewLine;
            _checkTail = false;
        }

        CleanupOldFiles();
        return stream;
    }

    private void Fail(Exception error)
    {
        _failing = true;
        _checkTail = true;
        _failedAt = _time.GetTimestamp();
        _lastError = $"{error.GetType().Name}: {error.Message}";
        DiscardStream();
    }

    /// <summary>Drops the stream and forgets the day, whatever closing it does: a flush that fails here must not escape.</summary>
    private void DiscardStream()
    {
        var stream = _stream;
        _stream = null;
        _currentDate = null;
        try { stream?.Dispose(); }
        catch (Exception) { /* closing a stream that already failed; nothing is buffered in it */ }
    }

    private void CountDrop(DateTimeOffset at)
    {
        _dropped++;
        _totalDropped++;
        _firstDroppedAt ??= at;
    }

    private LogEntry GapNotice(LogEntry current) => new()
    {
        Id = "log-gap",
        Timestamp = _time.GetUtcNow(),
        Level = LogLevel.Warn,
        Category = "log",
        Source = current.Source,
        Message = $"{_dropped} log line(s) from {_firstDroppedAt?.LocalDateTime:HH:mm:ss} on were not written to this file because it refused writes ({_lastError}). "
            + "They are in the in-memory log if it still holds them.",
    };

    // Unbuffered: a line is one write, so a failed one leaves nothing behind in a buffer to be written again later.
    private static FileStream OpenFile(string path)
        => new(path, FileMode.Append, FileAccess.Write, FileShare.ReadWrite, bufferSize: 0);

    private static bool FileEndsWithNewline(string path)
    {
        using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        if (file.Length == 0) return true;
        file.Seek(-1, SeekOrigin.End);
        return file.ReadByte() == '\n';
    }

    /// <summary>
    /// Keeps the newest <c>_maxFiles</c> daily logs by date, not by name: sorting names kept a file named for a future
    /// day (written while the clock was wrong) ahead of every real day, forever. Files whose name is not a date are
    /// not this logger's and are left alone.
    /// </summary>
    private void CleanupOldFiles()
    {
        List<(string Path, DateTime? Date)> files;
        try
        {
            var now = DateTime.Now;
            files = Directory.GetFiles(_logDirectory, "*.log")
                .Select(path => (Path: path, Date: DailyLogDate(path, now)))
                .Where(file => file.Date is not null)
                .OrderByDescending(file => file.Date)
                .ThenByDescending(file => file.Path, StringComparer.Ordinal)
                .Skip(_maxFiles)
                .ToList();
        }
        catch (Exception)
        {
            return; // best effort, like the deletes below: a failed listing must not fail the write that rotated
        }

        foreach (var (file, _) in files)
        {
            try { File.Delete(file); }
            catch { /* best effort */ }
        }
    }

    /// <summary>
    /// The day a daily log belongs to: its name, unless that is more than a day ahead. Then its write time, unless
    /// that is ahead too, in which case nothing places it and it goes first. Null when the name is not a date.
    /// </summary>
    internal static DateTime? DailyLogDate(string path, DateTime now)
    {
        if (!DateTime.TryParseExact(Path.GetFileNameWithoutExtension(path), "yyyy-MM-dd",
                CultureInfo.InvariantCulture, DateTimeStyles.None, out var named))
            return null;
        var tomorrow = now.AddDays(1);
        if (named <= tomorrow) return named;
        try
        {
            var written = File.GetLastWriteTime(path);
            return written <= tomorrow ? written.Date : DateTime.MinValue;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return DateTime.MinValue;
        }
    }

    private static string FormatEntry(LogEntry entry)
    {
        var ts = entry.Timestamp.LocalDateTime.ToString("HH:mm:ss.fff");
        var level = entry.Level.ToWireString().ToUpperInvariant().PadRight(8);
        var tag = entry.Tag is not null ? $"[{entry.Tag}] " : "";
        var line = $"{ts} {level} {tag}{entry.Category}: {entry.Message}";

        if (entry.StackTrace is not null)
            line += Environment.NewLine + entry.StackTrace;

        return line;
    }
}
