import { createRoot } from "react-dom/client"
import { SessionInfoButton } from "../../src/components/context-indicator"
import { SessionStatusBadge, useSessionHealth } from "../../src/components/session-health-pill"
import type { KeepWarmTotals, ProviderUsageSnapshot, SessionStats } from "../../src/types"
import "./fixture.css"

// The session info modal on its Usage tab, with what keeping the prompt cache warm saved.
// ?keepwarm=saved (default) | cost (refreshes, nothing saved yet) | tokens (no known price)
//   | none (null, as for a session never refreshed) | absent (an older RedCompute)
// ?view=health&cache=maybe (default: Codex, 42 min idle) | refreshed (kept warm since: no badge)
//   | changed (the model changed: certainly cold): the composer badge and its popover.
// &theme=light switches from dark.
const params = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", params.get("theme") !== "light")
const mode = params.get("keepwarm") ?? "saved"

const SESSION: Record<string, KeepWarmTotals> = {
  saved: { refreshes: 3, refreshCostUsd: 0.15, rewritesAvoided: 2, tokensSaved: 640_000, grossSavedUsd: 4.35, netSavedUsd: 4.2 },
  cost: { refreshes: 2, refreshCostUsd: 0.1, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: 0, netSavedUsd: -0.1 },
  tokens: { refreshes: 3, refreshCostUsd: null, rewritesAvoided: 2, tokensSaved: 640_000, grossSavedUsd: null, netSavedUsd: null },
}
const WEEK: Record<string, KeepWarmTotals> = {
  saved: { refreshes: 41, refreshCostUsd: 2.6, rewritesAvoided: 19, tokensSaved: 5_100_000, grossSavedUsd: 34, netSavedUsd: 31.4 },
  cost: SESSION.cost,
  tokens: { refreshes: 41, refreshCostUsd: null, rewritesAvoided: 19, tokensSaved: 5_100_000, grossSavedUsd: null, netSavedUsd: null },
}

const now = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()

const stats: SessionStats = {
  sessionId: "session-1",
  name: "Keep the prompt cache warm",
  provider: "claude-code",
  model: "claude-opus-5-5",
  status: "idle",
  startedAt: iso(now - 7 * 3_600_000),
  costUsd: 21.23,
  messageCount: 41,
  outputTokens: 142_000,
  contextTokens: 320_000,
  contextWindow: 1_000_000,
  promptCache: {
    session: { inputTokens: 7_797_030, cachedInputTokens: 7_606_144 },
    latestRequest: { inputTokens: 321_480, cachedInputTokens: 319_900 },
    lastRequestAt: iso(now - 2 * 3_600_000),
    ttlSeconds: 3600,
    ...(mode === "absent" ? {} : {
      keepWarm: SESSION[mode] ? { ...SESSION[mode], lastRefreshedAt: iso(now - 600_000), warmUntil: iso(now + 3_000_000) } : null,
    }),
  },
}

const usage: ProviderUsageSnapshot = {
  provider: "claude-code",
  displayName: "Claude Code",
  planType: "max",
  fetchedAt: iso(now),
  buckets: [{ id: "claude", name: "Claude Code", windows: [{ id: "weekly", usedPercent: 38, windowDurationMinutes: 60 * 24 * 7, resetsAt: iso(now + 3 * 86_400_000) }] }],
  ...(mode === "absent" ? {} : { keepWarm: WEEK[mode] ? { enabled: true, days: 7, ...WEEK[mode] } : null }),
}

const cache = params.get("cache") ?? "maybe"
const codexStats: SessionStats = {
  sessionId: "session-2",
  provider: "codex",
  model: "gpt-6.2-sol",
  contextTokens: 380_000,
  contextWindow: 1_000_000,
  promptCache: {
    lastRequestAt: iso(now - 42 * 60_000 - 5_000),
    ttlSeconds: null,
    guaranteedSeconds: 1800,
    invalidatedBy: cache === "changed" ? "model-changed" : null,
    keepWarm: cache === "refreshed" ? { ...SESSION.cost, lastRefreshedAt: iso(now - 600_000), warmUntil: iso(now + 1_200_000) } : null,
  },
}
const codexUsage: ProviderUsageSnapshot = { provider: "codex", displayName: "Codex", fetchedAt: iso(now), buckets: [] }

function HealthFixture() {
  const health = useSessionHealth(codexStats, codexUsage)
  return (
    <div className="flex min-h-svh items-end p-4">
      <div data-slot="fixture-composer" className="relative h-26 w-full rounded-lg border border-overlay-6 bg-overlay-3">
        <SessionStatusBadge health={health} sessionLabel="Codex · GPT-6.2 Sol" onOpenDetails={() => {}} />
      </div>
    </div>
  )
}

createRoot(document.getElementById("root")!).render(params.get("view") === "health" ? <HealthFixture /> : (
  <div className="p-6">
    <SessionInfoButton stats={stats} messages={[]} initialTab="usage" loadProviderUsage={async () => usage} />
  </div>
))
