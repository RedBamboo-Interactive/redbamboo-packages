import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { ChatMessage } from "../../src/components/chat-message"
import type { MessageBlock } from "../../src/types"
import "./fixture.css"

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", query.get("theme") !== "light")

const fence = (body: string) => "```openui-lang\n" + body.trim() + "\n```"

export const CHARTS = `Here is how the week went.

${fence(`
root = Card("The week in numbers", [row, line, cols, stacked, pie, many, single, prog, steps], "", "none")
row = Stack([m1, m2], "row")
m1 = Metric("Messages", "1,284", "this week", [820, 940, 1010, 1100, 1180, 1284])
m2 = Metric("Turns", 312)
line = LineChart(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], [[12, 18, 15, 22, 30, 9, 6], [8, 9, 14, 12, 11, 4, 3]], ["Nova", "Code"], " h")
cols = ColumnChart(["Q1", "Q2", "Q3", "Q4"], [[40, 52, 61, 70], [35, 50, 66, 64]], ["Plan", "Real"], "k")
stacked = ColumnChart(["Mon", "Tue", "Wed"], [[3, 5, 2], [4, 1, 6], [2, 2, 2]], ["Cards", "S8", "Nightly"], " h", true)
pie = PieChart(["Cards", "S8", "Nightly"], [14, 9, 4], " h")
many = PieChart(["a", "b", "c", "d", "e", "f", "g", "h"], [1, 8, 2, 7, 6, 5, 4, 3])
single = LineChart(["W1", "W2", "W3", "W4"], [[3, 5, 4, 7]], ["Sessions"], "", true)
prog = Progress("Phase 5", 2, 4, "gallery and charts done")
steps = Steps(["Gallery", "Charts", "Viewer", "Audio"], 2, ["live", "now", "next", "later"])
`)}`

const NO_CHART = `No chart here.

${fence(`
root = Card("Just numbers", [m], "", "none")
m = Metric("Messages", 458, "today", [300, 380, 420, 458])
`)}`

function Fixture() {
  const initial = query.get("nochart") ? NO_CHART : CHARTS
  const [content, setContent] = useState(query.get("stream") ? "" : initial)
  const [streaming, setStreaming] = useState(!!query.get("stream"))
  useEffect(() => { Object.assign(window, { __set: (text: string, live: boolean) => { setContent(text); setStreaming(live) }, __full: CHARTS }) }, [])
  const block = { id: "6f1c2a9e-4444-4c4c-9d9d-123456789abc", role: "assistant", timestamp: "2026-12-08T10:00:00Z", parts: [{ type: "text", content }] } as unknown as MessageBlock
  return (
    <div data-fixture="panel" className="mx-auto max-w-3xl p-6">
      <ChatMessage block={block} animateEntrance={false} senderName="Nova" isStreaming={streaming} isLastAssistantBlock />
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
