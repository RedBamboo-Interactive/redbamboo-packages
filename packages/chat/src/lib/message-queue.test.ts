import { test } from "node:test"
import assert from "node:assert/strict"
import { acknowledgeRemoteMessage, canonicalUserMessageUids, enqueue, cancel, coalesce, createRemoteMessageIdentity, isCanonicalQueuedMessage, isVisibleOutgoingMessage, remoteSubmissionOptions, queuedMessageTimelineTimestamp, shouldDrain, drainStep, type QueuedMessage } from "./message-queue.ts"

const msg = (id: string, text: string, images?: QueuedMessage["images"]): QueuedMessage => ({ id, text, images })

test("authoritative waiting admission corrects an optimistic immediate bubble without changing identity", () => {
  for (const blockedReason of ["active_turn", "maintenance", "pending_question", "user_stopped"]) {
    const message: QueuedMessage = { id: "client", text: "followup", appearance: "message", optimistic: true, createdAt: "2026-10-02T14:00:00Z" }
    const corrected = acknowledgeRemoteMessage(message, {
      disposition: "queued", queueItemId: "remote", messageUid: "uid",
      queue: { depth: 1, state: "waiting_for_session", blockedReason },
    })
    assert.equal(corrected.appearance, "queue")
    assert.equal(corrected.id, message.id)
    assert.equal(corrected.createdAt, message.createdAt)
  }
})

test("ready admissions and omitted legacy summaries keep immediate presentation", () => {
  const immediate: QueuedMessage = { id: "client", text: "hello", appearance: "message", optimistic: true }
  for (const queue of [undefined, { depth: 1, state: "ready" as const }, { depth: 1, state: "delivering" as const }])
    assert.equal(acknowledgeRemoteMessage(immediate, { disposition: "queued", queue }).appearance, "message")
})

test("steer demotion is informational rather than a retryable delivery failure", () => {
  const demoted = acknowledgeRemoteMessage({
    id: "client", text: "steer", delivery: "steer-current", appearance: "queue", optimistic: true,
  }, {
    disposition: "queued",
    item: { state: "pending", delivery: "after-current", error: {
      code: "steer_unavailable", message: "Steering unavailable", retryable: false,
    } },
    queue: { depth: 1, state: "waiting_for_session" },
  })
  assert.equal(demoted.steerUnavailable, true)
  assert.equal(demoted.deliveryError, undefined)
})

test("late blocked acknowledgement cannot regress observed delivery or resurrect sent appearance", () => {
  const queued: QueuedMessage = { id: "client", text: "wait", appearance: "queue", remoteState: "delivering", timelineAt: "2026-10-02T14:00:00Z", attachments: [{ id: "file", name: "note", kind: "file", mediaType: "text/plain", size: 1, downloadUrl: "/file" }] }
  const ack = { disposition: "queued" as const, item: { state: "pending" as const }, queue: { depth: 1, state: "waiting_for_session" as const, blockedReason: "active_turn" } }
  const delivering = acknowledgeRemoteMessage(queued, ack)
  assert.equal(delivering.remoteState, "delivering")
  assert.equal(delivering.appearance, "queue")
  assert.equal(delivering.attachments, queued.attachments)
  assert.equal(delivering.timelineAt, queued.timelineAt)
  const delivered = acknowledgeRemoteMessage({ ...queued, remoteState: "delivered", appearance: "message", deliveredMessageUid: "batch" }, ack)
  assert.equal(delivered.remoteState, "delivered")
  assert.equal(delivered.appearance, "message")
  assert.equal(delivered.deliveredMessageUid, "batch")
})

test("remote optimistic messages have their canonical identity before admission", () => {
  assert.deepEqual(
    createRemoteMessageIdentity("625ae27a-caf2-4d6b-ab4c-89c97838a077"),
    {
      id: "q-625ae27acaf24d6bab4c89c97838a077",
      messageUid: "625ae27acaf24d6bab4c89c97838a077",
    },
  )
})

test("outbox recovery preserves voice input and steering", () => {
  const entry: QueuedMessage = { id: "q-voice", text: "Spoken follow-up", messageUid: "voice", inputMethod: "voice", delivery: "steer-current" }
  assert.deepEqual(remoteSubmissionOptions(entry), {
    inputMethod: "voice", delivery: "steer-current", idempotencyKey: "q-voice", messageUid: "voice", displayContent: "Spoken follow-up",
  })
})

test("outbox recovery resubmits the original canonical identity", () => {
  assert.deepEqual(remoteSubmissionOptions({
    id: "q-625ae27acaf24d6bab4c89c97838a077",
    text: "recover me",
    messageUid: "625ae27acaf24d6bab4c89c97838a077",
    delivery: "interrupt-current",
  }), {
    delivery: "interrupt-current",
    idempotencyKey: "q-625ae27acaf24d6bab4c89c97838a077",
    messageUid: "625ae27acaf24d6bab4c89c97838a077",
    displayContent: "recover me",
  })
})

test("a message sent again keeps the time it was first sent", () => {
  const entry: QueuedMessage = { id: "q-old", text: "yesterday", messageUid: "old", createdAt: "2026-12-27T21:17:18.000Z" }
  assert.equal(remoteSubmissionOptions(entry).createdAt, entry.createdAt)
  assert.equal(remoteSubmissionOptions(entry, { delivery: "after-current" }).createdAt, entry.createdAt)
})

test("canonical history suppresses the optimistic bridge before acknowledgement", () => {
  const optimistic: QueuedMessage = {
    id: "q-625ae27acaf24d6bab4c89c97838a077",
    text: "one bubble",
    messageUid: "625ae27acaf24d6bab4c89c97838a077",
    optimistic: true,
  }

  assert.equal(isCanonicalQueuedMessage(
    optimistic,
    new Set(["625ae27acaf24d6bab4c89c97838a077"]),
  ), true)
})

test("a canonical bridge goes away unless the queue still holds it as failed", () => {
  const canonical = new Set(["first"])
  const row: QueuedMessage = { id: "q", text: "one", messageUid: "first" }
  assert.equal(isVisibleOutgoingMessage({ ...row, remoteState: "failed", deliveryError: "x" }, canonical), true)
  assert.equal(isVisibleOutgoingMessage({ ...row, remoteState: "delivered" }, canonical), false)
  assert.equal(isVisibleOutgoingMessage({ ...row, remoteState: "pending" }, canonical), false)
  assert.equal(isVisibleOutgoingMessage({ ...row, optimistic: true }, canonical), false)
  assert.equal(isVisibleOutgoingMessage({ ...row, messageUid: "other", remoteState: "pending" }, canonical), true)
})

test("a batched bridge follows the combined delivered transcript identity", () => {
  const delivered: QueuedMessage = {
    id: "q-second",
    text: "second",
    messageUid: "second",
    deliveredMessageUid: "first",
    remoteState: "delivered",
  }

  assert.equal(isCanonicalQueuedMessage(delivered, new Set(["first"])), true)
})

test("enqueue appends without mutating the input array", () => {
  const before: QueuedMessage[] = [msg("a", "one")]
  const after = enqueue(before, msg("b", "two"))
  assert.equal(before.length, 1, "original queue left untouched")
  assert.deepEqual(after.map(m => m.id), ["a", "b"])
})

test("cancel removes only the matching entry", () => {
  const queue = [msg("a", "one"), msg("b", "two"), msg("c", "three")]
  assert.deepEqual(cancel(queue, "b").map(m => m.id), ["a", "c"])
  assert.deepEqual(cancel(queue, "missing").map(m => m.id), ["a", "b", "c"], "unknown id is a no-op")
})

test("timeline ordering keeps immediate sends at submission and queued sends at delivery", () => {
  const immediate = {
    id: "immediate",
    text: "now",
    createdAt: "2026-08-15T10:00:00Z",
    deliveredAt: "2026-08-15T10:00:02Z",
    timelineAt: "2026-08-15T10:00:00Z",
  }
  const queued = {
    id: "queued",
    text: "later",
    createdAt: "2026-08-15T10:00:01Z",
    deliveredAt: "2026-08-15T10:01:00Z",
    timelineAt: "2026-08-15T10:01:00Z",
  }

  assert.equal(queuedMessageTimelineTimestamp(immediate), Date.parse(immediate.createdAt))
  assert.equal(queuedMessageTimelineTimestamp(queued), Date.parse(queued.deliveredAt))
})

test("coalesce joins multiple queued entries into one turn", () => {
  const queue = [
    msg("a", "first thought", [{ mediaType: "image/png", base64: "AAA" }]),
    msg("b", "second thought"),
    msg("c", "third thought", [{ mediaType: "image/png", base64: "BBB" }]),
  ]
  const result = coalesce(queue)
  assert.equal(result?.text, "first thought\nsecond thought\nthird thought")
  assert.deepEqual(result?.images?.map(i => i.base64), ["AAA", "BBB"], "images merged in order")
})

test("coalesce preserves staged attachment IDs and mixed ordering", () => {
  const file = { id: "att_file", kind: "file" as const, name: "notes.txt", mediaType: "text/plain", size: 4, downloadUrl: "/file" }
  const image = { id: "att_image", kind: "image" as const, name: "image.png", mediaType: "image/png", size: 8, downloadUrl: "/image" }
  const result = coalesce([
    { id: "a", text: "review", attachments: [file] },
    { id: "b", text: "and compare", attachments: [image] },
  ])
  assert.deepEqual(result?.attachments?.map(attachment => attachment.id), ["att_file", "att_image"])
})

test("coalesce on an empty queue is null, not an empty send", () => {
  assert.equal(coalesce([]), null)
})

test("coalesce omits the images field when nothing has attachments", () => {
  const result = coalesce([msg("a", "hello")])
  assert.equal(result?.images, undefined)
})

/** Everything clear: the queue would drain. Each test vetoes one condition. */
const clear = { queueLength: 1, isStreaming: false, disabled: false }

test("shouldDrain requires a non-empty queue, no active stream, and an enabled session", () => {
  assert.equal(shouldDrain(clear), true, "idle with something queued drains")
  assert.equal(shouldDrain({ ...clear, queueLength: 0 }), false, "nothing queued")
  assert.equal(shouldDrain({ ...clear, isStreaming: true }), false, "still streaming — stays queued")
  assert.equal(shouldDrain({ ...clear, disabled: true }), false, "disabled session — stays queued, never dropped")
})

test("shouldDrain refuses to write while a killed process is being resumed", () => {
  // isStreaming is already false here — "killed" is a terminal status — but
  // writing would race the backend's resume. See process-stream-event.ts.
  assert.equal(shouldDrain({ ...clear, resumePending: true }), false, "resumePending blocks the drain")
  assert.equal(shouldDrain({ ...clear, resumePending: false }), true, "once the resume lands, draining resumes")
})

test("shouldDrain holds while the agent is blocked on a question", () => {
  // isStreaming is forced false so the answer box works, but the turn is still
  // open server-side and answers go through onAnswerQuestion, not the queue.
  // Draining here would post a plain message into a turn awaiting an answer.
  assert.equal(shouldDrain({ ...clear, questionPending: true }), false, "question pending blocks the drain")
  assert.equal(shouldDrain({ ...clear, questionPending: false }), true, "answered — the queue moves again")
})

test("shouldDrain treats every blocker as an independent veto", () => {
  assert.equal(shouldDrain({ ...clear, resumePending: true, questionPending: true }), false)
  assert.equal(shouldDrain({ ...clear, isStreaming: true, disabled: true }), false)
})

test("drainStep empties the queue and hands back one coalesced send", () => {
  const queue = [msg("a", "hello"), msg("b", "world")]
  const result = drainStep(queue)
  assert.equal(result?.sent.text, "hello\nworld")
  assert.deepEqual(result?.remaining, [])
})

test("drainStep is a no-op on an already-drained queue — guards against firing twice", () => {
  const queue = [msg("a", "hello")]
  const first = drainStep(queue)
  assert.ok(first)
  const second = drainStep(first!.remaining)
  assert.equal(second, null, "a stale duplicate drain call sends nothing")
})

test("canonical batch membership suppresses all represented inputs before notification", () => {
  const ids = canonicalUserMessageUids([{
    id: "first", role: "user", timestamp: "2026-09-12T22:00:00Z",
    parts: [{ type: "text", content: "one\ntwo" }], inputMessageUids: ["first", "second"],
  }])
  assert.equal(isCanonicalQueuedMessage({ id: "client-second", text: "two", messageUid: "second", optimistic: true }, ids), true)
  assert.equal(isCanonicalQueuedMessage({ id: "other", text: "two", messageUid: "third", optimistic: true }, ids), false)
})
test("a late pending acknowledgement preserves previously observed combined delivery", () => {
  const result = acknowledgeRemoteMessage({
    id: "client-second", text: "two", messageUid: "second", remoteId: "server-second",
    remoteState: "delivered", deliveredMessageUid: "first", appearance: "message",
  }, { disposition: "queued", messageUid: "second", item: { id: "server-second", state: "pending" } })
  assert.equal(result.remoteState, "delivered")
  assert.equal(result.deliveredMessageUid, "first")
  assert.equal(result.appearance, "message")
  assert.equal(result.optimistic, false)
})


test("projected event inputs settle queue bridges without treating assistant replies as receipts", () => {
  const represented = canonicalUserMessageUids([
    { id: "activity-row", role: "assistant", timestamp: "now", parts: [
      { type: "tool_use", toolName: "event:coordination", content: "same", messageUid: "first" },
      { type: "tool_use", toolName: "event:delegate", content: "same", messageUid: "second" },
    ] },
    { id: "reply", role: "assistant", timestamp: "now", parts: [{ type: "text", content: "reply", messageUid: "unrelated" }] },
  ])
  assert.deepEqual([...represented], ["first", "second"])
  assert.equal(isCanonicalQueuedMessage({ id: "q", text: "event", messageUid: "second" }, represented), true)
  assert.equal(isCanonicalQueuedMessage({ id: "q2", text: "reply", messageUid: "unrelated" }, represented), false)
})
