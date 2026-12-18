import React from "react"
import { createRoot } from "react-dom/client"
import { applyAppearanceTheme } from "@redbamboo/ui"
import { MediaLightbox } from "../../src/components/streaming-text"
import { ChatMessage } from "../../src/components/chat-message"
import { CardHostProvider, type CardHost, type CardKey, type CardSendEvent, type CardStoredState } from "../../src/cards/host"
import type { MessageBlock } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
const root = document.documentElement
root.classList.toggle("dark", query.get("theme") !== "light")
if (query.get("contrast")) root.dataset.contrast = query.get("contrast")!
if (query.get("cozy")) applyAppearanceTheme(root, "cozy")

const MESSAGE_KEY = "6f1c2a9e-1111-4c4c-9d9d-123456789abc"
const IMG = (n: number) => `/img/${n}.svg`

const CARD = `Tomorrow's outfit is yours. Pick a look and an accent; I'll see where you leave it.

\`\`\`openui-lang
root = Card("Tomorrow's look", [looks, accent, energy, note, picked, actions], "Pick a look and an accent")
$look = "Plum"
$accent = "#c9944a"
$energy = 6
looks = ImageChoice("look", ["${IMG(1)}", "${IMG(2)}", "${IMG(3)}", "${IMG(4)}"], ["Plum", "Cobalt", "Graphite", "Cherry"], $look)
accent = ColorField("accent", "Accent colour", ["#c9944a", "#c74b7a", "#5b8bc4", "#4a9d5b"], $accent)
energy = Slider("energy", "Energy", 0, 10, 1, $energy)
note = Toggle("cozy", "Keep it cozy", $cozy)
picked = Text("You're dressing me in " + $look + " with a " + $accent + " accent.", "muted")
actions = Buttons([send, docs])
send = Button("Send, render it", @ToAssistant("Render tomorrow's outfit with this.", {source: "test"}), "default")
docs = Button("Inspiration", @OpenUrl("https://example.com/looks"), "ghost")
\`\`\``

// A frameless card: a chart and a table sitting straight in the message.
const INLINE = `Here is where the week went.

\`\`\`openui-lang
root = Card("Where the week went", [chart, table], "", "none")
chart = BarChart(["Cards", "S8", "Nightly"], [14, 9, 4], " h")
table = Table(["Stream", "State"], [["Cards", Tag("live")], ["S8", Tag("M6", "secondary")]])
\`\`\``

// An image choice, a lone image and a gallery: each opens the chat lightbox.
const PICTURES = `Pick one, or look closer.

\`\`\`openui-lang
root = Card("Pictures", [looks, shot, shots])
$look = "Plum"
looks = ImageChoice("look", ["${IMG(1)}", "${IMG(2)}", "${IMG(3)}"], ["Plum", "Cobalt", "Graphite"], $look)
shot = Image("${IMG(4)}", "The studio", "Studio")
shots = Gallery(["${IMG(5)}", "${IMG(6)}"], ["Five", "Six"])
\`\`\``

type Store = { entries: Map<string, CardStoredState>; listeners: Set<() => void>; saves: unknown[]; sends: CardSendEvent[]; opened: string[] }
const store: Store = { entries: new Map(), listeners: new Set(), saves: [], sends: [], opened: [] }
const id = (key: CardKey) => `${key.messageKey}|${key.blockKey}`
const emit = () => store.listeners.forEach(l => l())
const restore = query.get("restore")
let pendingKeyState: Record<string, unknown> | null = restore ? JSON.parse(restore) : null

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const host: CardHost | null = query.get("host") === "0" ? null : {
  agentName: "Nova",
  subscribe(listener) { store.listeners.add(listener); return () => store.listeners.delete(listener) },
  get(key) {
    if (pendingKeyState) { store.entries.set(id(key), { state: pendingKeyState, revision: 1, remote: true }); pendingKeyState = null }
    return store.entries.get(id(key))
  },
  save(key, state) {
    clearTimeout(timers.get(id(key)))
    timers.set(id(key), setTimeout(() => {
      const prev = store.entries.get(id(key))
      if (prev && JSON.stringify(prev.state) === JSON.stringify(state)) return
      store.entries.set(id(key), { ...prev, state, revision: (prev?.revision ?? 0) + 1, remote: false, changedAt: new Date().toISOString() })
      store.saves.push({ key, state })
      emit()
    }, 200))
  },
  send(key, event) {
    store.sends.push(event)
    const prev = store.entries.get(id(key))
    store.entries.set(id(key), { state: prev?.state ?? {}, revision: (prev?.revision ?? 0) + 1, remote: false, sentAt: "2026-12-08T09:30:00Z" })
    emit()
  },
  openUrl(url) { store.opened.push(url) },
}

Object.assign(window, {
  __cards: store,
  __remote(state: Record<string, unknown>) {
    const [key] = [...store.entries.keys()]
    const prev = store.entries.get(key)!
    store.entries.set(key, { state, revision: prev.revision + 10, remote: true })
    emit()
  },
})

const block = { id: MESSAGE_KEY, role: "assistant", timestamp: "2026-12-08T09:00:00Z", parts: [{ type: "text", content: query.get("card") === "inline" ? INLINE : query.get("card") === "pictures" ? PICTURES : CARD }] } as MessageBlock

createRoot(document.getElementById("root")!).render(
  <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
    <CardHostProvider host={host}>
      <ChatMessage block={block} animateEntrance={false} senderName="Nova" />
    </CardHostProvider>
    <MediaLightbox />
  </div>,
)
