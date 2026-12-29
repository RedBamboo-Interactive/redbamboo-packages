import type { ComponentPropsWithoutRef, ReactNode } from "react"
import { cn } from "@redbamboo/ui"

/** How a decided card ended: the one line it becomes. */
export interface ApprovalCardOutcome {
  /** Phosphor class of the outcome, e.g. `ph-check`. */
  icon: string
  /** Text colour class of the icon. */
  tone: string
  label: ReactNode
}

/**
 * The card for anything that waits for a person's decision in a conversation: a tool call, a
 * message to send, a bug report. It always shows exactly what is being decided, never behind a
 * disclosure. Once decided it is one line, which opens to show that content again.
 *
 * It takes no text: a person who wants something changed says so in the conversation.
 */
export function ApprovalCard({ icon, kind, title, status = "Waiting for you", reason, actions, error, outcome, className, children, ...props }:
  Omit<ComponentPropsWithoutRef<"div">, "title"> & {
    /** Phosphor class of the kind, e.g. `ph-terminal-window`. */
    icon: string
    /** What sort of thing waits: "Command", "Discord message". */
    kind: string
    title: ReactNode
    status?: string
    /** Why a person is asked, when the title doesn't already say it. */
    reason?: ReactNode
    /** The buttons, main one first. */
    actions?: ReactNode
    error?: string | null
    /** Set once decided. */
    outcome?: ApprovalCardOutcome | null
    /** Exactly what runs or is sent. */
    children?: ReactNode
  }) {
  const content = children && (
    <div data-slot="approval-card-content" className="mt-2.5 min-w-0 rounded-md bg-overlay-6 px-3 py-2 text-xs leading-relaxed text-text-primary">
      {children}
    </div>
  )

  if (outcome) {
    const line = (
      <>
        <i aria-hidden="true" className={cn("ph-bold shrink-0", outcome.icon, outcome.tone)} />
        <span className="min-w-0 break-words">{outcome.label}<span aria-hidden="true"> · </span>{title}</span>
      </>
    )
    const lineClass = "flex min-w-0 items-center gap-2 text-xs text-text-muted"
    return (
      <div {...props} data-approval="settled" className={cn("my-1.5 w-full max-w-xl min-w-0", className)}>
        {content ? (
          <details>
            <summary className={cn(lineClass, "cursor-pointer list-none rounded-sm outline-none transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-ring-a50 [&::-webkit-details-marker]:hidden")}>
              {line}
            </summary>
            {content}
          </details>
        ) : <div className={lineClass}>{line}</div>}
        {error && <p role="alert" className="mt-1.5 text-xs text-accent-red">{error}</p>}
        {actions && <div className="mt-2 flex flex-wrap gap-1.5">{actions}</div>}
      </div>
    )
  }

  return (
    <div {...props} data-approval="pending"
      className={cn("my-3 w-full max-w-xl min-w-0 rounded-md border border-overlay-10 bg-overlay-4 px-3 py-3", className)}>
      <div className="flex min-w-0 items-center gap-3">
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-md bg-overlay-6 text-primary">
          <i className={cn("ph-bold text-lg", icon)} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-text-muted">
            <span className="shrink-0 font-medium">{kind}</span>
            <span aria-hidden="true">·</span>
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-[2px] bg-accent-gold" />
            <span className="truncate">{status}</span>
          </div>
          <div data-slot="approval-card-title" className="mt-0.5 line-clamp-3 break-words text-sm font-medium leading-snug text-text-primary">{title}</div>
        </div>
      </div>
      {reason && <p className="mt-2 break-words text-xs text-text-muted">{reason}</p>}
      {content}
      {actions && <div className="mt-2.5 flex flex-wrap gap-1.5">{actions}</div>}
      {error && <p role="alert" className="mt-2 text-xs text-accent-red">{error}</p>}
    </div>
  )
}
