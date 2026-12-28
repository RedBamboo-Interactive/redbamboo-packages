import assert from "node:assert/strict"
import test from "node:test"
import type { ChatQueueSnapshot, ChatQueueTransport } from "../types.ts"
import type { QueuedMessage } from "./message-queue.ts"
import { loadQueue, saveQueue } from "./message-queue-storage.ts"
import {
  connectRemoteMessageQueue,
  forgetAdmittedMessages,
  getRemoteMessageQueueStore,
  refreshRemoteMessageQueue,
  resetRemoteMessageQueueStores,
  settleRemoteMessageQueue,
} from "./remote-message-queue-store.ts"

const empty: ChatQueueSnapshot = {
  items: [],
  queue: { depth: 0, state: "empty" },
}

test("a demoted item says it waits, stays saying so across refreshes, and stops once it steers again", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("demoted")
  const item = { id: "remote", sessionId: "demoted", sequence: 1, state: "pending" as const, displayContent: "note", messageUid: "note", createdAt: "2026-11-04T08:00:00Z", updatedAt: "2026-11-04T08:00:00Z", attemptCount: 0 }
  let snapshot: ChatQueueSnapshot = {
    items: [{ ...item, delivery: "after-current", error: { code: "steer_unavailable", message: "Steering was unavailable", retryable: false } }],
    queue: { depth: 1, state: "waiting_for_session", blockedReason: "active_turn" },
  }
  connectRemoteMessageQueue("demoted", { list: async () => snapshot, cancel: async () => snapshot.items[0]!, retry: async () => snapshot.items[0]!, sendNow: async () => {} })
  await refreshRemoteMessageQueue("demoted")
  assert.equal(store.getSnapshot().queue[0]?.steerUnavailable, true)
  assert.equal(store.getSnapshot().queue[0]?.deliveryError, undefined)
  snapshot = { ...snapshot, items: [{ ...item, delivery: "after-current" }] }
  await refreshRemoteMessageQueue("demoted")
  assert.equal(store.getSnapshot().queue[0]?.steerUnavailable, true)
  snapshot = { ...snapshot, items: [{ ...item, delivery: "steer-current" }] }
  await refreshRemoteMessageQueue("demoted")
  assert.equal(store.getSnapshot().queue[0]?.steerUnavailable, undefined)
})

test("a waiting snapshot corrects immediate presentation and keeps its client identity through delivery", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("waiting")
  store.update(() => [{ id: "client", text: "followup", appearance: "message", optimistic: true }])
  let snapshot: ChatQueueSnapshot = {
    items: [{ id: "remote", clientId: "client", sessionId: "waiting", sequence: 1, state: "pending", delivery: "after-current", displayContent: "followup", messageUid: "uid", createdAt: "2026-10-02T14:00:00Z", updatedAt: "2026-10-02T14:00:00Z", attemptCount: 0 }],
    queue: { depth: 1, state: "waiting_for_session", blockedReason: "maintenance" },
  }
  connectRemoteMessageQueue("waiting", { list: async () => snapshot, cancel: async () => snapshot.items[0]!, retry: async () => snapshot.items[0]!, sendNow: async () => {} })
  await refreshRemoteMessageQueue("waiting")
  assert.equal(store.getSnapshot().queue[0]?.appearance, "queue")
  assert.equal(store.getSnapshot().queue[0]?.blockedReason, "maintenance")
  assert.equal(store.getSnapshot().queue[0]?.id, "client")
  snapshot = { items: [{ ...snapshot.items[0]!, state: "delivering" }], queue: { depth: 1, state: "delivering" } }
  await refreshRemoteMessageQueue("waiting")
  assert.equal(store.getSnapshot().queue[0]?.appearance, "queue")
  snapshot = { items: [{ ...snapshot.items[0]!, state: "delivered", deliveredMessageUid: "uid" }], queue: { depth: 0, state: "empty" } }
  await refreshRemoteMessageQueue("waiting")
  assert.equal(store.getSnapshot().queue[0]?.appearance, "message")
  assert.equal(store.getSnapshot().queue[0]?.blockedReason, undefined)
  settleRemoteMessageQueue("waiting", ["uid"])
  assert.equal(store.getSnapshot().queue.length, 0)
})

test("an invalidation during an in-flight refresh forces a second authoritative read", async () => {
  resetRemoteMessageQueueStores()
  let releaseFirst!: (snapshot: ChatQueueSnapshot) => void
  let calls = 0
  const first = new Promise<ChatQueueSnapshot>(resolve => { releaseFirst = resolve })
  const second: ChatQueueSnapshot = {
    items: [{
      id: "q_server",
      sessionId: "session-a",
      sequence: 1,
      state: "pending",
      delivery: "after-current",
      displayContent: "arrived while refreshing",
      messageUid: "m1",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      attemptCount: 0,
    }],
    queue: { depth: 1, state: "waiting_for_session", blockedReason: "active_turn" },
  }
  const transport: ChatQueueTransport = {
    list: () => ++calls === 1 ? first : Promise.resolve(second),
    cancel: async () => second.items[0]!,
    retry: async () => second.items[0]!,
    sendNow: async () => {},
  }

  connectRemoteMessageQueue("session-a", transport)
  const converged = refreshRemoteMessageQueue("session-a")
  releaseFirst(empty)
  await converged

  assert.equal(calls, 2)
  assert.equal(getRemoteMessageQueueStore("session-a").getSnapshot().queue[0]?.id, "q_server")
})

test("a terminal receipt reconciles an optimistic outbox entry by client id", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("session-a")
  store.update(() => [{ id: "client-1", text: "hello", optimistic: true }])
  const transport: ChatQueueTransport = {
    list: async () => ({
      items: [{
        id: "q_server",
        clientId: "client-1",
        sessionId: "session-a",
        sequence: 1,
        state: "delivered",
        delivery: "after-current",
        displayContent: "hello",
        messageUid: "m1",
        createdAt: "2026-08-14T20:00:00Z",
        updatedAt: "2026-08-14T20:00:01Z",
        attemptCount: 1,
      }],
      queue: { depth: 0, state: "empty" },
    }),
    cancel: async () => { throw new Error("unused") },
    retry: async () => { throw new Error("unused") },
    sendNow: async () => {},
  }

  connectRemoteMessageQueue("session-a", transport)
  await refreshRemoteMessageQueue("session-a")

  assert.deepEqual(store.getSnapshot().queue, [{
    id: "client-1",
    remoteId: "q_server",
    clientId: "client-1",
    sessionId: "session-a",
    text: "hello",
    attachments: undefined,
    deliveryError: undefined,
    remoteState: "delivered",
    appearance: "message",
    delivery: "after-current",
    messageUid: "m1",
    deliveredMessageUid: undefined,
    createdAt: "2026-08-14T20:00:00Z",
    deliveredAt: "2026-08-14T20:00:01Z",
    timelineAt: "2026-08-14T20:00:01Z",
  }])

  settleRemoteMessageQueue("session-a", ["m1"])
  assert.deepEqual(store.getSnapshot().queue, [])
})

test("server acknowledgement preserves the optimistic visual identity and idle appearance", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("session-a")
  store.update(() => [{
    id: "client-1",
    sessionId: "session-a",
    text: "hello",
    optimistic: true,
    appearance: "message",
    timelineAt: "2026-08-14T19:59:59Z",
  }])
  let state: "pending" | "delivering" = "pending"
  const transport: ChatQueueTransport = {
    list: async () => ({
      items: [{
        id: "q_server",
        clientId: "client-1",
        sessionId: "session-a",
        sequence: 1,
        state,
        delivery: "after-current",
        displayContent: "hello",
        messageUid: "m1",
        createdAt: "2026-08-14T20:00:00Z",
        updatedAt: "2026-08-14T20:00:00Z",
        attemptCount: state === "pending" ? 0 : 1,
      }],
      queue: { depth: 1, state: state === "pending" ? "ready" : "delivering" },
    }),
    cancel: async () => { throw new Error("unused") },
    retry: async () => { throw new Error("unused") },
    sendNow: async () => {},
  }

  connectRemoteMessageQueue("session-a", transport)
  await refreshRemoteMessageQueue("session-a")
  assert.equal(store.getSnapshot().queue[0]?.id, "client-1")
  assert.equal(store.getSnapshot().queue[0]?.remoteId, "q_server")
  assert.equal(store.getSnapshot().queue[0]?.appearance, "message")
  assert.equal(store.getSnapshot().queue[0]?.timelineAt, "2026-08-14T19:59:59Z")

  state = "delivering"
  await refreshRemoteMessageQueue("session-a")
  assert.equal(store.getSnapshot().queue[0]?.id, "client-1")
  assert.equal(store.getSnapshot().queue[0]?.remoteState, "delivering")
  assert.equal(store.getSnapshot().queue[0]?.appearance, "message")
})

test("an identical authoritative refresh does not publish another visual revision", async () => {
  resetRemoteMessageQueueStores()
  const item = {
    id: "q_server",
    sessionId: "session-a",
    sequence: 1,
    state: "pending" as const,
    delivery: "after-current" as const,
    displayContent: "stable",
    messageUid: "m1",
    createdAt: "2026-08-14T20:00:00Z",
    updatedAt: "2026-08-14T20:00:00Z",
    attemptCount: 0,
  }
  const transport: ChatQueueTransport = {
    list: async () => ({ items: [item], queue: { depth: 1, state: "ready" } }),
    cancel: async () => item,
    retry: async () => item,
    sendNow: async () => {},
  }
  connectRemoteMessageQueue("session-a", transport)
  await refreshRemoteMessageQueue("session-a")
  const revision = getRemoteMessageQueueStore("session-a").getSnapshot().revision

  await refreshRemoteMessageQueue("session-a")

  assert.equal(getRemoteMessageQueueStore("session-a").getSnapshot().revision, revision)
})

test("a delivered receipt carries the canonical time needed for timeline ordering", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("session-a")
  store.update(() => [{
    id: "client-1",
    sessionId: "session-a",
    text: "follow-up",
    appearance: "queue",
    optimistic: true,
    createdAt: "2026-08-14T20:00:00Z",
  }])
  const item = {
    id: "q_server",
    clientId: "client-1",
    sessionId: "session-a",
    sequence: 1,
    state: "delivered" as const,
    delivery: "after-current" as const,
    displayContent: "follow-up",
    messageUid: "m1",
    deliveredMessageUid: "m1",
    createdAt: "2026-08-14T20:00:00Z",
    updatedAt: "2026-08-14T20:01:00Z",
    completedAt: "2026-08-14T20:00:59Z",
    attemptCount: 1,
  }
  const transport: ChatQueueTransport = {
    list: async () => ({ items: [item], queue: { depth: 0, state: "empty" } }),
    cancel: async () => item,
    retry: async () => item,
    sendNow: async () => {},
  }

  connectRemoteMessageQueue("session-a", transport)
  await refreshRemoteMessageQueue("session-a")

  assert.equal(store.getSnapshot().queue[0]?.appearance, "message")
  assert.equal(store.getSnapshot().queue[0]?.deliveredAt, item.completedAt)
  assert.equal(store.getSnapshot().queue[0]?.timelineAt, item.completedAt)
})

test("an invalidated pending read cannot overwrite newer delivered state", async () => {
  resetRemoteMessageQueueStores()
  const store = getRemoteMessageQueueStore("session-a")
  store.update(() => [{ id: "client", text: "two", messageUid: "second", optimistic: true }])
  let release!: (snapshot: ChatQueueSnapshot) => void
  let invalidate!: () => void
  let reads = 0
  const disconnect = connectRemoteMessageQueue("session-a", {
    list: () => ++reads === 1 ? new Promise(resolve => { release = resolve }) : new Promise(() => {}),
    cancel: async () => { throw new Error("unused") }, retry: async () => { throw new Error("unused") },
    sendNow: async () => {}, subscribe: callback => { invalidate = callback; return () => {} },
  })
  store.update(previous => previous.map(message => ({ ...message, remoteState: "delivered", deliveredMessageUid: "first" })))
  invalidate()
  release({ items: [{ id: "server", clientId: "client", sessionId: "session-a", sequence: 2,
    state: "pending", delivery: "after-current", displayContent: "two", messageUid: "second",
    createdAt: "2026-09-12T22:00:00Z", updatedAt: "2026-09-12T22:00:00Z", attemptCount: 0 }],
    queue: { depth: 1, state: "pending" } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(reads, 2)
  assert.equal(store.getSnapshot().queue[0].remoteState, "delivered")
  assert.equal(store.getSnapshot().queue[0].deliveredMessageUid, "first")
  disconnect()
  resetRemoteMessageQueueStores()
})

test("an applied settings receipt leaves no outgoing message bridge", async () => {
  resetRemoteMessageQueueStores()
  const sessionId = "settings"
  const store = getRemoteMessageQueueStore(sessionId)
  const item = {
    id: "control", kind: "inference-settings" as const, sessionId, sequence: 1, state: "pending" as const,
    delivery: "after-current" as const, displayContent: "Change Thinking to high", messageUid: "control-uid",
    createdAt: "2026-11-26T10:00:00Z", updatedAt: "2026-11-26T10:00:00Z", attemptCount: 0,
  }
  let snapshot: ChatQueueSnapshot = { items: [item], queue: { depth: 1, state: "waiting_for_session" } }
  connectRemoteMessageQueue(sessionId, {
    list: async () => snapshot, cancel: async () => item, retry: async () => item, sendNow: async () => {},
  })
  await refreshRemoteMessageQueue(sessionId)
  assert.equal(store.getSnapshot().queue[0]?.kind, "inference-settings")
  snapshot = { ...empty, items: [{ ...item, state: "delivered" }] }
  await refreshRemoteMessageQueue(sessionId)
  assert.deepEqual(store.getSnapshot().queue, [])
})

// 582f3a8e: the answer to a delivered message was lost and its copy stayed on the phone for a day.
test("a message the server lists in any state leaves the outbox, and one it does not list stays", () => {
  const values = new Map<string, string>()
  const storage = {
    get length() { return values.size }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) },
  }
  const states = ["pending", "delivering", "failed", "delivered", "cancelled"] as const
  const stored: QueuedMessage[] = [...states, "unknown"].map(id => ({ id: `q-${id}`, messageUid: id, text: id }))
  saveQueue(storage, "discussion", stored, 1)

  forgetAdmittedMessages(storage, "discussion", states.map((state, sequence) => ({
    id: `server-${state}`, clientId: `q-${state}`, sessionId: "session", sequence, state, delivery: "after-current" as const,
    displayContent: state, messageUid: state, createdAt: "2026-12-27T21:17:18Z", updatedAt: "2026-12-27T21:17:18Z", attemptCount: 1,
  })))

  assert.deepEqual(loadQueue(storage, "discussion").map(message => message.id), ["q-unknown"])
})
