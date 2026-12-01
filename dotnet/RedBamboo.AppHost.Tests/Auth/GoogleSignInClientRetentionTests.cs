using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http;
using RedBamboo.AppHost.Auth;
using RedBamboo.AppHost.Extensions;
using Xunit;

namespace RedBamboo.AppHost.Tests.Auth;

/// <summary>
/// DefaultHttpClientFactory is not disposed with its container: while an expired handler is still in use, its
/// cleanup timer keeps running and the static timer queue pins the factory and the container. A singleton that
/// stores a factory client therefore keeps its whole host alive after the host is gone.
/// </summary>
public class GoogleSignInClientRetentionTests
{
    /// <summary>The factory looks for collected handlers every 10 seconds, so a freed host needs a few rounds.</summary>
    private static readonly TimeSpan CollectionDeadline = TimeSpan.FromSeconds(35);

    [Fact]
    public void AHostThatServedTheLoginRedirectIsCollected()
        => AssertHostIsCollected(services =>
        {
            // What /auth/login does: resolve the provider and build the authorize URL.
            var provider = services.GetRequiredService<IAuthProvider>();
            Assert.StartsWith("https://accounts.google.com/", provider.GetAuthorizeUrl("http://localhost/auth/callback", "s"));
            return Task.CompletedTask;
        }, expectedClients: []);

    [Fact]
    public void AHostThatExchangedACodeIsCollected()
        => AssertHostIsCollected(async services =>
        {
            var provider = services.GetRequiredService<IAuthProvider>();
            // The stub refuses the code, so nothing goes on to fetch Google's signing certificates.
            await Assert.ThrowsAsync<HttpRequestException>(
                () => provider.ExchangeCodeAsync("code", "http://localhost/auth/callback"));
        }, expectedClients: ["GoogleAuthProvider"]);

    [Fact]
    public void AHostThatRefreshedAGoogleTokenIsCollected()
        => AssertHostIsCollected(async services =>
        {
            var store = services.GetRequiredService<GoogleTokenStore>();
            await store.StoreTokensAsync("user", "expired", "refresh", DateTimeOffset.UtcNow.AddMinutes(-5));
            Assert.Equal("fresh", await store.GetValidAccessTokenAsync("user"));
        }, expectedClients: [""]);

    [Fact]
    public void AHostThatCalledTheGoogleApisIsCollected()
        => AssertHostIsCollected(async services =>
        {
            var store = services.GetRequiredService<GoogleTokenStore>();
            await store.StoreTokensAsync("user", "current", "refresh", DateTimeOffset.UtcNow.AddHours(1));
            var proxy = services.GetRequiredService<GoogleApiProxy>();
            Assert.Empty(await proxy.GetCalendarEventsAsync("user", DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddDays(1)));
            Assert.Equal(0, await proxy.GetStepsAsync("user", new DateOnly(2026, 1, 1)));
        }, expectedClients: [""]);

    [Fact]
    public void AHostThatLoadedRolePermissionsIsCollected()
        => AssertHostIsCollected(async services =>
        {
            var source = services.GetRequiredService<IPermissionDataSource>();
            Assert.Empty(await source.LoadRolesAsync());
        }, expectedClients: ["HttpPermissionDataSource"]);

    /// <param name="expectedClients">Named clients that must have reached the stub; each keeps its own name.</param>
    private static void AssertHostIsCollected(Func<IServiceProvider, Task> exercise, string[] expectedClients)
    {
        var data = Path.Combine(Path.GetTempPath(), "apphost-retention-" + Guid.NewGuid().ToString("N"));
        var called = new ConcurrentQueue<string>();
        try
        {
            var (host, canary) = UseAndDisposeHost(data, called, exercise);

            var deadline = DateTime.UtcNow + CollectionDeadline;
            while (StillAlive(host, canary) && DateTime.UtcNow < deadline)
                Thread.Sleep(500);

            Assert.False(canary.IsAlive, "A singleton of the disposed host is still reachable.");
            Assert.False(host.IsAlive, "The disposed service provider is still reachable.");
            foreach (var name in expectedClients)
                Assert.Contains(name, called);
        }
        finally
        {
            if (Directory.Exists(data)) Directory.Delete(data, recursive: true);
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static (WeakReference Host, WeakReference Canary) UseAndDisposeHost(
        string data, ConcurrentQueue<string> called, Func<IServiceProvider, Task> exercise)
    {
        var services = new ServiceCollection();
        services.AddAppHostAuth(new AuthOptions
        {
            Google = new GoogleAuthOptions { ClientId = "client", ClientSecret = "secret", DataDirectory = data },
        });
        services.AddSingleton<Canary>();
        services.ConfigureAll<HttpClientFactoryOptions>(options =>
        {
            options.HandlerLifetime = TimeSpan.FromSeconds(1);
            options.HttpMessageHandlerBuilderActions.Add(
                builder => builder.PrimaryHandler = new Stub(builder.Name ?? "", called));
        });

        var host = services.BuildServiceProvider();
        var canary = host.GetRequiredService<Canary>();
        Task.Run(() => exercise(host)).GetAwaiter().GetResult();
        Thread.Sleep(TimeSpan.FromSeconds(2.5)); // past the handler lifetime
        host.Dispose();
        return (new WeakReference(host), new WeakReference(canary));
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool StillAlive(WeakReference host, WeakReference canary)
    {
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true);
        GC.WaitForPendingFinalizers();
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true);
        return host.IsAlive || canary.IsAlive;
    }

    /// <summary>Disposable, so the container tracks it the way it tracks a host's real singletons.</summary>
    private sealed class Canary : IDisposable
    {
        public void Dispose() { }
    }

    private sealed class Stub(string client, ConcurrentQueue<string> called) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            called.Enqueue(client);
            var (status, body) = (request.RequestUri!.Host, client) switch
            {
                ("oauth2.googleapis.com", "GoogleAuthProvider") => (HttpStatusCode.BadRequest, "{}"),
                ("oauth2.googleapis.com", _) => (HttpStatusCode.OK, """{"access_token":"fresh","expires_in":3600}"""),
                ("www.googleapis.com", _) => (HttpStatusCode.OK, "{}"),
                _ => (HttpStatusCode.OK, "[]"),
            };
            return Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json"),
            });
        }
    }
}
