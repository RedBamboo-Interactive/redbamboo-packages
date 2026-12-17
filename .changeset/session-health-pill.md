---
"@redbamboo/chat": minor
---

Session health pill in the composer. `ChatPanel` and `Composer` take an optional `sessionHealth` (`SessionHealthProps`: `stats`, `providerUsage`, `onOpenDetails`, `onStartFresh`, `onCompact`). When the session needs attention, a pill at the composer's bottom left shows the most urgent signal with a `+N` count and opens a "Session health" popover listing every signal: cache cold, compacted 3+ times, usage limit close, context nearly full, cache expiring. A healthy session shows nothing, and hosts that pass nothing see no change. "Cache expiring" shows only in the last sixth of the cache TTL, at most ten minutes, so a five-minute cache stays quiet after each turn.

`deriveSessionHealth(input, now)` (also at `@redbamboo/chat/session-health`) is the pure derivation, with every threshold a named constant. `useSessionHealth` re-runs it at the returned `nextChangeAt` rather than on a fixed interval. `SessionStats` gains `compactionCount`, and `PromptCacheUsage` gains `lastRequestAt`, `ttlSeconds` and `invalidatedBy`.
