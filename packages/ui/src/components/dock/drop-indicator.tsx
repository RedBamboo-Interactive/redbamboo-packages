import type { ReactNode } from "react"
import { createPortal } from "react-dom"
import { useUiEnvironment } from "../../ui-environment"
import { cn } from "../../utils"

import type { DockDropCandidate, DockRect } from "./drop-target"

interface DockDropIndicatorProps<Target> {
  x: number
  y: number
  title: string
  icon?: ReactNode
  candidates: readonly DockDropCandidate<Target>[]
  active: DockDropCandidate<Target> | null
  describeTarget: (target: Target) => string
}

/** Shared drag feedback for panels and controls that attach to a workspace. */
export function DockDropIndicator<Target>({ x, y, title, icon, candidates, active, describeTarget }: DockDropIndicatorProps<Target>) {
  const { document } = useUiEnvironment()
  const { clientWidth: width, clientHeight: height } = document.documentElement
  const offset = Math.min(y + 12, height - 32)
  return createPortal(
    <div
      aria-hidden="true"
      data-slot="dock-drag-overlay"
      data-dock-drop-target={active ? describeTarget(active.target) : "none"}
      className="pointer-events-none fixed inset-0 z-[90]"
    >
      {candidates.map((candidate, index) => (
        <div
          key={index}
          data-dock-drop-candidate={describeTarget(candidate.target)}
          className={cn("absolute rounded-sm border border-dashed",
            candidate === active ? "border-accent-teal-a50" : "border-overlay-20")}
          style={rectStyle(candidate.hit)}
        />
      ))}
      {active && (
        <div
          data-slot="dock-drop-preview"
          className="absolute rounded-md border-2 border-accent-teal-a50 bg-accent-teal-a15 transition-all duration-75"
          style={rectStyle(active.preview)}
        />
      )}
      <div
        className="absolute flex max-w-60 items-center gap-1.5 rounded-md border border-overlay-20 bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
        // Near the right edge the label flips to the cursor's left, so it stays readable.
        style={x > width - 300 ? { right: width - x + 12, top: offset } : { left: x + 12, top: offset }}
      >
        {icon}
        <span className="truncate font-medium">{title}</span>
        {active && <span className="truncate text-text-muted">· {active.label}</span>}
      </div>
    </div>,
    document.body,
  )
}

function rectStyle(rect: DockRect) {
  return { left: rect.left, top: rect.top, width: Math.max(0, rect.width), height: Math.max(0, rect.height) }
}
