namespace RedBamboo.AppHost.Telemetry;

/// <summary>
/// The service's own write gate for the one moment its database file is replaced (the one-time
/// auto-vacuum conversion). Every in-process user of the file (request writer, flight recorder writer and
/// readers, <see cref="TelemetryReader"/>) holds it shared for the length of one operation; the swap takes it
/// exclusively, so while it is held nobody has the file open and renaming it cannot fail on Windows or leave
/// a connection writing to the old file. A waiting swap holds back new operations, so it is not starved.
/// </summary>
internal sealed class TelemetryDbGate : IDisposable
{
    private readonly ReaderWriterLockSlim _lock = new(LockRecursionPolicy.NoRecursion);

    /// <summary>Held shared; null gate (a reader of another app's file) is a no-op lease.</summary>
    public static Lease Enter(TelemetryDbGate? gate)
    {
        if (gate is null) return default;
        gate._lock.EnterReadLock();
        return new Lease(gate._lock, exclusive: false);
    }

    /// <summary>Waits up to <paramref name="timeout"/> for every shared holder to leave; null when it timed out.</summary>
    public Lease? TryEnterExclusive(TimeSpan timeout)
        => _lock.TryEnterWriteLock(timeout) ? new Lease(_lock, exclusive: true) : null;

    public void Dispose() => _lock.Dispose();

    public readonly struct Lease : IDisposable
    {
        private readonly ReaderWriterLockSlim? _lock;
        private readonly bool _exclusive;

        internal Lease(ReaderWriterLockSlim rwl, bool exclusive)
        {
            _lock = rwl;
            _exclusive = exclusive;
        }

        public void Dispose()
        {
            if (_lock is null) return;
            if (_exclusive) _lock.ExitWriteLock();
            else _lock.ExitReadLock();
        }
    }
}
