import assert from "node:assert/strict"
import test from "node:test"
import type { ChatEvent, MessageBlock, MessagePart, PendingQuestion, QuestionState } from "../types"
import { processStreamEvent } from "./process-stream-event.ts"
import { questionCardRowKey, questionImageOptions, resolveQuestionCardContent } from "./question-card.ts"
import { parseStructuredQuestions } from "./process-stream-event.ts"
import { projectActivityTimeline } from "./activity-timeline.ts"

const toolInput = JSON.stringify({
  questions: [{
    question: "Which one?",
    header: "Choice",
    multiSelect: false,
    options: [{ label: "A" }, { label: "B" }],
  }],
})

const partialAsk: MessagePart = {
  type: "tool_use",
  content: "",
  toolName: "AskUserQuestion",
  toolInput,
  isPartial: true,
}

test("a live question renders from control state while its tool-use part is partial", () => {
  const pending: PendingQuestion = {
    question: "Which one?",
    questions: [{
      question: "Which one?",
      header: "Choice",
      multiSelect: false,
      options: [{ label: "A" }, { label: "B" }],
    }],
    requestId: "req-1",
  }

  const card = resolveQuestionCardContent(pending, partialAsk)

  assert.equal(card?.question, "Which one?")
  assert.deepEqual(card?.questions?.[0].options.map(option => option.label), ["A", "B"])
})

test("a transcript part renders without control state, partial or settled", () => {
  assert.equal(resolveQuestionCardContent(null, partialAsk)?.question, "Which one?")
  assert.equal(resolveQuestionCardContent(null, { ...partialAsk, isPartial: false })?.question, "Which one?")
})

test("the card stays up through the whole question lifecycle", () => {
  // question_resolved clears the control state before the tool result settles
  // the part, so the card must not blink out in between.
  const base = { content: null, toolName: null, toolInput: null, toolResult: null, messageId: null, messageUid: null }
  const sequence: ChatEvent[] = [
    { ...base, type: "tool_use", toolName: "AskUserQuestion", toolInput, messageId: "toolu_1" },
    { ...base, type: "question", toolName: "AskUserQuestion", toolInput, messageId: "toolu_1", requestId: "r1" },
    { ...base, type: "question_resolved", content: "answered", requestId: "r1" },
    { ...base, type: "tool_result", content: "A", toolResult: "A", messageId: "toolu_1" },
  ]
  let messages: MessageBlock[] = [{ id: "u1", role: "user", parts: [{ type: "text", content: "hi" }], timestamp: "2026-10-21T10:00:00.000Z" }]
  let question: QuestionState | undefined
  let streaming = true
  for (const event of sequence) {
    const result = processStreamEvent(messages, streaming, event, false, question)
    ;({ messages, question, isStreaming: streaming } = result)
    const ask = messages.at(-1)?.parts.find(p => p.type === "tool_use" && p.toolName === "AskUserQuestion")
    const card = resolveQuestionCardContent(result.pendingQuestion, ask)
    assert.equal(card?.questions?.[0].options.length, 2, `card missing after ${event.type}`)
  }
})

test("three visual rows for one Codex assistant block have one live question owner", () => {
  const blocks: MessageBlock[] = [{
    id: "resumed", role: "assistant", timestamp: "2026-11-28T16:33:50Z",
    parts: [
      { type: "thinking", content: "Check the runtime." },
      { type: "text", content: "I will reopen the question." },
      { type: "tool_use", toolName: "Bash", content: "" },
    ],
  }]
  const rows = projectActivityTimeline(blocks)
  assert.deepEqual(rows.map(row => row.sourceIndices), [[0], [0], [0]])
  const owner = questionCardRowKey(rows, 0)
  assert.equal(owner, rows[2].key)
  assert.equal(rows.filter(row => row.key === owner).length, 1)
  assert.equal(questionCardRowKey(rows, -1), undefined)
  assert.equal(questionCardRowKey([], 0), undefined)
})

test("an anchored Claude question stays with its tool when commentary follows it", () => {
  const rows = projectActivityTimeline([{
    id: "anchored", role: "assistant", timestamp: "2026-11-28T16:33:50Z",
    parts: [partialAsk, { type: "text", content: "One more detail." }],
  }])
  assert.equal(rows.length, 2)
  assert.equal(questionCardRowKey(rows, 0), rows[0].key)
})

function allowed(src: string): boolean {
  if (src.startsWith("/")) return !src.startsWith("//")
  return src.startsWith("https://") || src.startsWith("http://")
}
const ask = (options: unknown[], multiSelect = false) =>
  parseStructuredQuestions({ questions: [{ question: "Which?", header: "Pick", multiSelect, options }] })![0]!

test("an option keeps the provider's preview, and a blank one is dropped", () => {
  const q = ask([{ label: "A", description: "first", preview: "+---+\n| A |" }, { label: "B", preview: "  " }, "C"])
  assert.equal(q.options[0]!.preview, "+---+\n| A |")
  assert.equal("preview" in q.options[1]!, false)
  assert.deepEqual(q.options[2], { label: "C", description: undefined })
})

test("a question whose every option previews one allowed image is an image choice", () => {
  const q = ask([
    { label: "Plum", preview: "![Plum](/api/assets/plum.png)" },
    { label: "Cobalt", preview: " ![Cobalt look](<https://example.com/c.png> \"title\") " },
  ])
  assert.deepEqual(questionImageOptions(q, allowed), ["/api/assets/plum.png", "https://example.com/c.png"])
})

test("one option without an image, with extra text or with a disallowed source keeps the rows", () => {
  const image = { label: "Plum", preview: "![Plum](/api/assets/plum.png)" }
  assert.equal(questionImageOptions(ask([image, { label: "Text" }]), allowed), null)
  assert.equal(questionImageOptions(ask([image, { label: "Mixed", preview: "![x](/a.png) and words" }]), allowed), null)
  assert.equal(questionImageOptions(ask([image, { label: "Bad", preview: "![x](javascript:alert(1))" }]), allowed), null)
  assert.equal(questionImageOptions(ask([image, { label: "Proto", preview: "![x](//evil.example/x.png)" }]), allowed), null)
  assert.equal(questionImageOptions(ask([]), allowed), null)
})

