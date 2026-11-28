using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using RedBamboo.AppHost.Auth;
using RedBamboo.AppHost.Discovery;
using RedBamboo.AppHost.Extensions;
using RedBamboo.AppHost.Logging;
using RedBamboo.AppHost.Telemetry;
using RedBamboo.AppHost.Tunnel;
using RedBamboo.AppHost.WebSockets;
using Xunit;

namespace RedBamboo.AppHost.Tests.WebSockets;

/// <summary>
/// 2026-11-28: every tracked HTTP request was broadcast to every socket client as <c>telemetry.request</c>
/// (1,396 of 1,510 frames in 75 s on a live kernel), with no reader anywhere and none of the access check its HTTP
/// twin <c>/api/telemetry</c> has. The broadcast is gone; recording and the protected HTTP read are not.
/// </summary>
public sealed class WebSocketRequestTelemetryTests : IDisposable
{
    private const int Requests = 200;
    private const int LargePayloadSize = 5 * 1024 * 1024;
    private static readonly JwtOptions Jwt = new() { SigningKey = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)) };
    private static readonly HttpClient Http = new();
    private readonly string _folder = Directory.CreateTempSubdirectory("apphost-request-telemetry-").FullName;

    public void Dispose()
    {
        try { Directory.Delete(_folder, recursive: true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    // Cases 1 and 2.
    [Fact]
    public async Task Requests_are_recorded_and_readable_over_http_but_never_sent_to_a_socket_client()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = timeout.Token;
        await using var tunnel = new CloudflareTunnelService();
        await using var app = CreateAppHost(tunnel, "near");
        await app.StartAsync(ct);
        var telemetry = app.Services.GetRequiredService<TelemetryService>();
        var recorded = 0;
        telemetry.OnEntry += _ => Interlocked.Increment(ref recorded);

        using var chat = await ConnectAsync(app, remoteRole: null, ct);   // a caller on this machine: nobody sees more
        for (var i = 0; i < Requests; i++)
            (await Http.GetAsync(app.Urls.Single() + "/probe", ct)).EnsureSuccessStatusCode();
        app.Services.GetRequiredService<WebSocketBroadcaster>().Broadcast("test.marker", new { });

        Assert.Equal("test.marker", ReadType(await ReceiveAsync(chat, ct)));
        Assert.Equal(Requests, recorded);

        // The writer is asynchronous: wait for the rows, then read them the way a diagnostics view does.
        var deadline = DateTime.UtcNow.AddSeconds(10);
        JsonElement page;
        do
        {
            using var response = await Http.GetAsync(app.Urls.Single() + "/api/telemetry?route=/probe&limit=500", ct);
            response.EnsureSuccessStatusCode();
            page = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct)).RootElement;
        } while (page.GetProperty("count").GetInt32() < Requests && DateTime.UtcNow < deadline && await Delay(ct));
        Assert.Equal(Requests, page.GetProperty("count").GetInt32());
    }

    // Case 3: the HTTP read keeps its guard.
    [Fact]
    public async Task The_http_request_log_still_refuses_a_remote_non_admin()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        await using var tunnel = new CloudflareTunnelService();
        await using var app = CreateAppHost(tunnel, "guard");
        await app.StartAsync(ct);

        using var request = new HttpRequestMessage(HttpMethod.Get, app.Urls.Single() + "/api/telemetry");
        request.Headers.Add("Cf-Ray", "synthetic-test");
        request.Headers.Authorization = new("Bearer",
            new JwtService(Jwt).GenerateBrowserAccessToken("synthetic-user", "user@example.test", "User", ["user"]));
        using var response = await Http.SendAsync(request, ct);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    // Case 4.
    [Fact]
    public async Task The_event_catalogue_no_longer_lists_the_request_event()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var ct = timeout.Token;
        await using var tunnel = new CloudflareTunnelService();
        await using var app = CreateAppHost(tunnel, "schema", upstream: "http://127.0.0.1:9");
        await app.StartAsync(ct);

        var schema = JsonDocument.Parse(await Http.GetStringAsync(app.Urls.Single() + "/ws/schema", ct)).RootElement;
        var types = schema.GetProperty("events").EnumerateArray().Select(e => e.GetProperty("type").GetString()).ToList();
        Assert.DoesNotContain("telemetry.request", types);
        Assert.Contains("log.entry", types);
        Assert.Contains("upstream.connected", types);
        Assert.Contains("upstream.disconnected", types);
    }

    // Case 5: two hops. Requests on the far host reach nobody; what the far host does broadcast still arrives whole
    // and in order, followed by the near host's own event.
    [Fact]
    public async Task Requests_on_an_upstream_host_send_nothing_and_its_events_still_arrive_whole_and_in_order()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = timeout.Token;
        await using var tunnel = new CloudflareTunnelService();
        await using var far = CreateAppHost(tunnel, "far");
        await far.StartAsync(ct);
        await using var near = CreateAppHost(tunnel, "near-of-two", far.Urls.Single());
        await near.StartAsync(ct);

        using var chat = await ConnectAsync(near, remoteRole: null, ct);
        Assert.Equal("upstream.connected", ReadType(await ReceiveAsync(chat, ct)));
        for (var i = 0; i < 20; i++)
            (await Http.GetAsync(far.Urls.Single() + "/probe", ct)).EnsureSuccessStatusCode();
        var large = new string('x', LargePayloadSize);
        far.Services.GetRequiredService<WebSocketBroadcaster>().Broadcast("test.relay", new { value = large });

        using (var relayed = JsonDocument.Parse(await ReceiveAsync(chat, ct)))
        {
            Assert.Equal("test.relay", relayed.RootElement.GetProperty("type").GetString());
            Assert.True(relayed.RootElement.GetProperty("data").GetProperty("value").GetString() == large,
                "The large upstream payload should arrive intact.");
        }
        (await Http.GetAsync(near.Urls.Single() + "/probe", ct)).EnsureSuccessStatusCode();
        near.Services.GetRequiredService<WebSocketBroadcaster>().Broadcast("test.local", new { });
        Assert.Equal("test.local", ReadType(await ReceiveAsync(chat, ct)));
    }

    private WebApplication CreateAppHost(CloudflareTunnelService tunnel, string name, string? upstream = null)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAppHostLogging();
        builder.Services.AddAppHostAuth(new AuthOptions { Jwt = Jwt });
        builder.Services.AddAppHostTelemetry(options =>
        {
            options.AppName = "Test";
            options.DbPath = Path.Combine(_folder, name, "telemetry.db");
            options.FlightRecorder.ProcessSampler = false;
            options.FlightRecorder.StallDetector = false;
        });
        var app = builder.Build();
        app.UseAppHostForwardedHeaders();
        app.UseAppHostJwtAuth();
        app.UseAppHostTelemetry();
        app.UseWebSockets();
        app.MapGet("/probe", () => Results.Ok(new { ok = true }));
        app.MapAppHostEndpoints(new TestDescriptor(app.CreateEndpointRegistry()), tunnel, "Test", () => new(),
            logService: app.Services.GetRequiredService<LogService>(), wsProxyUpstreams: upstream is null ? null : [upstream],
            mapRemoteAccess: false, mapAutoStart: false);
        return app;
    }

    private static async Task<ClientWebSocket> ConnectAsync(WebApplication app, string? remoteRole, CancellationToken ct)
    {
        var client = new ClientWebSocket();
        if (remoteRole is not null)
        {
            client.Options.SetRequestHeader("Cf-Ray", "synthetic-test");
            client.Options.SetRequestHeader("Authorization", "Bearer " +
                new JwtService(Jwt).GenerateBrowserAccessToken("synthetic-user", "user@example.test", "User", [remoteRole]));
        }
        try
        {
            await client.ConnectAsync(new UriBuilder(app.Urls.Single()) { Scheme = "ws", Path = "/ws" }.Uri, ct);
            return client;
        }
        catch
        {
            client.Dispose();
            throw;
        }
    }

    private static async Task<byte[]> ReceiveAsync(WebSocket ws, CancellationToken ct)
    {
        using var message = new MemoryStream();
        var buffer = new byte[8192];
        WebSocketReceiveResult result;
        do
        {
            result = await ws.ReceiveAsync(buffer, ct);
            Assert.Equal(WebSocketMessageType.Text, result.MessageType);
            message.Write(buffer, 0, result.Count);
        } while (!result.EndOfMessage);
        return message.ToArray();
    }

    private static string? ReadType(byte[] message)
    {
        using var document = JsonDocument.Parse(message);
        return document.RootElement.GetProperty("type").GetString();
    }

    private static async Task<bool> Delay(CancellationToken ct)
    {
        await Task.Delay(50, ct);
        return true;
    }

    private sealed class TestDescriptor(EndpointRegistry registry) : RegistryServiceDescriptor(registry)
    {
        public override string ServiceName => "Test";
        public override string Version => "1.0";
        public override string Description => "AppHost request telemetry test";
        public override string ApiBase => "";
        public override Task<IReadOnlyList<CapabilityDescriptor>> GetCapabilitiesAsync() =>
            Task.FromResult<IReadOnlyList<CapabilityDescriptor>>([]);
    }
}
