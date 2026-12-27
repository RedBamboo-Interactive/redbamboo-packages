import assert from "node:assert/strict"
import test from "node:test"
import {
  CACHE_EXPIRING_MAX_WINDOW_MS,
  CACHE_EXPIRING_TTL_FRACTION,
  CACHE_COLD_WARNING_TOKENS,
  CACHE_MIN_CONTEXT_TOKENS,
  COMPACTION_WARNING_COUNT,
  CONTEXT_NOTICE_RATIO,
  KEEP_WARM_OVERDUE_MS,
  SESSION_HEALTH_PRIORITY,
  USAGE_BLOCKED_PERCENT,
  USAGE_NOTICE_PERCENT,
  USAGE_WARNING_PERCENT,
  cacheExpiringWindowMs,
  deriveSessionHealth,
  formatTokenCount,
  formatTtl,
  type SessionHealthInput,
} from "./session-health.ts"
import type { ChatMaintenanceStatus, ProviderUsageSnapshot, SessionStats } from "../types.ts"
import type { ProviderAuthenticationRecoveryProps } from "./provider-authentication-recovery.ts"

const NOW = Date.parse("2026-12-17T12:00:00Z")
const MIN = 60_000
const HOUR = 60 * MIN

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

/** A one-hour cache last used `idleMs` before NOW, with 184k tokens of context. */
function stats(overrides: Partial<SessionStats> = {}, idleMs = 5 * MIN): SessionStats {
  return {
    contextTokens: 184_000,
    contextWindow: 1_000_000,
    promptCache: { lastRequestAt: iso(NOW - idleMs), ttlSeconds: 3600 },
    ...overrides,
  }
}

function usage(usedPercent: number, resetsAt: string | null = iso(NOW + 2 * HOUR + 10 * MIN), extra: Partial<ProviderUsageSnapshot> = {}): ProviderUsageSnapshot {
  return {
    provider: "claude",
    displayName: "Claude",
    fetchedAt: iso(NOW),
    buckets: [{ id: "all", name: "Claude", windows: [{ id: "5h", usedPercent, windowDurationMinutes: 300, resetsAt }] }],
    ...extra,
  }
}

function kinds(input: SessionHealthInput, now = NOW): string[] {
  return deriveSessionHealth(input, now).signals.map(signal => `${signal.kind}:${signal.tone}`)
}

// --- healthy ---------------------------------------------------------------

test("a healthy session has no signals", () => {
  assert.deepEqual(deriveSessionHealth({ stats: stats() }, NOW).signals, [])
  assert.deepEqual(deriveSessionHealth(null, NOW), { signals: [], nextChangeAt: null })
  assert.deepEqual(deriveSessionHealth({ stats: null, providerUsage: null }, NOW), { signals: [], nextChangeAt: null })
})

test("accepts a Date for now", () => {
  assert.deepEqual(deriveSessionHealth({ stats: stats({}, 55 * MIN) }, new Date(NOW)), deriveSessionHealth({ stats: stats({}, 55 * MIN) }, NOW))
})

// --- cache expiring -------------------------------------------------------

test("cache expiring starts exactly at the last ten minutes of the TTL", () => {
  const justBefore = deriveSessionHealth({ stats: stats({}, 50 * MIN - 1) }, NOW)
  assert.deepEqual(justBefore.signals, [])
  assert.equal(justBefore.nextChangeAt, NOW + 1)

  const at = deriveSessionHealth({ stats: stats({}, 50 * MIN) }, NOW)
  assert.equal(at.signals.length, 1)
  assert.deepEqual(at.signals[0], {
    kind: "cache-expiring",
    tone: "muted",
    icon: "ph-timer",
    label: "Cache 10m",
    title: "Prompt cache expires in 10 min",
    detail: "Send within 10 min to keep it warm. After that, the next message rewrites about 184k tokens.",
  })
})

test("cache expiring counts whole minutes up and ticks at each minute boundary", () => {
  // 6 min 30 s left reads 7m and changes when 6 min are left.
  const health = deriveSessionHealth({ stats: stats({}, 53 * MIN + 30_000) }, NOW)
  assert.equal(health.signals[0].label, "Cache 7m")
  assert.equal(health.nextChangeAt, NOW + 30_000)

  // Exactly 6 min left.
  const six = deriveSessionHealth({ stats: stats({}, 54 * MIN) }, NOW)
  assert.equal(six.signals[0].label, "Cache 6m")
  assert.equal(six.nextChangeAt, NOW + MIN)

  // Just over a minute left still reads in whole minutes.
  const two = deriveSessionHealth({ stats: stats({}, 58 * MIN + 59_000) }, NOW)
  assert.equal(two.signals[0].label, "Cache 2m")
  assert.equal(two.nextChangeAt, NOW + 1000)

  // The last minute reads "<1m", and its next change is expiry itself.
  const last = deriveSessionHealth({ stats: stats({}, 59 * MIN) }, NOW)
  assert.deepEqual(
    [last.signals[0].label, last.signals[0].title, last.signals[0].detail],
    ["Cache <1m", "Prompt cache expires in under a minute", "Send within a minute to keep it warm. After that, the next message rewrites about 184k tokens."],
  )
  assert.equal(last.nextChangeAt, NOW + MIN)
})

test("the expiring window is the last sixth of the TTL, at most ten minutes", () => {
  assert.equal(CACHE_EXPIRING_MAX_WINDOW_MS, 10 * MIN)
  assert.equal(CACHE_EXPIRING_TTL_FRACTION, 1 / 6)
  assert.equal(cacheExpiringWindowMs(3600), 10 * MIN)
  assert.equal(cacheExpiringWindowMs(300), 50_000)
  assert.equal(cacheExpiringWindowMs(90), 15_000)
  // Long TTLs cap at ten minutes.
  assert.equal(cacheExpiringWindowMs(24 * 3600), 10 * MIN)
})

test("a five-minute TTL shows expiring only in its last 50 seconds", () => {
  const cache = (idleMs: number) => ({ stats: stats({ promptCache: { lastRequestAt: iso(NOW - idleMs), ttlSeconds: 300 } }) })

  // Right after a turn: quiet, next change at the window start.
  const fresh = deriveSessionHealth(cache(10_000), NOW)
  assert.deepEqual(fresh.signals, [])
  assert.equal(fresh.nextChangeAt, NOW + 240_000)

  const justBefore = deriveSessionHealth(cache(250_000 - 1), NOW)
  assert.deepEqual(justBefore.signals, [])
  assert.equal(justBefore.nextChangeAt, NOW + 1)

  const at = deriveSessionHealth(cache(250_000), NOW)
  assert.equal(at.signals[0].label, "Cache <1m")
  assert.equal(at.nextChangeAt, NOW + 50_000)

  assert.equal(deriveSessionHealth(cache(300_000), NOW).signals[0].kind, "cache-cold")
})

test("an odd TTL of 90 seconds has a 15-second window", () => {
  const cache = (idleMs: number) => ({ stats: stats({ promptCache: { lastRequestAt: iso(NOW - idleMs), ttlSeconds: 90 } }) })
  const before = deriveSessionHealth(cache(74_999), NOW)
  assert.deepEqual(before.signals, [])
  assert.equal(before.nextChangeAt, NOW + 1)

  const at = deriveSessionHealth(cache(75_000), NOW)
  assert.deepEqual(at.signals.map(signal => signal.label), ["Cache <1m"])
  assert.equal(at.nextChangeAt, NOW + 15_000)

  const cold = deriveSessionHealth(cache(90_000), NOW)
  assert.equal(cold.signals[0].kind, "cache-cold")
  assert.match(cold.signals[0].detail, /^Idle 1m, past the 90 s cache\./)
})

test("before the expiring window the next change is the window start", () => {
  const health = deriveSessionHealth({ stats: stats({}, 5 * MIN) }, NOW)
  assert.deepEqual(health.signals, [])
  assert.equal(health.nextChangeAt, NOW + 45 * MIN)
})

test("cache signals need at least 20k tokens of context", () => {
  const below = { contextTokens: CACHE_MIN_CONTEXT_TOKENS - 1 }
  assert.deepEqual(kinds({ stats: stats(below, 55 * MIN) }), [])
  assert.equal(deriveSessionHealth({ stats: stats(below, 55 * MIN) }, NOW).nextChangeAt, null)
  assert.deepEqual(kinds({ stats: stats(below, 2 * HOUR) }), [])
  assert.deepEqual(kinds({ stats: stats({ ...below, promptCache: { invalidatedBy: "model-changed" } }) }), [])

  const at = { contextTokens: CACHE_MIN_CONTEXT_TOKENS }
  assert.deepEqual(kinds({ stats: stats(at, 55 * MIN) }), ["cache-expiring:muted"])
  assert.deepEqual(kinds({ stats: stats(at, 2 * HOUR) }), ["cache-cold:muted"])
  assert.equal(deriveSessionHealth({ stats: stats(at, 2 * HOUR) }, NOW).signals[0].label, "Cache cold · 20k to rewrite")
})

test("a cold cache is muted below 100k tokens to rewrite and amber from 100k", () => {
  assert.equal(CACHE_COLD_WARNING_TOKENS, 100_000)
  const idle = (contextTokens: number) => ({ stats: stats({ contextTokens }, 2 * HOUR) })
  const invalidated = (contextTokens: number) => ({ stats: stats({ contextTokens, promptCache: { invalidatedBy: "model-changed" } }) })
  assert.deepEqual(kinds(idle(CACHE_COLD_WARNING_TOKENS - 1)), ["cache-cold:muted"])
  assert.deepEqual(kinds(idle(CACHE_COLD_WARNING_TOKENS)), ["cache-cold:amber"])
  assert.deepEqual(kinds(invalidated(CACHE_COLD_WARNING_TOKENS - 1)), ["cache-cold:muted"])
  assert.deepEqual(kinds(invalidated(CACHE_COLD_WARNING_TOKENS)), ["cache-cold:amber"])
  // Expiring stays muted whatever the size.
  assert.deepEqual(kinds({ stats: stats({ contextTokens: 700_000 }, 55 * MIN) }), ["cache-expiring:muted"])
})

// --- cache cold -----------------------------------------------------------

test("cache turns cold exactly at expiry and says how long it was idle", () => {
  const before = deriveSessionHealth({ stats: stats({}, HOUR - 1) }, NOW)
  assert.equal(before.signals[0].kind, "cache-expiring")
  assert.equal(before.nextChangeAt, NOW + 1)

  const at = deriveSessionHealth({ stats: stats({}, HOUR) }, NOW)
  assert.deepEqual(at.signals[0], {
    kind: "cache-cold",
    tone: "amber",
    icon: "ph-snowflake",
    label: "Cache cold · 184k to rewrite",
    title: "Prompt cache is cold",
    detail: "Idle 1h, past the 1 h cache. Your next message rewrites about 184k tokens.",
  })
  assert.equal(at.nextChangeAt, NOW + MIN)
})

test("an idle cold cache ticks once a minute for the idle text", () => {
  const health = deriveSessionHealth({ stats: stats({}, HOUR + 14 * MIN + 20_000) }, NOW)
  assert.equal(health.signals[0].detail, "Idle 1h 14m, past the 1 h cache. Your next message rewrites about 184k tokens.")
  assert.equal(health.nextChangeAt, NOW + 40_000)
})

test("an idle cache past a day ticks hourly", () => {
  const health = deriveSessionHealth({ stats: stats({}, 26 * HOUR + 30 * MIN) }, NOW)
  assert.match(health.signals[0].detail, /^Idle 1d 2h, past the 1 h cache\./)
  assert.equal(health.nextChangeAt, NOW + 30 * MIN)
})

test("a five-minute cache names its TTL in minutes", () => {
  const health = deriveSessionHealth({ stats: stats({ promptCache: { lastRequestAt: iso(NOW - 12 * MIN), ttlSeconds: 300 } }) }, NOW)
  assert.match(health.signals[0].detail, /^Idle 12m, past the 5 min cache\./)
})

test("invalidatedBy makes the cache cold whatever the time, with its reason", () => {
  const reasons = {
    "model-changed": "The model changed.",
    "tools-changed": "The available tools changed.",
    "system-prompt-changed": "The system prompt changed.",
    compacted: "The conversation was just compacted.",
  } as const
  for (const [invalidatedBy, reason] of Object.entries(reasons)) {
    const health = deriveSessionHealth({
      stats: stats({ promptCache: { lastRequestAt: iso(NOW - MIN), ttlSeconds: 3600, invalidatedBy: invalidatedBy as keyof typeof reasons } }),
    }, NOW)
    assert.equal(health.signals.length, 1)
    assert.equal(health.signals[0].kind, "cache-cold")
    assert.equal(health.signals[0].detail, `${reason} Your next message rewrites about 184k tokens.`)
    // Nothing about it changes with time.
    assert.equal(health.nextChangeAt, null)
  }
})

test("a null TTL never shows expiring or cold-by-time, but invalidatedBy still shows", () => {
  for (const ttlSeconds of [null, undefined]) {
    for (const idle of [55 * MIN, 3 * HOUR]) {
      const health = deriveSessionHealth({ stats: stats({ promptCache: { lastRequestAt: iso(NOW - idle), ttlSeconds } }) }, NOW)
      assert.deepEqual(health, { signals: [], nextChangeAt: null })
    }
  }
  assert.deepEqual(
    kinds({ stats: stats({ promptCache: { lastRequestAt: iso(NOW - 3 * HOUR), ttlSeconds: null, invalidatedBy: "tools-changed" } }) }),
    ["cache-cold:amber"],
  )
})

test("no last request time means no time-based cache signal", () => {
  assert.deepEqual(kinds({ stats: stats({ promptCache: { ttlSeconds: 3600 } }) }), [])
  assert.deepEqual(kinds({ stats: stats({ promptCache: { ttlSeconds: 3600, lastRequestAt: "not a date" } }) }), [])
  assert.deepEqual(kinds({ stats: stats({ promptCache: null }) }), [])
})

// --- keep warm ------------------------------------------------------------

/** A one-hour cache last used `idleMs` before NOW and kept warm until `warmUntil`. */
function keptWarm(idleMs: number, warmUntil: string | null, extra: Partial<NonNullable<SessionStats["promptCache"]>> = {}): SessionHealthInput {
  return { stats: stats({ promptCache: {
    lastRequestAt: iso(NOW - idleMs), ttlSeconds: 3600,
    keepWarm: { lastRefreshedAt: iso(NOW - 10 * MIN), warmUntil, refreshes: 2, refreshCostUsd: 0.1, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: 0, netSavedUsd: -0.1 },
    ...extra,
  } }) }
}

test("a refresh that holds the cache past the last request delays expiring and cold", () => {
  // Idle for two hours, but warm for another 50 minutes: quiet until the last ten of them.
  const warm = deriveSessionHealth(keptWarm(2 * HOUR, iso(NOW + 50 * MIN)), NOW)
  assert.deepEqual(warm, { signals: [], nextChangeAt: NOW + 40 * MIN })

  const expiring = deriveSessionHealth(keptWarm(2 * HOUR, iso(NOW + 8 * MIN)), NOW)
  assert.deepEqual(expiring.signals.map(signal => signal.label), ["Cache 8m"])
  assert.equal(expiring.nextChangeAt, NOW + MIN)

  // Past warmUntil too: cold, and the idle time still counts from the last message.
  const cold = deriveSessionHealth(keptWarm(3 * HOUR, iso(NOW)), NOW)
  assert.equal(cold.signals[0].kind, "cache-cold")
  assert.match(cold.signals[0].detail, /^Idle 3h, past the 1 h cache\./)
})

test("an earlier, unknown or invalid warmUntil changes nothing", () => {
  for (const idle of [5 * MIN, 55 * MIN, 2 * HOUR]) {
    const plain = deriveSessionHealth({ stats: stats({}, idle) }, NOW)
    for (const warmUntil of [iso(NOW - idle + 30 * MIN), null, "not a date"])
      assert.deepEqual(deriveSessionHealth(keptWarm(idle, warmUntil), NOW), plain)
    assert.deepEqual(deriveSessionHealth(keptWarm(idle, null, { keepWarm: null }), NOW), plain)
  }
})

test("invalidation wins over a warm cache, and an unknown TTL stays quiet", () => {
  const later = iso(NOW + 50 * MIN)
  assert.deepEqual(kinds(keptWarm(2 * HOUR, later, { invalidatedBy: "tools-changed" })), ["cache-cold:amber"])
  for (const until of [later, iso(NOW + 5 * MIN), iso(NOW - MIN)])
    assert.deepEqual(deriveSessionHealth(keptWarm(2 * HOUR, until, { ttlSeconds: null }), NOW), { signals: [], nextChangeAt: null })
})

/** 55 minutes into a one-hour cache, so inside the expiring window, with no refresh done yet. */
function planned(nextRefreshAt: string | null | undefined, idleMs = 55 * MIN) {
  return deriveSessionHealth(keptWarm(idleMs, null, { keepWarm: {
    lastRefreshedAt: null, warmUntil: null, refreshes: 0, refreshCostUsd: null, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: null, netSavedUsd: null,
    ...(nextRefreshAt === undefined ? {} : { nextRefreshAt }),
  } }), NOW)
}

test("a refresh planned before the expiry replaces the countdown", () => {
  assert.equal(KEEP_WARM_OVERDUE_MS, 2 * MIN)
  assert.deepEqual(planned(iso(NOW + MIN)), { signals: [], nextChangeAt: NOW + 3 * MIN })
  // Due now or just late: still expected.
  assert.deepEqual(planned(iso(NOW - MIN)), { signals: [], nextChangeAt: NOW + MIN })
  // Before the expiring window, the next change skips the window's start.
  assert.deepEqual(planned(iso(NOW + 5 * MIN), 50 * MIN), { signals: [], nextChangeAt: NOW + 7 * MIN })
  // Planned for the last minute: the expiry itself is the next change, and past it the cache is cold.
  assert.deepEqual(planned(iso(NOW + 4 * MIN + 30_000)), { signals: [], nextChangeAt: NOW + 5 * MIN })
  assert.equal(planned(iso(NOW - MIN), HOUR).signals[0].kind, "cache-cold")
})

test("an overdue refresh, or one not planned before the expiry, leaves the countdown as it was", () => {
  const countdown = deriveSessionHealth({ stats: stats({}, 55 * MIN) }, NOW)
  assert.deepEqual(countdown.signals.map(signal => signal.label), ["Cache 5m"])
  for (const nextRefreshAt of [iso(NOW - 2 * MIN), iso(NOW - 10 * MIN), iso(NOW + 5 * MIN), iso(NOW + HOUR), "not a date", null, undefined])
    assert.deepEqual(planned(nextRefreshAt), countdown, String(nextRefreshAt))
})

test("a planned refresh does not hide a discarded cache", () => {
  const input = keptWarm(55 * MIN, null, { invalidatedBy: "model-changed" })
  input.stats!.promptCache!.keepWarm!.nextRefreshAt = iso(NOW + MIN)
  assert.deepEqual(kinds(input), ["cache-cold:amber"])
})

// --- guaranteed minimum lifetime --------------------------------------------

/** A Codex session: no exact lifetime, at least 30 minutes, 380k tokens of context. */
function guaranteed(idleMs: number, cache: Partial<NonNullable<SessionStats["promptCache"]>> = {}, extra: Partial<SessionStats> = {}): SessionHealthInput {
  return {
    stats: stats({ contextTokens: 380_000, promptCache: { lastRequestAt: iso(NOW - idleMs), ttlSeconds: null, guaranteedSeconds: 1800, ...cache }, ...extra }),
    providerUsage: usage(5, null, { provider: "codex", displayName: "Codex" }),
  }
}

test("a guaranteed minimum shows nothing before it ends, with no countdown", () => {
  for (const idle of [0, 25 * MIN, 30 * MIN - 1])
    assert.deepEqual(deriveSessionHealth(guaranteed(idle), NOW), { signals: [], nextChangeAt: NOW - idle + 30 * MIN })
})

test("past the guaranteed minimum the cache may be cold, muted whatever the size", () => {
  assert.equal(kinds(guaranteed(30 * MIN))[0], "cache-cold:muted")
  const health = deriveSessionHealth(guaranteed(42 * MIN), NOW)
  assert.deepEqual(health.signals, [{
    kind: "cache-cold",
    tone: "muted",
    icon: "ph-snowflake",
    label: "Cache may be cold · 380k to rewrite",
    title: "Prompt cache may be cold",
    detail: "Idle 42m. Codex keeps the cache for at least 30 min, so your next message may rewrite about 380k tokens.",
  }])
  assert.equal(health.nextChangeAt, NOW + MIN)
  assert.deepEqual(kinds(guaranteed(5 * HOUR, {}, { contextTokens: 700_000 })), ["cache-cold:muted"])
  assert.deepEqual(kinds(guaranteed(5 * HOUR, {}, { contextTokens: CACHE_MIN_CONTEXT_TOKENS - 1 })), [])
  // No provider usage to take the name from.
  const unnamed = deriveSessionHealth({ stats: guaranteed(42 * MIN).stats }, NOW)
  assert.match(unnamed.signals[0].detail, /^Idle 42m\. The provider keeps the cache for at least 30 min,/)
})

test("a refresh extends the guaranteed minimum; an earlier one does not shorten it", () => {
  const refreshed = (idle: number, warmUntil: number) => guaranteed(idle, { keepWarm: {
    lastRefreshedAt: iso(warmUntil - 30 * MIN), warmUntil: iso(warmUntil), refreshes: 2, refreshCostUsd: 0.1, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: 0, netSavedUsd: -0.1,
  } })
  assert.deepEqual(deriveSessionHealth(refreshed(2 * HOUR, NOW + 5 * MIN), NOW), { signals: [], nextChangeAt: NOW + 5 * MIN })
  assert.match(deriveSessionHealth(refreshed(2 * HOUR, NOW), NOW).signals[0].detail, /^Idle 2h\. Codex keeps/)
  assert.deepEqual(kinds(refreshed(10 * MIN, NOW - MIN)), [])
})

test("a known discard is still certain, and an exact lifetime outranks the guarantee", () => {
  const changed = deriveSessionHealth(guaranteed(5 * MIN, { invalidatedBy: "model-changed" }), NOW).signals[0]
  assert.deepEqual([changed.title, changed.tone], ["Prompt cache is cold", "amber"])
  assert.deepEqual(kinds(guaranteed(55 * MIN, { ttlSeconds: 3600 })), ["cache-expiring:muted"])
})

test("with neither an exact lifetime nor a guarantee nothing shows", () => {
  for (const guaranteedSeconds of [null, undefined])
    assert.deepEqual(deriveSessionHealth(guaranteed(5 * HOUR, { guaranteedSeconds }), NOW), { signals: [], nextChangeAt: null })
})

// --- compaction -----------------------------------------------------------

test("one or two compactions are not a signal; three and more are always muted", () => {
  assert.equal(COMPACTION_WARNING_COUNT, 3)
  for (const compactionCount of [null, 0, 1, 2]) assert.deepEqual(kinds({ stats: stats({ compactionCount }) }), [])
  for (const compactionCount of [3, 4, 12]) assert.deepEqual(kinds({ stats: stats({ compactionCount }) }), ["compacted:muted"])
  const health = deriveSessionHealth({ stats: stats({ compactionCount: 3 }) }, NOW)
  assert.deepEqual(health.signals[0], {
    kind: "compacted",
    tone: "muted",
    icon: "ph-stack",
    label: "Compacted 3×",
    title: "Compacted 3 times",
    detail: "The early conversation now survives only as summaries of summaries. A fresh session with a handoff will remember it more precisely.",
    action: "start-fresh",
  })
  assert.equal(deriveSessionHealth({ stats: stats({ compactionCount: 4 }) }, NOW).signals[0].label, "Compacted 4×")
})

// --- usage limit ----------------------------------------------------------

test("usage is muted from 75%, amber from 90% and red at 100% of the most used window", () => {
  assert.deepEqual([USAGE_NOTICE_PERCENT, USAGE_WARNING_PERCENT, USAGE_BLOCKED_PERCENT], [75, 90, 100])
  assert.deepEqual(kinds({ providerUsage: usage(74.9) }), [])
  assert.deepEqual(kinds({ providerUsage: usage(75) }), ["usage-limit:muted"])
  assert.deepEqual(kinds({ providerUsage: usage(89.9) }), ["usage-limit:muted"])
  assert.deepEqual(kinds({ providerUsage: usage(90) }), ["usage-limit:amber"])
  assert.deepEqual(kinds({ providerUsage: usage(99.9) }), ["usage-limit:amber"])
  assert.deepEqual(kinds({ providerUsage: usage(100) }), ["usage-limit:red"])
  assert.deepEqual(kinds({ providerUsage: usage(104) }), ["usage-limit:red"])

  const health = deriveSessionHealth({ providerUsage: usage(92.4) }, NOW)
  assert.deepEqual(health.signals[0], {
    kind: "usage-limit",
    tone: "amber",
    icon: "ph-hourglass-medium",
    label: "Limit 92%",
    title: "Usage limit 92% used",
    detail: "5 hours window. Resets in 2h 10m.",
  })
})

test("usage reports the most used window across buckets, with the bucket label when it differs", () => {
  const snapshot: ProviderUsageSnapshot = {
    provider: "claude",
    displayName: "Claude",
    fetchedAt: iso(NOW),
    buckets: [
      { id: "all", name: "Claude", windows: [
        { id: "5h", usedPercent: 40, windowDurationMinutes: 300, resetsAt: iso(NOW + HOUR) },
        { id: "week", usedPercent: 78, windowDurationMinutes: 10080, resetsAt: iso(NOW + 3 * 24 * HOUR + 3 * HOUR + 1) },
      ] },
      { id: "opus", name: "Opus", windows: [{ id: "week", usedPercent: 95, windowDurationMinutes: 10080, resetsAt: null }] },
    ],
  }
  const health = deriveSessionHealth({ providerUsage: snapshot }, NOW)
  assert.deepEqual(health.signals.map(signal => [signal.tone, signal.detail]), [["amber", "Opus · Weekly window."]])
  // The 78% window resetting can change the result.
  assert.equal(health.nextChangeAt, NOW + 3 * 24 * HOUR + 3 * HOUR + 1)

  snapshot.buckets[1].windows[0].usedPercent = 10
  const weekly = deriveSessionHealth({ providerUsage: snapshot }, NOW)
  assert.equal(weekly.signals[0].detail, "Weekly window. Resets in 3d 4h.")
  // Long countdowns tick hourly.
  assert.equal(weekly.nextChangeAt, NOW + 1)
})

test("a full window reads as reached, in red", () => {
  const health = deriveSessionHealth({ providerUsage: usage(100) }, NOW)
  assert.equal(health.signals[0].tone, "red")
  assert.equal(health.signals[0].label, "Limit reached")
  assert.equal(health.signals[0].title, "Usage limit reached")
  // Just under reads as a percentage and stays amber.
  const almost = deriveSessionHealth({ providerUsage: usage(99.9) }, NOW).signals[0]
  assert.deepEqual([almost.tone, almost.title], ["amber", "Usage limit 99% used"])
})

test("usage reset countdown ticks per minute and the signal ends at reset", () => {
  const health = deriveSessionHealth({ providerUsage: usage(80, iso(NOW + 12 * MIN + 30_000)) }, NOW)
  assert.equal(health.signals[0].detail, "5 hours window. Resets in 13m.")
  assert.equal(health.nextChangeAt, NOW + 30_000)

  const lastMinute = deriveSessionHealth({ providerUsage: usage(80, iso(NOW + 20_000)) }, NOW)
  assert.equal(lastMinute.nextChangeAt, NOW + 20_000)

  // Past its reset time the snapshot is stale: that window has reset.
  assert.deepEqual(deriveSessionHealth({ providerUsage: usage(99, iso(NOW)) }, NOW), { signals: [], nextChangeAt: null })
})

test("usage without a reset time has no countdown and no time change", () => {
  const health = deriveSessionHealth({ providerUsage: usage(91, null) }, NOW)
  assert.equal(health.signals[0].detail, "5 hours window.")
  assert.equal(health.nextChangeAt, null)
})

test("usage with no buckets is no signal", () => {
  assert.deepEqual(kinds({ providerUsage: { ...usage(0), buckets: [] } }), [])
})

// --- context --------------------------------------------------------------

test("context shows from 80% of the window and is always muted", () => {
  assert.equal(CONTEXT_NOTICE_RATIO, 0.8)
  const at = (contextTokens: number) => ({ stats: stats({ contextTokens, contextWindow: 200_000 }) })
  assert.deepEqual(kinds(at(159_999)), [])
  assert.deepEqual(kinds(at(160_000)), ["context-full:muted"])
  assert.deepEqual(kinds(at(179_999)), ["context-full:muted"])
  assert.deepEqual(kinds(at(180_000)), ["context-full:muted"])
  assert.deepEqual(kinds(at(199_999)), ["context-full:muted"])
  assert.deepEqual(kinds(at(200_000)), ["context-full:muted"])
  assert.equal(deriveSessionHealth(at(190_000), NOW).signals[0].action, "compact")

  const health = deriveSessionHealth({ stats: stats({ contextTokens: 176_000, contextWindow: 200_000 }) }, NOW)
  assert.deepEqual(health.signals[0], {
    kind: "context-full",
    tone: "muted",
    icon: "ph-gauge",
    label: "Context 88%",
    title: "Context 88% full",
    detail: "Compaction runs automatically near the limit.",
    progress: 0.88,
    action: "compact",
  })
})

test("context needs a known window", () => {
  assert.deepEqual(kinds({ stats: stats({ contextTokens: 190_000, contextWindow: null }) }), [])
  assert.deepEqual(kinds({ stats: stats({ contextTokens: 190_000, contextWindow: 0 }) }), [])
})

test("context over the window caps at 100%", () => {
  const signal = deriveSessionHealth({ stats: stats({ contextTokens: 210_000, contextWindow: 200_000 }) }, NOW).signals[0]
  assert.equal(signal.title, "Context 100% full")
  assert.equal(signal.progress, 1)
})

// --- priority and count ---------------------------------------------------

test("signals follow the priority order, amber first", () => {
  const all = deriveSessionHealth({
    stats: stats({ compactionCount: 4, contextTokens: 184_000, contextWindow: 200_000 }, 2 * HOUR),
    providerUsage: usage(95),
  }, NOW)
  assert.deepEqual(all.signals.map(signal => `${signal.kind}:${signal.tone}`), [
    "cache-cold:amber",
    "usage-limit:amber",
    "compacted:muted",
    "context-full:muted",
  ])
})

test("an amber signal outranks a muted one of higher base priority", () => {
  // Muted compaction below amber usage (92%).
  assert.deepEqual(kinds({
    stats: stats({ compactionCount: 3 }),
    providerUsage: usage(92),
  }), ["usage-limit:amber", "compacted:muted"])

  // Muted context and muted usage keep base order, cache expiring last.
  assert.deepEqual(kinds({
    stats: stats({ contextTokens: 170_000, contextWindow: 200_000 }, 55 * MIN),
    providerUsage: usage(80),
  }), ["usage-limit:muted", "context-full:muted", "cache-expiring:muted"])
})

test("the count of extra signals is the rest of the list", () => {
  const health = deriveSessionHealth({
    stats: stats({ compactionCount: 4, contextTokens: 176_000, contextWindow: 200_000, promptCache: { invalidatedBy: "model-changed" } }),
  }, NOW)
  assert.deepEqual(health.signals.map(signal => signal.kind), ["cache-cold", "compacted", "context-full"])
  assert.equal(health.signals.length - 1, 2)
})

// --- nextChangeAt ---------------------------------------------------------

test("nextChangeAt is the earliest time-driven change across signals", () => {
  const health = deriveSessionHealth({
    // Expiring window starts in 20 min; usage countdown ticks in 30 s.
    stats: stats({}, 30 * MIN),
    providerUsage: usage(80, iso(NOW + 12 * MIN + 30_000)),
  }, NOW)
  assert.equal(health.nextChangeAt, NOW + 30_000)

  const later = deriveSessionHealth({ stats: stats({}, 30 * MIN), providerUsage: usage(10) }, NOW)
  assert.equal(later.nextChangeAt, NOW + 20 * MIN)
})

test("nextChangeAt is null when only new data can change the result", () => {
  assert.equal(deriveSessionHealth({ stats: stats({ compactionCount: 5, promptCache: null }) }, NOW).nextChangeAt, null)
})

test("re-deriving at nextChangeAt changes the result", () => {
  let now = NOW
  const input = { stats: stats({}, 48 * MIN) }
  const seen: string[] = []
  for (let step = 0; step < 13; step++) {
    const health = deriveSessionHealth(input, now)
    seen.push(health.signals[0]?.label ?? "healthy")
    if (health.nextChangeAt == null) break
    now = health.nextChangeAt
  }
  assert.deepEqual(seen, [
    "healthy", "Cache 10m", "Cache 9m", "Cache 8m", "Cache 7m", "Cache 6m", "Cache 5m",
    "Cache 4m", "Cache 3m", "Cache 2m", "Cache <1m", "Cache cold · 184k to rewrite", "Cache cold · 184k to rewrite",
  ])
})

// --- formatting -----------------------------------------------------------

test("token counts and TTLs format compactly", () => {
  assert.equal(formatTokenCount(950), "950")
  assert.equal(formatTokenCount(20_000), "20k")
  assert.equal(formatTokenCount(184_400), "184k")
  assert.equal(formatTokenCount(999_499), "999k")
  assert.equal(formatTokenCount(999_500), "1M")
  assert.equal(formatTokenCount(1_250_000), "1.3M")
  assert.equal(formatTtl(3600), "1 h")
  assert.equal(formatTtl(300), "5 min")
  assert.equal(formatTtl(5400), "90 min")
  assert.equal(formatTtl(45), "45 s")
})

// --- maintenance ----------------------------------------------------------

function maintenance(state: ChatMaintenanceStatus["state"], extra: Partial<ChatMaintenanceStatus> = {}): ChatMaintenanceStatus {
  return {
    state,
    paused: state === "draining" || state === "launching",
    runId: state === "idle" ? null : "run-1",
    startedAt: state === "idle" ? null : iso(NOW - MIN),
    changedAt: iso(NOW - MIN),
    activeTurnCount: state === "draining" ? 2 : null,
    ...extra,
  }
}

test("maintenance: pending, failed and unknown are muted; restarting is amber", () => {
  const at = (status: ChatMaintenanceStatus, unavailable = false) =>
    deriveSessionHealth({ maintenance: { status, hasServerSession: true, unavailable } }, NOW)

  const pending = at(maintenance("draining")).signals
  assert.deepEqual(pending, [{
    kind: "maintenance",
    tone: "muted",
    icon: "ph-arrows-clockwise",
    label: "Update pending",
    title: "Update pending",
    detail: "Waiting for 2 active conversations to finish. Restart follows automatically. Accepted messages are saved and will send after restart.",
  }])

  const restarting = at(maintenance("launching")).signals
  assert.deepEqual(restarting.map(signal => [signal.kind, signal.tone, signal.title]), [["maintenance", "amber", "Restarting for an update"]])
  assert.equal(restarting[0].detail, "Accepted messages are saved and will send after restart.")

  const failed = at(maintenance("failed")).signals
  assert.deepEqual(failed.map(signal => [signal.tone, signal.title]), [["muted", "Update could not finish"]])

  // Unavailable while the last status was paused, even mid-restart, is muted: nobody knows yet.
  for (const state of ["draining", "launching"] as const) {
    const unknown = at(maintenance(state), true).signals
    assert.deepEqual(unknown.map(signal => [signal.tone, signal.title]), [["muted", "Update status unavailable"]])
  }
  // Unavailable after an unpaused state, and idle, say nothing.
  assert.deepEqual(at(maintenance("failed"), true).signals, [])
  assert.deepEqual(at(maintenance("idle")).signals, [])
  assert.deepEqual(deriveSessionHealth({ maintenance: { status: null } }, NOW).signals, [])
})

test("maintenance needs no session stats and does not change with time", () => {
  const health = deriveSessionHealth({ stats: null, maintenance: { status: maintenance("launching"), hasServerSession: false } }, NOW)
  assert.equal(health.signals.length, 1)
  assert.equal(health.signals[0].detail, "New chats cannot start yet. Your draft stays on this device; retry after the update finishes.")
  assert.equal(health.nextChangeAt, null)
})

// --- offline node ---------------------------------------------------------

test("an offline node is amber, naming the node or the queued messages", () => {
  assert.deepEqual(deriveSessionHealth({ offlineNode: { name: "Titine" } }, NOW).signals, [{
    kind: "offline-node",
    tone: "amber",
    icon: "ph-plugs",
    label: "Titine is offline",
    title: "Titine is offline",
    detail: "Text messages will queue until it reconnects.",
  }])
  assert.equal(deriveSessionHealth({ offlineNode: { name: "Titine", queued: 0 } }, NOW).signals[0].title, "Titine is offline")

  const one = deriveSessionHealth({ offlineNode: { name: "Titine", queued: 1 } }, NOW).signals[0]
  assert.deepEqual([one.tone, one.icon, one.title, one.detail], ["amber", "ph-clock-countdown", "1 message queued", "Waiting for Titine."])
  assert.equal(deriveSessionHealth({ offlineNode: { name: "Titine", queued: 3 } }, NOW).signals[0].title, "3 messages queued")
  assert.deepEqual(deriveSessionHealth({ offlineNode: null }, NOW), { signals: [], nextChangeAt: null })
})

// --- provider authentication ---------------------------------------------

const localCodex: ProviderAuthenticationRecoveryProps = {
  lastTurn: { authenticationAction: "reconnect", outcome: "failed", turnId: "t1" },
  providerSlug: "codex-default",
  nodeScope: "local",
  setupActions: ["reconnect", "replace_key"],
}

test("provider authentication is red, with the setup link when the host confirms it", () => {
  assert.deepEqual(deriveSessionHealth({ providerAuthentication: localCodex }, NOW).signals, [{
    kind: "provider-authentication",
    tone: "red",
    icon: "ph-link-break",
    label: "Reconnect provider",
    title: "The provider needs to be reconnected after the latest turn.",
    detail: "Opens Setup in a new tab.",
    link: { href: "/setup?provider=codex-default&intent=reconnect", label: "Reconnect" },
  }])

  const key = deriveSessionHealth({ providerAuthentication: { ...localCodex, lastTurn: { authenticationAction: "replace_key" } } }, NOW).signals[0]
  assert.deepEqual([key.tone, key.icon, key.link], ["red", "ph-key", { href: "/setup?provider=codex-default&intent=replace_key", label: "Replace API key" }])

  // No confirmed setup action: still red, with guidance and no link.
  const remote = deriveSessionHealth({ providerAuthentication: { ...localCodex, nodeScope: "remote" } }, NOW).signals[0]
  assert.equal(remote.tone, "red")
  assert.equal(remote.detail, "Contact the provider administrator for this chat’s compute node.")
  assert.equal("link" in remote, false)
})

test("provider authentication without an action is no signal", () => {
  for (const lastTurn of [null, undefined, { authenticationAction: null }, { outcome: "failed" }]) {
    assert.deepEqual(deriveSessionHealth({ providerAuthentication: { ...localCodex, lastTurn } }, NOW).signals, [])
  }
  assert.deepEqual(deriveSessionHealth({ providerAuthentication: null }, NOW).signals, [])
})

// --- ordering across tones -------------------------------------------------

test("red outranks amber outranks muted, then base priority", () => {
  assert.deepEqual(SESSION_HEALTH_PRIORITY, [
    "provider-authentication", "offline-node", "maintenance", "cache-cold", "compacted", "usage-limit", "context-full", "cache-expiring",
  ])
  const health = deriveSessionHealth({
    stats: stats({ compactionCount: 3, contextTokens: 184_000, contextWindow: 200_000 }, 2 * HOUR),
    providerUsage: usage(100),
    maintenance: { status: maintenance("launching"), hasServerSession: true },
    offlineNode: { name: "Titine", queued: 2 },
    providerAuthentication: localCodex,
  }, NOW)
  assert.deepEqual(health.signals.map(signal => `${signal.kind}:${signal.tone}`), [
    "provider-authentication:red",
    "usage-limit:red",
    "offline-node:amber",
    "maintenance:amber",
    "cache-cold:amber",
    "compacted:muted",
    "context-full:muted",
  ])

  // A muted maintenance notice sits with the other muted signals, in base order.
  assert.deepEqual(kinds({
    stats: stats({ compactionCount: 3 }),
    maintenance: { status: maintenance("draining"), hasServerSession: true },
    providerUsage: usage(92),
  }), ["usage-limit:amber", "maintenance:muted", "compacted:muted"])
})
