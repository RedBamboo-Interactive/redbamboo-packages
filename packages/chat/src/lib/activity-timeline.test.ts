import { test } from "node:test"
import assert from "node:assert/strict"
import type { MessageBlock, MessagePart } from "../types.ts"
import { activityProviderBefore, projectActivityTimeline, reuseTimelineRows } from "./activity-timeline.ts"
import { findPairedResult } from "./background-work.ts"
import { jobLaunchIndex } from "./chat-jobs.ts"
import { squareSequence, stepSquare } from "./part-navigation.ts"

let seq = 0
const part = (type: MessagePart["type"], content: string): MessagePart => ({ type, content })
const block = (role: MessageBlock["role"], parts: MessagePart[]): MessageBlock => ({
  id: `m${seq++}`,
  role,
  parts,
  timestamp: `2026-08-04T12:00:${String(seq).padStart(2, "0")}Z`,
})

const shape = (blocks: MessageBlock[]) => projectActivityTimeline(blocks).map(row =>
  row.kind === "activity"
    ? `A(${row.block.parts.map(p => p.content).join("+")})`
    : `${row.block.role === "user" ? "U" : "N"}(${row.block.parts.map(p => p.content).join("+")})`,
).join(" ")

test("events and tool activity share one row across message boundaries", () => {
  assert.equal(shape([
    block("assistant", [part("tool_use", "camera"), part("tool_use", "automation")]),
    block("assistant", [part("thinking", "silent turn")]),
    block("assistant", [part("tool_use", "weather")]),
  ]), "A(camera+automation+silent turn+weather)")
})

test("activity keeps chronological order across an ambient event boundary", () => {
  const event = part("tool_use", "weather")
  event.toolName = "event:weather"
  assert.equal(shape([
    block("assistant", [part("tool_use", "before")]),
    block("assistant", [event]),
    block("assistant", [part("tool_use", "after")]),
  ]), "A(before+weather+after)")
})

test("visible conversation content flushes the activity row", () => {
  assert.equal(shape([
    block("assistant", [part("tool_use", "before")]),
    block("assistant", [part("text", "said aloud")]),
    block("assistant", [part("tool_use", "after")]),
    block("user", [part("text", "question")]),
  ]), "A(before) N(said aloud) A(after) U(question)")
})

test("leading and trailing tools join activity on their side of visible text", () => {
  assert.equal(shape([
    block("assistant", [part("tool_use", "event-1")]),
    block("assistant", [part("thinking", "lead"), part("text", "answer"), part("tool_use", "trail")]),
    block("assistant", [part("tool_use", "event-2")]),
  ]), "A(event-1+lead) N(answer) A(trail+event-2)")
})

test("empty assistant text creates neither a row nor a boundary", () => {
  assert.equal(shape([
    block("assistant", [part("tool_use", "before")]),
    block("assistant", [part("text", "   ")]),
    block("assistant", [part("tool_use", "after")]),
  ]), "A(before+after)")
})

test("tool results stay beside their calls for modal pairing", () => {
  const rows = projectActivityTimeline([
    block("assistant", [part("tool_use", "call"), part("tool_result", "result")]),
    block("assistant", [part("tool_use", "event")]),
  ])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].block.parts.map(p => p.type), ["tool_use", "tool_result", "tool_use"])
})

const compactCall = (toolUseId: string, toolName = "Bash"): MessagePart =>
  ({ type: "tool_use", content: "", toolName, toolUseId })
const compactResult = (toolUseId: string, recordId: number): MessagePart =>
  ({ type: "tool_result", content: "", toolUseId, toolResultRef: { recordId, field: "result", state: "available" } })
const squaresIn = (rows: ReturnType<typeof projectActivityTimeline>) => squareSequence(rows.map(row =>
  ({ id: row.key, parts: row.block.parts, toolResults: row.toolResults })))

test("a result after visible commentary attaches to the earlier square as it arrives", () => {
  const bash = compactCall("exec-x")
  const output = { ...compactResult("exec-x", 45185736), toolActivity: { jobId: "paint" } }
  const commentary = { ...part("text", "Still checking"), phase: "commentary" as const }
  const final = { ...part("text", "Done"), phase: "final_answer" as const }
  const before = { ...block("assistant", [bash, commentary]), provider: "codex", metadata: { messageUid: "turn" } }
  const after = { ...block("assistant", [output, final]), provider: "codex", metadata: before.metadata }
  const running = projectActivityTimeline([before])
  const settled = projectActivityTimeline([before, after])
  assert.deepEqual(settled.map(row => row.kind), ["activity", "message", "message"])
  assert.deepEqual(settled.flatMap(row => row.block.parts), [bash, commentary, final])
  assert.deepEqual(squaresIn(settled), squaresIn(running))
  assert.equal(findPairedResult(settled[0].block.parts, bash, settled[0].toolResults), output)
  assert.equal(jobLaunchIndex({ id: "paint", queuedAt: null }, settled[0].block.parts, settled[0].toolResults), 0)
  assert.deepEqual(after.parts, [output, final])

  const hidden = projectActivityTimeline([before, after], 0, undefined, () => false)
  assert.deepEqual(hidden.flatMap(row => row.block.parts), [commentary, final])
  const clipped = projectActivityTimeline([after], 1, undefined, undefined, undefined, [], [before, after])
  assert.deepEqual(clipped.flatMap(row => row.block.parts), [final])
  const missing = projectActivityTimeline([after])
  assert.equal(squaresIn(missing).length, 1, "an output without a loaded invocation stays inspectable")
})

test("separate occurrences of reused native IDs keep their own results and turn scope", () => {
  const first = compactCall("reused", "Read")
  const second = compactCall("reused")
  const output1 = compactResult("reused", 10)
  const output2 = compactResult("reused", 11)
  const orphan = compactResult("reused", 12)
  const marker = { ...part("tool_use", "weather"), toolName: "event:weather" }
  const turn = { metadata: { messageUid: "turn" }, provider: "codex" }
  const blocks = [
    { ...block("assistant", [first, second]), ...turn },
    block("assistant", [marker]),
    { ...block("assistant", [output1, output2]), ...turn },
    { ...block("assistant", [orphan]), provider: "codex" },
  ]
  const [row] = projectActivityTimeline(blocks, 0, undefined, p => p !== first)
  assert.deepEqual(row.block.parts, [second, marker, orphan])
  assert.equal(findPairedResult(row.block.parts, first, row.toolResults), output1)
  assert.equal(findPairedResult(row.block.parts, second, row.toolResults), output2)
  assert.equal(squaresIn([row]).length, 3)
  const withoutSecondResult = projectActivityTimeline([
    { ...blocks[0], parts: [second] }, blocks[3],
  ])[0]
  assert.equal(findPairedResult(withoutSecondResult.block.parts, second, withoutSecondResult.toolResults), undefined)
})

test("provider switches show once at attributed activity, including across a window boundary", () => {
  const native = (provider: string, ...parts: MessagePart[]) => ({ ...block("assistant", parts), provider })
  const claude = native("claude-code", part("text", "first"))
  const otherUser = { ...block("user", [part("text", "question")]), provider: "opencode" }
  const ambient = native("opencode", eventPart("weather", "weather"))
  const codex = native("codex", eventPart("weather", "leading event"), part("thinking", "thinking"), part("text", "commentary"))
  const final = native("codex", part("text", "final"))
  const older = block("assistant", [part("text", "unattributed legacy reply")])
  const returnToClaude = native("claude-code", part("text", "back"))
  const blocks = [claude, otherUser, ambient, codex, final, older, returnToClaude]
  const switches = (rows: ReturnType<typeof projectActivityTimeline>) => rows.flatMap(row =>
    row.block.parts.filter(part => part.type === "provider_switch").map(part => part.content))

  const rows = projectActivityTimeline(blocks)
  assert.deepEqual(switches(rows), ["Claude Code → Codex", "Codex → Claude Code"])
  const mixedActivity = rows.find(row => row.block.parts.some(part => part.content === "thinking"))
  assert.deepEqual(mixedActivity?.block.parts.map(part => part.content),
    ["weather", "leading event", "Claude Code → Codex", "thinking"])
  const windowed = projectActivityTimeline(blocks.slice(3), 3, undefined, () => false, activityProviderBefore(blocks, 3))
  assert.deepEqual(switches(windowed), ["Claude Code → Codex", "Codex → Claude Code"])
  assert.deepEqual(windowed[0].sourceIndices, [3])
  const afterSwitch = projectActivityTimeline(blocks.slice(4), 4, undefined, undefined, activityProviderBefore(blocks, 4))
  assert.deepEqual(switches(afterSwitch), ["Codex → Claude Code"])
  assert.deepEqual(switches(projectActivityTimeline([claude, otherUser, ambient, older])), [])
  assert.deepEqual(switches(projectActivityTimeline([codex, final])), [])
  assert.deepEqual(switches(projectActivityTimeline([older, returnToClaude])), [])
})

test("projection never mutates canonical blocks", () => {
  const canonical = [block("assistant", [part("thinking", "think"), part("text", "answer")])]
  const snapshot = structuredClone(canonical)
  projectActivityTimeline(canonical)
  assert.deepEqual(canonical, snapshot)
})

test("inserting an earlier row preserves every existing message key", () => {
  const existing = [
    block("user", [part("text", "first")]),
    block("assistant", [part("text", "answer")]),
    block("user", [part("text", "second")]),
  ]
  const before = projectActivityTimeline(existing).map(row => row.key)
  const inserted = block("user", [part("text", "inserted earlier")])
  const after = projectActivityTimeline([inserted, ...existing]).map(row => row.key)

  assert.deepEqual(after.slice(1), before)
})

test("extending an activity run preserves its mounted row identity", () => {
  const first = block("assistant", [part("tool_use", "first")])
  const before = projectActivityTimeline([first])[0].key
  const continuation = block("assistant", [part("thinking", "continuation")])
  const after = projectActivityTimeline([first, continuation])[0].key

  assert.equal(after, before)
})

test("working commentary stays visible until a final answer exists", () => {
  const commentary = part("text", "I am checking that now")
  commentary.phase = "commentary"
  assert.equal(shape([block("assistant", [commentary])]), "N(I am checking that now)")
})

test("a settled turn preserves its commentary before the final answer", () => {
  const commentary = part("text", "I found the issue and I am patching it")
  commentary.phase = "commentary"
  const answer = part("text", "Fixed. The issue was phase loss.")
  answer.phase = "final_answer"

  assert.equal(
    shape([block("assistant", [commentary, answer])]),
    "N(I found the issue and I am patching it+Fixed. The issue was phase loss.)",
  )
})

test("settled commentary remains visible across chronological segments of one turn", () => {
  const commentaryBlock = block("assistant", [
    { type: "text", content: "Still working", phase: "commentary" },
    part("tool_use", "compile"),
  ])
  commentaryBlock.metadata = { messageUid: "turn-1" }
  const finalBlock = block("assistant", [{ type: "text", content: "Done", phase: "final_answer" }])
  finalBlock.metadata = { messageUid: "turn-1" }

  assert.equal(shape([commentaryBlock, finalBlock]), "N(Still working) A(compile) N(Done)")
})

test("legacy unphased text remains visible beside a final answer", () => {
  const legacy = part("text", "legacy text")
  const answer = part("text", "final text")
  answer.phase = "final_answer"
  assert.equal(shape([block("assistant", [legacy, answer])]), "N(legacy text+final text)")
})

const origin = { kind: "background-task", taskId: "poll" }
const woken = (b: MessageBlock, uid: string): MessageBlock =>
  ({ ...b, metadata: { messageUid: uid, turnOrigin: origin } })

test("a woken turn's origin joins the frieze once, inline before its first activity", () => {
  const rows = projectActivityTimeline([
    block("assistant", [part("tool_use", "earlier")]),
    woken(block("assistant", [
      part("tool_use", "bash"), part("text", "first update"),
      part("tool_use", "read"), part("text", "second update"),
    ]), "wake"),
  ])
  assert.deepEqual(rows.map(row => row.kind), ["activity", "message", "activity", "message"])
  assert.deepEqual(rows[0].turnOrigins, [{ before: 1, origin, turnKey: "wake" }])
  assert.equal(rows[2].turnOrigins, undefined)
  for (const row of rows.filter(row => row.kind === "message"))
    assert.equal(row.block.metadata?.turnOrigin, undefined)
  // The dot's row and the turn's first text are one message: no gap between them.
  assert.equal(rows[0].compactAfter, true)
})

test("a woken turn that opens with text keeps its origin on the preceding activity row", () => {
  const rows = projectActivityTimeline([
    block("assistant", [part("tool_use", "previous turn")]),
    woken(block("assistant", [part("text", "woke up")]), "wake"),
  ])
  assert.equal(shape([rows[0].block]), "A(previous turn)")
  assert.deepEqual(rows[0].turnOrigins, [{ before: 1, origin, turnKey: "wake" }])
  assert.equal(rows.length, 2)
})

test("an origin with no preceding activity forms its own row exactly once", () => {
  const rows = projectActivityTimeline([
    block("user", [part("text", "question")]),
    woken(block("assistant", [part("text", "woke up")]), "wake"),
  ])
  assert.deepEqual(rows.map(row => row.kind), ["message", "activity", "message"])
  assert.deepEqual(rows[1].block.parts, [])
  assert.deepEqual(rows[1].turnOrigins, [{ before: 0, origin, turnKey: "wake" }])
})

test("continuation segments of one woken turn do not repeat its origin", () => {
  const event = part("tool_use", "weather")
  event.toolName = "event:weather"
  const first = woken(block("assistant", [part("text", "before event")]), "wake")
  const continuation = { ...woken(block("assistant", [part("text", "after event")]), "wake"), id: "wake:segment:1" }
  const rows = projectActivityTimeline([first, block("assistant", [event]), continuation])
  assert.equal(rows.flatMap(row => row.turnOrigins ?? []).length, 1)
})

test("an origin learned late keeps the activity row identity", () => {
  const plain = block("assistant", [part("tool_use", "bash"), part("text", "done")])
  const before = projectActivityTimeline([plain])
  const after = projectActivityTimeline([woken(plain, "wake")])
  assert.equal(after[0].key, before[0].key)
  assert.deepEqual(after[0].turnOrigins, [{ before: 0, origin, turnKey: "wake" }])
})

const eventPart = (key: string, uid: string): MessagePart => ({ type: "tool_use", toolName: `event:${key}`, content: uid, messageUid: uid })
const isNote = (p: MessagePart) => p.toolName === "event:agent-note"

test("without a host predicate every event stays in the frieze", () => {
  const rows = projectActivityTimeline([block("assistant", [eventPart("weather", "w"), eventPart("agent-note", "n"), eventPart("hue", "h")])])
  assert.deepEqual(rows.map(row => row.kind), ["activity"])
  assert.equal(rows[0].block.parts.length, 3)
})

test("a lifted event becomes its own row, in place, splitting the frieze around it", () => {
  const merged = block("assistant", [eventPart("weather", "w"), eventPart("agent-note", "n"), eventPart("hue", "h")])
  const rows = projectActivityTimeline([merged], 0, isNote)
  assert.deepEqual(rows.map(row => row.kind), ["activity", "event-row", "activity"])
  assert.equal(rows[1].key, "event-row:n")
  assert.equal(rows[1].block.id, "event-row:n")
  assert.equal(rows[1].block.parts[0].messageUid, "n")
  // Rows are sorted on these: a merged group's later rows must not overtake each other.
  assert.deepEqual(rows.map(row => row.block.timestamp), [merged.timestamp, merged.timestamp, merged.timestamp])
  assert.deepEqual(rows.map(row => row.sourceIndices), [[0], [0], [0]])
  assert.equal(rows[1].ownsSender, false)
  assert.equal(rows[1].ownsActions, false)
})

test("only tool parts that are events can be lifted", () => {
  const rows = projectActivityTimeline([block("assistant", [part("tool_use", "Bash")])], 0, () => true)
  assert.deepEqual(rows.map(row => row.kind), ["activity"])
})

test("part navigation walks the frieze rows and skips a lifted note", () => {
  const rows = projectActivityTimeline([block("assistant", [eventPart("weather", "w"), eventPart("agent-note", "n"), eventPart("hue", "h")])], 0, isNote)
  const squares = rows
    .filter(row => row.kind === "activity")
    .map(row => ({ id: row.block.id, parts: row.block.parts }))
  const sequence = squareSequence(squares)
  assert.equal(sequence.length, 2)
  assert.deepEqual(stepSquare(squares, sequence[0], 1), sequence[1])
  assert.equal(stepSquare(squares, sequence[1], 1), undefined)
})

test("reuseTimelineRows keeps the identity of rows whose content did not change", () => {
  const first = block("assistant", [part("text", "The first answer.")])
  const second = block("assistant", [part("text", "The second.")])
  const read: MessagePart = { type: "tool_use", toolName: "Read", toolUseId: "t1", content: "" }
  const result: MessagePart = { type: "tool_result", toolUseId: "t1", content: "ok" }
  const turn: MessageBlock = { id: "turn", role: "assistant", timestamp: "2026-01-01T00:00:00Z", parts: [read, result, { type: "text", content: "Done." }] }
  const before = projectActivityTimeline([first, turn, second])
  // The projection builds every row, block and result map anew; only the last text changes.
  const grown = { ...second, parts: [{ type: "text" as const, content: "The second, longer." }] }
  const projected = projectActivityTimeline([first, turn, grown])
  assert.notEqual(projected[0].block, before[0].block, "premise: the projection alone does not keep identity")
  const after = reuseTimelineRows(before, projected)
  assert.deepEqual(after.map(row => row.key), projected.map(row => row.key))
  for (let i = 0; i < before.length - 1; i++) assert.equal(after[i], before[i], `${before[i].key} is the previous row`)
  const changed = after[after.length - 1]
  assert.equal(changed.block.parts[0].content, "The second, longer.")
  assert.notEqual(changed, before[before.length - 1])
})

test("reuseTimelineRows keeps what a changed row did not change", () => {
  const read: MessagePart = { type: "tool_use", toolName: "Read", toolUseId: "t1", content: "" }
  const result: MessagePart = { type: "tool_result", toolUseId: "t1", content: "ok" }
  const blocks: MessageBlock[] = [{ id: "turn", role: "assistant", timestamp: "2026-01-01T00:00:00Z", parts: [read, result, { type: "text", content: "Done" }] }]
  const before = projectActivityTimeline(blocks)
  const grown = [{ ...blocks[0], parts: [read, result, { type: "text" as const, content: "Done." }] }]
  const after = reuseTimelineRows(before, projectActivityTimeline(grown))
  const activity = after.findIndex(row => row.kind === "activity")
  assert.equal(after[activity], before[activity], "the frieze did not change")
  const content = after.findIndex(row => row.kind === "message")
  assert.notEqual(after[content].block, before[content].block)
})

test("reuseTimelineRows follows a changed frieze and a moved flag", () => {
  const read: MessagePart = { type: "tool_use", toolName: "Read", toolUseId: "t1", content: "" }
  const grep: MessagePart = { type: "tool_use", toolName: "Grep", toolUseId: "t2", content: "" }
  const turnOf = (parts: MessagePart[]): MessageBlock => ({ id: "turn", role: "assistant", timestamp: "2026-01-01T00:00:00Z", parts })
  const before = projectActivityTimeline([turnOf([read])])
  const after = reuseTimelineRows(before, projectActivityTimeline([turnOf([read, grep])]))
  assert.equal(after[0].key, before[0].key)
  assert.deepEqual(after[0].block.parts, [read, grep])
  const answered = reuseTimelineRows(after, projectActivityTimeline([turnOf([read, grep, { type: "text", content: "Hi" }])]))
  const actions = answered.find(row => row.kind === "message")
  assert.equal(actions?.ownsActions, true)
})

test("reuseTimelineRows starts from nothing", () => {
  const rows = projectActivityTimeline([block("user", [part("text", "hi")])])
  assert.equal(reuseTimelineRows([], rows), rows)
})
