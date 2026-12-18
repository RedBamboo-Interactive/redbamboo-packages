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
export const CARD = `Here is the list.

${fence(`
root = Card("Coop shopping list for Xiang", [supplies, tools, home, legacy], "Tick items as you buy them. The arrow opens Coop in a new tab.")
$supplies = ["cloths"]
$tools = []
$home = []
$legacy = []
supplies = Checklist("Cleaning supplies", [{id: "cloths", label: "Prix Garantie microfibre cloths", detail: "3 cloths", price: "CHF 1.70", image: "/img/a.svg", link: "https://www.coop.ch/de/p/6818979"}, {id: "toilet", label: "Oecoplan toilet cleaner Lemongrass with a very long product title that must wrap", detail: "750 ml", price: "CHF 3.50", image: "/img/b.svg", link: "https://www.coop.ch/de/p/5934486"}, {id: "bad", label: "Unsafe link row", price: "CHF 1.00", link: "javascript:alert(1)"}], $supplies)
tools = Checklist("Tools to have ready", [{id: "mop", label: "Vileda Easy Wring & Clean set", detail: "Mop and bucket", image: "/img/c.svg", link: "https://www.coop.ch/de/p/4164503"}], $tools)
home = Checklist("Before Xiang arrives", [{label: "Clean mop head"}, {label: "Matching spare vacuum bag", detail: "If yours uses one"}], $home)
legacy = MultiChoice("Old style", ["One", "Two"], $legacy)
`)}`

type Store = { entries: Map<string, CardStoredState>; listeners: Set<() => void>; saves: { key: CardKey; state: Record<string, unknown> }[] }
const store: Store = { entries: new Map(), listeners: new Set(), saves: [] }
const id = (key: CardKey) => `${key.messageKey}|${key.blockKey}`
const emit = () => store.listeners.forEach(l => l())
const restore = query.get("restore")
let pending: Record<string, unknown> | null = restore ? JSON.parse(restore) : null
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const nohost = !!query.get("nohost")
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
  const block = { id: "6f1c2a9e-5555-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T10:00:00Z", parts: [{ type: "text", content, isPartial: streaming }] } as unknown as MessageBlock
  return (
    <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <CardHostProvider host={nohost ? null : host}>
        <ChatMessage block={block} animateEntrance={false} senderName="Nova" isStreaming={streaming} isLastAssistantBlock />
      </CardHostProvider>
      <MediaLightbox />
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
