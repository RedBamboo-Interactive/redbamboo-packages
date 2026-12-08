import assert from "node:assert/strict"
import test from "node:test"
import type { ChatEvent, ToolActivity, ToolFieldRef } from "../types.ts"
import { findPairedResult } from "./background-work.ts"
import { fetchToolField, TOOL_FIELD_PREVIEW_BYTES, ToolFieldHttpError } from "./http-transcript-payload.ts"
import { squareSequence } from "./part-navigation.ts"
import { processStreamEvent } from "./process-stream-event.ts"
import { rebuildBlocks } from "./rebuild-blocks.ts"
import { TranscriptAccumulator } from "./transcript-accumulator.ts"

const input: ToolFieldRef = { recordId: 42, field: "arguments", state: "available" }
const result: ToolFieldRef = { recordId: 43, field: "result", state: "available", length: 5 }
const resultInput: ToolFieldRef = { ...input, recordId: 43 }
const activity: ToolActivity = { category: "mutating", target: { path: "sample.txt", line: 2 } }

test("compact fields survive durable/live overlap, pairing, and nested projection", () => {
  const events: ChatEvent[] = [
    { type: "tool_use", toolName: "Agent", toolUseId: "agent" },
    { type: "tool_use", toolName: "Write", toolUseId: "write", parentToolUseId: "agent", toolInputRef: input, toolActivity: activity },
    { type: "tool_result", toolName: "Write", toolUseId: "write", parentToolUseId: "agent", toolResultRef: result,
      toolInputRef: resultInput, toolActivity: { outcome: "failed" } },
    { type: "tool_result", toolName: "Inspect", toolUseId: "unpaired", toolResultRef: { ...result, recordId: 44 } },
    { type: "text", content: "Once" },
  ].map((event, index) => ({
    ...event, messageUid: "turn", epoch: "epoch", sequence: index + 1,
  } as ChatEvent))
  const records = events.map((event, index) => ({
    ...event, id: 41 + index, role: "assistant", eventType: event.type,
    timestamp: "2026-12-08T08:00:00Z",
  }))

  const check = (blocks: ReturnType<typeof rebuildBlocks>) => {
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].id, "turn")
    const parts = blocks[0].parts
    assert.deepEqual(parts.map(part => part.type), ["tool_use", "tool_result", "text"])
    assert.deepEqual(squareSequence([{ id: "turn", parts }]).map(square => square.index), [0, 1])
    const children = parts[0].children!
    const call = children[0]
    assert.equal(call.toolUseId, "write")
    assert.deepEqual(call.toolActivity, activity)
    assert.deepEqual(call.toolInputRef, input)
    const paired = findPairedResult(children, call)
    assert.deepEqual(paired?.toolInputRef, resultInput)
    assert.deepEqual(paired?.toolResultRef, result)
    assert.equal(paired?.toolActivity?.outcome, "failed")
    assert.equal(paired?.content, "")
    assert.equal(parts[2].content, "Once")
  }
  check(rebuildBlocks(records))
  check(events.reduce((blocks, event) => processStreamEvent(blocks, true, event).messages, [] as ReturnType<typeof rebuildBlocks>))

  const transcript = new TranscriptAccumulator()
  for (const event of events) transcript.receiveLive(event)
  transcript.startSnapshot("compact")
  check(transcript.commitSnapshot("compact", rebuildBlocks(records), { epoch: "epoch", throughSequence: events.length }).messages)
})

test("strict field reads validate headers before reading, cap the body, and preserve exact bytes", async t => {
  const range = { start: 0, end: TOOL_FIELD_PREVIEW_BYTES }
  const signal = new AbortController().signal
  const read = () => fetchToolField("/field", input, range, signal)
  let next: Response
  const fetch = t.mock.method(globalThis, "fetch", async () => next)
  let cancels = 0
  const headers = { "content-range": "bytes 0-4/5" }
  const stalledBody = () => new ReadableStream<Uint8Array>({ cancel: () => { cancels++ } })
  for (const [status, invalidHeaders] of [
    [200, headers],
    [206, { "content-range": "bytes 1-4/5" }],
    [206, { "content-range": "bytes 0-3/5" }],
    [206, { "content-range": "bytes 0-32768/65536" }],
    [206, { "content-range": "bytes 0-4/*" }],
    [206, { ...headers, "content-length": "1000000" }],
    [410, {}],
  ] as const) {
    next = new Response(stalledBody(), { status, headers: invalidHeaders })
    const previous = cancels
    await assert.rejects(read, (error: unknown) => error instanceof ToolFieldHttpError && error.status === status)
    assert.equal(cancels, previous + 1)
  }

  next = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(5))
      controller.enqueue(new Uint8Array(1))
    },
    cancel: () => { cancels++ },
  }), { status: 206, headers })
  await assert.rejects(read, ToolFieldHttpError)
  assert.equal(cancels, 8)
  next = new Response(new Uint8Array(4), { status: 206, headers })
  await assert.rejects(read, ToolFieldHttpError)

  const bytes = new TextEncoder().encode("a🌿")
  next = new Response(bytes, { status: 206, headers })
  assert.deepEqual(await read(), { bytes, start: 0, end: 5, total: 5 })
  const [, init] = fetch.mock.calls.at(-1)!.arguments as Parameters<typeof globalThis.fetch>
  assert.equal(new Headers(init?.headers).get("range"), "bytes=0-32767")
  assert.equal(init?.signal, signal)
  assert.equal(init?.cache, "no-store")
  const count = fetch.mock.callCount()
  await assert.rejects(() => fetchToolField("/field", input, { start: 0, end: range.end + 1 }, signal), RangeError)
  assert.equal(fetch.mock.callCount(), count)
})

test("aborting a strict field read cancels its partially read stream", async t => {
  const controller = new AbortController()
  let cancelled = false
  const body = new ReadableStream({
    start(stream) { stream.enqueue(new Uint8Array([97])) },
    cancel() { cancelled = true },
  })
  t.mock.method(globalThis, "fetch", async () => new Response(body, {
    status: 206, headers: { "content-range": "bytes 0-4/5" },
  }))
  const pending = fetchToolField("/field", input, { start: 0, end: 5 }, controller.signal)
  await Promise.resolve()
  controller.abort()
  await assert.rejects(pending, { name: "AbortError" })
  assert.equal(cancelled, true)
})
