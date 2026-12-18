import assert from "node:assert/strict"
import test from "node:test"
import type { ModelDigestEntry, ModelDigestPlan, UsageSessionCost } from "../types.ts"
import {
  computeDiscussionUsageShares,
  currentSessionUsage,
  findSessionPlan,
  formatUsageCost,
  formatUsagePercent,
  formatUsageWholeCost,
  groupUsagePercent,
} from "./discussion-usage.ts"
import { DIGEST, DIGEST_PROVIDER_OPTIONS, DIGEST_TIER_OPTIONS } from "./__fixtures__/model-digest.ts"

function plan(slug: string, label: string, monthlyUsd: number, weeklyApiValueUsd: number): ModelDigestPlan {
  return { slug, label, monthlyUsd, weeklyApiValueUsd, ratio: monthlyUsd / 4.33 / weeklyApiValueUsd, effective: null, measured: null, pace: null }
}

function entry(provider: string, qualityTier: string, model: string, modelLabel: string, entryPlan: ModelDigestPlan | null): ModelDigestEntry {
  return { provider, qualityTier, qualityMode: qualityTier + "-" + provider, model, modelLabel, local: false, benchmark: null, price: null, plan: entryPlan }
}

const ULTRA = plan("claude-max-20x", "Claude Ultra", 200, 1973.97)
const PRO = plan("chatgpt-pro", "ChatGPT Pro", 200, 1500)
const CARBON = plan("google-ai-pro", "Google AI Carbon", 20, 730)
const NEON = plan("google-ai-ultra", "Google AI Neon", 250, 2190)

const ENTRIES: ModelDigestEntry[] = [
  entry("anthropic-direct", "fast", "claude-haiku-5-5", "Haiku 5.5", ULTRA),
  entry("anthropic-direct", "deep", "claude-opus-5-5", "Opus 5.5", ULTRA),
  entry("codex", "deep", "gpt-6.2-sol", "GPT-6.2 Sol", PRO),
  entry("codex", "fast", "gpt-6.2-mini", "GPT-6.2 Mini", PRO),
  entry("antigravity", "fast", "gemini-4-carbon", "Gemini 4 Carbon", CARBON),
  entry("antigravity", "deep", "gemini-4-neon", "Gemini 4 Neon", NEON),
  entry("venice", "deep", "deepseek-v4.1", "DeepSeek V4.1", null),
]
const digest = { entries: ENTRIES }

function session(role: UsageSessionCost["role"], provider: string | null, qualityTier: string | null, costUsd: number | null,
  extra: Partial<UsageSessionCost> = {}): UsageSessionCost {
  return { sessionId: role + ":" + costUsd, role, provider, qualityTier, model: null, costUsd, costEstimated: false, ...extra }
}

const MOCKUP = {
  unavailableCount: 0,
  sessions: [
    session("current", "anthropic-direct", "deep", 21.23, { model: "claude-opus-5-5" }),
    session("delegated", "anthropic-direct", "deep", 11.59, { title: "Model Digest Endpoint with BenchLM Ranks" }),
    session("delegated", "anthropic-direct", "deep", 4.87),
    session("delegated", "anthropic-direct", "deep", 4.72),
    session("delegated", "anthropic-direct", "deep", 3.54),
  ],
}

test("a single plan: the mockup's discussion is ≈ 2.3% of a Claude Ultra week", () => {
  const shares = computeDiscussionUsageShares(MOCKUP, digest)
  assert.equal(shares.plans.length, 1)
  const [ultra] = shares.plans
  assert.equal(ultra.slug, "claude-max-20x")
  assert.equal(ultra.label, "Claude Ultra")
  assert.equal(ultra.costUsd.toFixed(2), "45.95")
  assert.equal(formatUsagePercent(ultra.percent), "2.3%")
  assert.equal(shares.totalCostUsd!.toFixed(2), "45.95")
  assert.equal(shares.apiKeyCostUsd, null)
  assert.equal(shares.estimated, false)
  assert.equal(shares.unavailableCount, 0)
  assert.deepEqual(shares.sessions.map(item => formatUsagePercent(item.percent!)), ["1.1%", "0.6%", "0.2%", "0.2%", "0.2%"])
  assert.equal(formatUsagePercent(groupUsagePercent(shares.sessions.slice(1))!), "1.3%")
  assert.deepEqual(shares.sessions.map(item => item.modelLabel), ["Opus 5.5", "Opus 5.5", "Opus 5.5", "Opus 5.5", "Opus 5.5"])
})

test("mixed plans: one line per plan in first-seen order, API-key spend in dollars", () => {
  const shares = computeDiscussionUsageShares({
    unavailableCount: 0,
    sessions: [
      session("current", "anthropic-direct", "deep", 21.23),
      session("delegated", "codex", "deep", 9),
      session("delegated", "venice", "deep", 0.84, { model: "deepseek-v4.1" }),
    ],
  }, digest)
  assert.deepEqual(shares.plans.map(line => [line.label, formatUsagePercent(line.percent), line.costUsd]),
    [["Claude Ultra", "1.1%", 21.23], ["ChatGPT Pro", "0.6%", 9]])
  assert.equal(shares.apiKeyCostUsd, 0.84)
  assert.equal(shares.totalCostUsd!.toFixed(2), "31.07")
  assert.equal(shares.sessions[2].percent, null)
  assert.equal(shares.sessions[2].modelLabel, "DeepSeek V4.1")
  assert.equal(groupUsagePercent(shares.sessions.slice(1)), null, "different weeks don't add up")
})

test("API keys only: no plan, every cost in dollars", () => {
  const shares = computeDiscussionUsageShares({
    unavailableCount: 0,
    sessions: [session("current", "venice", "deep", 2.5), session("delegated", "openrouter", "deep", 1.25, { model: "some/raw-model" })],
  }, digest)
  assert.deepEqual(shares.plans, [])
  assert.equal(shares.apiKeyCostUsd, 3.75)
  assert.equal(shares.totalCostUsd, 3.75)
  assert.deepEqual(shares.sessions.map(item => item.percent), [null, null])
  assert.equal(shares.sessions[1].modelLabel, "some/raw-model", "an unmatched model keeps its raw id")
})

test("a null cost is unavailable and adds to the host's count", () => {
  const shares = computeDiscussionUsageShares({
    unavailableCount: 2,
    sessions: [
      session("current", "anthropic-direct", "deep", 21.23, { costEstimated: true }),
      session("delegated", "anthropic-direct", "deep", null),
    ],
  }, digest)
  assert.equal(shares.unavailableCount, 3)
  assert.equal(shares.totalCostUsd, 21.23)
  assert.equal(shares.sessions[1].percent, null)
  assert.equal(shares.estimated, true)
  assert.equal(groupUsagePercent(shares.sessions.slice(1)), null)

  const none = computeDiscussionUsageShares({ unavailableCount: 0, sessions: [session("current", "anthropic-direct", "deep", null)] }, digest)
  assert.equal(none.totalCostUsd, null)
  assert.deepEqual(none.plans, [])
})

test("Antigravity's tier picks its plan: Carbon and Neon weeks differ", () => {
  assert.equal(findSessionPlan(ENTRIES, { provider: "antigravity", qualityTier: "fast" })?.slug, "google-ai-pro")
  assert.equal(findSessionPlan(ENTRIES, { provider: "antigravity", qualityTier: "deep" })?.slug, "google-ai-ultra")
  // An unknown tier can't choose between two weekly values.
  assert.equal(findSessionPlan(ENTRIES, { provider: "antigravity", qualityTier: "research" }), null)
  assert.equal(findSessionPlan(ENTRIES, { provider: "antigravity", qualityTier: null }), null)

  const shares = computeDiscussionUsageShares({
    unavailableCount: 0,
    sessions: [session("current", "antigravity", "fast", 7.3), session("delegated", "antigravity", "deep", 21.9)],
  }, digest)
  assert.deepEqual(shares.plans.map(line => [line.slug, formatUsagePercent(line.percent)]), [["google-ai-pro", "1.0%"], ["google-ai-ultra", "1.0%"]])
})

test("a tier without its own entry falls back to the provider's single weekly value", () => {
  assert.equal(findSessionPlan(ENTRIES, { provider: "anthropic-direct", qualityTier: "research" })?.slug, "claude-max-20x")
  assert.equal(findSessionPlan(ENTRIES, { provider: "codex", qualityTier: null })?.slug, "chatgpt-pro")
  assert.equal(findSessionPlan(ENTRIES, { provider: "venice", qualityTier: "deep" }), null, "an API-key provider has no plan")
  assert.equal(findSessionPlan(ENTRIES, { provider: null, qualityTier: "deep" }), null)
})

test("host values reach the digest's slugs through option aliases", () => {
  const shares = computeDiscussionUsageShares({
    unavailableCount: 0,
    sessions: [session("current", "claude-code", "deep", 21.23, { model: "claude-opus-5-5-20261101" })],
  }, DIGEST, { providerOptions: DIGEST_PROVIDER_OPTIONS, qualityTierOptions: DIGEST_TIER_OPTIONS })
  assert.equal(shares.plans[0]?.label, "Claude Ultra")
  assert.equal(shares.sessions[0].modelLabel, "Opus 5.5")
  assert.equal(computeDiscussionUsageShares({ unavailableCount: 0, sessions: [session("current", "claude-code", "deep", 1)] }, DIGEST).plans.length, 0,
    "without the options the alias isn't known")
})

test("no digest: dollars only", () => {
  for (const missing of [null, undefined, { entries: [] }]) {
    const shares = computeDiscussionUsageShares(MOCKUP, missing)
    assert.deepEqual(shares.plans, [])
    assert.equal(shares.apiKeyCostUsd!.toFixed(2), "45.95")
    assert.equal(shares.totalCostUsd!.toFixed(2), "45.95")
    assert.ok(shares.sessions.every(item => item.percent === null && item.plan === null))
    assert.equal(shares.sessions[1].modelLabel, null)
  }
})

test("the session's own entry comes from its stats", () => {
  assert.deepEqual(currentSessionUsage({
    sessionId: "s1", name: "Probe", provider: "claude-code", providerEntity: "anthropic-direct", qualityTier: "deep",
    model: "claude-opus-5-5", costUsd: 21.23, costEstimated: true,
  }), {
    sessionId: "s1", title: "Probe", role: "current", provider: "anthropic-direct", qualityTier: "deep",
    model: "claude-opus-5-5", costUsd: 21.23, costEstimated: true,
  })
  const bare = currentSessionUsage({ provider: "codex" })
  assert.equal(bare.provider, "codex")
  assert.equal(bare.costUsd, null)
  assert.equal(bare.costEstimated, false)
})

test("percent and dollar formats", () => {
  assert.equal(formatUsagePercent(0), "0%")
  assert.equal(formatUsagePercent(0.04), "< 0.1%")
  assert.equal(formatUsagePercent(0.1), "0.1%")
  assert.equal(formatUsagePercent(2.328), "2.3%")
  assert.equal(formatUsagePercent(9.94), "9.9%")
  assert.equal(formatUsagePercent(9.96), "10%")
  assert.equal(formatUsagePercent(12.6), "13%")
  assert.equal(formatUsagePercent(140), "140%")
  assert.equal(formatUsageCost(45.95), "$45.95")
  assert.equal(formatUsageCost(1973.97), "$1,973.97")
  assert.equal(formatUsageCost(0.004), "< $0.01")
  assert.equal(formatUsageCost(0), "$0.00")
  assert.equal(formatUsageWholeCost(1973.97), "$1,974")
  assert.equal(formatUsageWholeCost(200), "$200")
})
