using System.Diagnostics;
using Microsoft.Data.Sqlite;
using RedBamboo.AppHost.Telemetry;
using RedBamboo.AppHost.Telemetry.FlightRecorder;

// run <dir> <legacyMb> <budgetMb> <gentle|tight|pooled>
//   Builds an old-style (no auto-vacuum) telemetry.db of about <legacyMb> in <dir>, starts a reader process on it and
//   converts it in this process while a writer inserts. The reader is `new TelemetryReader(path)` (GetTotalCount and
//   Query) in a loop: gentle = every 20 ms, tight = back to back, pooled = one pooled connection kept open the whole
//   time (what an older RedLeaf build holds during a mixed-version moment).
// reader <path> <log> <mode>   the child process.
if (args.Length > 0 && args[0] == "reader") return Reader(args[1], args[2], args[3]);
if (args.Length == 5 && args[0] == "run") return await Run(args[1], long.Parse(args[2]), long.Parse(args[3]), args[4]);
Console.Error.WriteLine("usage: run <dir> <legacyMb> <budgetMb> <gentle|tight|pooled>");
return 2;

static int Reader(string path, string logFile, string mode)
{
    var stop = Path.Combine(Path.GetDirectoryName(path)!, "stop");
    var release = Path.Combine(Path.GetDirectoryName(path)!, "release");
    using var log = new StreamWriter(logFile) { AutoFlush = true };
    SqliteConnection? pooled = null;
    if (mode == "pooled")
    {
        pooled = new SqliteConnection($"Data Source={path}");
        pooled.Open();
    }
    var reader = new TelemetryReader(path);
    while (!File.Exists(stop))
    {
        if (pooled is not null && File.Exists(release)) { pooled.Dispose(); SqliteConnection.ClearAllPools(); pooled = null; log.WriteLine($"{DateTime.UtcNow.Ticks}\tNOTE\tpooled connection released"); }
        try
        {
            long count;
            if (pooled is not null)
            {
                using var cmd = pooled.CreateCommand();
                cmd.CommandText = "SELECT COUNT(*) FROM requests";
                count = Convert.ToInt64(cmd.ExecuteScalar());
            }
            else
            {
                count = reader.GetTotalCount();
                reader.Query(new TelemetryQueryParams { Limit = 1 });
            }
            log.WriteLine($"{DateTime.UtcNow.Ticks}\t{count}\t");
        }
        catch (Exception ex)
        {
            log.WriteLine($"{DateTime.UtcNow.Ticks}\tERR\t{ex.GetType().Name}: {ex.Message.ReplaceLineEndings(" ")}");
        }
        if (mode != "tight") Thread.Sleep(20);
    }
    return 0;
}

static async Task<int> Run(string dir, long legacyMb, long budgetMb, string mode)
{
    if (Directory.Exists(dir)) Directory.Delete(dir, true);
    Directory.CreateDirectory(dir);
    var db = Path.Combine(dir, "telemetry.db");
    Fill(db, legacyMb * 1024 * 1024);
    Console.WriteLine($"[{Os()}] legacy file {new FileInfo(db).Length / 1048576} MB, budget {budgetMb} MB, reader mode {mode}");

    var logFile = Path.Combine(dir, "reader.log");
    var psi = new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false };
    if (Path.GetFileNameWithoutExtension(Environment.ProcessPath!) == "dotnet") psi.ArgumentList.Add(typeof(Program).Assembly.Location);
    foreach (var a in new[] { "reader", db, logFile, mode }) psi.ArgumentList.Add(a);
    using var child = Process.Start(psi)!;
    await Task.Delay(1500);

    var telemetry = new TelemetryService(new TelemetryOptions
    {
        AppName = "Probe", DbPath = db, MaxDatabaseBytes = budgetMb * 1024 * 1024, BackgroundMaintenance = false,
        FlightRecorder = new FlightRecorderOptions { ProcessSampler = false, StallDetector = false },
    });
    var stopWriter = false; long written = 0;
    var writer = new Thread(() =>
    {
        while (!Volatile.Read(ref stopWriter)) { telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/live", StatusCode = 200, DurationMs = 1 }); written++; Thread.Sleep(20); }
    });
    writer.Start();
    await Task.Delay(1000);

    var attempts = new List<string>();
    var windows = new List<(int N, DateTime Start, DateTime End, string Outcome)>();
    var logLines = new List<(DateTime At, string Text)>();
    var log = new RedBamboo.AppHost.Logging.LogService(new RedBamboo.AppHost.Logging.LogServiceOptions { Source = "probe" });
    log.OnLogEntry += e => { lock (logLines) logLines.Add((DateTime.UtcNow, $"{e.Level}: {e.Message}")); };
    telemetry.AttachLog(log);
    DateTime? swapAt = null;
    for (var attempt = 1; attempt <= 4; attempt++)
    {
        if (attempt == 4 && mode == "pooled") File.WriteAllText(Path.Combine(dir, "release"), "x");
        var sw = Stopwatch.StartNew();
        var startedAt = DateTime.UtcNow;
        try
        {
            var done = telemetry.ConvertDatabase();
            windows.Add((attempt, startedAt, DateTime.UtcNow, "converted"));
            attempts.Add($"attempt {attempt}: converted={done} in {sw.Elapsed.TotalSeconds:F1}s, gate held {telemetry.LastConversionGateHold.TotalMilliseconds:F0} ms, swap waits so far {telemetry.SwapRetries} x 100 ms, state {telemetry.DatabaseConversion}");
            if (done) { swapAt = DateTime.UtcNow; break; }
            break;
        }
        catch (Exception ex)
        {
            windows.Add((attempt, startedAt, DateTime.UtcNow, "failed"));
            attempts.Add($"attempt {attempt}: FAILED after {sw.Elapsed.TotalSeconds:F1}s ({ex.GetType().Name}: {ex.Message.ReplaceLineEndings(" ")}), state {telemetry.DatabaseConversion}, swap waits so far {telemetry.SwapRetries} x 100 ms");
            await Task.Delay(1000);
        }
    }
    if (mode == "pooled")
    {
        await Task.Delay(2000);   // then the old reader reconnects, as a restarted RedLeaf would
        File.WriteAllText(Path.Combine(dir, "release"), "x");
    }
    await Task.Delay(3000);
    Volatile.Write(ref stopWriter, true); writer.Join();
    File.WriteAllText(Path.Combine(dir, "stop"), "x");
    child.WaitForExit(15000);
    await telemetry.DisposeAsync();

    foreach (var line in attempts) Console.WriteLine(line);
    SqliteConnection.ClearAllPools();
    using (var check = new SqliteConnection($"Data Source={db};Mode=ReadOnly;Pooling=False"))
    {
        check.Open();
        using var cmd = check.CreateCommand();
        cmd.CommandText = "PRAGMA integrity_check";
        Console.WriteLine($"integrity_check of the final file: {cmd.ExecuteScalar()}");
    }
    Console.WriteLine($"file after: {new FileInfo(db).Length / 1048576} MB; stray files: {string.Join(", ", Directory.GetFiles(dir).Select(Path.GetFileName).Where(n => n!.StartsWith("telemetry.db") && n != "telemetry.db"))}");
    foreach (var (at, text) in logLines) Console.WriteLine($"service log {at:HH:mm:ss.fff}: {text}");
    Analyze(logFile, swapAt, windows);
    return 0;
}

static void Analyze(string logFile, DateTime? swapAt, List<(int N, DateTime Start, DateTime End, string Outcome)> windows)
{
    var rows = File.ReadAllLines(logFile).Select(l => l.Split('\t')).Where(p => p.Length >= 2).ToList();
    var samples = rows.Where(r => r[1] != "NOTE").Select(r => (At: new DateTime(long.Parse(r[0]), DateTimeKind.Utc), Count: r[1] == "ERR" ? -1 : long.Parse(r[1]), Err: r.Length > 2 ? r[2] : "")).ToList();
    var ok = samples.Where(s => s.Count >= 0).ToList();
    Console.WriteLine($"reader: {samples.Count} calls, {samples.Count - ok.Count} errors");
    foreach (var g in samples.Where(s => s.Count < 0).GroupBy(s => s.Err)) Console.WriteLine($"  error x{g.Count()}: {g.Key}");
    Console.WriteLine($"  malformed-database errors: {samples.Count(s => s.Count < 0 && (s.Err.Contains("malformed", StringComparison.OrdinalIgnoreCase) || s.Err.Contains("not a database", StringComparison.OrdinalIgnoreCase) || s.Err.Contains("disk image", StringComparison.OrdinalIgnoreCase)))}");
    var tail = samples.TakeLast(10).ToList();
    Console.WriteLine($"  permanent failure at the end: {tail.Count > 0 && tail.All(s => s.Count < 0)}");
    if (ok.Count == 0) return;
    var first = ok[0].Count;
    var biggest = ok.Zip(ok.Skip(1), (a, b) => a.Count - b.Count).DefaultIfEmpty(0).Max();
    var backwards = ok.Zip(ok.Skip(1), (a, b) => a.Count - b.Count).Count(d => d > 0);
    Console.WriteLine($"  first count {first}, last count {ok[^1].Count}, counts going backwards {backwards} time(s), largest drop {biggest}");
    for (var i = 1; i < ok.Count; i++)
    {
        var drop = ok[i - 1].Count - ok[i].Count;
        if (drop <= 0) continue;
        var rel = string.Join("; ", windows.Select(w => $"attempt {w.N} ({w.Outcome}): {(ok[i].At - w.Start).TotalMilliseconds:F0} ms after its start, {(ok[i].At - w.End).TotalMilliseconds:F0} ms after its end"));
        Console.WriteLine($"  BACKWARDS STEP at {ok[i].At:HH:mm:ss.fff}: {ok[i - 1].Count} -> {ok[i].Count} (drop {drop}; previous sample {(ok[i].At - ok[i - 1].At).TotalMilliseconds:F0} ms earlier); {rel}");
    }
    if (swapAt is { } t)
    {
        var threshold = first / 2;   // the new file keeps about a quarter of the old one
        var newSeen = ok.FirstOrDefault(s => s.Count < threshold);
        var lastOld = ok.LastOrDefault(s => s.Count >= threshold);
        Console.WriteLine($"  first read of the new file: {(newSeen.At == default ? "never" : $"{(newSeen.At - t).TotalMilliseconds:F0} ms after ConvertDatabase returned")}");
        Console.WriteLine($"  last read of the old file:  {(lastOld.At == default ? "none" : $"{(lastOld.At - t).TotalMilliseconds:F0} ms after ConvertDatabase returned")} (of {ok.Count(s => s.Count >= threshold && s.At > t)} reads after it)");
    }
    foreach (var n in rows.Where(r => r[1] == "NOTE")) Console.WriteLine($"  note: {n[2]} at {(swapAt is { } s ? (new DateTime(long.Parse(n[0]), DateTimeKind.Utc) - s).TotalSeconds.ToString("F1") + " s after the swap" : "?")}");
}

static string Os() => OperatingSystem.IsWindows() ? "Windows" : "Linux";

static void Fill(string db, long targetBytes)
{
    using var c = new SqliteConnection($"Data Source={db}");
    c.Open();
    void X(string sql) { using var cmd = c.CreateCommand(); cmd.CommandText = sql; cmd.CommandTimeout = 3600; cmd.ExecuteNonQuery(); }
    X("PRAGMA journal_mode=WAL; PRAGMA synchronous=OFF;");
    X(TelemetryService.RequestsTableSql);
    X("CREATE INDEX idx_requests_timestamp ON requests(timestamp); CREATE INDEX idx_requests_route ON requests(route_pattern); CREATE INDEX idx_requests_duration ON requests(duration_ms); CREATE INDEX idx_requests_execution ON requests(execution_id);");
    FlightRecorderStore.EnsureSchema(c);
    var start = DateTimeOffset.UtcNow.AddDays(-4).ToUnixTimeSeconds();
    long rows = 0; const int batch = 250_000;
    while (new FileInfo(db).Length + (File.Exists(db + "-wal") ? new FileInfo(db + "-wal").Length : 0) < targetBytes)
    {
        X($@"WITH RECURSIVE n(i) AS (SELECT {rows} UNION ALL SELECT i + 1 FROM n WHERE i < {rows + batch - 1})
INSERT INTO requests (timestamp, method, path, route_pattern, status_code, duration_ms, response_size, correlation_id, error, kind, execution_id, app_id, actor_kind, actor_id, beneficiary_kind, beneficiary_id)
SELECT strftime('%Y-%m-%dT%H:%M:%S', {start} + i * 0.0576, 'unixepoch') || '.' || printf('%07d', (i * 7919) % 10000000) || '+00:00',
  CASE i % 4 WHEN 0 THEN 'POST' ELSE 'GET' END, '/api/entities/' || lower(hex(randomblob(16))) || CASE WHEN i % 3 = 0 THEN '/versions' ELSE '' END,
  '/api/entities/' || char(123) || 'id' || char(125),
  CASE WHEN i % 50 = 0 THEN 404 ELSE 200 END, 1 + ((i * 2654435761) % 4000) / 37.0, (i * 31) % 20000,
  lower(hex(randomblob(16))), CASE WHEN i % 50 = 0 THEN 'not found' END, 'api', lower(hex(randomblob(16))), 'app-' || (i % 9), 'user', lower(hex(randomblob(8))), 'user', lower(hex(randomblob(8)))
FROM n");
        rows += batch;
    }
    X("PRAGMA wal_checkpoint(TRUNCATE)");
}
