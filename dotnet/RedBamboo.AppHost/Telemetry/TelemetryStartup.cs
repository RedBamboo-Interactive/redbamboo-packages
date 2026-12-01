using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace RedBamboo.AppHost.Telemetry;

/// <summary>
/// Creates the host's <see cref="TelemetryService"/> when the host starts. It does not stop it: the
/// container disposes it with the host, after requests still in flight at stop have been recorded.
/// </summary>
internal sealed class TelemetryStartup(IServiceProvider services) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken)
    {
        services.GetRequiredService<TelemetryService>();
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
