import assert from "node:assert/strict"
import test from "node:test"
import type { ChatEvent, MessageBlock } from "../types"
import { projectActivityTimeline } from "./activity-timeline.ts"
import { processStreamEvent } from "./process-stream-event.ts"
import { rebuildBlocks, type PersistedMessage } from "./rebuild-blocks.ts"
import { TranscriptAccumulator } from "./transcript-accumulator.ts"

const questions = [
  { id: "shape", question: "Which shape should I use?", isSecret: false },
  { id: "code", question: "What is the secret code?", isSecret: true },
]
const receipt = JSON.stringify({
  type: "codex-question-answer",
  version: 1,
  questions,
  answers: { shape: ["Square"], code: ["must never display"] },
})
const stamp = { provider: "codex", messageUid: "turn", epoch: "epoch" }
const opening: ChatEvent = { ...stamp, type: "question", requestId: "ask", messageId: "ask", sequence: 2, content: JSON.stringify(questions) }
const answered: ChatEvent = { ...opening, type: "question_resolved", sequence: 3, content: "answered", toolResult: receipt }
const record = (event: ChatEvent): PersistedMessage => ({
  ...event, id: event.sequence!, role: "assistant", eventType: event.type, timestamp: "2026-11-28T17:45:20Z",
})
const squares = (messages: MessageBlock[]) => projectActivityTimeline(messages).flatMap(row =>
  row.block.parts.filter(part => part.type === "question_activity"),
)

test("a native answer closes the live card and leaves one safe question square", () => {
  const parked = processStreamEvent([], true, opening)
  assert.equal(parked.pendingQuestion?.requestId, "ask")
  assert.deepEqual(squares(parked.messages), [])
  const settled = processStreamEvent(parked.messages, true, answered, false, parked.question)
  assert.equal(settled.pendingQuestion, null)
  const details = [
    { question: questions[0].question, secret: false, answers: ["Square"] },
    { question: questions[1].question, secret: true },
  ]
  assert.deepEqual(squares(settled.messages).map(part => part.questionAnswers), [details])
  assert.deepEqual(squares(processStreamEvent(settled.messages, true, answered).messages), squares(settled.messages))
  assert.deepEqual(squares(rebuildBlocks([record(answered)])), squares(settled.messages))
})

test("snapshot and live overlap keep one square and one final reply in order", () => {
  const accumulator = new TranscriptAccumulator()
  accumulator.startSnapshot("before")
  accumulator.receiveLive(opening)
  accumulator.receiveLive(answered)
  const final: ChatEvent = { ...stamp, type: "text", phase: "final_answer", sequence: 4, content: "Done." }
  accumulator.receiveLive(final)
  const records = [record(opening), record(answered), record(final)]
  const history = rebuildBlocks(records)
  const current = accumulator.commitSnapshot("before", history, { epoch: "epoch", throughSequence: 4 }).messages
  assert.deepEqual(current.flatMap(block => block.parts.map(part => part.type)), ["question_activity", "text"])
  assert.equal(current[0].parts[1].content, "Done.")
  assert.equal(squares(accumulator.receiveLive(answered).messages).length, 1)
})

test("legacy successful resolution keeps the exact question with answer unavailable", () => {
  const old = record({ ...answered, toolResult: null })
  const read = rebuildBlocks([record(opening), old, { ...old, sequence: 4 }])
  assert.deepEqual(squares(read).map(part => part.questionAnswers), [[
    { question: questions[0].question, secret: false },
    { question: questions[1].question, secret: true },
  ]])
  assert.deepEqual(squares(rebuildBlocks([record(opening), { ...old, messageUid: "new-turn" }])), [])
})

test("two answered requests in the same turn keep independent squares and answers", () => {
  const repeated = { ...answered, requestId: "ask-again", messageId: "ask-again", sequence: 4 }
  const read = rebuildBlocks([record(answered), record(repeated)])
  assert.deepEqual(squares(read).map(part => part.messageId), ["ask", "ask-again"])
})

test("unanswered, interrupted and Claude records never gain a native square", () => {
  for (const event of [
    opening,
    { ...answered, content: "cancelled" },
    { ...answered, content: "declined" },
    { ...answered, content: "session_ended" },
    { ...answered, provider: "claude-code" },
  ]) {
    assert.deepEqual(squares(processStreamEvent([], true, event).messages), [])
    assert.deepEqual(squares(rebuildBlocks([record(opening), record(event)])), [])
  }
  assert.deepEqual(squares(processStreamEvent([], true, { ...answered, kind: "permission" }).messages), [])
})
