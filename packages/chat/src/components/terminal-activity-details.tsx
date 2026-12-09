import { useState } from "react"
import type { MessagePart, ToolDetailProps } from "../types"
import { useBackgroundWork } from "./background-task-view"
import { ToolFieldDetails } from "./tool-field-details"

export const TERMINAL_POLL_TOOL_NAME = "TerminalPoll"
export const TERMINAL_INPUT_TOOL_NAME = "TerminalInput"

export function TerminalInputDetails({ input, onClose }: { input: string; onClose: () => void }) {
  const { requestOpen } = useBackgroundWork()
  const [unavailable, setUnavailable] = useState(false)
  let commandId: unknown
  try { commandId = JSON.parse(input)?.commandId } catch { return null }
  if (typeof commandId !== "string" || !commandId) return null
  return (
    <div className="space-y-2">
      <button type="button" onClick={() => {
        if (requestOpen(commandId)) onClose()
        else setUnavailable(true)
      }}
        className="rounded-md bg-overlay-6 px-2 py-1 text-xs text-text-muted hover:text-contrast">
        Open terminal command
      </button>
      {unavailable && <p role="status" className="text-xs text-text-muted">The command is outside the loaded history.</p>}
    </div>
  )
}

export function TerminalPollDetails({ parts, ...toolDetails }: ToolDetailProps & { parts: readonly MessagePart[] }) {
  const [selected, setSelected] = useState<string>()
  const polls = parts.filter(part => part.type === "tool_use" && part.toolName === TERMINAL_POLL_TOOL_NAME)
  if (!polls.length) return null

  const results = new Map(parts.filter(part => part.type === "tool_result" && part.toolUseId)
    .map(part => [part.toolUseId, part]))
  const updates = polls.flatMap((poll, index) => {
    const result = results.get(poll.toolUseId)
    return result && (result.content || result.toolResultRef || result.payloadRef) ? [{ index, result }] : []
  })
  const count = (number: number, name: string) => number + " " + name + (number === 1 ? "" : "s")

  return (
    <section aria-label="Terminal polling" className="mb-3 space-y-2" data-slot="terminal-poll-details">
      <p className="text-xs text-text-muted">{count(polls.length, "poll")} · {count(updates.length, "output update")}</p>
      {updates.map(({ index, result }) => {
        const key = result.toolUseId!
        const expanded = key === selected
        const ref = result.toolResultRef
          ?? (result.payloadRef?.available
            ? { recordId: result.payloadRef.recordId, field: "result" as const, state: "available" as const, length: result.payloadRef.length }
            : undefined)
        return (
          <div key={key}>
            <button type="button" aria-expanded={expanded} onClick={() => setSelected(expanded ? undefined : key)}
              className="rounded-md bg-overlay-6 px-2 py-1 text-xs text-text-muted hover:text-contrast">
              Output at poll {index + 1}
            </button>
            {expanded && (ref ? <ToolFieldDetails sections={[{ label: "Terminal output", ref }]} {...toolDetails} />
              : <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs">{result.content}</pre>)}
          </div>
        )
      })}
    </section>
  )
}
