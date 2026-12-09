import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { ChatPanel } from "../../src/components/chat-panel"
import { fetchToolField } from "../../src/lib/http-transcript-payload"
import type { MessagePart, ToolFieldLoader, ToolFieldRef } from "../../src/types"
import "../part-navigation/fixture.css"

const ref = (recordId: number, state: ToolFieldRef["state"] = "available", length?: number): ToolFieldRef =>
  ({ recordId, field: "arguments", state, length })
const call = (toolName: string, toolUseId: string, toolInputRef?: ToolFieldRef): MessagePart =>
  ({ type: "tool_use", content: "", toolName, toolUseId, toolInputRef })
const done: MessagePart = { type: "text", content: "Final reply exactly once." }
const bulk = Array.from({ length: 205 }, (_, index) => [
  call("Write", `write-${index}`, ref(1000 + index)),
  { type: "tool_result", content: "", toolUseId: `write-${index}`,
    toolResultRef: { ...ref(2000 + index), field: "result" } } satisfies MessagePart,
]).flat()

const reads: number[] = []
const aborts: number[] = []
const openedFiles: unknown[] = []
const downloads: number[] = []
let deliverLate: (() => void) | undefined
const load: ToolFieldLoader = (field, range, signal) => {
  reads.push(field.recordId)
  signal.addEventListener("abort", () => aborts.push(field.recordId), { once: true })
  if (field.recordId === 7) {
    // Exercise the caller's stale guard even when an adapter resolves after abort.
    return new Promise(resolve => {
      deliverLate = () => {
        const bytes = new TextEncoder().encode("Stale bytes")
        resolve({ bytes, start: 0, end: bytes.length, total: bytes.length })
      }
    })
  }
  return fetchToolField(`/fields/${field.recordId}/${field.field}`, field, range, signal)
}

function Fixture() {
  const [pending, setPending] = useState(ref(3, "pending"))
  const [late, setLate] = useState(false)
  const [monitorLoaded, setMonitorLoaded] = useState(true)
  const [stale, setStale] = useState(ref(7))
  const [scope, setScope] = useState("discussion-a/epoch-1")
  Object.assign(window, { fixture: {
    reads, aborts, openedFiles, downloads, deliverLate: () => deliverLate?.(),
    arrive: () => setLate(true), ready: () => setPending(ref(30)), replace: () => setStale(ref(8)), resetLate: () => setStale(ref(7)), setScope, setMonitorLoaded,
  } })
  const parts: MessagePart[] = [
    { ...call("FilePair", "file", ref(1)),
      toolActivity: { category: "mutating", target: { path: "demo.txt", line: 4 } } },
    { type: "text", content: "Checking the file.", phase: "commentary" },
    { type: "tool_result", content: "", toolUseId: "file", toolActivity: { outcome: "failed" },
      toolResultRef: { ...ref(2), field: "result" }, toolInputRef: ref(4) },
    call("Pending", "pending", pending),
    call("Expired", "expired", ref(9, "expired")),
    call("Empty", "empty", ref(10, "available", 0)),
    call("Unknown", "unknown", ref(12, "unknown")),
    call("Retryable", "retry", ref(6)),
    call("Stale", "stale", stale),
    call("Cancel", "cancel", ref(5)),
    { ...call("Agent", "agent"),
      children: [call("Read", "child", ref(11))] },
    { type: "tool_result", toolName: "Orphan", toolUseId: "unpaired", content: "", toolResultRef: { ...ref(13), field: "result" } },
    ...(monitorLoaded ? [{ ...call("Bash", "monitor"),
      children: Array.from({ length: 57 }, (_, index) => [
        call("TerminalPoll", "poll-" + index),
        ...(index % 6 === 5 && index < 54
          ? [{ type: "tool_result", toolName: "TerminalPoll", content: "", toolUseId: "poll-" + index,
            toolResultRef: { ...ref(65), field: "result" } } satisfies MessagePart]
          : []),
      ]).flat() },
    { type: "tool_result", toolUseId: "monitor", content: "Process completed normally." } satisfies MessagePart] : []),
    call("TerminalInput", "terminal-input", ref(66)),
    call("Name only", "name-only"),
    call("Late result", "late"),
    { type: "text", content: "Still waiting.", phase: "commentary" },
    ...(late ? [{ type: "tool_result", content: "", toolUseId: "late",
      toolResultRef: { ...ref(14), field: "result" } } satisfies MessagePart] : []),
    ...bulk, done,
  ]
  return (
    <main style={{ height: "100dvh" }}>
      <ChatPanel messages={[{ id: "turn", role: "assistant", parts, timestamp: "2026-12-08T08:00:00Z" }]}
        sessionId="fixture-session" persistQueue={false} hideComposer
        toolDetailScopeKey={scope} loadToolField={load}
        getToolFieldDownloadUrl={field => {
          downloads.push(field.recordId)
          return `/fields/${field.recordId}/${field.field}?download=true`
        }}
        resolveFileLink={(path, options) => () => openedFiles.push({ path, line: options?.line })} />
    </main>
  )
}

createRoot(document.getElementById("root")!).render(<Fixture />)
