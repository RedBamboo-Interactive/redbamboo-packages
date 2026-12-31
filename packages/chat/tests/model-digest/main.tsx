import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, Icon } from "@redbamboo/ui"
import { SessionInfoButton } from "../../src/components/context-indicator"
import { ModelDigestMenu } from "../../src/components/model-digest-menu"
import { ModelDigestDetails } from "../../src/components/model-digest-section"
import type {
  DiscussionUsage, MessageBlock, ModelDigest, ModelDigestClient, ProviderUsageSnapshot, SessionConfigChange, SessionInferenceChange,
  SessionInferenceOptions, SessionInferenceSettingsClient, SessionInfoTab, SessionStats, UsageSessionCost,
} from "../../src/types"
import { DIGEST, DIGEST_PROVIDER_OPTIONS, DIGEST_TIER_OPTIONS, OPUS_DEEP } from "../../src/lib/__fixtures__/model-digest"
import "./fixture.css"

// ?view=provider | tier: the shared picker rows inside a real DropdownMenuContent.
// ?view=card&variant=noplan | local | nobench | estimated: the Settings card alone, at 712 px.
// ?view=modal: the Info button and modal on its Settings tab, with the model digest client.
//   &tab=usage opens it on the Usage tab instead.
//   &digest=none (no client) | fail (rejects) | slow (resolves after 400 ms, to prove the abort)
//   &tier=max (a tier the digest has no entry for: the Provider menu keeps its plain list)
//   Settings' Provider menu changes through the inference settings client, its Quality menu
//   through onConfigChange; both are recorded.
// ?view=usage: the modal for the v4 mockup's discussion, on the Usage tab (&tab=overview for the tile).
//   &usage=mockup (default: this session $21.23 on Opus plus 4 delegated, Claude Ultra at $1,973.97)
//     | mixed (Claude Ultra, ChatGPT Pro and an API key) | own (no discussionUsage: Code)
//     | loading | failed | legacy (no discussionUsage, the deprecated usageCost and overviewUsageCost)
//   &digest=none | fail as above.
declare global {
  interface Window {
    __selected: string[]
    __digestLoads: number
    __digestAborts: number
    __inferenceChanges: SessionInferenceChange[]
    __configChanges: SessionConfigChange[]
    /** Finishes the pending inference change: the test holds it open to see the saving state. */
    __finishInferenceChange?: () => void
  }
}
window.__selected = []
window.__digestLoads = 0
window.__digestAborts = 0
window.__inferenceChanges = []
window.__configChanges = []
const params = new URLSearchParams(location.search)
const view = params.get("view") ?? "modal"
const digestMode = params.get("digest")

// The mockup's Claude Ultra week: $1,973.97 of API use.
const USAGE_DIGEST: ModelDigest = {
  ...DIGEST,
  entries: DIGEST.entries.map(entry => entry.plan?.slug === "claude-max-20x"
    ? { ...entry, plan: { ...entry.plan, weeklyApiValueUsd: 1973.97 } } : entry),
}

const modelDigestClient: ModelDigestClient = {
  load: signal => {
    window.__digestLoads++
    if (digestMode === "fail") return Promise.reject(new Error("RedCompute unavailable"))
    const delay = digestMode === "slow" ? 400 : 0
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(view === "usage" ? USAGE_DIGEST : DIGEST), delay)
      signal?.addEventListener("abort", () => {
        window.__digestAborts++
        clearTimeout(timer)
        reject(new DOMException("Aborted", "AbortError"))
      })
    })
  },
}

let inference: SessionInferenceOptions = {
  provider: "claude-code",
  providers: DIGEST_PROVIDER_OPTIONS.map(option => ({ id: option.value, name: option.label })),
  model: "claude-opus-5-5",
  effort: null,
  models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", supportedEfforts: [] }],
}
const inferenceSettingsClient: SessionInferenceSettingsClient = {
  load: async () => inference,
  set: async (_id, change) => {
    window.__inferenceChanges.push(change)
    await new Promise<void>(resolve => { window.__finishInferenceChange = resolve })
    inference = { ...inference, pendingChanges: [{ id: "switch-1", state: "pending", ...change }] }
    return inference
  },
}

// ACP agents an extension brought, as the provider list describes them: the digest doesn't know them.
const EXTENSION_OPTIONS = params.has("agents") ? [
  { value: "deep-only", label: "Deep only", icon: "ph-bold ph-waveform", tierModels: { deep: "Devstral" } },
  { value: "switched-off", label: "Switched off", icon: "ph-bold ph-waveform", tierModels: {} },
] : []
const MENU_PROVIDERS = [...DIGEST_PROVIDER_OPTIONS, ...EXTENSION_OPTIONS]

function MenuFixture({ mode }: { mode: "provider" | "tier" }) {
  const [provider, setProvider] = useState(params.get("provider") ?? "claude-code")
  const [tier, setTier] = useState("deep")
  const triggerOption = mode === "provider"
    ? MENU_PROVIDERS.find(option => option.value === provider)!
    : DIGEST_TIER_OPTIONS.find(option => option.value === tier)!
  return (
    <div className="flex min-h-svh items-end p-8">
      <DropdownMenu>
        <DropdownMenuTrigger data-slot="fixture-trigger"
          className="flex items-center gap-1.5 rounded-md bg-overlay-5 px-2 py-1 text-xs font-medium text-text-muted">
          <Icon name={triggerOption.icon} aria-hidden="true" style={{ color: triggerOption.color }} />
          {triggerOption.label}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" aria-label={mode === "provider" ? "Provider" : "Quality"}
          className="w-[600px] max-w-[var(--available-width)]">
          <ModelDigestMenu mode={mode} entries={DIGEST.entries} sources={DIGEST.sources}
            providerOptions={MENU_PROVIDERS} qualityTierOptions={DIGEST_TIER_OPTIONS}
            qualityTier={tier} provider={provider} value={mode === "provider" ? provider : tier}
            onValueChange={value => {
              window.__selected.push(value)
              if (mode === "provider") setProvider(value)
              else setTier(value)
            }} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const stats: SessionStats = {
  sessionId: "session-1",
  name: "API Probe: benchlm.ai Endpoints",
  provider: params.get("variant") === "base" ? "venice" : "claude-code",
  model: params.get("variant") === "base" ? "deepseek-v4.1-flash-uncensored" : "claude-opus-5-5",
  status: "active",
  qualityTier: params.get("tier") ?? "deep",
  accessLevel: "auto",
  supportedAccessLevels: ["plan", "ask", "auto", "full"],
} as SessionStats

function ModalFixture() {
  return (
    <div className="p-6">
      <SessionInfoButton
        stats={stats}
        messages={[]}
        agent={{ id: "nova", name: "Nova" }}
        providerOptions={DIGEST_PROVIDER_OPTIONS}
        qualityTierOptions={DIGEST_TIER_OPTIONS}
        node={{ name: "Leaf PC", icon: "ph-bold ph-desktop-tower" }}
        initialTab={(params.get("tab") as SessionInfoTab | null) ?? "settings"}
        inferenceSettingsClient={params.get("variant") === "base" ? undefined : inferenceSettingsClient}
        onConfigChange={async change => { window.__configChanges.push(change) }}
        modelDigestClient={digestMode === "none" ? undefined : modelDigestClient}
      />
    </div>
  )
}

function delegated(title: string, costUsd: number | null, extra: Partial<UsageSessionCost> = {}): UsageSessionCost {
  return {
    sessionId: title.toLowerCase().replace(/\W+/g, "-"), title, href: "#/sessions/" + title.toLowerCase().replace(/\W+/g, "-"),
    role: "delegated", provider: "anthropic-direct", qualityTier: "deep", model: "claude-opus-5-5", costUsd, costEstimated: false, ...extra,
  }
}

const CURRENT: UsageSessionCost = {
  sessionId: "session-1", title: "API Probe: benchlm.ai Endpoints", role: "current",
  provider: "anthropic-direct", qualityTier: "deep", model: "claude-opus-5-5", costUsd: 21.23, costEstimated: false,
}

const DISCUSSIONS: Record<string, DiscussionUsage> = {
  mockup: {
    unavailableCount: 0,
    sessions: [
      CURRENT,
      delegated("Model Digest Endpoint with BenchLM Ranks", 11.59),
      delegated("Wire model digest into Code worktree", 4.87),
      delegated("Model digest UI component work", 4.72),
      delegated("Wire model digest into new-discussion picker", 3.54),
    ],
  },
  mixed: {
    unavailableCount: 1,
    sessions: [
      CURRENT,
      delegated("Port the digest client to Codex", 6, { provider: "codex", model: "gpt-6.2-sol", costEstimated: true }),
      delegated("Translate the release notes", 0.84, { provider: "venice", model: "deepseek-v4.1-flash-uncensored", href: null }),
    ],
  },
}

const PROVIDER_USAGE: ProviderUsageSnapshot = {
  provider: "claude-code",
  displayName: "Claude Code",
  planType: "max",
  fetchedAt: "2026-12-18T14:50:00Z",
  buckets: [{ id: "claude", name: "Claude Code", windows: [{ id: "weekly", usedPercent: 5, windowDurationMinutes: 60 * 24 * 7, resetsAt: "2026-12-25T20:00:00Z" }] }],
}

// 41 messages, 612 tool calls, as in the mockup.
const USAGE_MESSAGES = Array.from({ length: 41 }, (_, index): MessageBlock => ({
  id: "m" + index,
  role: index % 2 ? "assistant" : "user",
  timestamp: "2026-12-18T07:15:00Z",
  parts: index % 2 ? Array.from({ length: (index - 1) / 2 < 12 ? 31 : 30 }, () => ({ type: "tool_use" }) as unknown as MessageBlock["parts"][number]) : [],
}))

function UsageFixture() {
  const mode = params.get("usage") ?? "mockup"
  const usageStats: SessionStats = {
    ...stats,
    costUsd: 21.23,
    startedAt: "2026-12-18T07:15:00Z",
    messageCount: 41,
    outputTokens: 142_000,
    contextTokens: 61_700,
    contextWindow: 340_000,
  }
  const discussion = mode === "loading" ? { discussionUsage: undefined }
    : mode === "failed" ? { discussionUsage: null }
    : DISCUSSIONS[mode] ? { discussionUsage: DISCUSSIONS[mode] }
    : {}
  const legacy = mode === "legacy" ? {
    usageCost: <div data-slot="fixture-legacy-cost">Host cost panel</div>,
    overviewUsageCost: <span data-slot="fixture-legacy-overview">+ $24.72 delegated</span>,
  } : {}
  return (
    <div className="p-6">
      <SessionInfoButton
        stats={usageStats}
        messages={USAGE_MESSAGES}
        agent={{ id: "nova", name: "Nova" }}
        providerOptions={DIGEST_PROVIDER_OPTIONS}
        qualityTierOptions={DIGEST_TIER_OPTIONS}
        initialTab={(params.get("tab") as SessionInfoTab | null) ?? "usage"}
        loadProviderUsage={async () => PROVIDER_USAGE}
        modelDigestClient={digestMode === "none" ? undefined : modelDigestClient}
        {...discussion}
        {...legacy}
      />
    </div>
  )
}

function CardFixture() {
  const variant = params.get("variant")
  const entry = variant === "noplan" ? { ...OPUS_DEEP, plan: null }
    : variant === "local" ? { ...OPUS_DEEP, local: true, price: null, plan: null }
    : variant === "nobench" ? { ...OPUS_DEEP, benchmark: null }
    : variant === "estimated" ? { ...OPUS_DEEP, benchmark: { ...OPUS_DEEP.benchmark!, evidence: "estimated" as const } }
    : OPUS_DEEP
  return <div className="w-[712px] max-w-full p-6"><ModelDigestDetails entry={entry} totalRanked={224} sources={DIGEST.sources} /></div>
}

createRoot(document.getElementById("root")!).render(
  view === "modal" ? <ModalFixture /> : view === "usage" ? <UsageFixture /> : view === "card" ? <CardFixture /> : <MenuFixture mode={view === "tier" ? "tier" : "provider"} />,
)
