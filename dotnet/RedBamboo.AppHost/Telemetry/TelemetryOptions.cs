using RedBamboo.AppHost.Telemetry.FlightRecorder;

namespace RedBamboo.AppHost.Telemetry;

public class TelemetryOptions
{
    public required string AppName { get; set; }
    public int RetentionDays { get; set; } = 30;
    public string? DbPath { get; set; }
    public List<string> ExcludePathPrefixes { get; set; } = ["/ws"];
    public bool ExcludeStaticFiles { get; set; } = true;

    /// <summary>
    /// Open a <see cref="RequestDbTiming"/> per tracked request and store its sum as <c>db_ms</c> /
    /// <c>db_count</c>, with <c>db;dur=</c> in Server-Timing. Only useful when the host's database
    /// layer reports to it (RedLeaf: its EF Core interceptor), so off unless the host turns it on.
    /// </summary>
    public bool RecordDatabaseTime { get; set; }

    /// <summary>
    /// Ceiling for the database file, in bytes, on top of the age rules. <b>Off (0) unless the host sets it</b>: 0 or
    /// negative means no ceiling and no conversion, and the file only ever grows, as before. Setting it is one-way for
    /// an existing file: the first time, a file made without auto-vacuum is replaced by a new one that keeps only the
    /// newest request rows that fit the budget, and every older row is dropped for good (the flight recorder rows
    /// inside their age limit are kept). From then on, over the budget the oldest request rows are removed (in chunks)
    /// until the file is back under 90 % of it and the freed pages are returned to the file system. 512 MB
    /// (<c>512L * 1024 * 1024</c>) is the recommended value for a server with a small disk.
    /// </summary>
    public long MaxDatabaseBytes { get; set; }

    /// <summary>How often the file size is compared with <see cref="MaxDatabaseBytes"/> between the daily cleanups.</summary>
    internal TimeSpan SizeCheckInterval { get; set; } = TimeSpan.FromMinutes(1);

    /// <summary>How long after the service starts the one-time conversion of an old file begins.</summary>
    internal TimeSpan ConversionDelay { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>Tests: free bytes of the volume holding a path; null reads the real one.</summary>
    internal Func<string, long>? FreeBytes { get; set; }

    /// <summary>Tests: the atomic replace of the database by the converted file (from, to); null is <c>File.Move(from, to, overwrite: true)</c>.</summary>
    internal Action<string, string>? ReplaceFile { get; set; }

    /// <summary>Tests: false leaves the background cleanup, size checks and conversion off so they can be driven by hand.</summary>
    internal bool BackgroundMaintenance { get; set; } = true;

    /// <summary>Process samples written beside the request rows (see <see cref="FlightRecorderOptions"/>).</summary>
    public FlightRecorderOptions FlightRecorder { get; set; } = new();
}
