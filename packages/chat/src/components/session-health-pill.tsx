import { translateUi, useUiText } from "../localization"
import { useEffect, useId, useMemo, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@redbamboo/ui"
import type { SessionHealthProps } from "../types"
import { deriveSessionHealth } from "../lib/session-health"
import type { SessionHealth, SessionHealthAction, SessionHealthInput, SessionHealthSignal } from "../lib/session-health"
import { formatModelName } from "../lib/model-name"

/** setTimeout's ceiling; later changes are re-scheduled when this fires. */
const MAX_TIMER_MS = 2_147_483_647
/** Fire just after the boundary so the derivation lands on the new side of it. */
const TIMER_SLACK_MS = 25

/** The signals that do not come from session stats: maintenance, an offline node, provider sign-in. */
export type SessionStatusInput = Pick<SessionHealthInput, "maintenance" | "offlineNode" | "providerAuthentication">

/**
 * Derives session health from the latest stats and re-derives it on its own when time alone
 * would change it (the next `nextChangeAt`), never on a fixed fast interval. Pass a memoized
 * `status` so a re-render with the same state does not re-derive.
 */
export function useSessionHealth(
  stats: SessionHealthProps["stats"] | undefined,
  providerUsage?: SessionHealthProps["providerUsage"],
  status?: SessionStatusInput | null,
): SessionHealth {
  const [tick, setTick] = useState(0)
  // Reading the clock here is deliberate: new stats must be judged against the present, not
  // against the time of the last scheduled tick.
  const health = useMemo(
    () => deriveSessionHealth({ ...status, stats, providerUsage }, Date.now()),
    [stats, providerUsage, status, tick],
  )

  useEffect(() => {
    if (health.nextChangeAt == null) return
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, health.nextChangeAt - Date.now()) + TIMER_SLACK_MS)
    const timer = setTimeout(() => setTick(value => value + 1), delay)
    return () => clearTimeout(timer)
  }, [health])

  return health
}

// Mirrors the voice button (absolute right-2 bottom-1.5, w-7 h-7) at the composer's top right.
const BADGE_BASE = "absolute right-2 top-1.5 z-10 w-7 h-7 inline-flex items-center justify-center rounded-md transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const BADGE_TONE = {
  muted: "bg-overlay-10 text-text-muted hover:bg-overlay-15 data-[popup-open]:bg-overlay-15",
  amber: "bg-amber-500-a20 text-amber-400 hover:bg-amber-500-a30 data-[popup-open]:bg-amber-500-a30 data-[popup-open]:ring-1 data-[popup-open]:ring-amber-400/40",
  red: "bg-red-500-a20 text-red-400 hover:bg-red-500-a30 data-[popup-open]:bg-red-500-a30 data-[popup-open]:ring-1 data-[popup-open]:ring-red-400/40",
} as const
const TILE_TONE = {
  muted: "bg-overlay-10 text-text-muted",
  amber: "bg-amber-500-a20 text-amber-400",
  red: "bg-red-500-a20 text-red-400",
} as const
const BAR_TONE = {
  muted: "bg-text-muted",
  amber: "bg-amber-400",
  red: "bg-red-400",
} as const
const ACTIONS: Record<SessionHealthAction, { label: string; icon: string }> = {
  "start-fresh": { get label() { return translateUi("startFreshWithHandoff") }, icon: "ph-arrow-bend-up-right" },
  compact: { get label() { return translateUi("compactNow") }, icon: "ph-arrows-in-line-vertical" },
}

export interface SessionStatusBadgeProps extends Omit<SessionHealthProps, "stats" | "providerUsage"> {
  health: SessionHealth
  /** Shown at the popover's top right, e.g. "Claude · Sonnet 5.5". */
  sessionLabel?: string | null
}

/**
 * The composer's top-right status badge: nothing when all is well, otherwise the top signal's
 * icon in its tone (worst tone first), opening a popover that lists every signal.
 */
export function SessionStatusBadge({ health, sessionLabel, onOpenDetails, onStartFresh, onCompact }: SessionStatusBadgeProps) {
  const { t: uiText } = useUiText()
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const [top, ...rest] = health.signals
  useEffect(() => { if (!top) setOpen(false) }, [top])
  if (!top) return null

  const ariaLabel = uiText("statusBadgeLabel", { title: top.title, more: rest.length })
  const handlers: Record<SessionHealthAction, (() => void) | undefined> = { "start-fresh": onStartFresh, compact: onCompact }
  const run = (callback: () => void) => {
    setOpen(false)
    callback()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-slot="session-status-badge"
        data-tone={top.tone}
        data-signal={top.kind}
        aria-label={ariaLabel}
        title={top.title}
        className={`${BADGE_BASE} ${BADGE_TONE[top.tone]}`}
      >
        <i className={`ph-bold ${top.icon} text-xs`} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        aria-labelledby={titleId}
        data-slot="session-health-popover"
        className="w-80 max-w-[calc(100vw-1rem)] motion-reduce:animate-none"
      >
        <div className="flex items-center justify-between gap-3 px-0.5">
          <span id={titleId} className="text-xs font-medium text-foreground">{uiText("composerStatus")}</span>
          {sessionLabel && <span className="min-w-0 truncate text-[11px] text-text-muted">{sessionLabel}</span>}
        </div>
        <ul className="flex flex-col gap-2.5" aria-label={uiText("activeSignals")}>
          {health.signals.map(signal => (
            <SignalRow
              key={signal.kind}
              signal={signal}
              onAction={signal.action && handlers[signal.action] ? () => run(handlers[signal.action!]!) : undefined}
            />
          ))}
        </ul>
        {onOpenDetails && (
          <div className="border-t border-border-subtle pt-2 flex justify-end">
            <button
              type="button"
              data-slot="session-health-details"
              onClick={() => run(onOpenDetails)}
              className="inline-flex items-center gap-1 rounded-sm text-[11px] text-text-muted hover:text-foreground transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <i className="ph-bold ph-info text-[11px]" aria-hidden="true" />
              {uiText("sessionDetails")}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

function SignalRow({ signal, onAction }: { signal: SessionHealthSignal; onAction?: () => void }) {
  const { t: uiText } = useUiText()
  const action = signal.action ? ACTIONS[signal.action] : null
  const percent = signal.progress != null ? Math.round(signal.progress * 100) : null
  return (
    <li data-slot="session-health-row" data-signal={signal.kind} data-tone={signal.tone} className="flex gap-2.5 items-start">
      <div className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center ${TILE_TONE[signal.tone]}`} aria-hidden="true">
        <i className={`ph-bold ${signal.icon} text-xs`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium text-foreground">
          {signal.tone !== "muted" && <span className="sr-only">{uiText("warning")} </span>}
          {signal.title}
        </div>
        <div className="text-[11px] leading-snug text-text-muted">{signal.detail}</div>
        {percent != null && (
          <div
            role="progressbar"
            aria-label={signal.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="mt-1.5 h-1 rounded-full bg-overlay-10 overflow-hidden"
          >
            <div className={`h-full rounded-full ${BAR_TONE[signal.tone]}`} style={{ width: `${percent}%` }} />
          </div>
        )}
        {action && onAction && (
          <button
            type="button"
            data-slot="session-health-action"
            onClick={onAction}
            className="mt-1.5 inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-overlay-10 hover:bg-overlay-15 text-foreground transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <i className={`ph-bold ${action.icon} text-[10px]`} aria-hidden="true" />
            {action.label}
          </button>
        )}
        {signal.link && (
          <a
            data-slot="session-health-link"
            href={signal.link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium bg-overlay-10 hover:bg-overlay-15 text-foreground transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <i className="ph-bold ph-arrow-square-out text-[10px]" aria-hidden="true" />
            {signal.link.label}
            <span className="sr-only"> {uiText("opensInANewTab")}</span>
          </a>
        )}
      </div>
    </li>
  )
}

/** The earlier name of `SessionStatusBadge`, from when it was a bottom-left pill. */
export const SessionHealthPill = SessionStatusBadge

/** "Claude · Sonnet 5.5" from what the host already passes. */
export function sessionHealthLabel(props: Pick<SessionHealthProps, "stats" | "providerUsage"> | null | undefined): string | null {
  const provider = props?.providerUsage?.displayName || null
  const model = props?.stats?.model ? formatModelName(props.stats.model.replace(/-\d{8}$/, "")) : null
  const label = [provider, model].filter(Boolean).join(" · ")
  return label || null
}
