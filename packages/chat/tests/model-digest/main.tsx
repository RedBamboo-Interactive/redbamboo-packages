import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, Icon } from "@redbamboo/ui"
import { SessionInfoButton } from "../../src/components/context-indicator"
import { ModelDigestMenu } from "../../src/components/model-digest-menu"
import type { ModelDigestClient, SessionInferenceChange, SessionInferenceOptions, SessionInferenceSettingsClient, SessionStats } from "../../src/types"
import { DIGEST, DIGEST_PROVIDER_OPTIONS, DIGEST_TIER_OPTIONS } from "../../src/lib/__fixtures__/model-digest"
import "./fixture.css"

// ?view=provider | tier: the shared picker rows inside a real DropdownMenuContent.
// ?view=modal: the Info button and modal on its Settings tab, with the model digest client.
//   &digest=none (no client) | fail (rejects) | slow (resolves after 400 ms, to prove the abort)
//   &inference=none (no inference settings client: no Switch)
declare global {
  interface Window {
    __selected: string[]
    __digestLoads: number
    __digestAborts: number
    __inferenceChanges: SessionInferenceChange[]
    /** Finishes the pending inference change: the test holds it open to see the saving state. */
    __finishInferenceChange?: () => void
  }
}
window.__selected = []
window.__digestLoads = 0
window.__digestAborts = 0
window.__inferenceChanges = []
const params = new URLSearchParams(location.search)
const view = params.get("view") ?? "modal"
const digestMode = params.get("digest")

const modelDigestClient: ModelDigestClient = {
  load: signal => {
    window.__digestLoads++
    if (digestMode === "fail") return Promise.reject(new Error("RedCompute unavailable"))
    const delay = digestMode === "slow" ? 400 : 0
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(DIGEST), delay)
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

function MenuFixture({ mode }: { mode: "provider" | "tier" }) {
  const [provider, setProvider] = useState("claude-code")
  const [tier, setTier] = useState("deep")
  const triggerOption = mode === "provider"
    ? DIGEST_PROVIDER_OPTIONS.find(option => option.value === provider)!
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
            providerOptions={DIGEST_PROVIDER_OPTIONS} qualityTierOptions={DIGEST_TIER_OPTIONS}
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
  provider: "claude-code",
  model: "claude-opus-5-5",
  status: "active",
  qualityTier: "deep",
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
        initialTab="settings"
        inferenceSettingsClient={params.get("inference") === "none" ? undefined : inferenceSettingsClient}
        modelDigestClient={digestMode === "none" ? undefined : modelDigestClient}
      />
    </div>
  )
}

createRoot(document.getElementById("root")!).render(
  view === "modal" ? <ModalFixture /> : <MenuFixture mode={view === "tier" ? "tier" : "provider"} />,
)
