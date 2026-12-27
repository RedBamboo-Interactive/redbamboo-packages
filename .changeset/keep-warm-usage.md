---
"@redbamboo/chat": minor
---

Session info says what keeping the prompt cache warm saved. The Usage tab's Prompt cache block has a "Kept warm" row ("Saved about $4.20 · 3 refreshes, $0.15", the refreshes and their cost while nothing has been saved, or tokens without a known price), and the subscription block has a quiet line with the provider's 7-day net. Both read the new optional `promptCache.keepWarm` (`PromptCacheKeepWarm`) and `ProviderUsageSnapshot.keepWarm` (`ProviderKeepWarmUsage`), and show nothing without them. Session health's cache signals wait for `keepWarm.warmUntil` when it is later than the last request's own expiry, and the expiry countdown stays away while a refresh planned before it (`keepWarm.nextRefreshAt`) is at most 2 minutes late. For a provider that only documents a minimum lifetime (new optional `promptCache.guaranteedSeconds`, Codex), a muted "Prompt cache may be cold" shows once that minimum has passed, with no countdown before it.
