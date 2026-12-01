using System.Diagnostics;
using Microsoft.Data.Sqlite;
using RedBamboo.AppHost.Telemetry.FlightRecorder;

namespace RedBamboo.AppHost.Telemetry;

/// <summary>
/// The size ceiling of the database file (<see cref="TelemetryOptions.MaxDatabaseBytes"/>), giving the freed space
/// back to the file system, and the one-time conversion of files made without auto-vacuum.
/// </summary>
public partial class TelemetryService
{
    internal enum ConversionState { NotNeeded, Disabled, Pending, Running, Done, Failed }

    /// <summary>The new file while it is built; it takes the database's name only when complete.</summary>
    internal const string ConvertingSuffix = ".converting";

    /// <summary>The old file between the two renames of the swap; deleted once the new one is in place.</summary>
    internal const string OldSuffix = ".old";

    /// <summary>Pages released per <c>incremental_vacuum</c> step (8 MB at 4 KB pages), each its own short write transaction.</summary>
    internal const int VacuumStepPages = 2_000;

    /// <summary>A size trim stops once the file is under this fraction of the budget, so it does not run again a minute later.</summary>
    private const double TrimTargetFraction = 0.9;

    private const int RecorderTrimSamples = 1_000;
    private const int ConversionCopyChunkRows = 20_000;

    /// <summary>
    /// Pause between a trim's transactions. SQLite's lock is not fair: a writer waiting for it polls at most every
    /// 100 ms, so a window shorter than that is one it can miss for as long as the trim runs (measured: 15 s with 20 ms).
    /// </summary>
    internal static TimeSpan TrimYield { get; set; } = TimeSpan.FromMilliseconds(120);

    private readonly object _maintenance = new();
    private readonly string? _recoveryNote;
    private int _conversion;
    private long _rowsRemovedForSize;
    private int _swapRetries;
    private long _lastSizeFailureLog = long.MinValue;
    private long _lastConversionFailureLog = long.MinValue;

    internal ConversionState Conversion => (ConversionState)Volatile.Read(ref _conversion);

    /// <summary>
    /// Whether the one-time conversion of an old file (made without auto-vacuum) ran: <c>not_needed</c> (the file was
    /// made with it), <c>disabled</c> (no budget), <c>pending</c>, <c>running</c>, <c>done</c> or <c>failed</c>
    /// (retried with the daily cleanup).
    /// </summary>
    public string DatabaseConversion => Conversion switch
    {
        ConversionState.NotNeeded => "not_needed",
        ConversionState.Disabled => "disabled",
        ConversionState.Pending => "pending",
        ConversionState.Running => "running",
        ConversionState.Done => "done",
        _ => "failed",
    };

    /// <summary>Size of the database file on disk now (the write-ahead log is not counted).</summary>
    public long DatabaseBytes
    {
        get
        {
            try { return File.Exists(_dbPath) ? new FileInfo(_dbPath).Length : 0; }
            catch (IOException) { return 0; }
        }
    }

    /// <summary>Rows removed to keep the file under its budget since start (requests, and flight recorder rows as a last resort).</summary>
    public long RowsRemovedForSize => Interlocked.Read(ref _rowsRemovedForSize);

    /// <summary>The longest single maintenance statement (a delete chunk or a vacuum step) of the last trim: how long the write lock was held at once.</summary>
    internal TimeSpan LongestMaintenanceStatement { get; private set; }

    /// <summary>Longest time the conversion held every user of the file out, in the last conversion; tests and measurements.</summary>
    internal TimeSpan LastConversionGateHold { get; private set; }

    /// <summary>Times the swap waited 100 ms for another process to let go of the file; measurements.</summary>
    internal int SwapRetries => Volatile.Read(ref _swapRetries);

    /// <summary>What start-up did about a conversion the last process left unfinished; null when there was none.</summary>
    internal string? RecoveryNote => _recoveryNote;

    private bool IsLegacyFile()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        return Pragma(conn, "auto_vacuum") == 0;
    }

    /// <summary>A connection of its own, not pooled: it is closed when the work is done, never left holding the file.</summary>
    private SqliteConnection OpenMaintenanceConnection()
    {
        var conn = new SqliteConnection(_connectionString + ";Pooling=False");
        try
        {
            conn.Open();
            // After a checkpoint the log is cut back to this size instead of staying as big as the trim made it.
            Exec(conn, "PRAGMA journal_size_limit=33554432");
            // A trim can be redone, so its commits do not wait for an fsync each (as the flight recorder's writer
            // does); the checkpoint syncs. A lost power cut costs a chunk's delete, never the database.
            Exec(conn, "PRAGMA synchronous=NORMAL");
            return conn;
        }
        catch
        {
            conn.Dispose();
            throw;
        }
    }

    private static long Pragma(SqliteConnection conn, string name)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "PRAGMA " + name;
        return Convert.ToInt64(cmd.ExecuteScalar());
    }

    private static void Exec(SqliteConnection conn, string sql)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        cmd.ExecuteNonQuery();
    }

    private static long? ScalarOrNull(SqliteConnection conn, string sql, params (string, object)[] parameters)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters) cmd.Parameters.AddWithValue(name, value);
        var result = cmd.ExecuteScalar();
        return result is null or DBNull ? null : Convert.ToInt64(result);
    }

    /// <summary>Used bytes (the pages not on the free list) and total bytes of a database in a connection.</summary>
    private static (long Used, long Total) Sizes(SqliteConnection conn, string schema = "main")
    {
        var pageSize = Pragma(conn, $"{schema}.page_size");
        var pages = Pragma(conn, $"{schema}.page_count");
        var free = Pragma(conn, $"{schema}.freelist_count");
        return ((pages - free) * pageSize, pages * pageSize);
    }

    // ---------------------------------------------------------------------------------------------------------
    // The ceiling

    /// <summary>
    /// Brings the file under <see cref="TelemetryOptions.MaxDatabaseBytes"/> when it is over: oldest request rows first,
    /// in chunks that each hold the write lock briefly and leave it free between them, then the freed pages go back to
    /// the file system. The flight recorder's tables are touched only once no request row is left. The check itself
    /// reads two header counters. The number of rows removed.
    /// </summary>
    internal long EnforceSizeBudget()
    {
        var budget = _options.MaxDatabaseBytes;
        if (budget <= 0) return 0;

        lock (_maintenance)
        {
            if (_cts.IsCancellationRequested) return 0;
            using var conn = OpenMaintenanceConnection();

            // A file made without auto-vacuum cannot give pages back: its trim waits for the conversion, or
            // it would delete every row and stay as big as it is.
            if (Pragma(conn, "auto_vacuum") == 0) return Conversion == ConversionState.Failed ? HoldLegacySize(conn) : 0;
            var (_, total) = Sizes(conn);
            if (total <= budget) return 0;

            var target = (long)(budget * TrimTargetFraction);
            var sw = Stopwatch.StartNew();
            var longest = TimeSpan.Zero;
            long requestRows = 0, recorderRows = 0;
            var exhausted = false;

            for (var round = 0; round < 4 && !exhausted && !_cts.IsCancellationRequested; round++)
            {
                while (Sizes(conn).Used > target && !_cts.IsCancellationRequested)
                {
                    var statement = Stopwatch.StartNew();
                    var deleted = DeleteOldestRequests(conn, CleanupChunkRows);
                    if (deleted > 0) requestRows += deleted;
                    else if (Recorder.Store.TrimOldest(RecorderTrimSamples) is var trimmed and > 0) recorderRows += trimmed;
                    else { exhausted = true; break; }
                    if (statement.Elapsed > longest) longest = statement.Elapsed;
                    Thread.Sleep(TrimYield);
                }

                ReleaseFreePages(conn, ref longest);
                if (Sizes(conn).Total <= target) break;
            }
            LongestMaintenanceStatement = longest;

            Exec(conn, "PRAGMA wal_checkpoint(PASSIVE)");
            var removed = requestRows + recorderRows;
            if (removed > 0)
            {
                Interlocked.Add(ref _rowsRemovedForSize, removed);
                var after = Sizes(conn).Total;
                _log?.Info("telemetry", $"Telemetry database over its size budget ({total / 1_048_576} MB > {budget / 1_048_576} MB): " +
                    $"removed {requestRows} oldest request rows" +
                    (recorderRows > 0 ? $" and {recorderRows} flight recorder rows (no request rows left)" : "") +
                    $" in {sw.Elapsed.TotalSeconds:F1} s, {after / 1_048_576} MB now.");
            }
            return removed;
        }
    }

    /// <summary>Free pages a legacy file keeps while its conversion has failed: new rows reuse them instead of growing the file.</summary>
    internal const long LegacyMinFreePages = 2_000;

    /// <summary>
    /// A file made without auto-vacuum whose conversion failed cannot shrink, but it must stop growing (the likeliest
    /// reason for the failure is a nearly full disk): when its free list runs low the oldest request rows go, in the
    /// usual chunks and pauses, until it is back above <see cref="LegacyMinFreePages"/>. No vacuum, no size target.
    /// </summary>
    private long HoldLegacySize(SqliteConnection conn)
    {
        long removed = 0;
        while (Pragma(conn, "freelist_count") < LegacyMinFreePages && !_cts.IsCancellationRequested)
        {
            var deleted = DeleteOldestRequests(conn, CleanupChunkRows);
            if (deleted == 0) break;
            removed += deleted;
            Thread.Sleep(TrimYield);
        }
        if (removed > 0)
        {
            Interlocked.Add(ref _rowsRemovedForSize, removed);
            _log?.Info("telemetry", $"Telemetry database could not be converted and cannot shrink: removed {removed} oldest request rows " +
                "so that new rows reuse their pages and the file stops growing.");
        }
        return removed;
    }

    private static int DeleteOldestRequests(SqliteConnection conn, int rows)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM requests WHERE id IN (SELECT id FROM requests ORDER BY id LIMIT @rows)";
        cmd.Parameters.AddWithValue("@rows", rows);
        return cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// Hands the free pages of a file made with incremental auto-vacuum back to the file system, in steps of
    /// <see cref="VacuumStepPages"/>, each its own transaction and followed by a checkpoint (in WAL mode the file
    /// only shrinks when the log is checkpointed). Pages released; 0 for a file without auto-vacuum.
    /// </summary>
    private long ReleaseFreePages(SqliteConnection conn)
    {
        var longest = TimeSpan.Zero;
        return ReleaseFreePages(conn, ref longest);
    }

    private long ReleaseFreePages(SqliteConnection conn, ref TimeSpan longest)
    {
        if (Pragma(conn, "auto_vacuum") == 0) return 0;
        long released = 0;
        while (!_cts.IsCancellationRequested)
        {
            var free = Pragma(conn, "freelist_count");
            if (free == 0) break;
            var step = Stopwatch.StartNew();
            Exec(conn, $"PRAGMA incremental_vacuum({VacuumStepPages})");
            if (step.Elapsed > longest) longest = step.Elapsed;
            Exec(conn, "PRAGMA wal_checkpoint(PASSIVE)");
            var left = Pragma(conn, "freelist_count");
            if (left >= free) break;
            released += free - left;
            if (left == 0) break;
            Thread.Sleep(TrimYield);
        }
        return released;
    }

    /// <summary>The cheap check between the daily cleanups; a failure is counted and logged at most once an hour.</summary>
    internal void SizeCheckOrLog()
    {
        try
        {
            EnforceSizeBudget();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var failures = Interlocked.Increment(ref _cleanupFailures);
            if (ShouldLog(ref _lastSizeFailureLog))
                _log?.Warn("telemetry", $"Telemetry size check failed ({failures} cleanup failures so far), retried in a minute: {ex.GetType().Name}: {ex.Message}");
        }
    }

    // ---------------------------------------------------------------------------------------------------------
    // The one-time conversion

    internal void ConvertOrLog()
    {
        try
        {
            ConvertDatabase();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            if (ShouldLog(ref _lastConversionFailureLog))
                _log?.Warn("telemetry", $"Telemetry database conversion failed, retried with the next daily cleanup: {ex.GetType().Name}: {ex.Message}");
        }
    }

    /// <summary>
    /// Replaces a file made without auto-vacuum with a new one made with it that holds the flight recorder rows inside
    /// their age limit and the newest request rows that fit the budget. A full VACUUM would need the old file's size
    /// in free disk and hold the lock for minutes; this needs about the budget and holds the gate for the last
    /// catch-up and one rename. It refuses to start when the volume cannot hold the new file with a margin. The steps,
    /// and what the next start does when the process dies in one (see <see cref="RecoverInterruptedConversion"/>):
    /// <list type="number">
    /// <item><description>Build <c>telemetry.db.converting</c> beside the database, reading the old file through ATTACH in
    /// short transactions while the writers carry on. Crash: the half-built file is deleted at the next start.</description></item>
    /// <item><description>Under the gate (every in-process user of the file waits): copy what was written meanwhile, finish
    /// and close the new file, checkpoint the old one and remove its log files.</description></item>
    /// <item><description>Replace <c>telemetry.db</c> by <c>telemetry.db.converting</c> in one atomic rename. Crash before it: the
    /// old file is complete and <c>.converting</c> is deleted. Crash after it: the new file is complete and in place.</description></item>
    /// </list>
    /// </summary>
    /// <returns>True when the file was replaced.</returns>
    internal bool ConvertDatabase()
    {
        lock (_maintenance)
        {
            if (Conversion is not (ConversionState.Pending or ConversionState.Failed)) return false;
            if (_options.MaxDatabaseBytes <= 0 || _cts.IsCancellationRequested) return false;

            Volatile.Write(ref _conversion, (int)ConversionState.Running);
            var converting = _dbPath + ConvertingSuffix;
            var before = DatabaseBytes;
            var sw = Stopwatch.StartNew();
            try
            {
                DeleteDatabaseFiles(converting);
                EnsureRoomForConversion();
                var (requestRows, recorderRows) = BuildAndSwap(converting);
                Volatile.Write(ref _conversion, (int)ConversionState.Done);
                _log?.Info("telemetry", $"Telemetry database converted to incremental auto-vacuum in {sw.Elapsed.TotalSeconds:F1} s: " +
                    $"{before / 1_048_576} MB -> {DatabaseBytes / 1_048_576} MB, kept {requestRows} request rows and {recorderRows} flight recorder rows " +
                    $"(budget {_options.MaxDatabaseBytes / 1_048_576} MB).");
                return true;
            }
            catch (OperationCanceledException)
            {
                Volatile.Write(ref _conversion, (int)ConversionState.Pending);
                DeleteDatabaseFiles(converting);
                return false;
            }
            catch
            {
                Volatile.Write(ref _conversion, (int)ConversionState.Failed);
                DeleteDatabaseFiles(converting);
                throw;
            }
        }
    }

    /// <summary>The new file is written up to the target beside the old one: refuse without that, plus 25 % and 256 MB.</summary>
    private void EnsureRoomForConversion()
    {
        var target = (long)(_options.MaxDatabaseBytes * TrimTargetFraction);
        var needed = target + target / 4 + 256L * 1_048_576;
        var free = (_options.FreeBytes ?? FreeSpaceOf)(_dbPath);
        if (free < needed)
            throw new InvalidOperationException($"not enough free disk for the new file: {free / 1_048_576} MB free, {needed / 1_048_576} MB needed " +
                $"(up to {target / 1_048_576} MB for the file + 25 % + 256 MB); the old file is untouched.");
    }

    /// <summary>Free bytes on the volume that holds <paramref name="path"/>: the longest mount point or drive root that contains it.</summary>
    internal static long FreeSpaceOf(string path)
    {
        var drives = new List<(string Root, long Free)>();
        foreach (var drive in DriveInfo.GetDrives())
        {
            try { drives.Add((drive.RootDirectory.FullName, drive.AvailableFreeSpace)); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
        return FreeSpaceOf(Path.GetFullPath(path), drives,
            OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);
    }

    /// <summary>The longest root that is the path itself or a folder above it (a boundary, not a string prefix: /home is not /homework); 0 when none is.</summary>
    internal static long FreeSpaceOf(string fullPath, IEnumerable<(string Root, long Free)> drives, StringComparison comparison)
    {
        (string Root, long Free)? best = null;
        foreach (var drive in drives)
        {
            if (!Contains(drive.Root, fullPath, comparison)) continue;
            if (best is null || drive.Root.Length > best.Value.Root.Length) best = drive;
        }
        return best?.Free ?? 0;   // unknown volume: no room is assumed
    }

    private static bool Contains(string root, string fullPath, StringComparison comparison)
    {
        if (!fullPath.StartsWith(root, comparison)) return false;
        if (fullPath.Length == root.Length) return true;
        // A root that ends with a separator ("/" or "C:\") contains what follows; "/home" needs one right after it.
        return IsSeparator(root[^1]) || IsSeparator(fullPath[root.Length]);
    }

    private static bool IsSeparator(char c) => c == '/' || c == '\\';

    private (long RequestRows, long RecorderRows) BuildAndSwap(string converting)
    {
        var ct = _cts.Token;
        var budget = _options.MaxDatabaseBytes;
        var target = (long)(budget * TrimTargetFraction);
        var now = DateTimeOffset.UtcNow;
        var requestCutoff = now.AddDays(-_options.RetentionDays).ToString("O");
        var recorderCutoff = FlightRecorderStore.Utc(now.AddDays(-_options.FlightRecorder.RetentionDays));
        var copied = new Dictionary<string, long>();
        long requestRows = 0, recorderRows = 0;
        TelemetryDbGate.Lease? lease = null;
        var gateTimer = new Stopwatch();

        try
        {
            using (var c = new SqliteConnection($"Data Source={converting};Pooling=False"))
            {
                c.Open();
                // Before the first table: it cannot be switched on afterwards. The log files and syncs are off while
                // building: the file is thrown away unless it is complete, and it is flushed once at the end.
                Exec(c, "PRAGMA auto_vacuum=INCREMENTAL");
                Exec(c, "PRAGMA main.journal_mode=MEMORY");
                Exec(c, "PRAGMA synchronous=OFF");
                Exec(c, RequestsTableSql);
                MigrateColumns(c);
                FlightRecorderStore.EnsureSchema(c);
                using (var attach = c.CreateCommand())
                {
                    attach.CommandText = "ATTACH DATABASE @path AS old";
                    attach.Parameters.AddWithValue("@path", _dbPath);
                    attach.ExecuteNonQuery();
                }

                var columns = new Dictionary<string, string>();
                foreach (var table in RecorderTables.Append("requests"))
                    columns[table] = ColumnList(c, table);

                // The flight recorder rows first (small, and all inside their age limit when they fit), then the
                // request rows that fit what is left of the budget.
                foreach (var table in RecorderTables)
                    recorderRows += CopyRows(c, table, columns[table], "AND timestamp >= @cutoff", recorderCutoff, copied, ChunkRowsFor(table), ct);

                var recorderBytes = Sizes(c).Used;
                var pageSize = Pragma(c, "old.page_size");
                var oldUsed = (Pragma(c, "old.page_count") - Pragma(c, "old.freelist_count")) * pageSize;
                var maxId = ScalarOrNull(c, "SELECT MAX(id) FROM old.requests");
                var minId = ScalarOrNull(c, "SELECT MIN(id) FROM old.requests");
                var minIdByAge = ScalarOrNull(c, "SELECT MIN(id) FROM old.requests WHERE timestamp >= @cutoff", ("@cutoff", requestCutoff));
                if (maxId is { } max && minId is { } min && minIdByAge is { } byAge)
                {
                    // Ids are consecutive (rows only leave from the old end), so max - min + 1 is the row count
                    // without a COUNT over 18 GB; the file's used bytes over it is a slightly high bytes per row
                    // (it includes the recorder tables), so the new file lands under the target.
                    var perRow = Math.Max(64, oldUsed / (max - min + 1));
                    var room = target - recorderBytes;
                    var rows = room <= 0 ? 0 : room / perRow;
                    copied["requests"] = Math.Max(byAge, max - rows + 1) - 1;
                    requestRows += CopyRows(c, "requests", columns["requests"], "", null, copied, ConversionCopyChunkRows, ct);
                }

                // The indexes after the rows: sorted bulk builds, smaller and faster than inserting into them.
                Exec(c, """
                    CREATE INDEX IF NOT EXISTS main.idx_requests_timestamp ON requests(timestamp);
                    CREATE INDEX IF NOT EXISTS main.idx_requests_route ON requests(route_pattern);
                    CREATE INDEX IF NOT EXISTS main.idx_requests_duration ON requests(duration_ms);
                    CREATE INDEX IF NOT EXISTS main.idx_requests_execution ON requests(execution_id);
                    """);

                // The estimate was high on purpose; if it was still short, drop the oldest copied rows here, where
                // nobody waits for the lock.
                var trimmed = 0L;
                while (Sizes(c).Used > target)
                {
                    ct.ThrowIfCancellationRequested();
                    var n = DeleteOldestRequests(c, ConversionCopyChunkRows);
                    if (n == 0) break;
                    trimmed += n;
                }
                requestRows -= trimmed;
                if (trimmed > 0) Exec(c, "PRAGMA main.incremental_vacuum");

                // What the writers stored meanwhile, still without holding anyone up.
                for (var pass = 0; pass < 5; pass++)
                {
                    var (r, f) = CopyNewRows(c, columns, recorderCutoff, copied, ct);
                    requestRows += r;
                    recorderRows += f;
                    if (r + f < 2_000) break;
                }

                // The bulk of the file reaches the disk now, so the flush under the gate has only the last rows to do.
                using (var early = new FileStream(converting, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite))
                    early.Flush(true);

                lease = _gate.TryEnterExclusive(TimeSpan.FromSeconds(30))
                    ?? throw new TimeoutException("Readers or writers of the telemetry database did not leave it within 30 s.");
                gateTimer.Start();

                var (lastRequests, lastRecorder) = CopyNewRows(c, columns, recorderCutoff, copied, CancellationToken.None);
                requestRows += lastRequests;
                recorderRows += lastRecorder;

                // AUTOINCREMENT never hands out an id the old file did: carry its counter over.
                var oldSequence = ScalarOrNull(c, "SELECT seq FROM old.sqlite_sequence WHERE name = 'requests'") ?? 0;
                var newMax = ScalarOrNull(c, "SELECT MAX(id) FROM main.requests") ?? 0;
                Exec(c, "DELETE FROM main.sqlite_sequence WHERE name = 'requests'");
                using (var seq = c.CreateCommand())
                {
                    seq.CommandText = "INSERT INTO main.sqlite_sequence (name, seq) VALUES ('requests', @seq)";
                    seq.Parameters.AddWithValue("@seq", Math.Max(oldSequence, newMax));
                    seq.ExecuteNonQuery();
                }

                Exec(c, "DETACH DATABASE old");
                Exec(c, "PRAGMA main.journal_mode=WAL");
                Exec(c, "PRAGMA wal_checkpoint(TRUNCATE)");
            }

            // Complete and closed (no log file left): flush it to the disk before it can take the database's name.
            using (var flush = new FileStream(converting, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite))
                flush.Flush(true);

            SwapFiles(converting);
            return (requestRows, recorderRows);
        }
        finally
        {
            if (gateTimer.IsRunning) LastConversionGateHold = gateTimer.Elapsed;
            lease?.Dispose();
        }
    }

    /// <summary>Under the exclusive gate: nobody in this process has the file open, then two renames.</summary>
    private void SwapFiles(string converting)
    {
        // Every connection the process holds on the old file goes first: the recorder's long-lived writer and the pool.
        Recorder.Store.ResetWriter();
        using (var pooled = new SqliteConnection(_connectionString))
            SqliteConnection.ClearPool(pooled);

        // Its log folded into it and gone: a log left beside the new file would be replayed into it.
        using (var old = OpenMaintenanceConnection())
        {
            RetryWhileInUse(() =>
            {
                using var checkpoint = old.CreateCommand();
                checkpoint.CommandText = "PRAGMA wal_checkpoint(TRUNCATE)";
                using var result = checkpoint.ExecuteReader();
                if (result.Read() && result.GetInt64(0) != 0)
                    throw new IOException("The telemetry database could not be checkpointed: another process is reading it.");
            });
        }
        foreach (var sidecar in new[] { _dbPath + "-wal", _dbPath + "-shm" })
            RetryWhileInUse(() => File.Delete(sidecar));

        // One atomic replace (rename(2) on Linux, MoveFileEx with replace on Windows): the name never stands free,
        // so nothing can create an empty database under it, and a failure leaves the old file exactly as it was.
        // On Windows it fails while another process has the old file open, hence the retry.
        var replace = _options.ReplaceFile ?? ((from, to) => File.Move(from, to, overwrite: true));
        RetryWhileInUse(() => replace(converting, _dbPath));
    }

    /// <summary>A reader in another process (RedLeaf reads RedCompute's file) may hold the file for the length of a query.</summary>
    private void RetryWhileInUse(Action action)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                action();
                return;
            }
            catch (Exception ex) when ((ex is IOException or UnauthorizedAccessException) && attempt < 20)
            {
                // Windows answers access denied, not a sharing violation, for a file whose delete is pending.
                Interlocked.Increment(ref _swapRetries);
                Thread.Sleep(100);
            }
        }
    }

    private static readonly string[] RecorderTables = ["process_samples", "process_group_samples", "stall_events"];

    private static int ChunkRowsFor(string table) => table == "process_group_samples" ? 50_000 : 10_000;

    private static string ColumnList(SqliteConnection c, string table)
    {
        var names = new List<string>();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"PRAGMA main.table_info({table})";
        using var reader = cmd.ExecuteReader();
        while (reader.Read()) names.Add(reader.GetString(1));
        return string.Join(", ", names);
    }

    /// <summary>The rows written to the old file since the last copy, all four tables.</summary>
    private (long Requests, long Recorder) CopyNewRows(SqliteConnection c, Dictionary<string, string> columns,
        string recorderCutoff, Dictionary<string, long> copied, CancellationToken ct)
    {
        long recorder = 0;
        foreach (var table in RecorderTables)
            recorder += CopyRows(c, table, columns[table], "AND timestamp >= @cutoff", recorderCutoff, copied, ChunkRowsFor(table), ct);
        var requests = CopyRows(c, "requests", columns["requests"], "", null, copied, ConversionCopyChunkRows, ct);
        return (requests, recorder);
    }

    /// <summary>
    /// Copies rows of <c>old.table</c> with an id above the last copied one, ids kept, in transactions of
    /// <paramref name="chunk"/> rows; the old file is only ever read, one short statement at a time.
    /// </summary>
    private static long CopyRows(SqliteConnection c, string table, string columns, string filter, string? cutoff,
        Dictionary<string, long> copied, int chunk, CancellationToken ct)
    {
        long total = 0;
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            using var tx = c.BeginTransaction();
            int n;
            using (var cmd = c.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = $"INSERT INTO main.{table} ({columns}) SELECT {columns} FROM old.{table} " +
                    $"WHERE id > @after {filter} ORDER BY id LIMIT @chunk";
                cmd.Parameters.AddWithValue("@after", copied.TryGetValue(table, out var last) ? last : long.MinValue);
                cmd.Parameters.AddWithValue("@chunk", chunk);
                if (cutoff is not null) cmd.Parameters.AddWithValue("@cutoff", cutoff);
                n = cmd.ExecuteNonQuery();
            }
            if (n > 0)
            {
                using var max = c.CreateCommand();
                max.Transaction = tx;
                max.CommandText = $"SELECT MAX(id) FROM main.{table}";
                copied[table] = Convert.ToInt64(max.ExecuteScalar());
            }
            tx.Commit();
            total += n;
            if (n < chunk) return total;
        }
    }

    // ---------------------------------------------------------------------------------------------------------
    // Start-up

    /// <summary>
    /// Settles what a conversion left, before anything opens the file. The conversion replaces the database in one atomic
    /// rename, so the only state a kill leaves is <c>.converting</c> beside a complete database, and that is deleted. A
    /// <c>.old</c> can only come from an earlier build that swapped with two renames; it is deleted only when the file
    /// that keeps the database name is known to be complete (it has the requests table). A database that is missing
    /// or empty (something created it in the gap) is replaced by the best complete file: <c>.converting</c> when it is
    /// complete, else <c>.old</c>. Never deletes the only complete copy.
    /// </summary>
    internal static string? RecoverInterruptedConversion(string dbPath)
    {
        var converting = dbPath + ConvertingSuffix;
        var old = dbPath + OldSuffix;
        if (!File.Exists(converting) && !File.Exists(old)) return null;

        string? note = null;
        try
        {
            if (File.Exists(old))
            {
                if (HasRequestsTable(dbPath))
                {
                    DeleteDatabaseFiles(old);
                    note = "Telemetry database conversion left an old file beside a complete database; deleted it.";
                }
                else if (HasRequestsTable(old))
                {
                    // The name holds nothing: missing, or an empty file created in the gap of an earlier two-rename swap.
                    var source = File.Exists(converting) && HasRequestsTable(converting) ? converting : old;
                    DeleteIfExists(dbPath + "-wal");
                    DeleteIfExists(dbPath + "-shm");
                    DeleteIfExists(source + "-wal");
                    DeleteIfExists(source + "-shm");
                    File.Move(source, dbPath, overwrite: true);
                    if (source != old) DeleteDatabaseFiles(old);   // the name now holds a complete copy
                    note = $"Telemetry database conversion left no complete database; restored it from {Path.GetFileName(source)}.";
                }
                else
                {
                    note = "Telemetry database conversion left an old file that is not a complete database; kept it beside the database.";
                }
            }

            if (File.Exists(converting) && HasRequestsTable(dbPath))
            {
                DeleteDatabaseFiles(converting);
                note ??= "Telemetry database conversion was interrupted; discarded the new file it was building.";
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            note = $"Telemetry database conversion recovery failed ({ex.Message}); the leftover files stay beside the database.";
        }
        return note;
    }

    /// <summary>True for a readable database file with the requests table; opened read-only, never creates anything.</summary>
    private static bool HasRequestsTable(string path)
    {
        try
        {
            if (!File.Exists(path) || new FileInfo(path).Length == 0) return false;
            using var conn = new SqliteConnection($"Data Source={path};Mode=ReadOnly;Pooling=False");
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'requests'";
            return Convert.ToInt64(cmd.ExecuteScalar()) == 1;
        }
        catch (SqliteException)
        {
            return false;
        }
    }

    private static void DeleteIfExists(string path)
    {
        if (File.Exists(path)) File.Delete(path);
    }

    /// <summary>A database file and its log, shared-memory and journal files; what cannot be deleted now is left for the next start.</summary>
    private static void DeleteDatabaseFiles(string path)
    {
        foreach (var file in new[] { path, path + "-wal", path + "-shm", path + "-journal" })
        {
            try { File.Delete(file); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
    }
}
