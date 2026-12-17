import { useUiTranslation } from "@redbamboo/ui"
import { translateUi } from "../localization"
import { useEffect, useId, useMemo, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@redbamboo/ui"
import type { SessionHealthProps } from "../types"
import { deriveSessionHealth } from "../lib/session-health"
import type { SessionHealth, SessionHealthAction, SessionHealthSignal } from "../lib/session-health"
import { formatModelName } from "../lib/model-name"

/** setTimeout's ceiling; later changes are re-scheduled when this fires. */
const MAX_TIMER_MS = 2_147_483_647
/** Fire just after the boundary so the derivation lands on the new side of it. */
const TIMER_SLACK_MS = 25

/**
 * Derives session health from the latest stats and re-derives it on its own when time alone
 * would change it (the next `nextChangeAt`), never on a fixed fast interval.
 */
export function useSessionHealth(
  stats: SessionHealthProps["stats"] | undefined,
  providerUsage?: SessionHealthProps["providerUsage"],
): SessionHealth {
  const [tick, setTick] = useState(0)
  // Reading the clock here is deliberate: new stats must be judged against the present, not
  // against the time of the last scheduled tick.
  const health = useMemo(
    () => deriveSessionHealth({ stats, providerUsage }, Date.now()),
    [stats, providerUsage, tick],
  )

  useEffect(() => {
    if (health.nextChangeAt == null) return
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, health.nextChangeAt - Date.now()) + TIMER_SLACK_MS)
    const timer = setTimeout(() => setTick(value => value + 1), delay)
    return () => clearTimeout(timer)
  }, [health])

  return health
}

const PILL_BASE = "absolute left-2 bottom-1.5 z-10 h-7 max-w-[calc(100%-3rem)] inline-flex items-center gap-1.5 px-2 rounded-md text-[11px] font-medium tabular-nums whitespace-nowrap transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const PILL_TONE = {
  muted: "text-text-muted hover:bg-overlay-6 data-[popup-open]:bg-overlay-6",
  amber: "bg-amber-500-a20 text-amber-400 hover:bg-amber-500-a30 data-[popup-open]:bg-amber-500-a30 data-[popup-open]:ring-1 data-[popup-open]:ring-amber-400/40",
} as const
const TILE_TONE = {
  muted: "bg-overlay-10 text-text-muted",
  amber: "bg-amber-500-a20 text-amber-400",
} as const
const BAR_TONE = {
  muted: "bg-text-muted",
  amber: "bg-amber-400",
} as const
const ACTIONS: Record<SessionHealthAction, { label: string; icon: string }> = {
  "start-fresh": { get label() { return translateUi("startFreshWithHandoff") }, icon: "ph-arrow-bend-up-right" },
  compact: { get label() { return translateUi("compactNow") }, icon: "ph-arrows-in-line-vertical" },
}

interface SessionHealthPillProps extends Omit<SessionHealthProps, "stats" | "providerUsage"> {
  health: SessionHealth
  /** Shown at the popover's top right, e.g. "Claude · Sonnet 5.5". */
  sessionLabel?: string | null
}

/**
 * The composer's bottom-left session health pill: nothing when healthy, otherwise the top signal
 * with a +N count, opening a popover that lists every signal.
 */
export function SessionHealthPill({ health, sessionLabel, onOpenDetails, onStartFresh, onCompact }: SessionHealthPillProps) {
  const { t: uiText } = useUiTranslation("chat")
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const [top, ...rest] = health.signals
  useEffect(() => { if (!top) setOpen(false) }, [top])
  if (!top) return null

  const more = rest.length
  const ariaLabel = `Session health: ${top.title}${more > 0 ? `, and ${more} more ${more === 1 ? "signal" : "signals"}` : ""}`
  const handlers: Record<SessionHealthAction, (() => void) | undefined> = { "start-fresh": onStartFresh, compact: onCompact }
  const run = (callback: () => void) => {
    setOpen(false)
    callback()
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-slot="session-health-pill"
        data-tone={top.tone}
        data-signal={top.kind}
        aria-label={ariaLabel}
        title={top.title}
        className={`${PILL_BASE} ${PILL_TONE[top.tone]}`}
      >
        <i className={`ph-bold ${top.icon} text-xs shrink-0`} aria-hidden="true" />
        <span className="min-w-0 truncate">{top.label}</span>
        {more > 0 && (
          <span
            data-slot="session-health-more"
            aria-hidden="true"
            className={`ml-0.5 shrink-0 px-1 rounded text-[10px] ${top.tone === "amber" ? "bg-amber-500-a20" : "bg-overlay-10"}`}
          >
            +{more}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        aria-labelledby={titleId}
        data-slot="session-health-popover"
        className="w-80 max-w-[calc(100vw-1rem)] motion-reduce:animate-none"
      >
        <div className="flex items-center justify-between gap-3 px-0.5">
          <span id={titleId} className="text-xs font-medium text-foreground">{uiText("sessionHealth")}</span>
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
  const { t: uiText } = useUiTranslation("chat")
  const action = signal.action ? ACTIONS[signal.action] : null
  const percent = signal.progress != null ? Math.round(signal.progress * 100) : null
  return (
    <li data-slot="session-health-row" data-signal={signal.kind} data-tone={signal.tone} className="flex gap-2.5 items-start">
      <div className={`w-6 h-6 shrink-0 rounded-md flex items-center justify-center ${TILE_TONE[signal.tone]}`} aria-hidden="true">
        <i className={`ph-bold ${signal.icon} text-xs`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium text-foreground">
          {signal.tone === "amber" && <span className="sr-only">{uiText("warning")} </span>}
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
      </div>
    </li>
  )
}

/** "Claude · Sonnet 5.5" from what the host already passes. */
export function sessionHealthLabel(props: Pick<SessionHealthProps, "stats" | "providerUsage"> | null | undefined): string | null {
  const provider = props?.providerUsage?.displayName || null
  const model = props?.stats?.model ? formatModelName(props.stats.model.replace(/-\d{8}$/, "")) : null
  const label = [provider, model].filter(Boolean).join(" · ")
  return label || null
}
