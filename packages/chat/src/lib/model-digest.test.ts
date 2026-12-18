import assert from "node:assert/strict"
import test from "node:test"
import type { ModelDigestEntry } from "../types.ts"
import {
  DIGEST_NONE,
  deriveModelDigestRows,
  describeDigestReset,
  digestSources,
  findCurrentDigestEntry,
  formatDigestInterval,
  formatDigestPrice,
  formatDigestRank,
  formatDigestScore,
  sameDigestSlug,
  withDigestOptions,
} from "./model-digest.ts"
import { DIGEST, DIGEST_ENTRIES, DIGEST_PROVIDER_OPTIONS, DIGEST_TIER_OPTIONS, OPUS_DEEP } from "./__fixtures__/model-digest.ts"

const price = (inputPerM: number, outputPerM: number) => ({ inputPerM, outputPerM })

test("prices show whole dollars only when both are whole and at least a dollar", () => {
  assert.equal(formatDigestPrice(price(4, 20)), "$4 / $20")
  assert.equal(formatDigestPrice(price(3, 15)), "$3 / $15")
  assert.equal(formatDigestPrice(price(0.8, 4)), "$0.80 / $4.00")
  assert.equal(formatDigestPrice(price(2.5, 10)), "$2.50 / $10.00")
  assert.equal(formatDigestPrice(price(1.25, 1.25)), "$1.25 / $1.25")
})

test("prices under a dollar keep two decimals, and under a cent read <$0.01", () => {
  assert.equal(formatDigestPrice(price(0.09, 0.47)), "$0.09 / $0.47")
  assert.equal(formatDigestPrice(price(0.1, 0.5)), "$0.10 / $0.50")
  assert.equal(formatDigestPrice(price(0.004, 0.012)), "<$0.01 / $0.01")
  assert.equal(formatDigestPrice(price(0.0099, 0.01)), "<$0.01 / $0.01")
  assert.equal(formatDigestPrice(price(0, 0)), "$0.00 / $0.00")
})

test("cents forces two decimals, and a missing price is a dash", () => {
  assert.equal(formatDigestPrice(price(4, 20), { cents: true }), "$4.00 / $20.00")
  assert.equal(formatDigestPrice(price(0.004, 0.47), { cents: true }), "<$0.01 / $0.47")
  assert.equal(formatDigestPrice(null), DIGEST_NONE)
  assert.equal(formatDigestPrice(undefined), "–")
  assert.equal(formatDigestPrice(price(Number.NaN, 1)), "–")
})

test("rank is #n, score a rounded integer, the interval a rounded range", () => {
  assert.equal(formatDigestRank(8), "#8")
  assert.equal(formatDigestRank(null), "–")
  assert.equal(formatDigestScore(82.4), "82")
  assert.equal(formatDigestScore(86.5), "87")
  assert.equal(formatDigestScore(undefined), "–")
  assert.equal(formatDigestInterval({ lower: 78.41, upper: 86.47 }), "78–86")
  assert.equal(formatDigestInterval(null), null)
})

test("provider rows: one per option, Deep on each, with the best rank and lowest plan price marked", () => {
  const rows = deriveModelDigestRows({
    mode: "provider", entries: DIGEST_ENTRIES, options: DIGEST_PROVIDER_OPTIONS, qualityTier: "deep",
  })
  assert.deepEqual(rows.map(row => row.option.value), DIGEST_PROVIDER_OPTIONS.map(option => option.value))
  const byValue = Object.fromEntries(rows.map(row => [row.option.value, row]))

  // Claude Code is reached through its option's alias.
  assert.equal(byValue["claude-code"].entry, OPUS_DEEP)
  assert.deepEqual(
    [byValue["claude-code"].rank, byValue["claude-code"].score, byValue["claude-code"].api, byValue["claude-code"].plan],
    ["#8", "82", "$4 / $20", "$0.09 / $0.47"])

  assert.deepEqual(rows.filter(row => row.bestRank).map(row => row.option.value), ["antigravity"])
  assert.deepEqual(rows.filter(row => row.lowestPlan).map(row => row.option.value), ["antigravity"])
  assert.equal(byValue.antigravity.plan, "$0.06 / $0.31")
})

test("provider rows: unmapped models, missing prices, local runtimes and a missing tier", () => {
  const rows = deriveModelDigestRows({
    mode: "provider", entries: DIGEST_ENTRIES, options: DIGEST_PROVIDER_OPTIONS, qualityTier: "deep",
  })
  const byValue = Object.fromEntries(rows.map(row => [row.option.value, row]))
  assert.deepEqual([byValue.venice.rank, byValue.venice.score, byValue.venice.api, byValue.venice.plan], ["–", "–", "$0.50 / $2.00", "–"])
  assert.deepEqual([byValue["muse-spark"].rank, byValue["muse-spark"].api, byValue["muse-spark"].plan], ["–", "–", "–"])
  assert.equal(byValue.ollama.free, true)
  assert.equal(byValue.ollama.rank, "–")
  assert.equal(byValue.ollama.lowestPlan, false, "Free is not compared with plan prices")
  assert.equal(byValue.opencode.entry, null)
  assert.equal(byValue.opencode.bestRank || byValue.opencode.lowestPlan, false)
})

test("tier rows: every tier on one provider", () => {
  const rows = deriveModelDigestRows({
    mode: "tier", entries: DIGEST_ENTRIES, options: DIGEST_TIER_OPTIONS, provider: "claude-code",
    providerOptions: DIGEST_PROVIDER_OPTIONS,
  })
  assert.deepEqual(rows.map(row => [row.option.value, row.entry?.modelLabel, row.rank, row.score, row.api, row.plan]), [
    ["fast", "Haiku 5.5", "#47", "63", "$0.10 / $0.50", "<$0.01 / $0.01"],
    ["standard", "Sonnet 5.5", "#15", "77", "$2 / $10", "$0.05 / $0.23"],
    ["deep", "Opus 5.5", "#8", "82", "$4 / $20", "$0.09 / $0.47"],
    ["research", "Fable 5.2", "#2", "93", "$8 / $40", "$0.19 / $0.94"],
  ])
  // A tier with no mode on the provider is a row without an entry.
  const opencode = deriveModelDigestRows({ mode: "tier", entries: DIGEST_ENTRIES, options: DIGEST_TIER_OPTIONS, provider: "opencode" })
  assert.deepEqual(opencode.map(row => !!row.entry), [false, true, false, false])
})

test("highlights: off on request, need two comparable rows, and mark every tie", () => {
  const off = deriveModelDigestRows({ mode: "provider", entries: DIGEST_ENTRIES, options: DIGEST_PROVIDER_OPTIONS, qualityTier: "deep", highlight: false })
  assert.equal(off.some(row => row.bestRank || row.lowestPlan), false)

  const one = deriveModelDigestRows({ mode: "provider", entries: [OPUS_DEEP], options: DIGEST_PROVIDER_OPTIONS, qualityTier: "deep" })
  assert.equal(one.some(row => row.bestRank || row.lowestPlan), false)

  const twin: ModelDigestEntry = { ...OPUS_DEEP, provider: "codex" }
  const tie = deriveModelDigestRows({ mode: "provider", entries: [OPUS_DEEP, twin], options: DIGEST_PROVIDER_OPTIONS, qualityTier: "deep" })
  assert.deepEqual(tie.filter(row => row.bestRank).map(row => row.option.value), ["claude-code", "codex"])
  assert.deepEqual(tie.filter(row => row.lowestPlan).map(row => row.option.value), ["claude-code", "codex"])
})

test("rows match the fixed side through aliases and ignore case", () => {
  const rows = deriveModelDigestRows({
    mode: "provider", entries: DIGEST_ENTRIES, options: DIGEST_PROVIDER_OPTIONS, qualityTier: "DEEP",
  })
  assert.equal(rows.filter(row => row.entry).length, 6)
  assert.equal(sameDigestSlug(DIGEST_PROVIDER_OPTIONS, "claude-code", "anthropic-direct"), true)
  assert.equal(sameDigestSlug(DIGEST_PROVIDER_OPTIONS, "anthropic-direct", "claude-code"), true)
  assert.equal(sameDigestSlug(DIGEST_PROVIDER_OPTIONS, "codex", "anthropic-direct"), false)
  assert.equal(sameDigestSlug(undefined, "codex", "Codex"), true)
})

test("withDigestOptions appends a plain option for each provider the host didn't list", () => {
  const options = withDigestOptions(DIGEST_PROVIDER_OPTIONS.slice(0, 1), ["anthropic-direct", "codex", "codex"])
  assert.deepEqual(options.map(option => [option.value, option.label]), [["claude-code", "Claude Code"], ["codex", "codex"]])
})

test("the current entry is the session's provider and tier while the tier's model runs", () => {
  const options = { providerOptions: DIGEST_PROVIDER_OPTIONS }
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "claude-code", qualityTier: "deep", model: "claude-opus-5-5" }, options), OPUS_DEEP)
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "claude-code", qualityTier: "deep", model: "claude-opus-5-5-20261201" }, options), OPUS_DEEP)
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "claude-code", qualityTier: "deep" }, options), OPUS_DEEP)
  // A model picked by hand shows that model's numbers, not the tier's.
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "claude-code", qualityTier: "deep", model: "claude-sonnet-5-5" }, options)?.modelLabel, "Sonnet 5.5")
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "claude-code", qualityTier: "deep", model: "claude-unknown" }, options), null)
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: "opencode", qualityTier: "deep", model: "x" }, options), null)
  assert.equal(findCurrentDigestEntry(DIGEST.entries, { provider: null, qualityTier: "deep" }, options), null)
})

test("the reset reads tonight, today, tomorrow or a weekday, in local time", () => {
  const now = new Date(2026, 11, 18, 10, 0)
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).toISOString()
  assert.deepEqual(describeDigestReset(at(18, 21), now, "en-GB"), { day: "tonight", weekday: "Fri", time: "21:00" })
  assert.equal(describeDigestReset(at(18, 15), now, "en-GB")?.day, "today")
  assert.equal(describeDigestReset(at(19, 9), now, "en-GB")?.day, "tomorrow")
  assert.deepEqual(describeDigestReset(at(22, 9), now, "en-GB"), { day: "weekday", weekday: "Tue", time: "09:00" })
  assert.equal(describeDigestReset("not a date", now), null)
  assert.equal(describeDigestReset(null, now), null)
})

test("sources always credit BenchLM.ai and Wokey, preferring the digest's own links", () => {
  assert.deepEqual(digestSources(null).map(source => source.name), ["BenchLM.ai", "Wokey"])
  const moved = digestSources([{ id: "wokey", name: "Wokey", url: "https://wokey.ai/limits", ok: false }])
  assert.deepEqual(moved.map(source => source.url), ["https://benchlm.ai", "https://wokey.ai/limits"])
})
