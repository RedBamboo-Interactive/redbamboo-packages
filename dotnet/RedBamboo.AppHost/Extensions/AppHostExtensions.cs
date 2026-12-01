using System.Net;
using System.Net.Http;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using RedBamboo.AppHost.Auth;
using RedBamboo.AppHost.Discovery;
using RedBamboo.AppHost.Logging;
using RedBamboo.AppHost.Proxy;
using RedBamboo.AppHost.RemoteAccess;
using RedBamboo.AppHost.Startup;
using RedBamboo.AppHost.Telemetry;
using RedBamboo.AppHost.Tunnel;
using RedBamboo.AppHost.WebSockets;

namespace RedBamboo.AppHost.Extensions;

public static class AppHostExtensions
{
    public static IServiceCollection AddAppHostTunnel(this IServiceCollection services)
    {
        services.AddSingleton<CloudflareTunnelService>();
        return services;
    }

    public static IServiceCollection AddAppHostWebSocket(this IServiceCollection services)
    {
        services.TryAddSingleton<WebSocketBroadcaster>();
        return services;
    }

    public static IServiceCollection AddAppHostLogging(
        this IServiceCollection services, Action<LogServiceOptions>? configure = null)
    {
        var options = new LogServiceOptions { Source = "app" };
        configure?.Invoke(options);
        var logService = new LogService(options);
        services.AddSingleton(logService);
        services.AddAppHostWebSocket();
        return services;
    }

    /// <summary>
    /// Registers <see cref="TelemetryService"/>. The container creates it, so disposing the host stops
    /// its flight recorder, writer and cleanup; a hosted service creates it when the host starts, so
    /// they run on a host that has served no request.
    /// </summary>
    public static IServiceCollection AddAppHostTelemetry(
        this IServiceCollection services, Action<TelemetryOptions> configure)
    {
        var options = new TelemetryOptions { AppName = "Unknown" };
        configure(options);
        // A factory, never a ready-made instance: the container disposes only what it creates.
        services.AddSingleton(_ => new TelemetryService(options));
        services.AddHostedService<TelemetryStartup>();
        services.AddAppHostWebSocket();
        return services;
    }

    /// <summary>
    /// Build the forwarded-headers options: honour X-Forwarded-For / X-Forwarded-Proto, but ONLY
    /// when the immediate peer is a loopback proxy.
    ///
    /// This previously called <c>KnownNetworks.Clear()</c> AND <c>KnownProxies.Clear()</c>, which
    /// tells ASP.NET to accept the header from any peer whatsoever. Because this middleware runs
    /// before authentication and overwrites <c>Connection.RemoteIpAddress</c>, and because the auth
    /// layer decides "is this local?" from that same property, any host that could reach the port
    /// could send <c>X-Forwarded-For: 127.0.0.1</c> and be treated as a loopback caller. On a
    /// service bound to 0.0.0.0 that is unauthenticated admin for the whole LAN.
    ///
    /// Loopback stays trusted deliberately: cloudflared terminates on the host and connects to
    /// Kestrel over 127.0.0.1, so its X-Forwarded-For (carrying the real client IP) must still be
    /// honoured or every tunnel request would look like it came from localhost.
    ///
    /// ForwardLimit 1 (the framework default, pinned here because it is load-bearing) takes only
    /// the rightmost entry -- the one the trusted proxy appended -- so a client-supplied value
    /// further left in the chain cannot win.
    /// </summary>
    public static ForwardedHeadersOptions CreateForwardedHeadersOptions()
    {
        var options = new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
            ForwardLimit = 1,
        };

        // Trust no network range, and exactly two peers: loopback v4 and v6.
        options.KnownNetworks.Clear();
        options.KnownProxies.Clear();
        options.KnownProxies.Add(IPAddress.Loopback);
        options.KnownProxies.Add(IPAddress.IPv6Loopback);
        return options;
    }

    public static IApplicationBuilder UseAppHostForwardedHeaders(this IApplicationBuilder app)
        => app.UseForwardedHeaders(CreateForwardedHeadersOptions());

    public static IApplicationBuilder UseAppHostTelemetry(this IApplicationBuilder app)
    {
        if (app.ApplicationServices.GetService<TelemetryService>() is null)
            return app;
        return app.UseMiddleware<TelemetryMiddleware>();
    }

    public static IApplicationBuilder UseAppHostAuth(
        this IApplicationBuilder app, BearerAuthOptions options)
    {
        return app.UseMiddleware<BearerAuthMiddleware>(options);
    }

    public static IServiceCollection AddAppHostAuth(
        this IServiceCollection services, AuthOptions options)
    {
        services.AddSingleton(options);

        if (options.Jwt != null)
        {
            services.AddSingleton(options.Jwt);
            services.AddSingleton<JwtService>();
        }

        if (options.Google != null)
        {
            services.AddSingleton(options.Google);
            // Not typed clients: singletons keep these services, so each takes the factory instead of a client.
            services.AddHttpClient(nameof(GoogleAuthProvider));
            services.AddTransient(sp => new GoogleAuthProvider(
                sp.GetRequiredService<GoogleAuthOptions>(), sp.GetRequiredService<IHttpClientFactory>()));
            services.AddSingleton<IAuthProvider>(sp => sp.GetRequiredService<GoogleAuthProvider>());

            services.AddSingleton<GoogleTokenStore>(sp => new GoogleTokenStore(
                sp.GetRequiredService<GoogleAuthOptions>(), sp.GetRequiredService<IHttpClientFactory>()));
            services.AddSingleton<GoogleApiProxy>(sp => new GoogleApiProxy(
                sp.GetRequiredService<GoogleTokenStore>(), sp.GetRequiredService<IHttpClientFactory>()));
        }

        services.AddSingleton<AuthenticatedHttpClientFactory>();
        services.AddSingleton<IExecutionTokenIssuer, ExecutionTokenIssuer>();

        services.AddSingleton<IUserStore, RedLeafUserStore>();
        services.AddSingleton<IRefreshTokenStore, RedLeafRefreshTokenStore>();
        // A host that keeps device-session records registers its own; without one every session is approved.
        services.TryAddSingleton<IDeviceSessionHooks>(DefaultDeviceSessionHooks.Instance);

        services.AddSingleton(new PermissionDataSourceOptions());
        services.AddHttpClient(nameof(HttpPermissionDataSource));
        services.AddTransient(sp => new HttpPermissionDataSource(
            sp.GetRequiredService<IHttpClientFactory>(),
            sp.GetRequiredService<PermissionDataSourceOptions>(),
            sp.GetRequiredService<ILogger<HttpPermissionDataSource>>()));
        services.AddSingleton<IPermissionDataSource>(sp => sp.GetRequiredService<HttpPermissionDataSource>());
        services.AddSingleton<IPermissionService, PermissionService>();

        return services;
    }

    public static IServiceCollection AddAppHostAuth(
        this IServiceCollection services, Action<AuthOptions> configure)
    {
        var options = new AuthOptions();
        configure(options);
        return services.AddAppHostAuth(options);
    }

    public static IServiceCollection AddPermissionDataSource<T>(
        this IServiceCollection services) where T : class, IPermissionDataSource
    {
        services.AddSingleton<IPermissionDataSource, T>();
        return services;
    }

    public static IApplicationBuilder UseUserDetection(this IApplicationBuilder app)
    {
        return app.UseMiddleware<UserDetectionMiddleware>();
    }

    public static IApplicationBuilder UseAppHostJwtAuth(this IApplicationBuilder app)
    {
        var options = app.ApplicationServices.GetService<AuthOptions>();
        if (options is null) return app;
        return app.UseMiddleware<AuthMiddleware>();
    }

    public static void MapAuthEndpoints(this EndpointRegistry registry)
    {
        AuthEndpoints.Map(registry);
    }

    /// <summary>
    /// Maps the auth endpoints; with <paramref name="serveLoginPage"/> false, /login is left to the
    /// app's own sign-in screen instead of the built-in provider-only page.
    /// </summary>
    public static void MapAuthEndpoints(this EndpointRegistry registry, bool serveLoginPage)
    {
        AuthEndpoints.Map(registry, serveLoginPage);
    }

    public static EndpointRegistry CreateEndpointRegistry(this WebApplication app)
        => new EndpointRegistry(app);

    public static WebApplication MapAppHostEndpoints(
        this WebApplication app,
        IServiceDescriptor descriptor,
        CloudflareTunnelService tunnelService,
        string appName,
        Func<TunnelConfig> getTunnelConfig,
        LogService? logService = null,
        Dictionary<string, string>? proxyRoutes = null,
        IReadOnlyList<string>? wsProxyUpstreams = null,
        bool mapRemoteAccess = true,
        bool mapAutoStart = true,
        StartupLaunchCommand? autoStartCommand = null)
    {
        var broadcaster = app.Services.GetService<WebSocketBroadcaster>();
        var telemetry = app.Services.GetService<TelemetryService>();

        DiscoveryEndpoints.MapDiscoveryEndpoints(app, descriptor, tunnelService, broadcaster,
            hasLogs: logService is not null,
            hasTelemetry: telemetry is not null,
            proxyRoutes: proxyRoutes);
        // Headless children (e.g. Compute under the Leaf kernel) skip these: the parent
        // owns the one tunnel and the one autostart entry.
        if (mapRemoteAccess)
            RemoteAccessEndpoints.MapRemoteAccessEndpoints(app, tunnelService, appName, getTunnelConfig);
#if WINDOWS
        if (mapAutoStart)
            Startup.AutoStartEndpoints.MapAutoStartEndpoints(app, appName, autoStartCommand);
#endif

        if (logService is not null)
            LogEndpoints.MapLogEndpoints(app, logService);

        if (telemetry is not null)
        {
            if (logService is not null)
                telemetry.AttachLog(logService);

            if (descriptor is RegistryServiceDescriptor rsd)
                foreach (var ep in rsd.Registry.GetEndpoints())
                    telemetry.DescribeRoute(ep.Method, ep.Path, ep.Description);

            TelemetryEndpoints.MapTelemetryEndpoints(app, telemetry);
        }

        var wsProxyRoutes = new List<ProxyRouteConfig>();
        var seenWsUpstreams = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (proxyRoutes is { Count: > 0 })
        {
            var routes = proxyRoutes.Select(kv => new ProxyRouteConfig
            {
                PathPrefix = kv.Key,
                UpstreamBaseUrl = kv.Value,
                ProxyWebSocket = seenWsUpstreams.Add(kv.Value),
            }).ToList();
            ProxyEndpoints.MapProxyEndpoints(app, routes);
            wsProxyRoutes.AddRange(routes.Where(r => r.ProxyWebSocket));
        }

        // Some hosts implement their own HTTP proxy because they must stamp trust-boundary
        // metadata (RedLeaf's Compute provenance is one example) but still need the shared
        // root /ws endpoint to merge upstream events. Keep that configuration independent
        // from HTTP proxy route registration so the two endpoint maps cannot conflict.
        if (wsProxyUpstreams is { Count: > 0 })
        {
            foreach (var upstream in wsProxyUpstreams)
            {
                if (string.IsNullOrWhiteSpace(upstream) || !seenWsUpstreams.Add(upstream)) continue;
                wsProxyRoutes.Add(new ProxyRouteConfig
                {
                    PathPrefix = "",
                    UpstreamBaseUrl = upstream,
                    ProxyWebSocket = true,
                });
            }
        }

        if (broadcaster is not null)
        {
            var alreadyRegistered = broadcaster.GetEventSchemas()
                .Any(s => s.Type == WebSocketBroadcaster.LogEntryEventType);
            if (logService is not null && !alreadyRegistered)
            {
                broadcaster.RegisterEvent(new WsEventSchema(
                    WebSocketBroadcaster.LogEntryEventType,
                    "Fired for every new log entry",
                    DataSchema: "LogEntry",
                    Fields: ["id", "timestamp", "level", "category", "source", "message"]));
                Action<LogEntry> forward = entry =>
                    broadcaster.Broadcast(WebSocketBroadcaster.LogEntryEventType, entry.ToWireFormat());
                logService.OnLogEntry += forward;
                // The log service can outlive this host, and would keep its broadcaster with it.
                app.Lifetime.ApplicationStopping.Register(() => logService.OnLogEntry -= forward);
            }

            // Tracked requests are recorded and read through the protected /api/telemetry routes. They are not
            // broadcast: nothing consumed the event, and it reached every socket client without that check.

            WebSocketEndpoints.MapWebSocketEndpoints(app, broadcaster,
                wsProxyRoutes.Count > 0 ? wsProxyRoutes : null);
        }

        WarnOnUnregisteredRoutes(app, descriptor, proxyRoutes);

        return app;
    }

    /// <summary>
    /// Best-effort startup diagnostic: a kernel route mapped on the app but absent from the
    /// EndpointRegistry (and not a known AppHost infra route) is invisible to /discover.
    /// A route under an area's prefix is not: the catalog reads those from the route table.
    /// Logs one warning per undiscoverable route so gaps can't accumulate silently.
    /// </summary>
    private static void WarnOnUnregisteredRoutes(
        WebApplication app, IServiceDescriptor descriptor, Dictionary<string, string>? proxyRoutes)
    {
        app.Lifetime.ApplicationStarted.Register(() => _ = Task.Run(async () =>
        {
            try
            {
                var areas = await descriptor.GetAreasAsync();
                var registered = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var ep in descriptor.GetAppEndpoints())
                    registered.Add($"{ep.Method} {ep.Path.TrimEnd('/')}");

                var infraPrefixes = new List<string>
                {
                    "/ping", "/health", "/discover", "/openapi.json",
                    "/api/remote", "/api/autostart", "/api/logs", "/api/telemetry",
                    "/ws", "/login", "/auth",
                };
                if (proxyRoutes is not null)
                    infraPrefixes.AddRange(proxyRoutes.Keys);
                infraPrefixes.AddRange(areas.Select(area => area.RoutePrefix));
                infraPrefixes.AddRange(areas.Select(area => area.PublicPrefix).OfType<string>());

                var sources = ((Microsoft.AspNetCore.Routing.IEndpointRouteBuilder)app).DataSources;
                foreach (var endpoint in sources.SelectMany(ds => ds.Endpoints))
                {
                    if (endpoint is not Microsoft.AspNetCore.Routing.RouteEndpoint route) continue;
                    var pattern = route.RoutePattern.RawText;
                    if (string.IsNullOrEmpty(pattern)) continue;
                    if (!pattern.StartsWith('/')) pattern = "/" + pattern;
                    if (pattern == "/" || pattern.Contains("{**") || pattern.Contains("{*path")) continue;
                    if (infraPrefixes.Any(p => pattern.StartsWith(p, StringComparison.OrdinalIgnoreCase))) continue;

                    var methods = endpoint.Metadata
                        .GetMetadata<Microsoft.AspNetCore.Routing.HttpMethodMetadata>()?.HttpMethods
                        ?? ["GET"];
                    foreach (var method in methods)
                    {
                        if (!registered.Contains($"{method} {pattern.TrimEnd('/')}"))
                            app.Logger.LogWarning(
                                "Route {Method} {Pattern} is not in the EndpointRegistry — it is invisible to /discover. " +
                                "Register it via the registry map methods or registry.Describe().",
                                method, pattern);
                    }
                }
            }
            catch
            {
                // Diagnostics only — never let this interfere with startup.
            }
        }));
    }
}
