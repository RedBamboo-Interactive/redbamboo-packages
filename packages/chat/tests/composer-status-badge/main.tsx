import React from "react"
import { createRoot } from "react-dom/client"
import { ChatPanel } from "../../src/components/chat-panel"
import type { ChatMaintenanceStatus, MessageBlock, SessionHealthProps, SpeechBackend } from "../../src/types"
import "./fixture.css"

// ?case=healthy|muted|amber|red|many|maintenance-only selects the state behind the composer badge.
const params = new URLSearchParams(location.search)
const scenario = params.get("case") ?? "healthy"
const now = Date.now()
const stamp = new Date(now - 10 * 60_000).toISOString()

const messages: MessageBlock[] = [
  { id: "user-1", role: "user", timestamp: stamp, parts: [{ type: "text", content: "Can you check the build?" }] },
  { id: "assistant-1", role: "assistant", timestamp: stamp, parts: [{ type: "text", content: "The build passes. Two warnings remain in the tray icon code." }] },
]

const speechBackend: SpeechBackend = {
  transcribe: async () => "",
  speak: async () => new ArrayBuffer(0),
}

const warmCache = { lastRequestAt: new Date(now - 60_000).toISOString(), ttlSeconds: 3600 }
const health = (stats: SessionHealthProps["stats"], extra: Partial<SessionHealthProps> = {}): SessionHealthProps => ({
  stats: { model: "claude-sonnet-5-5", ...stats },
  providerUsage: null,
  onOpenDetails: () => {},
  onStartFresh: () => {},
  onCompact: () => {},
  ...extra,
})
const maintenance = (state: ChatMaintenanceStatus["state"]): ChatMaintenanceStatus => ({
  state, paused: state === "draining" || state === "launching", runId: "run-1",
  startedAt: stamp, changedAt: stamp, activeTurnCount: state === "draining" ? 1 : null,
})
const offlineNode = { sessionId: "s1", name: "Titine", icon: null, os: "windows" }
const providerRecovery = {
  lastTurn: { authenticationAction: "reconnect" as const, outcome: "failed", turnId: "t1" },
  providerSlug: "codex-default",
  nodeScope: "local" as const,
  setupActions: ["reconnect" as const],
}

const props = {
  healthy: { sessionHealth: health({ contextTokens: 40_000, contextWindow: 200_000, promptCache: warmCache }) },
  // Context 85% full: muted.
  muted: { sessionHealth: health({ contextTokens: 170_000, contextWindow: 200_000, promptCache: warmCache }) },
  // An offline node is amber; the maintenance and offline strips must not render above the composer.
  amber: { sessionHealth: health({ contextTokens: 40_000, contextWindow: 200_000, promptCache: warmCache }), offlineSessionNode: offlineNode },
  red: { sessionHealth: health({ contextTokens: 40_000, contextWindow: 200_000, promptCache: warmCache }), providerAuthenticationRecovery: providerRecovery },
  many: {
    sessionHealth: health({ contextTokens: 172_000, contextWindow: 200_000, compactionCount: 3, promptCache: { ...warmCache, invalidatedBy: "model-changed" as const } }),
    providerAuthenticationRecovery: providerRecovery,
    offlineSessionNode: offlineNode,
    maintenanceStatus: maintenance("draining"),
  },
  // No session yet: no sessionHealth at all, only a maintenance status.
  "maintenance-only": { maintenanceStatus: maintenance("launching"), hasServerSession: false },
}[scenario] ?? {}

function App() {
  return <div style={{ width: "100%", height: "100vh", display: "flex", flexDirection: "column" }}>
    <ChatPanel
      messages={scenario === "maintenance-only" ? [] : messages}
      isStreaming={false}
      sessionId="status-badge"
      persistQueue={false}
      speechBackend={speechBackend}
      {...props}
    />
  </div>
}

createRoot(document.getElementById("root")!).render(<App />)
