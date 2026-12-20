import type { ModelDigest, ModelDigestEntry, ModelDigestPace, SessionConfigOption } from "../../types"

/**
 * The model digest contract's sample, shared by the unit tests and the browser fixture: the Deep
 * tier on every configured provider, and every tier on Claude Code. Claude Code reaches the digest
 * as `anthropic-direct`, through its option's alias.
 */

export const DIGEST_PROVIDER_OPTIONS: SessionConfigOption[] = [
  { value: "claude-code", label: "Claude Code", icon: "ph-bold ph-sparkle", color: "#D97757", aliases: ["anthropic-direct"] },
  { value: "antigravity", label: "Antigravity", icon: "ph-bold ph-sparkle", color: "#3186FF" },
  { value: "codex", label: "Codex", icon: "ph-bold ph-open-ai-logo", color: "#10A37F" },
  { value: "venice", label: "Venice", icon: "ph-bold ph-fish", color: "#4D6BFE" },
  { value: "muse-spark", label: "Muse Spark", icon: "ph-bold ph-meta-logo", color: "#0668E1" },
  { value: "ollama", label: "Ollama", icon: "ph-bold ph-horse" },
  { value: "opencode", label: "OpenCode", icon: "ph-bold ph-terminal-window", color: "#F2EFE7" },
]

export const DIGEST_TIER_OPTIONS: SessionConfigOption[] = [
  { value: "fast", label: "Fast", icon: "ph-bold ph-rabbit", color: "#22d3ee" },
  { value: "standard", label: "Standard", icon: "ph-bold ph-lightning", color: "#a78bfa" },
  { value: "deep", label: "Deep", icon: "ph-bold ph-brain", color: "#fb923c" },
  { value: "research", label: "Research", icon: "ph-bold ph-microscope", color: "#f43f5e" },
]

const fetchedAt = "2026-12-18T14:50:00Z"

function ultra(effective: [number, number], pace: ModelDigestPace | null = null) {
  return {
    slug: "claude-max-20x",
    label: "Claude Ultra",
    monthlyUsd: 200,
    weeklyApiValueUsd: 1974,
    ratio: 0.0234,
    effective: { inputPerM: effective[0], outputPerM: effective[1] },
    measured: { periodStart: "2026-12-07", periodEnd: "2026-12-14", accounts: 25 },
    pace,
  }
}

function plan(slug: string, label: string, monthlyUsd: number, effective: [number, number]) {
  return {
    slug, label, monthlyUsd, weeklyApiValueUsd: 1000, ratio: 0.05,
    effective: { inputPerM: effective[0], outputPerM: effective[1] }, measured: null, pace: null,
  }
}

function bench(slug: string, rank: number, score: number, interval: [number, number] | null, categories?: Record<string, [number, number]>) {
  return {
    slug,
    url: "https://benchlm.ai/models/" + slug,
    rank,
    score,
    interval: interval && { lower: interval[0], upper: interval[1] },
    evidence: "supported" as const,
    categories: categories && Object.fromEntries(Object.entries(categories).map(([key, [score, rank]]) => [key, { score, rank }])),
  }
}

export const OPUS_DEEP: ModelDigestEntry = {
  provider: "anthropic-direct",
  qualityTier: "deep",
  qualityMode: "deep-claude",
  model: "claude-opus-5-5",
  modelLabel: "Opus 5.5",
  local: false,
  benchmark: bench("claude-opus-5-5", 8, 82.4, [78.41, 86.47], { coding: [87.6, 6], agentic: [87.0, 7], reasoning: [80.7, 9] }),
  price: { inputPerM: 4, outputPerM: 20 },
  plan: ultra([0.09, 0.47], {
    usedPercent: 66,
    elapsedFraction: 0.97,
    projectedPercent: 68,
    resetsAt: "2026-12-18T20:00:00Z",
    effective: { inputPerM: 0.14, outputPerM: 0.69 },
  }),
}

export const DIGEST_ENTRIES: ModelDigestEntry[] = [
  OPUS_DEEP,
  {
    provider: "anthropic-direct", qualityTier: "fast", qualityMode: "fast-claude", model: "claude-haiku-5-5", modelLabel: "Haiku 5.5",
    local: false, benchmark: bench("claude-haiku-5-5", 47, 63.2, [59, 67]), price: { inputPerM: 0.1, outputPerM: 0.5 }, plan: ultra([0.004, 0.012]),
  },
  {
    provider: "anthropic-direct", qualityTier: "standard", qualityMode: "standard-claude", model: "claude-sonnet-5-5", modelLabel: "Sonnet 5.5",
    local: false, benchmark: bench("claude-sonnet-5-5", 15, 77.1, [73, 81]), price: { inputPerM: 2, outputPerM: 10 }, plan: ultra([0.05, 0.23]),
  },
  {
    provider: "anthropic-direct", qualityTier: "research", qualityMode: "research-claude", model: "claude-fable-5-2", modelLabel: "Fable 5.2",
    local: false, benchmark: bench("claude-fable-5-2", 2, 93.3, [90, 96]), price: { inputPerM: 8, outputPerM: 40 }, plan: ultra([0.19, 0.94]),
  },
  {
    provider: "antigravity", qualityTier: "deep", qualityMode: "deep-gemini", model: "gemini-4-neon", modelLabel: "Gemini 4 Neon",
    local: false, benchmark: bench("gemini-4-neon", 3, 92.8, [89.5, 95.9]), price: { inputPerM: 3, outputPerM: 15 },
    plan: plan("google-ai-ultra", "Google AI Ultra", 250, [0.06, 0.31]),
  },
  {
    provider: "codex", qualityTier: "deep", qualityMode: "deep-codex", model: "gpt-6.2-sol", modelLabel: "GPT-6.2 Sol",
    local: false, benchmark: bench("gpt-6-2-sol", 6, 86.1, [82, 90]), price: { inputPerM: 2, outputPerM: 10 },
    plan: plan("chatgpt-pro", "ChatGPT Pro", 200, [0.1, 0.5]),
  },
  {
    provider: "venice", qualityTier: "fast", qualityMode: "fast-venice", model: "glm-5-3-flash-uncensored", modelLabel: "GLM 5.3 Flash Uncensored",
    local: false, benchmark: { ...bench("glm-5-3-flash", 75, 60, null), baseModel: "GLM-5.3-Flash" },
    price: { inputPerM: 0.165, outputPerM: 0.55 }, plan: null,
  },
  {
    provider: "venice", qualityTier: "deep", qualityMode: "deep-venice", model: "deepseek-v4.1-flash-uncensored", modelLabel: "DeepSeek V4.1 Flash, uncensored",
    local: false, benchmark: { ...bench("deepseek-v4-1-flash", 25, 70.7, [67, 75]), baseModel: "DeepSeek V4.1 Flash 1017" },
    price: { inputPerM: 0.33, outputPerM: 1.32 }, plan: null,
  },
  {
    provider: "muse-spark", qualityTier: "deep", qualityMode: "deep-muse", model: "meta/muse-spark-deep", modelLabel: "Muse Spark Deep",
    local: false, benchmark: null, price: null, plan: null,
  },
  {
    provider: "ollama", qualityTier: "deep", qualityMode: "deep-local", model: "qwen3.8:27b", modelLabel: "Qwen 3.8 27B",
    local: true, benchmark: null, price: null, plan: null,
  },
  // OpenCode is configured but has no Deep mode.
  {
    provider: "opencode", qualityTier: "standard", qualityMode: "standard-opencode", model: "opencode/default", modelLabel: "OpenCode default",
    local: false, benchmark: null, price: null, plan: null,
  },
]

export const DIGEST: ModelDigest = {
  generatedAt: "2026-12-18T14:55:00Z",
  totalRanked: 224,
  sources: [
    { id: "benchlm", name: "BenchLM.ai", url: "https://benchlm.ai", license: "CC BY-NC 4.0", ok: true, fetchedAt },
    { id: "wokey", name: "Wokey", url: "https://wokey.ai/claude-usage-limits", ok: true, fetchedAt },
  ],
  entries: DIGEST_ENTRIES,
}
