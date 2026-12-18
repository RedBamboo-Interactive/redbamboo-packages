import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { applyAppearanceTheme } from "@redbamboo/ui"
import { ChatMessage } from "../../src/components/chat-message"
import { MediaLightbox } from "../../src/components/streaming-text"
import { CardHostProvider, type CardHost, type CardKey, type CardStoredState } from "../../src/cards/host"
import type { MessageBlock } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
const root = document.documentElement
root.classList.toggle("dark", query.get("theme") !== "light")
if (query.get("cozy")) applyAppearanceTheme(root, "cozy")

const fence = (body: string) => "```openui-lang\n" + body.trim() + "\n```"
export const CARD = `Three spots for Saturday, on the lake.

${fence(`
root = Card("Weekend by the lake", [lake, pick, one], "Where to?")
$spot = ""
lake = Map([[46.5197, 6.6323], [46.2044, 6.1432], [46.4628, 6.8419]], ["Lausanne", "Genève", "Vevey"])
pick = Map([[46.5197, 6.6323], [46.4628, 6.8419]], ["Lausanne", "Vevey"], 11, "spot", $spot)
one = Map([[46.5197, 6.6323]], ["Lausanne"])
`)}`

type Store = { entries: Map<string, CardStoredState>; listeners: Set<() => void>; saves: { key: CardKey; state: Record<string, unknown> }[] }
const store: Store = { entries: new Map(), listeners: new Set(), saves: [] }
const id = (key: CardKey) => `${key.messageKey}|${key.blockKey}`
const emit = () => store.listeners.forEach(l => l())
const restore = query.get("restore")
let pending: Record<string, unknown> | null = restore ? JSON.parse(restore) : null
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const host: CardHost = {
  agentName: "Nova",
  subscribe(listener) { store.listeners.add(listener); return () => store.listeners.delete(listener) },
  get(key) {
    if (pending) { store.entries.set(id(key), { state: pending, revision: 1, remote: true }); pending = null }
    return store.entries.get(id(key))
  },
  save(key, state) {
    clearTimeout(timers.get(id(key)))
    timers.set(id(key), setTimeout(() => {
      const prev = store.entries.get(id(key))
      if (prev && JSON.stringify(prev.state) === JSON.stringify(state)) return
      store.entries.set(id(key), { ...prev, state, revision: (prev?.revision ?? 0) + 1, remote: false })
      store.saves.push({ key, state: state as Record<string, unknown> })
      emit()
    }, 150))
  },
  send() {},
  openUrl() {},
}

function Fixture() {
  const [content, setContent] = useState(query.get("stream") ? "" : CARD)
  const [streaming, setStreaming] = useState(!!query.get("stream"))
  useEffect(() => { Object.assign(window, { __cards: store, __set: (text: string, live: boolean) => { setContent(text); setStreaming(live) }, __full: CARD }) }, [])
  const block = { id: "6f1c2a9e-5555-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T10:00:00Z", parts: [{ type: "text", content }] } as unknown as MessageBlock
  return (
    <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <CardHostProvider host={host}>
        <ChatMessage block={block} animateEntrance={false} senderName="Nova" isStreaming={streaming} isLastAssistantBlock />
      </CardHostProvider>
      <MediaLightbox />
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
