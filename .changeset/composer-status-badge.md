---
"@redbamboo/chat": minor
---

The composer's session health pill becomes an icon-only status badge at the composer's top right, mirroring the voice button, and folds in the maintenance and offline-node strips that sat above the composer. Its tone says what happens if you send now: muted (worth knowing), amber (costs something or waits), red (blocked). A cold cache is amber only from `CACHE_COLD_WARNING_TOKENS` (100k) to rewrite; compaction and a full context are always muted; usage turns red at 100%. New `ChatPanel` prop `providerAuthenticationRecovery` (the props `ProviderAuthenticationRecovery` takes) shows provider sign-in as a red row with its Reconnect / Replace API key link. `SessionHealthInput` gains `maintenance`, `offlineNode` and `providerAuthentication`; `useSessionHealth` takes them as an optional third argument. `SessionStatusBadge` replaces `SessionHealthPill`, which stays as an alias; the trigger's `data-slot` is now `session-status-badge`.
