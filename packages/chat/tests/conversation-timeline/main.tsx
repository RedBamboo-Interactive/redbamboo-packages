import React, { useCallback, useMemo, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { CommandProvider } from "@redbamboo/utility"
import { ChatPanel } from "../../src/components/chat-panel"
import { useGoToMessage } from "../../src/hooks/use-go-to-message"
import { timelineFromMessages } from "../../src/lib/conversation-timeline"
import type { MessageBlock, MessagePart } from "../../src/types"
import "./fixture.css"

// A conversation of 30 questions of which only the last 10 are loaded: the outline knows them all.
// `?off` hides the marks, `?nokeys` is a pane that doesn't own the keyboard, `?plain` a host without a timeline,
// `?noserver` a server without an outline, `?reading` a host that opens the conversation at a message.
const query = new URLSearchParams(location.search)
const PAGE = 20
const picture = (hue: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#${(0x4a7a5a + hue * 4099).toString(16)}"/></svg>`)}`
const PICTURES: Record<number, number> = { 24: 1, 26: 5 }

const all: MessageBlock[] = Array.from({ length: 30 }, (_, i) => {
  const n = i + 1
  const time = new Date(Date.UTC(2026, 11, 28, 8, i * 10)).toISOString()
  const images = Array.from({ length: PICTURES[n] ?? 0 }, (_, k) => `![picture](${picture(k * 60)})`).join("\n")
  const steps = n % 7 === 0 ? 40 : n % 3
  const work: MessagePart[] = Array.from({ length: steps }, (_, k) => [
    { type: "tool_use", toolName: "Read", toolUseId: `t${n}-${k}`, toolInput: JSON.stringify({ file_path: `src/${k}.ts` }), content: "" },
    { type: "tool_result", toolUseId: `t${n}-${k}`, content: "ok" },
  ] as MessagePart[]).flat()
  return [
    { id: `q${n}`, role: "user", timestamp: time, parts: [{ type: "text", content: `Question ${n}: how does part ${n} of the garden work?\n${images}` }] },
    { id: `a${n}`, role: "assistant", timestamp: time, parts: [...work, { type: "text", content: `Answer ${n}. ${"The water runs down to the pond and back. ".repeat(6 + (n % 5) * 14)}` }] },
  ] as MessageBlock[]
}).flat()
const outline = timelineFromMessages(all)

function App() {
  const [from, setFrom] = useState(all.length - PAGE)
  const [loading, setLoading] = useState(false)
  const [tail, setTail] = useState<MessageBlock[]>([])
  const [streaming, setStreaming] = useState(false)
  const messages = useMemo(() => [...all.slice(from), ...tail], [from, tail])
  const loadEarlier = useCallback(async () => {
    setLoading(true)
    await new Promise(resolve => setTimeout(resolve, 60))
    setFrom(value => Math.max(0, value - PAGE))
    setLoading(false)
  }, [])
  // A stretch [from, to) of the conversation, four blocks at a time, until it meets the live messages.
  const [reading, setReading] = useState<{ key: string; from: number; to: number; loading?: "earlier" | "later" } | null>(null)
  const openRef = useRef<string | null>(null)
  openRef.current = reading?.key ?? null
  const read = async (direction: "earlier" | "later") => {
    if (!reading || reading.loading || (direction === "earlier" && !reading.from)) return
    ;((window as any).__reads ??= []).push(direction)
    setReading({ ...reading, loading: direction })
    await new Promise(resolve => setTimeout(resolve, 60))
    const next = direction === "earlier" ? { ...reading, from: Math.max(0, reading.from - 4) } : { ...reading, to: reading.to + 4 }
    if (openRef.current !== reading.key) return
    if (next.to > from) { setFrom(next.from); setReading(null) } else setReading({ ...next, loading: undefined })
  }
  const readingWindow = reading && {
    key: reading.key, messages: all.slice(reading.from, reading.to), hasEarlier: reading.from > 0,
    isLoadingEarlier: reading.loading === "earlier", onLoadEarlier: () => read("earlier"),
    isLoadingLater: reading.loading === "later", onLoadLater: () => read("later"),
    onReturnToLatest: () => setReading(null),
  }
  const openAt = async (uid: string) => {
    if (!query.has("reading")) return false
    await new Promise(resolve => setTimeout(resolve, 60))
    const index = all.findIndex(block => block.id === uid)
    if (index < 0) return false
    setReading(index >= from ? null : { key: `${uid}:${performance.now()}`, from: index, to: index + 4 })
    return true
  }
  const goTo = useGoToMessage({
    conversationId: "garden", hasEarlier: from > 0, isLoadingEarlier: loading, loadEarlier, openAt,
    onMissing: () => { (window as any).__missing = true },
  })
  const { go } = goTo
  const onGoToMessage = useCallback((uid: string) => go(uid, { align: "start", maxPages: 200 }), [go])
  const timeline = useMemo(() => query.has("plain") ? undefined : {
    outline: query.has("noserver") ? null : outline, visible: !query.has("off"),
    shortcutGroup: query.has("nokeys") ? undefined : "Garden", onGoToMessage,
  }, [onGoToMessage])
  Object.assign(window, {
    __ask: () => {
      const now = new Date().toISOString()
      setStreaming(true)
      setTail([{ id: "q31", role: "user", timestamp: now, parts: [{ type: "text", content: "Question 31: and the bridge?" }] }])
    },
    __stream: (words: number) => setTail(([question]) => [question!, { id: "a31", role: "assistant", timestamp: question!.timestamp,
      parts: [{ type: "text", content: "Stone by stone. ".repeat(words) }] }]),
    __settle: () => setStreaming(false),
    __reading: reading,
  })
  return (
    <CommandProvider>
      <input aria-label="Another field" className="fixed left-0 top-0 z-50 w-6 opacity-0" />
      <div className="flex h-dvh flex-col">
        <ChatPanel sessionId="garden" messages={messages} isStreaming={streaming} onSend={() => {}} hasEarlierMessages={from > 0}
          onLoadEarlier={loadEarlier} isLoadingEarlier={loading} focusMessageRequest={goTo.focusRequest} readingWindow={readingWindow}
          onFocusMessageResult={goTo.onFocusMessageResult} timeline={timeline} />
      </div>
    </CommandProvider>
  )
}

createRoot(document.getElementById("root")!).render(<App />)
