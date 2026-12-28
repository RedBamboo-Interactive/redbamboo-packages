import type { ChatQueueTransport, ChatQueuedItem, ChatQueueSummary } from "../types.ts"
import { remoteMessageAppearance, type QueuedMessage } from "./message-queue.ts"
import { browserQueueStorage, loadQueue, saveQueue, type StorageLike } from "./message-queue-storage.ts"
import { createMessageQueueStore, type MessageQueueStore } from "./message-queue-store.ts"

interface RemoteQueueEntry {
  store: MessageQueueStore
  transport?: ChatQueueTransport
  subscriptions: Set<() => void>
  refresh?: Promise<void>
  invalidated?: boolean
}

const remoteQueues = new Map<string, RemoteQueueEntry>()

function sameMessage(left: QueuedMessage, right: QueuedMessage): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function queuedMessage(item: ChatQueuedItem, previous: QueuedMessage | undefined, summary: ChatQueueSummary): QueuedMessage {
  if (previous?.remoteState === "delivered" && item.state !== "delivered") return previous
  const deliveredAt = item.completedAt ?? (item.state === "delivered" ? item.updatedAt : undefined)
  return {
    ...(previous?.images ? { images: previous.images } : {}),
    id: previous?.id ?? item.clientId ?? item.id,
    ...(item.kind === "inference-settings" || item.kind === "execution-binding" ? { kind: item.kind } : {}),
    remoteId: item.id,
    clientId: item.clientId ?? undefined,
    sessionId: item.sessionId,
    text: item.displayContent,
    attachments: item.attachments ?? previous?.attachments,
    deliveryError: item.error?.code === "steer_unavailable" ? undefined : item.error?.message,
    ...(item.state === "failed" && item.error?.retryable === false ? { deliveryRetryable: false } : {}),
    // Sticky across refreshes, until the server says it is steering again.
    ...((item.error?.code === "steer_unavailable" || (previous?.steerUnavailable && item.delivery !== "steer-current"))
      ? { steerUnavailable: true } : {}),
    ...(item.state === "pending" && summary.blockedReason ? { blockedReason: summary.blockedReason } : {}),
    remoteState: item.state === "cancelled" ? undefined : item.state,
    appearance: remoteMessageAppearance(item.state === "cancelled" ? undefined : item.state, previous?.appearance, summary),
    delivery: item.delivery,
    messageUid: item.messageUid,
    deliveredMessageUid: item.deliveredMessageUid ?? undefined,
    createdAt: item.createdAt,
    deliveredAt,
    timelineAt: previous?.timelineAt ?? (item.state === "delivered" ? deliveredAt : undefined),
  }
}

function matches(item: ChatQueuedItem, message: QueuedMessage): boolean {
  return item.id === message.remoteId
    || item.id === message.id
    || (!!item.clientId && (item.clientId === message.id || item.clientId === message.clientId))
}

/**
 * A message the server lists needs no local copy, whatever became of the answer to its send. Without this a
 * lost answer leaves a delivered message in the outbox, and the next mount sends it again.
 */
export function forgetAdmittedMessages(storage: StorageLike, sessionId: string, items: readonly ChatQueuedItem[]): void {
  const stored = loadQueue(storage, sessionId)
  const kept = stored.filter(message => !items.some(item => matches(item, message)))
  if (kept.length !== stored.length) saveQueue(storage, sessionId, kept, Date.now())
}

export function getRemoteMessageQueueStore(sessionId: string): MessageQueueStore {
  let entry = remoteQueues.get(sessionId)
  if (!entry) {
    entry = { store: createMessageQueueStore(), subscriptions: new Set() }
    remoteQueues.set(sessionId, entry)
  }
  return entry.store
}

export function connectRemoteMessageQueue(sessionId: string, transport: ChatQueueTransport): () => void {
  const entry = remoteQueues.get(sessionId) ?? { store: createMessageQueueStore(), subscriptions: new Set<() => void>() }
  remoteQueues.set(sessionId, entry)
  entry.transport = transport
  const unsubscribe = transport.subscribe?.(() => {
    void refreshRemoteMessageQueue(sessionId).catch(() => {})
  })
  if (unsubscribe) entry.subscriptions.add(unsubscribe)
  void refreshRemoteMessageQueue(sessionId).catch(() => {})
  return () => {
    unsubscribe?.()
    if (unsubscribe) entry.subscriptions.delete(unsubscribe)
  }
}

export async function refreshRemoteMessageQueue(sessionId: string): Promise<void> {
  const entry = remoteQueues.get(sessionId)
  if (!entry?.transport) return
  if (entry.refresh) {
    entry.invalidated = true
    return entry.refresh
  }
  entry.refresh = (async () => {
    do {
      entry.invalidated = false
      const snapshot = await entry.transport!.list()
      // A newer admission/delivery invalidated this read. Do not briefly install
      // its older state (or resurrect a settled bridge) while the next read runs.
      if (entry.invalidated) continue
      const authoritative = snapshot.items
      const storage = browserQueueStorage()
      if (storage) forgetAdmittedMessages(storage, sessionId, authoritative)
      const previousCancelled = entry.store.getSnapshot().cancelledInputUids
      const cancelled = new Set(authoritative.filter(item => item.state === "cancelled").map(item => item.messageUid))
      const cancelledInputUids = cancelled.size === (previousCancelled?.size ?? 0)
        && [...cancelled].every(uid => previousCancelled?.has(uid)) ? previousCancelled : cancelled
      const server = authoritative
        .map(item => ({ item, previous: entry.store.getSnapshot().queue.find(message => matches(item, message)) }))
        // Delivered receipts remain only when they bridge a bubble already visible in this client.
        // Other clients converge through their transcript without manufacturing old outgoing UI.
        .filter(({ item, previous }) => item.state !== "cancelled"
          && (item.state !== "delivered" || (item.kind !== "inference-settings" && item.kind !== "execution-binding" && previous)))
        .map(({ item, previous }) => queuedMessage(item, previous, snapshot.queue))
      entry.store.update(previous => {
        const next = [
          ...server,
          ...previous.filter(message => message.optimistic && !authoritative.some(item => matches(item, message))),
        ]
        if (next.length === previous.length && next.every((message, index) => sameMessage(message, previous[index]!)))
          return previous
        return next
      }, cancelledInputUids)
    } while (entry.invalidated)
  })().finally(() => { entry.refresh = undefined })
  return entry.refresh
}

/** Remove delivered presentation bridges once their canonical transcript blocks are mounted. */
export function settleRemoteMessageQueue(sessionId: string, deliveredMessageUids: Iterable<string>): void {
  const entry = remoteQueues.get(sessionId)
  if (!entry) return
  const settled = new Set(deliveredMessageUids)
  if (settled.size === 0) return
  entry.store.update(previous => {
    const next = previous.filter(message => message.remoteState !== "delivered"
      || !settled.has(message.deliveredMessageUid ?? message.messageUid ?? ""))
    if (entry.refresh && next.length !== previous.length) entry.invalidated = true
    return next
  })
}

/** Test-only isolation for module-scoped cross-view state. */
export function resetRemoteMessageQueueStores(): void {
  for (const entry of remoteQueues.values())
    for (const unsubscribe of entry.subscriptions) unsubscribe()
  remoteQueues.clear()
}

export function getRemoteMessageQueueTransport(sessionId: string): ChatQueueTransport | undefined {
  return remoteQueues.get(sessionId)?.transport
}
