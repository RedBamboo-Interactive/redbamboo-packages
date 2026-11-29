import type { ReactNode } from "react"
import type { QueuedMessage } from "../lib/message-queue"
import { failedHeadBlocksQueuedMessage, queuedMessageCanRetry, queuedMessageSendBlockedReason, queuedMessageStatusLabel } from "../lib/queue-status"
import type { MessagePart } from "../types"

export interface EventQueueStatus {
  label: string
  failed: boolean
  actions: ReactNode
  /** Not in the conversation yet: the marker is drawn hollow until it is. */
  pending?: boolean
}

export type ResolveEventQueueStatus = (part: MessagePart) => EventQueueStatus | undefined

/**
 * What a queued event's send button does, when it isn't today's interrupt. Absent, the button
 * interrupts and says so. `steers` hides it once the input is already on its way into the turn.
 */
export interface EventSendAction {
  title: string
  steers: boolean
}

export function eventQueueStatus(
  item: QueuedMessage | undefined,
  onCancel: (id: string) => void,
  onSendNow: (id: string) => void,
  send?: EventSendAction,
  pending = false,
): EventQueueStatus | undefined {
  if (!item || (!pending && (item.appearance === "message" || item.remoteState === "delivered"))) return undefined
  if (item.remoteState === "delivered") return { label: "Delivering update", failed: false, pending, actions: null }
  const sendBlockedReason = queuedMessageSendBlockedReason(item)
  const deliveryFailed = item.remoteState === "failed" || !!item.deliveryError
  const alreadySteering = !!send?.steers && item.delivery === "steer-current" && !deliveryFailed
  return {
    label: deliveryFailed ? item.deliveryError ?? "Delivery failed" : queuedMessageStatusLabel(item, true),
    failed: deliveryFailed || failedHeadBlocksQueuedMessage(item),
    ...(pending ? { pending } : {}),
    actions: <>
      {queuedMessageCanRetry(item) && !alreadySteering && <button
        disabled={!!sendBlockedReason}
        onClick={() => onSendNow(item.id)}
        className="w-5 h-5 flex items-center justify-center rounded text-text-disabled hover:text-amber-400 hover:bg-overlay-6 transition-colors disabled:opacity-40 disabled:pointer-events-none"
        title={sendBlockedReason ?? (deliveryFailed ? "Retry" : send?.title ?? "Send now (interrupts the current turn)")}
        aria-label={deliveryFailed ? "Retry queued event" : "Send queued event now"}
      >
        <i className={`ph-bold ${deliveryFailed ? "ph-arrow-clockwise" : "ph-paper-plane-tilt"} text-[10px]`} />
      </button>}
      {!item.admissionUncertain && <button
        onClick={() => onCancel(item.id)}
        className="w-5 h-5 flex items-center justify-center rounded text-text-disabled hover:text-red-400 hover:bg-overlay-6 transition-colors"
        title="Cancel"
        aria-label="Cancel queued event"
      >
        <i className="ph-bold ph-x text-[10px]" />
      </button>}
    </>,
  }
}

export function EventQueueStatusBar({ status }: { status?: EventQueueStatus }) {
  if (!status) return null
  return <div data-slot="nova-event-queue-status" className="flex items-center gap-2 px-4 py-2 border-b border-border-subtle shrink-0">
    <span className={`text-xs flex-1 ${status.failed ? "text-red-400" : "text-text-muted"}`}>{status.label}</span>
    {status.actions}
  </div>
}
