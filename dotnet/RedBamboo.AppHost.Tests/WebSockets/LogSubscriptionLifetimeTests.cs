using System.Reflection;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using RedBamboo.AppHost.Discovery;
using RedBamboo.AppHost.Extensions;
using RedBamboo.AppHost.Logging;
using RedBamboo.AppHost.Tunnel;
using Xunit;

namespace RedBamboo.AppHost.Tests.WebSockets;

public class LogSubscriptionLifetimeTests
{
    private sealed class Descriptor(EndpointRegistry registry) : RegistryServiceDescriptor(registry)
    {
        public override string ServiceName => "Probe";
        public override string Version => "1.0";
        public override string Description => "Probe service";
        public override string ApiBase => "http://127.0.0.1:1";

        public override Task<IReadOnlyList<CapabilityDescriptor>> GetCapabilitiesAsync() =>
            Task.FromResult<IReadOnlyList<CapabilityDescriptor>>([]);
    }

    [Fact]
    public async Task StoppingTheApplicationRemovesItsLogSubscription()
    {
        // The log service outlives the host, as a static one does across an in-place restart.
        var log = new LogService(new LogServiceOptions { Source = "probe" });
        Action<LogEntry> other = _ => { };
        log.OnLogEntry += other;

        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAppHostWebSocket();
        await using var app = builder.Build();
        app.MapAppHostEndpoints(new Descriptor(new EndpointRegistry(app)), new CloudflareTunnelService(), "Probe",
            () => throw new InvalidOperationException("No tunnel in this test."), log,
            mapRemoteAccess: false, mapAutoStart: false);
        await app.StartAsync();
        Assert.Equal(2, Subscribers(log).Length);

        await app.StopAsync();

        Assert.Equal([other], Subscribers(log));
    }

    private static Delegate[] Subscribers(LogService log)
    {
        var field = typeof(LogService).GetField(nameof(LogService.OnLogEntry), BindingFlags.Instance | BindingFlags.NonPublic)!;
        return ((Delegate?)field.GetValue(log))?.GetInvocationList() ?? [];
    }
}
