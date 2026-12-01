using System.Text.Json;
using Microsoft.Data.Sqlite;
using RedBamboo.AppHost.Telemetry;
using RedBamboo.AppHost.Telemetry.FlightRecorder;
using Xunit;

namespace RedBamboo.AppHost.Tests.Telemetry;

/// <summary>
/// The size ceiling of the telemetry file, the return of freed pages to the file system and the one-time conversion of
/// a file made without auto-vacuum. Every size assertion is on the length of the file on disk.
/// </summary>
public sealed class TelemetrySizeCapTests
{
    private const long MB = 1024 * 1024;

    // ---- the ceiling ----------------------------------------------------------------------------------------

    [Fact]
    public async Task OverBudget_TheOldestRequestsGo_TheNewestAndTheRecorderStay_AndTheFileShrinks()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 8 * MB);
        TestDb.AddRequests(db, 60_000, DateTimeOffset.UtcNow.AddDays(-10), TimeSpan.FromDays(10) / 60_000);
        TestDb.AddRecorderRows(db, 40, DateTimeOffset.UtcNow.AddHours(-2), TimeSpan.FromSeconds(15), groups: 3);
        TestDb.AddStalls(db, 5);
        var newest = db.Scalar("SELECT MAX(id) FROM requests");
        var oldest = db.Scalar("SELECT MIN(id) FROM requests");
        var before = TestDb.FileLengthAfterCheckpoint(db);
        Assert.True(before > 16 * MB, $"setup: {before}");

        telemetry.Cleanup();
        await telemetry.DisposeAsync();

        var after = new FileInfo(db.Path_).Length;
        Assert.True(after <= 8 * MB, $"file is {after} bytes");
        Assert.True(after < before / 2, $"file went from {before} to {after}");
        Assert.Equal(newest, db.Scalar("SELECT MAX(id) FROM requests"));
        Assert.True(db.Scalar("SELECT MIN(id) FROM requests") > oldest);
        Assert.Equal(40, db.Scalar("SELECT COUNT(*) FROM process_samples"));
        Assert.Equal(120, db.Scalar("SELECT COUNT(*) FROM process_group_samples"));
        Assert.Equal(5, db.Scalar("SELECT COUNT(*) FROM stall_events"));
        Assert.True(telemetry.RowsRemovedForSize > 0);
        Assert.Equal(telemetry.RowsRemovedForSize, 60_000 - db.Scalar("SELECT COUNT(*) FROM requests"));
    }

    [Fact]
    public async Task TheWriterKeepsInserting_WhileTheTrimRuns()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 6 * MB);
        TestDb.AddRequests(db, 120_000, DateTimeOffset.UtcNow.AddDays(-10), TimeSpan.FromDays(10) / 120_000);
        TestDb.FileLengthAfterCheckpoint(db);

        var recorded = 0;
        var stop = new ManualResetEventSlim();
        var writer = new Thread(() =>
        {
            while (!stop.IsSet)
            {
                telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/live", StatusCode = 200, DurationMs = 1 });
                recorded++;
                Thread.Sleep(15);
            }
        });
        writer.Start();
        await Task.Delay(100);
        var removed = await Task.Run(telemetry.EnforceSizeBudget);
        await Task.Delay(100);
        stop.Set();
        writer.Join();
        await telemetry.DisposeAsync();

        Assert.True(removed > 100_000, $"removed {removed}");
        Assert.True(recorded > 50, $"recorded {recorded}");
        Assert.Equal(0, telemetry.WriteFailures);
        Assert.Equal(0, telemetry.DroppedRows);
        Assert.Equal(recorded, db.Scalar("SELECT COUNT(*) FROM requests WHERE path = '/live'"));
    }

    [Fact]
    public async Task WithNoRequestsLeft_TheRecorderIsTrimmedBySize_OldestFirst()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 2 * MB);
        TestDb.AddRecorderRows(db, 10_000, DateTimeOffset.UtcNow.AddHours(-43), TimeSpan.FromSeconds(15), groups: 3);
        var newest = db.Scalar("SELECT MAX(id) FROM process_samples");
        var before = TestDb.FileLengthAfterCheckpoint(db);
        Assert.True(before > 4 * MB, $"setup: {before}");

        telemetry.Cleanup();
        await telemetry.DisposeAsync();

        Assert.True(new FileInfo(db.Path_).Length <= 2 * MB);
        Assert.Equal(newest, db.Scalar("SELECT MAX(id) FROM process_samples"));
        var kept = db.Scalar("SELECT COUNT(*) FROM process_samples");
        Assert.InRange(kept, 1_000, 7_000);
        Assert.Equal(newest - kept + 1, db.Scalar("SELECT MIN(id) FROM process_samples"));
        Assert.Equal(kept * 3, db.Scalar("SELECT COUNT(*) FROM process_group_samples"));
        Assert.Equal(4 * (10_000 - kept), telemetry.RowsRemovedForSize);
    }

    [Fact]
    public async Task RowsDeletedByAge_GiveTheirSpaceBackToTheFileSystem()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 512 * MB);
        TestDb.AddRequests(db, 60_000, DateTimeOffset.UtcNow.AddDays(-40), TimeSpan.FromHours(1) / 60_000);
        TestDb.AddRequests(db, 100, DateTimeOffset.UtcNow.AddDays(-1), TimeSpan.FromSeconds(1));
        var before = TestDb.FileLengthAfterCheckpoint(db);

        Assert.Equal(60_000, telemetry.Cleanup());
        await telemetry.DisposeAsync();

        Assert.True(new FileInfo(db.Path_).Length < before / 20, $"file went from {before} to {new FileInfo(db.Path_).Length}");
        Assert.Equal(100, db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal(0, telemetry.RowsRemovedForSize);
    }

    [Fact]
    public async Task UnderBudget_NothingIsRemoved_AndTheCheckIsCheap()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 512 * MB);
        TestDb.AddRequests(db, 20_000, DateTimeOffset.UtcNow.AddDays(-2), TimeSpan.FromHours(1) / 20_000);

        var clock = System.Diagnostics.Stopwatch.StartNew();
        for (var i = 0; i < 100; i++) Assert.Equal(0, telemetry.EnforceSizeBudget());
        clock.Stop();
        await telemetry.DisposeAsync();

        Assert.Equal(20_000, db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(2), $"100 checks took {clock.Elapsed}");
    }

    // ---- budget 0: today's behaviour -------------------------------------------------------------------------

    [Fact]
    public async Task NoBudget_ChangesNothing_OnANewFileAndOnAnOldOne()
    {
        // A new file, far over any budget: nothing is trimmed.
        using (var db = new TempTelemetryDb())
        {
            var telemetry = Service(db, budget: 0);
            TestDb.AddRequests(db, 40_000, DateTimeOffset.UtcNow.AddDays(-3), TimeSpan.FromDays(1) / 40_000);
            var before = TestDb.FileLengthAfterCheckpoint(db);
            Assert.Equal(0, telemetry.EnforceSizeBudget());
            Assert.Equal(0, telemetry.Cleanup());
            await telemetry.DisposeAsync();
            Assert.Equal(40_000, db.Scalar("SELECT COUNT(*) FROM requests"));
            Assert.True(new FileInfo(db.Path_).Length >= before);
            Assert.Equal("disabled", telemetry.DatabaseConversion);
            Assert.Equal(0, telemetry.RowsRemovedForSize);
        }

        // An old file: no conversion, the file is never replaced and is still made without auto-vacuum.
        using (var db = new TempTelemetryDb())
        {
            TestDb.CreateLegacy(db);
            TestDb.AddRequests(db, 40_000, DateTimeOffset.UtcNow.AddDays(-3), TimeSpan.FromDays(1) / 40_000);
            var before = TestDb.FileLengthAfterCheckpoint(db);
            var telemetry = Service(db, budget: -1);
            Assert.False(telemetry.ConvertDatabase());
            Assert.Equal(0, telemetry.Cleanup());
            await telemetry.DisposeAsync();
            Assert.Equal(40_000, db.Scalar("SELECT COUNT(*) FROM requests"));
            Assert.Equal(0, db.Scalar("PRAGMA auto_vacuum"));
            Assert.Equal(before, new FileInfo(db.Path_).Length);
            Assert.False(File.Exists(db.Path_ + TelemetryService.ConvertingSuffix));
            Assert.Equal("disabled", telemetry.DatabaseConversion);
        }
    }

    [Fact]
    public async Task WithTheDefaultOptions_AnOldFileIsNotConverted_AndLosesNoRow()
    {
        Assert.Equal(0, new TelemetryOptions { AppName = "Test" }.MaxDatabaseBytes);

        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 60_000, DateTimeOffset.UtcNow.AddDays(-10), TimeSpan.FromDays(10) / 60_000);
        TestDb.AddRecorderRows(db, 20, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(15), groups: 2);
        var before = TestDb.FileLengthAfterCheckpoint(db);

        // Everything at its default except where the file is: the start-up cleanup runs in the background too.
        var telemetry = new TelemetryService(new TelemetryOptions
        {
            AppName = "Test",
            DbPath = db.Path_,
            FlightRecorder = new FlightRecorderOptions { ProcessSampler = false, StallDetector = false },
        });
        Assert.Equal("disabled", telemetry.DatabaseConversion);
        Assert.False(telemetry.ConvertDatabase());
        Assert.Equal(0, telemetry.EnforceSizeBudget());
        Assert.Equal(0, telemetry.Cleanup());   // nothing is older than the 30 days
        await telemetry.DisposeAsync();

        Assert.Equal(60_000, db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal(20, db.Scalar("SELECT COUNT(*) FROM process_samples"));
        Assert.Equal(0, db.Scalar("PRAGMA auto_vacuum"));
        Assert.Equal(0, telemetry.RowsRemovedForSize);
        Assert.Equal(before, new FileInfo(db.Path_).Length);
        Assert.False(File.Exists(db.Path_ + TelemetryService.ConvertingSuffix));
    }

    // ---- the status object -----------------------------------------------------------------------------------

    [Fact]
    public async Task TheStatusObject_ReportsSizeBudgetRemovedRowsAndConversion()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 30_000, DateTimeOffset.UtcNow.AddDays(-5), TimeSpan.FromDays(5) / 30_000);
        var telemetry = Service(db, budget: 4 * MB);
        Assert.Equal("pending", Metrics(telemetry).GetProperty("telemetry_db_conversion").GetString());

        Assert.True(telemetry.ConvertDatabase());
        telemetry.EnforceSizeBudget();
        await telemetry.DisposeAsync();

        var status = Metrics(telemetry);
        Assert.Equal("done", status.GetProperty("telemetry_db_conversion").GetString());
        Assert.Equal(4 * MB, status.GetProperty("telemetry_db_budget_bytes").GetInt64());
        Assert.Equal(new FileInfo(db.Path_).Length, status.GetProperty("telemetry_db_bytes").GetInt64());
        Assert.Equal(0, status.GetProperty("telemetry_size_removed_rows").GetInt64());
        Assert.True(status.TryGetProperty("telemetry_dropped_rows", out _));
        Assert.True(status.TryGetProperty("telemetry_cleanup_failures", out _));
    }

    // ---- the one-time conversion -----------------------------------------------------------------------------

    [Fact]
    public async Task AnOldFile_IsConverted_KeepsTheNewestRowsUpToTheBudget_AndShrinks()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 5_000, DateTimeOffset.UtcNow.AddDays(-45), TimeSpan.FromDays(1) / 5_000);   // beyond retention
        TestDb.AddRequests(db, 80_000, DateTimeOffset.UtcNow.AddDays(-10), TimeSpan.FromDays(10) / 80_000);
        TestDb.AddRecorderRows(db, 100, DateTimeOffset.UtcNow.AddDays(-60), TimeSpan.FromSeconds(15), groups: 2);   // beyond its retention
        TestDb.AddRecorderRows(db, 100, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(15), groups: 2);
        TestDb.AddStalls(db, 4);
        var newest = db.Scalar("SELECT MAX(id) FROM requests");
        var legacy = TestDb.FileLengthAfterCheckpoint(db);
        Assert.True(legacy > 24 * MB, $"setup: {legacy}");

        var telemetry = Service(db, budget: 12 * MB);
        Assert.Equal(TelemetryService.ConversionState.Pending, telemetry.Conversion);
        // Waiting for the conversion: an old file cannot give pages back, so nothing is trimmed meanwhile.
        Assert.Equal(0, telemetry.EnforceSizeBudget());
        Assert.Equal(85_000, db.Scalar("SELECT COUNT(*) FROM requests"));

        Assert.True(telemetry.ConvertDatabase());

        Assert.Equal(TelemetryService.ConversionState.Done, telemetry.Conversion);
        var converted = new FileInfo(db.Path_).Length;
        Assert.True(converted <= 12 * MB, $"file is {converted} bytes");
        Assert.True(converted < legacy / 2, $"file went from {legacy} to {converted}");
        Assert.True(converted > 6 * MB, $"the newest rows should fill the budget, file is {converted} bytes");
        Assert.Equal(2, db.Scalar("PRAGMA auto_vacuum"));
        Assert.Equal(newest, db.Scalar("SELECT MAX(id) FROM requests"));
        var kept = db.Scalar("SELECT COUNT(*) FROM requests");
        Assert.InRange(kept, 20_000, 80_000);
        Assert.Equal(newest - kept + 1, db.Scalar("SELECT MIN(id) FROM requests"));   // the newest, with no gap
        Assert.Equal(0, db.Scalar("SELECT COUNT(*) FROM requests WHERE timestamp < '" + DateTimeOffset.UtcNow.AddDays(-30).ToString("O") + "'"));
        Assert.Equal(100, db.Scalar("SELECT COUNT(*) FROM process_samples"));
        Assert.Equal(200, db.Scalar("SELECT COUNT(*) FROM process_group_samples"));
        Assert.Equal(4, db.Scalar("SELECT COUNT(*) FROM stall_events"));
        Assert.True(db.Scalar("SELECT seq FROM sqlite_sequence WHERE name = 'requests'") >= newest);
        Assert.False(File.Exists(db.Path_ + TelemetryService.OldSuffix));
        Assert.False(File.Exists(db.Path_ + TelemetryService.ConvertingSuffix));

        // The service carries on in the new file: writes, request reads, recorder reads.
        telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/after-swap", StatusCode = 200, DurationMs = 1 });
        await Until(() => db.Scalar("SELECT COUNT(*) FROM requests WHERE path = '/after-swap'") == 1);
        Assert.True(db.Scalar("SELECT id FROM requests WHERE path = '/after-swap'") > newest);
        Assert.Equal("/after-swap", telemetry.Query(new TelemetryQueryParams { Limit = 1 })[0].Path);
        Assert.Equal(100, telemetry.Recorder.QuerySamples(null, null, 500, 0).Count);
        await telemetry.DisposeAsync();

        // And the next start finds nothing to convert.
        var next = Service(db, budget: 12 * MB);
        Assert.Equal(TelemetryService.ConversionState.NotNeeded, next.Conversion);
        await next.DisposeAsync();
    }

    [Fact]
    public async Task TheWriterKeepsInserting_WhileTheFileIsConverted()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 150_000, DateTimeOffset.UtcNow.AddDays(-10), TimeSpan.FromDays(10) / 150_000);
        TestDb.AddRecorderRows(db, 50, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(15), groups: 2);
        TestDb.FileLengthAfterCheckpoint(db);
        var telemetry = Service(db, budget: 10 * MB);

        var recorded = 0;
        var stop = new ManualResetEventSlim();
        var writer = new Thread(() =>
        {
            while (!stop.IsSet)
            {
                telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/live", StatusCode = 200, DurationMs = 1 });
                recorded++;
                Thread.Sleep(15);
            }
        });
        writer.Start();
        await Task.Delay(300);
        var converted = await Task.Run(telemetry.ConvertDatabase);
        await Task.Delay(300);
        stop.Set();
        writer.Join();
        await telemetry.DisposeAsync();

        Assert.True(converted);
        Assert.True(recorded > 10, $"recorded {recorded}");
        Assert.Equal(0, telemetry.WriteFailures);
        Assert.Equal(0, telemetry.DroppedRows);
        Assert.Equal(recorded, db.Scalar("SELECT COUNT(*) FROM requests WHERE path = '/live'"));
        Assert.Equal(50, db.Scalar("SELECT COUNT(*) FROM process_samples"));
        Assert.True(telemetry.LastConversionGateHold < TimeSpan.FromSeconds(5), $"gate held {telemetry.LastConversionGateHold}");
    }

    // ---- the crash points ------------------------------------------------------------------------------------

    /// <summary>
    /// Each state the conversion can be killed in, as the files it leaves: made by running it once, then arranging
    /// the old file (L) and the converted one (N) the way the steps of <see cref="TelemetryService.ConvertDatabase"/>
    /// leave them. The next start must open a usable database, the old one or the new one, never neither.
    /// </summary>
    [Theory]
    [InlineData("killed-while-building-the-new-file", true)]
    [InlineData("killed-after-the-new-file-is-complete-before-the-first-rename", true)]
    [InlineData("killed-between-the-two-renames", false)]
    [InlineData("killed-after-the-swap-before-the-old-file-is-deleted", false)]
    [InlineData("killed-after-the-first-rename-with-no-new-file", true)]
    public async Task AKilledConversion_LeavesAUsableDatabase_AtTheNextStart(string state, bool expectOldData)
    {
        using var rig = new TempTelemetryDb();
        var (legacy, converted, legacyRows, convertedRows) = await MakeBothFiles(rig);
        Assert.NotEqual(legacyRows, convertedRows);

        var db = rig.Path_;
        var converting = db + TelemetryService.ConvertingSuffix;
        var old = db + TelemetryService.OldSuffix;
        foreach (var f in new[] { db, db + "-wal", db + "-shm", converting, old }) if (File.Exists(f)) File.Delete(f);
        switch (state)
        {
            case "killed-while-building-the-new-file":
                File.Copy(legacy, db);
                File.WriteAllBytes(converting, File.ReadAllBytes(converted).AsSpan(0, 20_000).ToArray());   // torn
                File.WriteAllText(converting + "-journal", "junk");
                break;
            case "killed-after-the-new-file-is-complete-before-the-first-rename":
                File.Copy(legacy, db);
                File.Copy(converted, converting);
                break;
            case "killed-between-the-two-renames":
                File.Copy(legacy, old);
                File.Copy(converted, converting);
                File.WriteAllText(db + "-wal", "a log that belongs to the old file");   // never replayed into the new one
                break;
            case "killed-after-the-swap-before-the-old-file-is-deleted":
                File.Copy(converted, db);
                File.Copy(legacy, old);
                break;
            case "killed-after-the-first-rename-with-no-new-file":
                File.Copy(legacy, old);
                break;
            default: throw new ArgumentException(state);
        }

        var telemetry = Service(rig, budget: 12 * MB);
        Assert.NotNull(telemetry.RecoveryNote);
        Assert.False(File.Exists(converting));
        Assert.False(File.Exists(old));
        Assert.Equal(expectOldData ? legacyRows : convertedRows, rig.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal("ok", TestDb.Text(rig, "PRAGMA integrity_check"));
        Assert.Equal(expectOldData ? TelemetryService.ConversionState.Pending : TelemetryService.ConversionState.NotNeeded,
            telemetry.Conversion);

        telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/after-restart", StatusCode = 200, DurationMs = 1 });
        await Until(() => rig.Scalar("SELECT COUNT(*) FROM requests WHERE path = '/after-restart'") == 1);
        if (expectOldData)
        {
            // The conversion simply runs again from the old file.
            Assert.True(telemetry.ConvertDatabase());
            Assert.Equal(2, rig.Scalar("PRAGMA auto_vacuum"));
        }
        await telemetry.DisposeAsync();
    }

    [Fact]
    public async Task WithNothingLeftOver_StartUpDoesNothing()
    {
        using var db = new TempTelemetryDb();
        var telemetry = Service(db, budget: 12 * MB);
        Assert.Null(telemetry.RecoveryNote);
        await telemetry.DisposeAsync();
    }

    // ---- the swap is one atomic replace ----------------------------------------------------------------------

    [Fact]
    public async Task AFailedReplace_LeavesTheOldDatabaseWhole_NowAndAfterARestart()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 30_000, DateTimeOffset.UtcNow.AddDays(-3), TimeSpan.FromDays(3) / 30_000);
        TestDb.AddRecorderRows(db, 20, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(15), groups: 2);
        var rows = db.Scalar("SELECT COUNT(*) FROM requests");
        TestDb.FileLengthAfterCheckpoint(db);

        var telemetry = Service(db, budget: 4 * MB, o => o.ReplaceFile = (_, _) => throw new InvalidOperationException("replace refused"));
        Assert.Throws<InvalidOperationException>(() => telemetry.ConvertDatabase());

        Assert.Equal(TelemetryService.ConversionState.Failed, telemetry.Conversion);
        Assert.False(File.Exists(db.Path_ + TelemetryService.ConvertingSuffix));
        Assert.False(File.Exists(db.Path_ + TelemetryService.OldSuffix));
        Assert.Equal(rows, db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal(0, db.Scalar("PRAGMA auto_vacuum"));

        // The service goes on in the old file (the gate was released, the connections reopen).
        telemetry.Record(new TelemetryEntry { Method = "GET", Path = "/after-failure", StatusCode = 200, DurationMs = 1 });
        await Until(() => db.Scalar("SELECT COUNT(*) FROM requests WHERE path = '/after-failure'") == 1);
        await telemetry.DisposeAsync();

        var restarted = Service(db, budget: 4 * MB);
        Assert.Null(restarted.RecoveryNote);
        Assert.Equal(rows + 1, db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal(20, db.Scalar("SELECT COUNT(*) FROM process_samples"));
        Assert.Equal(TelemetryService.ConversionState.Pending, restarted.Conversion);
        await restarted.DisposeAsync();
    }

    [Fact]
    public void TheNameIsNeverFreeDuringTheReplace()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 5_000, DateTimeOffset.UtcNow.AddDays(-1), TimeSpan.FromHours(1) / 5_000);
        var seen = new List<bool>();
        var telemetry = Service(db, budget: 4 * MB, o => o.ReplaceFile = (from, to) =>
        {
            seen.Add(File.Exists(to));   // still there when the replace starts
            File.Move(from, to, overwrite: true);
            seen.Add(File.Exists(to));
        });

        Assert.True(telemetry.ConvertDatabase());

        Assert.Equal([true, true], seen);
        Assert.False(File.Exists(db.Path_ + TelemetryService.OldSuffix));   // no second file is ever made
    }

    [Theory]
    [InlineData("a-zero-byte-file-beside-the-old-one", false)]
    [InlineData("an-empty-database-beside-the-old-one", false)]
    [InlineData("an-empty-database-beside-the-old-and-the-converted-file", true)]
    [InlineData("a-complete-database-beside-the-old-one", true)]
    public async Task AnEmptyDatabaseBesideAnOldFile_NeverCostsTheRows(string state, bool convertedWins)
    {
        using var rig = new TempTelemetryDb();
        var (legacy, converted, legacyRows, convertedRows) = await MakeBothFiles(rig);
        var db = rig.Path_;
        foreach (var f in new[] { db, db + "-wal", db + "-shm" }) if (File.Exists(f)) File.Delete(f);

        // What a reader with the default mode makes when it finds no file: an empty database.
        void MakeEmptyDatabase()
        {
            using var c = new SqliteConnection($"Data Source={db};Pooling=False");
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "CREATE TABLE other (x)";
            cmd.ExecuteNonQuery();
        }
        File.Copy(legacy, db + TelemetryService.OldSuffix);
        switch (state)
        {
            case "a-zero-byte-file-beside-the-old-one": File.WriteAllBytes(db, []); break;
            case "an-empty-database-beside-the-old-one": MakeEmptyDatabase(); break;
            case "an-empty-database-beside-the-old-and-the-converted-file":
                MakeEmptyDatabase();
                File.Copy(converted, db + TelemetryService.ConvertingSuffix);
                break;
            case "a-complete-database-beside-the-old-one": File.Copy(converted, db); break;
            default: throw new ArgumentException(state);
        }

        var telemetry = Service(rig, budget: 4 * MB);

        Assert.NotNull(telemetry.RecoveryNote);
        Assert.Equal(convertedWins ? convertedRows : legacyRows, rig.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal("ok", TestDb.Text(rig, "PRAGMA integrity_check"));
        Assert.False(File.Exists(db + TelemetryService.ConvertingSuffix));
        Assert.False(File.Exists(db + TelemetryService.OldSuffix));
        await telemetry.DisposeAsync();
    }

    [Fact]
    public void AnOldFile_BesideSomethingThatIsNotADatabase_IsNotDeleted()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 100, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(1));
        TestDb.FileLengthAfterCheckpoint(db);
        SqliteConnection.ClearAllPools();
        var old = db.Path_ + TelemetryService.OldSuffix;
        File.Move(db.Path_, old);
        File.WriteAllText(db.Path_, "not a database at all");

        TelemetryService.RecoverInterruptedConversion(db.Path_);

        // The old file was complete, so it takes the name back; nothing complete is ever deleted.
        Assert.False(File.Exists(old));
        Assert.Equal(100, db.Scalar("SELECT COUNT(*) FROM requests"));
    }

    // ---- the public reader never creates a file --------------------------------------------------------------

    [Fact]
    public void TheReaderOfAnotherAppsFile_CreatesNothingWhenItIsMissing()
    {
        using var db = new TempTelemetryDb();
        var reader = new TelemetryReader(db.Path_);

        Assert.Throws<SqliteException>(() => reader.GetTotalCount());
        Assert.Throws<SqliteException>(() => reader.Query(new TelemetryQueryParams { Limit = 1 }));

        Assert.False(File.Exists(db.Path_));
        Assert.Empty(Directory.GetFiles(db.Directory));
    }

    [Fact]
    public async Task TheReaderOfAnotherAppsFile_ReadsItWhileItsOwnerWrites()
    {
        using var db = new TempTelemetryDb();
        var owner = Service(db, budget: 512 * MB);
        owner.Record(new TelemetryEntry { Method = "GET", Path = "/one", StatusCode = 200, DurationMs = 1 });
        await Until(() => db.Scalar("SELECT COUNT(*) FROM requests") == 1);

        var reader = new TelemetryReader(db.Path_);
        Assert.Equal(1, reader.GetTotalCount());
        owner.Record(new TelemetryEntry { Method = "GET", Path = "/two", StatusCode = 200, DurationMs = 1 });
        await Until(() => reader.GetTotalCount() == 2);
        await owner.DisposeAsync();
    }

    // ---- no room, no conversion ------------------------------------------------------------------------------

    [Fact]
    public async Task WithoutRoomForTheNewFile_TheConversionIsRefused_BeforeAnythingIsWritten()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 5_000, DateTimeOffset.UtcNow.AddDays(-1), TimeSpan.FromHours(1) / 5_000);
        var length = TestDb.FileLengthAfterCheckpoint(db);
        var asked = new List<string>();
        var telemetry = Service(db, budget: 100 * MB, o => o.FreeBytes = path =>
        {
            asked.Add(path);
            return (long)(90 * MB * 1.25) + 256 * MB - 1;   // one byte short of the target plus 25 % and 256 MB
        });
        var warnings = new System.Collections.Concurrent.ConcurrentQueue<string>();
        var log = new RedBamboo.AppHost.Logging.LogService(new RedBamboo.AppHost.Logging.LogServiceOptions { Source = "test" });
        log.OnLogEntry += e => { if (e.Level == RedBamboo.AppHost.Logging.LogLevel.Warn) warnings.Enqueue(e.Message); };
        telemetry.AttachLog(log);

        telemetry.ConvertOrLog();

        Assert.Equal(TelemetryService.ConversionState.Failed, telemetry.Conversion);
        Assert.Single(asked);
        Assert.Equal(db.Path_, asked[0]);
        Assert.False(File.Exists(db.Path_ + TelemetryService.ConvertingSuffix));
        Assert.Equal(length, new FileInfo(db.Path_).Length);
        var message = Assert.Single(warnings);
        Assert.Contains("MB free", message);
        Assert.Contains("MB needed", message);
        await telemetry.DisposeAsync();

        // With the margin met, the same file converts.
        var again = Service(db, budget: 100 * MB, o => o.FreeBytes = _ => (long)(90 * MB * 1.25) + 256 * MB);
        Assert.True(again.ConvertDatabase());
        await again.DisposeAsync();
    }

    [Theory]
    [InlineData("/home/laurent/telemetry.db", 2L)]            // inside the mount
    [InlineData("/home", 2L)]                                  // the mount itself
    [InlineData("/homework/telemetry.db", 1L)]                 // a string prefix is not a mount
    [InlineData("/home2", 1L)]
    [InlineData("/data/telemetry.db", 1L)]
    public void TheVolumeOfAPath_IsTheMountThatContainsIt_NotOneThatItsNameStartsWith(string path, long expected)
    {
        var drives = new[] { ("/", 1L), ("/home", 2L) };
        Assert.Equal(expected, TelemetryService.FreeSpaceOf(path, drives, StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(@"C:\data\telemetry.db", 2L)]
    [InlineData(@"C:\data", 2L)]
    [InlineData(@"C:\database\telemetry.db", 1L)]
    [InlineData(@"c:\DATA\x.db", 2L)]
    [InlineData(@"D:\x.db", 0L)]
    public void TheVolumeOfAWindowsPath_IsTheDriveOrMountFolderThatContainsIt(string path, long expected)
    {
        var drives = new[] { (@"C:\", 1L), (@"C:\data", 2L) };
        Assert.Equal(expected, TelemetryService.FreeSpaceOf(path, drives, StringComparison.OrdinalIgnoreCase));
    }

    // ---- a legacy file whose conversion failed stops growing -------------------------------------------------

    [Fact]
    public async Task AFailedConversion_HoldsTheLegacyFileAtItsSize_ByDeletingTheOldestRows()
    {
        using var db = new TempTelemetryDb();
        TestDb.CreateLegacy(db);
        TestDb.AddRequests(db, 60_000, DateTimeOffset.UtcNow.AddDays(-5), TimeSpan.FromDays(5) / 60_000);
        TestDb.FileLengthAfterCheckpoint(db);
        var telemetry = Service(db, budget: 4 * MB, o => o.FreeBytes = _ => 0);

        // Pending: untouched, as before.
        Assert.Equal(0, telemetry.EnforceSizeBudget());
        Assert.Equal(0, db.Scalar("PRAGMA freelist_count"));

        Assert.Throws<InvalidOperationException>(() => telemetry.ConvertDatabase());
        Assert.Equal(TelemetryService.ConversionState.Failed, telemetry.Conversion);
        var pages = db.Scalar("PRAGMA page_count");

        var removed = telemetry.EnforceSizeBudget();
        Assert.True(removed > 0);
        Assert.True(db.Scalar("PRAGMA freelist_count") >= TelemetryService.LegacyMinFreePages);
        Assert.True(db.Scalar("PRAGMA page_count") <= pages);   // no vacuum, no target: the file keeps its size
        Assert.Equal(removed, telemetry.RowsRemovedForSize);
        Assert.Equal(0, db.Scalar("PRAGMA auto_vacuum"));
        var metrics = Metrics(telemetry);
        Assert.Equal("failed", metrics.GetProperty("telemetry_db_conversion").GetString());
        Assert.Equal(removed, metrics.GetProperty("telemetry_size_removed_rows").GetInt64());

        // Growth reuses the freed pages: the page count stops rising, however many minutes pass.
        for (var minute = 0; minute < 3; minute++)
        {
            TestDb.AddRequests(db, 3_000, DateTimeOffset.UtcNow.AddMinutes(-minute), TimeSpan.FromMilliseconds(10));
            telemetry.EnforceSizeBudget();
            Assert.True(db.Scalar("SELECT COUNT(*) FROM requests") > 0);
            Assert.True(db.Scalar("PRAGMA page_count") <= pages, $"page_count {db.Scalar("PRAGMA page_count")} > {pages}");
            Assert.True(db.Scalar("PRAGMA freelist_count") >= TelemetryService.LegacyMinFreePages);
        }
        await telemetry.DisposeAsync();
    }

    // ---- helpers ---------------------------------------------------------------------------------------------

    /// <summary>An old file and the file the conversion makes from it, each kept as a plain closed copy.</summary>
    private static async Task<(string Legacy, string Converted, long LegacyRows, long ConvertedRows)> MakeBothFiles(TempTelemetryDb rig)
    {
        TestDb.CreateLegacy(rig);
        TestDb.AddRequests(rig, 40_000, DateTimeOffset.UtcNow.AddDays(-6), TimeSpan.FromDays(6) / 40_000);
        TestDb.AddRecorderRows(rig, 30, DateTimeOffset.UtcNow.AddHours(-1), TimeSpan.FromSeconds(15), groups: 2);
        TestDb.FileLengthAfterCheckpoint(rig);
        var legacyRows = rig.Scalar("SELECT COUNT(*) FROM requests");

        var legacy = Path.Combine(rig.Directory, "legacy.copy");
        SqliteConnection.ClearAllPools();
        File.Copy(rig.Path_, legacy);

        var telemetry = Service(rig, budget: 4 * MB);
        Assert.True(telemetry.ConvertDatabase());
        await telemetry.DisposeAsync();
        SqliteConnection.ClearAllPools();
        var convertedRows = rig.Scalar("SELECT COUNT(*) FROM requests");
        SqliteConnection.ClearAllPools();
        var converted = Path.Combine(rig.Directory, "converted.copy");
        File.Copy(rig.Path_, converted);
        return (legacy, converted, legacyRows, convertedRows);
    }

    private static TelemetryService Service(TempTelemetryDb db, long budget, Action<TelemetryOptions>? tweak = null)
    {
        var options = new TelemetryOptions
        {
            AppName = "Test",
            DbPath = db.Path_,
            MaxDatabaseBytes = budget,
            BackgroundMaintenance = false,
            FlightRecorder = new FlightRecorderOptions { ProcessSampler = false, StallDetector = false },
        };
        tweak?.Invoke(options);
        return new TelemetryService(options);
    }

    private static JsonElement Metrics(TelemetryService telemetry)
        => JsonDocument.Parse(JsonSerializer.Serialize(telemetry.GetProcessMetrics())).RootElement;

    private static async Task Until(Func<bool> condition)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("Condition not met in 15 s.");
            await Task.Delay(20);
        }
    }
}

/// <summary>Builds old-style files (made without auto-vacuum) and fills them with rows shaped like the real ones.</summary>
internal static class TestDb
{
    /// <summary>The file as every install before this change made it: WAL, no auto-vacuum, no db_ms / db_count.</summary>
    public static void CreateLegacy(TempTelemetryDb db)
    {
        using var connection = new SqliteConnection(db.ConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA journal_mode=WAL;" + TelemetryService.RequestsTableSql + """
            CREATE INDEX idx_requests_timestamp ON requests(timestamp);
            CREATE INDEX idx_requests_route ON requests(route_pattern);
            CREATE INDEX idx_requests_duration ON requests(duration_ms);
            CREATE INDEX idx_requests_execution ON requests(execution_id);
            """;
        command.ExecuteNonQuery();
        FlightRecorderStore.EnsureSchema(connection);
    }

    public static void AddRequests(TempTelemetryDb db, int count, DateTimeOffset start, TimeSpan step)
        => db.Execute($"""
            WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < {count - 1})
            INSERT INTO requests (timestamp, method, path, route_pattern, status_code, duration_ms, response_size,
                                  correlation_id, kind, execution_id, app_id, actor_kind, actor_id)
            SELECT strftime('%Y-%m-%dT%H:%M:%S', {start.ToUnixTimeSeconds()} + i * {step.TotalSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture)}, 'unixepoch') || '.0000000+00:00',
                   'GET', '/api/entities/' || hex(randomblob(16)), '/api/entities/' || char(123) || 'id' || char(125), 200, (i % 997) / 7.0, i % 5000,
                   hex(randomblob(16)), 'api', hex(randomblob(8)), 'app-' || (i % 9), 'user', hex(randomblob(8))
            FROM n
            """);

    public static void AddRecorderRows(TempTelemetryDb db, int samples, DateTimeOffset start, TimeSpan step, int groups)
    {
        var seconds = step.TotalSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
        db.Execute($"""
            WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < {samples - 1})
            INSERT INTO process_samples (timestamp, interval_ms, working_set_bytes, heap_total_bytes, heap_committed_bytes,
                heap_gen0_bytes, heap_gen1_bytes, heap_gen2_bytes, heap_loh_bytes, heap_poh_bytes, gc_gen0, gc_gen1, gc_gen2,
                gc_pause_ms, allocated_bytes, threadpool_threads, threadpool_pending, threadpool_completed, lock_contentions,
                request_count)
            SELECT strftime('%Y-%m-%dT%H:%M:%S', {start.ToUnixTimeSeconds()} + i * {seconds}, 'unixepoch') || '.0000000Z',
                   15000, 100000000 + i, 50000000, 60000000, 1, 2, 3, 4, 5, i, i, i, 1.5, 1000000 + i, 12, 0, i, i, 30
            FROM n
            """);
        for (var g = 0; g < groups; g++)
            db.Execute($"""
                INSERT INTO process_group_samples (sample_id, timestamp, name, process_count, working_set_bytes, private_bytes)
                SELECT id, timestamp, 'group-{g}', 1, 5000000, 4000000 FROM process_samples
                WHERE id NOT IN (SELECT sample_id FROM process_group_samples WHERE name = 'group-{g}')
                """);
    }

    public static void AddStalls(TempTelemetryDb db, int count)
        => db.Execute($"""
            WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < {count - 1})
            INSERT INTO stall_events (timestamp, tick, lateness_ms, gc_pause_ms, threadpool_pending, threadpool_threads, suppressed)
            SELECT strftime('%Y-%m-%dT%H:%M:%S', strftime('%s', 'now') - 100 + i, 'unixepoch') || '.0000000Z', 'process', 300, 10, 0, 8, 0
            FROM n
            """);

    /// <summary>Folds the log into the file and returns its length, the size the file has when nothing is writing.</summary>
    public static long FileLengthAfterCheckpoint(TempTelemetryDb db)
    {
        db.Execute("PRAGMA wal_checkpoint(TRUNCATE)");
        return new FileInfo(db.Path_).Length;
    }

    public static string Text(TempTelemetryDb db, string sql)
    {
        using var connection = new SqliteConnection(db.ConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = sql;
        return Convert.ToString(command.ExecuteScalar())!;
    }
}
