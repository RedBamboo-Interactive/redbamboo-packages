import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { ChatPanel } from "../../src/components/chat-panel"
import { TranscriptAccumulator } from "../../src/lib/transcript-accumulator"
import type { ChatEvent, MessageBlock, MessagePart } from "../../src/types"
import "./fixture.css"

// Streaming-render fixture: the real ChatPanel on 400-turn transcripts, one panel fed text deltas through
// the shared TranscriptAccumulator (the reconciliation path hosts use), the others static. The runner
// counts ChatMessage renders per delta through the hook it injects into chat-message.tsx.
const params = new URLSearchParams(location.search)
const TURNS = Number(params.get("turns") ?? 400)
const PANELS = Number(params.get("panels") ?? 4)
const siblingsRerender = params.get("siblings") === "rerender"

const stamp = "2026-10-19T07:10:00Z"
const answer = (n: number) => [
  `Turn ${n} touches three places:`, "",
  "- the **reducer** keeps block identity", "- the projection splits the turn into rows", "- the row memo decides what repaints", "",
  "```ts", `export function step${n}(state: State, delta: string): State {`,
  "  const next = { ...state, text: state.text + delta }", "  return next.text.length > 4096 ? flush(next) : next", "}", "```", "",
  `That is all of turn ${n}; the paragraph after the code explains why the projection must not recreate unchanged blocks.`,
].join("\n")

function transcript(prefix: string): MessageBlock[] {
  const blocks: MessageBlock[] = []
  for (let n = 0; n < TURNS; n++) {
    blocks.push({ id: `${prefix}-u${n}`, role: "user", timestamp: stamp, parts: [{ type: "text", content: `Question ${n}?` }] })
    const call: MessagePart[] = [
      { type: "tool_use", toolName: "Read", toolUseId: `${prefix}-t${n}`, toolInput: JSON.stringify({ file_path: `src/file${n}.ts` }), content: "" },
      { type: "tool_result", toolUseId: `${prefix}-t${n}`, content: "export const a = 1" },
    ]
    blocks.push({ id: `${prefix}-a${n}`, role: "assistant", timestamp: stamp, metadata: { messageUid: `${prefix}-a${n}` },
      parts: [...call, { type: "text", content: answer(n) }] })
  }
  return blocks
}

const baseProps = { isStreaming: false, persistQueue: false, hideComposer: true } as const
const LIVE_UID = "live-turn"
const streamText = answer(9000).repeat(8)
const DELTA = 14
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let pushDelta: (event: ChatEvent) => void = () => {}
function LivePanel() {
  const [messages, setMessages] = useState(() => transcript("L"))
  const [streaming, setStreaming] = useState(false)
  const accumulator = React.useRef<TranscriptAccumulator>(null as unknown as TranscriptAccumulator)
  if (!accumulator.current) {
    accumulator.current = new TranscriptAccumulator()
    accumulator.current.startSnapshot(1)
    accumulator.current.commitSnapshot(1, messages, { epoch: "e1", throughSequence: 0 })
  }
  pushDelta = event => {
    flushSync(() => { setStreaming(true); setMessages(accumulator.current.receiveLive(event, messages).messages) })
  }
  return <ChatPanel {...baseProps} messages={messages} isStreaming={streaming} sessionId="live" />
}

const staticTranscripts = Array.from({ length: PANELS - 1 }, (_, index) => transcript(`s${index + 1}`))
function StaticPanel({ index }: { index: number }) {
  return <ChatPanel {...baseProps} messages={staticTranscripts[index]} sessionId={`static-${index}`} />
}

function App() {
  const [, setTick] = useState(0)
  ;(window as any).__rerenderHost = () => flushSync(() => setTick(tick => tick + 1))
  return <div style={{ display: "grid", gridTemplateColumns: `repeat(${PANELS}, 1fr)`, height: "100vh" }}>
    <div style={{ minHeight: 0, display: "flex" }}><LivePanel /></div>
    {staticTranscripts.map((_, index) => <div key={index} style={{ minHeight: 0, display: "flex" }}><StaticPanel index={index} /></div>)}
  </div>
}

;(window as any).__streamRun = async (deltas: number, intervalMs = 40) => {
  const renders = (window as any).__renders as Map<string, number>
  const perDelta: { ms: number; live: number; liveStreaming: number; liveOther: number; others: number }[] = []
  let sequence = 0
  for (let i = 0; i < deltas; i++) {
    renders.clear()
    const event: ChatEvent = { type: "text", content: streamText.slice(i * DELTA, (i + 1) * DELTA), messageUid: LIVE_UID, epoch: "e1", sequence: ++sequence }
    const t0 = performance.now()
    pushDelta(event)
    if (siblingsRerender) (window as any).__rerenderHost()
    const ms = performance.now() - t0
    let liveStreaming = 0, liveOther = 0, others = 0
    for (const [id, count] of renders) {
      if (/^(activity:)?s\d/.test(id) || id.startsWith("message:s")) others += count
      else if (id.includes(LIVE_UID)) liveStreaming += count
      else liveOther += count
    }
    perDelta.push({ ms, live: liveStreaming + liveOther, liveStreaming, liveOther, others })
    await sleep(intervalMs)
  }
  return perDelta
}
;(window as any).__ready = true
createRoot(document.getElementById("root")!).render(<App />)
