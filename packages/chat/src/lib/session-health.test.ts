import assert from "node:assert/strict"
import test from "node:test"
import {
  CACHE_EXPIRING_MAX_WINDOW_MS,
  CACHE_EXPIRING_TTL_FRACTION,
  CACHE_MIN_CONTEXT_TOKENS,
  cacheExpiringWindowMs,
  deriveSessionHealth,
  formatTokenCount,
  formatTtl,
  type SessionHealthInput,
} from "./session-health.ts"
import type { ProviderUsageSnapshot, SessionStats } from "../types.ts"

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
  assert.deepEqual(kinds({ stats: stats(at, 2 * HOUR) }), ["cache-cold:amber"])
  assert.equal(deriveSessionHealth({ stats: stats(at, 2 * HOUR) }, NOW).signals[0].label, "Cache cold · 20k to rewrite")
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

// --- compaction -----------------------------------------------------------

test("one or two compactions are not a signal; three and more are amber", () => {
  for (const compactionCount of [null, 0, 1, 2]) assert.deepEqual(kinds({ stats: stats({ compactionCount }) }), [])
  const health = deriveSessionHealth({ stats: stats({ compactionCount: 3 }) }, NOW)
  assert.deepEqual(health.signals[0], {
    kind: "compacted",
    tone: "amber",
    icon: "ph-stack",
    label: "Compacted 3×",
    title: "Compacted 3 times",
    detail: "The early conversation now survives only as summaries of summaries. A fresh session with a handoff will remember it more precisely.",
    action: "start-fresh",
  })
  assert.equal(deriveSessionHealth({ stats: stats({ compactionCount: 4 }) }, NOW).signals[0].label, "Compacted 4×")
})

// --- usage limit ----------------------------------------------------------

test("usage is muted from 75% and amber from 90% of the most used window", () => {
  assert.deepEqual(kinds({ providerUsage: usage(74.9) }), [])
  assert.deepEqual(kinds({ providerUsage: usage(75) }), ["usage-limit:muted"])
  assert.deepEqual(kinds({ providerUsage: usage(89.9) }), ["usage-limit:muted"])
  assert.deepEqual(kinds({ providerUsage: usage(90) }), ["usage-limit:amber"])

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

test("a full window reads as reached", () => {
  const health = deriveSessionHealth({ providerUsage: usage(100) }, NOW)
  assert.equal(health.signals[0].label, "Limit reached")
  assert.equal(health.signals[0].title, "Usage limit reached")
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

test("context is muted from 80% and amber from 90% of the window", () => {
  const at = (contextTokens: number) => ({ stats: stats({ contextTokens, contextWindow: 200_000 }) })
  assert.deepEqual(kinds(at(159_999)), [])
  assert.deepEqual(kinds(at(160_000)), ["context-full:muted"])
  assert.deepEqual(kinds(at(179_999)), ["context-full:muted"])
  assert.deepEqual(kinds(at(180_000)), ["context-full:amber"])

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
    "compacted:amber",
    "usage-limit:amber",
    "context-full:amber",
  ])
})

test("an amber signal outranks a muted one of higher base priority", () => {
  // Muted usage (80%) below amber context (92%).
  assert.deepEqual(kinds({
    stats: stats({ contextTokens: 184_000, contextWindow: 200_000 }),
    providerUsage: usage(80),
  }), ["context-full:amber", "usage-limit:muted"])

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
