import type { CSSProperties } from "react"
import { useUiTranslation } from "@redbamboo/ui"
import { pulseState } from "../lib/frieze-presentation"
import { PART_COLOR } from "../lib/part-colors"

export function FriezeDisclosure({ count, eventOnly = false, failed = 0, workingColor, expanded = false, onToggle, pulse = false, needsAttention = false }: {
  count: number
  eventOnly?: boolean
  failed?: number
  workingColor?: string
  expanded?: boolean
  onToggle?: () => void
  pulse?: boolean
  needsAttention?: boolean
}) {
  const { t } = useUiTranslation("chat")
  if (pulse) {
    const state = pulseState(count, !!workingColor, needsAttention)
    if (!state) return null
    const label = state === "done" ? t("pulseDone", { count, failed }) : t(`pulse.${state}`)
    const failureStyle = state === "done" && failed > 0
      ? { "--frieze-pulse-square-color": PART_COLOR.error, opacity: 1 } as CSSProperties
      : undefined
    const contents = (
      <>
        <span aria-hidden="true" className="frieze-pulse-squares">
          <span />
          <span style={failureStyle} />
          <span />
        </span>
        {state === "needs-you" && <span className="frieze-pulse-label">{label}</span>}
      </>
    )
    const style = workingColor ? { "--frieze-pulse-working-color": workingColor } as CSSProperties : undefined
    if (!onToggle) {
      return (
        <span role="status" aria-label={label} data-pulse-state={state} className="frieze-pulse" style={style}>
          {contents}
        </span>
      )
    }
    return (
      <button type="button" data-slot="frieze-disclosure" data-pulse-state={state}
        aria-label={label} aria-expanded={expanded} onClick={onToggle} style={style}
        className="frieze-pulse cursor-pointer focus-visible:outline-2 focus-visible:outline-ring">
        {contents}
      </button>
    )
  }

  return (
    <button
      type="button"
      data-slot="frieze-disclosure"
      aria-expanded={expanded}
      onClick={onToggle}
      className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-text-disabled hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      {workingColor
        ? <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px] square-jiggle" style={{ backgroundColor: workingColor }} />
        : <i aria-hidden="true" className={expanded ? "ph-bold ph-caret-down text-[9px]" : "ph-bold ph-caret-right text-[9px]"} />}
      <span>{t(eventOnly ? "eventCount" : "stepCount", { count, working: !!workingColor })}</span>
      {failed > 0 && <span style={{ color: PART_COLOR.error }}>{t("failedCount", { count: failed })}</span>}
    </button>
  )
}
