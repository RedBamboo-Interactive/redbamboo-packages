using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;
using System.Runtime.Loader;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using RedBamboo.AppHost.Discovery;
using Xunit;

namespace RedBamboo.AppHost.Tests.Discovery;

public class DiscoverySchemaCacheTests
{
    private enum Colour { Red, Green }

    private sealed record Child(int Id, string? Note);

    private sealed record Parent(string Name, Child? Favourite, IReadOnlyList<Child> Children, Colour Colour, double[] Weights);

    private sealed class Settable
    {
        public Guid Id { get; set; }
        public DateTimeOffset? At { get; set; }
        public Dictionary<string, int> Counts { get; set; } = [];
    }

    [Theory]
    [InlineData(typeof(Child), """{"type":"object","properties":{"id":{"type":"integer"},"note":{"type":["string","null"]}},"required":["id"]}""")]
    [InlineData(typeof(Parent), """{"type":"object","properties":{"name":{"type":"string"},"favourite":{"type":["object","null"],"properties":{"id":{"type":"integer"},"note":{"type":["string","null"]}},"required":["id"]},"children":{"type":"array","items":{"type":"object","properties":{"id":{"type":"integer"},"note":{"type":["string","null"]}},"required":["id"]}},"colour":{"type":"integer"},"weights":{"type":"array","items":{"type":"number"}}},"required":["name","children","colour","weights"]}""")]
    [InlineData(typeof(Settable), """{"type":"object","properties":{"id":{"type":"string","format":"uuid"},"at":{"type":["string","null"],"format":"date-time"},"counts":{"type":"object","additionalProperties":{"type":"integer"}}}}""")]
    [InlineData(typeof(int[]), """{"type":"array","items":{"type":"integer"}}""")]
    public void SchemasOfRepresentativeTypesAreUnchanged(Type type, string expected)
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { NumberHandling = default };

        var schema = DiscoveryCatalog.SchemaFor(type, options);

        Assert.Equal(expected, schema?.ToJsonString());
        Assert.Same(schema, DiscoveryCatalog.SchemaFor(type, options));
    }

    [Fact]
    public void ADescribedPluginTypeDoesNotKeepItsLoadContextAlive()
    {
        var context = DescribePluginTypeAndUnload();

        for (var attempt = 0; attempt < 20 && StillAlive(context); attempt++)
            Thread.Sleep(100);

        Assert.False(context.IsAlive, "The unloaded load context is still reachable.");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference DescribePluginTypeAndUnload()
    {
        var context = new AssemblyLoadContext("schema-probe", isCollectible: true);
        var type = context.LoadFromStream(EmitAssembly()).GetType("Probe.Body", throwOnError: true)!;

        var endpoint = new RouteEndpointBuilder(_ => Task.CompletedTask, RoutePatternFactory.Parse("/api/apps/probe/body"), 0);
        endpoint.Metadata.Add(new HttpMethodMetadata(["POST"]));
        endpoint.Metadata.Add(new AcceptsMetadata([], type));
        // Settings no other test uses: System.Text.Json shares its type cache between equivalent options.
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { MaxDepth = 61 };
        var catalog = DiscoveryCatalog.Build([new DefaultEndpointDataSource(endpoint.Build())], [], [],
            [new DiscoveryArea("probe", "Probe", "plugin", "/api/apps/probe")], options);

        var schema = Assert.Single(catalog.Routes).RequestBody;
        Assert.Contains("\"title\"", Assert.IsAssignableFrom<System.Text.Json.Nodes.JsonNode>(schema).ToJsonString());

        context.Unload();
        return new WeakReference(context);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool StillAlive(WeakReference context)
    {
        // The serializer has a cache of its own, which the host that unloads a plugin empties; not under test here.
        typeof(JsonSerializerOptions).Assembly
            .GetType("System.Text.Json.JsonSerializerOptionsUpdateHandler", throwOnError: true)!
            .GetMethod("ClearCache", BindingFlags.Public | BindingFlags.Static)!
            .Invoke(null, [null]);
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true);
        GC.WaitForPendingFinalizers();
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true);
        return context.IsAlive;
    }

    /// <summary>A one-class assembly: <c>Probe.Body</c> with a string property <c>Title</c>.</summary>
    private static MemoryStream EmitAssembly()
    {
        var assembly = new PersistedAssemblyBuilder(new AssemblyName("SchemaProbe"), typeof(object).Assembly);
        var type = assembly.DefineDynamicModule("SchemaProbe").DefineType("Probe.Body", TypeAttributes.Public);
        type.DefineDefaultConstructor(MethodAttributes.Public);
        var field = type.DefineField("_title", typeof(string), FieldAttributes.Private);
        const MethodAttributes accessor = MethodAttributes.Public | MethodAttributes.SpecialName | MethodAttributes.HideBySig;

        var get = type.DefineMethod("get_Title", accessor, typeof(string), Type.EmptyTypes);
        var il = get.GetILGenerator();
        il.Emit(OpCodes.Ldarg_0);
        il.Emit(OpCodes.Ldfld, field);
        il.Emit(OpCodes.Ret);

        var set = type.DefineMethod("set_Title", accessor, typeof(void), [typeof(string)]);
        il = set.GetILGenerator();
        il.Emit(OpCodes.Ldarg_0);
        il.Emit(OpCodes.Ldarg_1);
        il.Emit(OpCodes.Stfld, field);
        il.Emit(OpCodes.Ret);

        var property = type.DefineProperty("Title", PropertyAttributes.None, typeof(string), null);
        property.SetGetMethod(get);
        property.SetSetMethod(set);
        type.CreateType();

        var stream = new MemoryStream();
        assembly.Save(stream);
        stream.Position = 0;
        return stream;
    }
}
