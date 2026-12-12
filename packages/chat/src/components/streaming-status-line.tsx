import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { MessageBlock } from "../types"
import { getChatStatusPresentation, isContextCompactionActive } from "../lib/chat-status"
import { formatProviderRetry, PROVIDER_RETRY_COLOR, PROVIDER_RETRY_ICON, type ProviderRetryStatus } from "../lib/provider-retry"
import { getSpinnerColor } from "./chat-message"
import { MorphSpinner } from "./morph-spinner"
import { ActivityNote, ActivityText, useActivityShapes } from "./activity-status-row"

/**
 * Spinner and one status text. In the chat panel's status slot it also shows
 * the activity row's shapes between the two.
 */
export function ChatStatusLine({ color, paused = false, spinner = true, icon, label, title, onOpen, trailing }: {
  color: string
  /** Still spinner, for work that is only waiting. */
  paused?: boolean
  /** False when the first shape already says what the spinner would: that shape leads instead. */
  spinner?: boolean
  icon?: string
  label: string
  title?: string
  /** Makes the text open the work it names. */
  onOpen?: () => void
  /** One control at the end of the row, right-aligned and never shrunk; the words keep truncating. */
  trailing?: ReactNode
}) {
  const shapes = useActivityShapes()
  return (
    <div data-slot="streaming-status-line" className="flex items-center gap-2.5 text-text-muted text-sm py-1 min-w-0" title={title}>
      {spinner && <MorphSpinner color={color} paused={paused} />}
      {shapes}
      {icon && <i className={`${icon} text-[10px] opacity-60`} />}
      <ActivityText label={label} onOpen={onOpen} />
      <ActivityNote />
      {trailing != null && <div data-slot="activity-status-action" className="ml-auto shrink-0 flex items-center">{trailing}</div>}
    </div>
  )
}

/** The current time, ticking once a second while <paramref name="active"/> holds, so a countdown moves. */
export function useSecondClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

/**
 * The provider is waiting to retry a failed request: "OpenAI busy (429), retry 2/5 in 5:46".
 * The words carry the state; the amber still spinner and hourglass only repeat it.
 */
export function ProviderRetryStatusLine({ retry }: { retry: ProviderRetryStatus }) {
  const now = useSecondClock(true)
  const { label, title } = formatProviderRetry(retry, now)
  return (
    <div data-slot="provider-retry-status" data-reason={retry.reason} className="contents">
      <ChatStatusLine color={PROVIDER_RETRY_COLOR} paused icon={PROVIDER_RETRY_ICON} label={label} title={title} />
    </div>
  )
}

export function StreamingStatusLine({ isStreaming, isReconnecting = false, messages, providerRetry = null }: {
  isStreaming: boolean
  isReconnecting?: boolean
  messages: MessageBlock[]
  providerRetry?: ProviderRetryStatus | null
}) {
  const spinnerColor = useMemo(() => getSpinnerColor(messages), [messages])
  const isCompacting = useMemo(() => isContextCompactionActive(messages), [messages])
  const status = getChatStatusPresentation({ isStreaming, isReconnecting, streamingColor: spinnerColor, isCompacting })

  if (!status) return null
  if (providerRetry && !isReconnecting) return <ProviderRetryStatusLine retry={providerRetry} />

  return <ChatStatusLine color={status.color} icon={status.icon} label={status.label} title={status.title} />
}
