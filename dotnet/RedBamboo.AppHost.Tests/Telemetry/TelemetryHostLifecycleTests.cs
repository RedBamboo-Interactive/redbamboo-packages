using System.Diagnostics;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using RedBamboo.AppHost.Extensions;
using RedBamboo.AppHost.Telemetry;
using Xunit;

namespace RedBamboo.AppHost.Tests.Telemetry;

/// <summary>
/// The telemetry a host registers lives as long as the host: it runs from start, with no request
/// made, and disposing the host stops it. The recorder's real threads run here against a fake
/// clock, so a row appears only when the test moves the clock and some recorder is still alive.
/// </summary>
public sealed class TelemetryHostLifecycleTests : IDisposable
{
    /// <summary>Well over the sampler's 50 ms early-wake tolerance, so no sample is due until the clock moves.</summary>
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(200);
    /// <summary>Real time given to a recorder that should not exist any more: many of its wake-ups.</summary>
    private static readonly TimeSpan Settle = TimeSpan.FromMilliseconds(600);

    private readonly TempTelemetryDb _db = new();
    private readonly FakeTime _time = new();

    public void Dispose() => _db.Dispose();

    private long Samples => _db.Scalar("SELECT COUNT(*) FROM process_samples");
    private long Stalls => _db.Scalar("SELECT COUNT(*) FROM stall_events");

    private void Register(IServiceCollection services, bool recorder = true)
        => services.AddAppHostTelemetry(options =>
        {
            options.AppName = "Test";
            options.DbPath = _db.Path_;
            options.FlightRecorder.ProcessSampler = recorder;
            options.FlightRecorder.StallDetector = recorder;
            options.FlightRecorder.SampleInterval = Interval;
            options.FlightRecorder.Time = _time;
            options.FlightRecorder.Counters = new FakeCounters();
        });

    private async Task<WebApplication> StartHostAsync()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        Register(builder.Services);
        var app = builder.Build();
        await app.StartAsync();
        return app;
    }

    private static async Task WaitUntilAsync(Func<bool> condition, string what)
    {
        var waited = Stopwatch.StartNew();
        while (!condition())
        {
            Assert.True(waited.Elapsed < TimeSpan.FromSeconds(10), $"Timed out waiting for {what}.");
            await Task.Delay(20);
        }
    }

    private static TelemetryEntry Entry() => new()
    {
        Timestamp = DateTimeOffset.UtcNow,
        Method = "GET",
        Path = "/probe",
        StatusCode = 200,
        DurationMs = 1,
    };

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DisposingTheHost_StopsTheRecorderAndTheWriter(bool started)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        Register(builder.Services);
        var app = builder.Build();
        if (started) await app.StartAsync();

        var telemetry = app.Services.GetRequiredService<TelemetryService>();
        var recorderThread = telemetry.Recorder.Thread!;
        var tickThread = telemetry.Recorder.Ticker!.Thread!;
        Assert.True(recorderThread.IsAlive);
        Assert.True(tickThread.IsAlive);

        // Live: a second on the clock makes a sample due and the next ticks late.
        await Task.Delay(Settle);
        _time.Advance(TimeSpan.FromSeconds(1));
        await WaitUntilAsync(() => Samples > 0 && Stalls > 0, "a sample and a stall row");
        telemetry.Record(Entry());

        if (started) await app.StopAsync();
        await app.DisposeAsync();

        Assert.False(recorderThread.IsAlive, "the recorder thread is still running");
        Assert.False(tickThread.IsAlive, "the stall detector's thread is still running");
        Assert.True(telemetry.Writer.IsCompletedSuccessfully, $"the writer task is {telemetry.Writer.Status}");
        Assert.Equal(1, _db.Scalar("SELECT COUNT(*) FROM requests"));

        var samples = Samples;
        var stalls = Stalls;
        for (var i = 0; i < 3; i++)
        {
            _time.Advance(TimeSpan.FromMinutes(2));
            await Task.Delay(Settle);
        }
        Assert.Equal(samples, Samples);
        Assert.Equal(stalls, Stalls);

        // A request still in flight records late, and a second disposal finds nothing to do.
        telemetry.Record(Entry());
        await telemetry.DisposeAsync();
        telemetry.Dispose();
        await app.DisposeAsync();
        Assert.Equal(1, _db.Scalar("SELECT COUNT(*) FROM requests"));
    }

    [Fact]
    public async Task ThreeHostsInOneProcess_LeaveOneLiveRecorder()
    {
        var services = new List<TelemetryService>();
        WebApplication? app = null;
        try
        {
            for (var i = 0; i < 3; i++)
            {
                if (app is not null) await app.DisposeAsync();
                app = await StartHostAsync();
                services.Add(app.Services.GetRequiredService<TelemetryService>());
            }

            Assert.Equal([false, false, true], services.Select(s => s.Recorder.Thread!.IsAlive));
            Assert.Equal([false, false, true], services.Select(s => s.Recorder.Ticker!.Thread!.IsAlive));
            Assert.Equal([true, true, false], services.Select(s => s.Writer.IsCompleted));

            // One interval on the shared clock and database: one row per live recorder.
            var before = Samples;
            _time.Advance(Interval);
            await WaitUntilAsync(() => Samples > before, "the live recorder's sample");
            await Task.Delay(Settle);
            Assert.Equal(before + 1, Samples);
        }
        finally
        {
            if (app is not null) await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task QuietHost_WritesASampleAfterOneInterval()
    {
        // Nothing here asks for the service and no request is made: starting the host is enough.
        await using var app = await StartHostAsync();
        Assert.Equal(0, Samples);

        _time.Advance(Interval);

        await WaitUntilAsync(() => Samples == 1, "the quiet host's first sample");
    }

    [Fact]
    public void SynchronouslyDisposedProvider_StopsTheRecorder()
    {
        var collection = new ServiceCollection();
        Register(collection);
        var provider = collection.BuildServiceProvider();
        var telemetry = provider.GetRequiredService<TelemetryService>();
        var recorderThread = telemetry.Recorder.Thread!;

        provider.Dispose();

        Assert.False(recorderThread.IsAlive);
        Assert.True(telemetry.Writer.IsCompleted);
    }

    [Fact]
    public async Task Disposal_DoesNotWaitOutALockedDatabase()
    {
        var collection = new ServiceCollection();
        Register(collection, recorder: false);
        await using var provider = collection.BuildServiceProvider();
        var telemetry = provider.GetRequiredService<TelemetryService>();

        using var holder = new SqliteConnection(_db.ConnectionString);
        holder.Open();
        using var held = holder.BeginTransaction();     // the write lock, for longer than disposal waits
        telemetry.Record(Entry());

        var disposing = Stopwatch.StartNew();
        await provider.DisposeAsync();
        disposing.Stop();

        Assert.True(disposing.Elapsed < TelemetryService.ShutdownWait + TimeSpan.FromSeconds(10),
            $"disposal took {disposing.Elapsed}");
        held.Rollback();
        await telemetry.Writer.WaitAsync(TimeSpan.FromSeconds(40));     // it finishes by itself
    }

    [Fact]
    public async Task CleanupOfAStoppingService_EndsAfterOneChunk()
    {
        var collection = new ServiceCollection();
        Register(collection, recorder: false);
        await using var provider = collection.BuildServiceProvider();
        var telemetry = provider.GetRequiredService<TelemetryService>();
        await provider.DisposeAsync();

        var old = TelemetryService.CleanupChunkRows * 2;
        _db.Execute($"""
            WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {old})
            INSERT INTO requests (timestamp, method, path, status_code, duration_ms)
            SELECT '2000-01-01T00:00:00.0000000+00:00', 'GET', '/old', 200, 1 FROM n
            """);
        _db.Execute("""
            INSERT INTO stall_events (timestamp, tick, lateness_ms, gc_pause_ms, threadpool_pending, threadpool_threads, suppressed)
            VALUES ('2000-01-01T00:00:00.0000000+00:00', 'process', 1, 0, 0, 0, 0)
            """);

        Assert.Equal(TelemetryService.CleanupChunkRows, telemetry.Cleanup());
        Assert.Equal(TelemetryService.CleanupChunkRows, _db.Scalar("SELECT COUNT(*) FROM requests"));
        Assert.Equal(1, Stalls);                        // the rest waits for the next start
    }
}
