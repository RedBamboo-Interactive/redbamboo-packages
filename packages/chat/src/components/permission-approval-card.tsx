import { useEffect, useState } from "react"
import { Button } from "@redbamboo/ui"
import type { PermissionApproval, PermissionDecision, PermissionOutcome } from "../types"
import { PERMISSION_DECISIONS, permissionApprovalPresentation } from "../lib/permission-approval"
import { ApprovalCard } from "./approval-card"

const DECISION_LABELS: Record<PermissionDecision, string> = {
  allow_once: "Allow once",
  allow_session: "Allow for this session",
  deny: "Deny",
}

const OUTCOME_COPY: Record<PermissionOutcome, { icon: string; tone: string; label: string }> = {
  allow_once: { icon: "ph-check", tone: "text-accent-teal", label: "Allowed once" },
  allow_session: { icon: "ph-checks", tone: "text-accent-teal", label: "Allowed for this session" },
  deny: { icon: "ph-prohibit", tone: "text-accent-red", label: "Denied" },
  answered: { icon: "ph-check", tone: "text-text-muted", label: "Answered" },
  timeout: { icon: "ph-clock-countdown", tone: "text-accent-gold", label: "Denied: no answer in time" },
  cancelled: { icon: "ph-x", tone: "text-accent-gold", label: "Cancelled before an answer" },
  session_ended: { icon: "ph-plugs", tone: "text-accent-gold", label: "Session ended before an answer" },
  unresolved: { icon: "ph-warning", tone: "text-accent-gold", label: "No answer reached the agent" },
}

/**
 * Approval for one tool call, drawn on that call. Waiting, it offers the
 * request's decisions; settled, it says how it ended. A refused decision keeps
 * the buttons and shows the refusal in its own words.
 */
export function PermissionApprovalCard({ approval, toolInput, onDecide, className }: {
  approval: PermissionApproval
  /** Input on this approval's matching tool call, if it arrived separately. */
  toolInput?: string
  /** Absent: the card waits without buttons (this surface can't decide). */
  onDecide?: (decision: PermissionDecision) => void | Promise<void>
  className?: string
}) {
  const { request, outcome } = approval
  const [sending, setSending] = useState<PermissionDecision | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A new request on the same tool call starts clean.
  useEffect(() => { setSending(null); setError(null) }, [approval.requestId])

  const decide = async (decision: PermissionDecision) => {
    if (!onDecide || sending) return
    setSending(decision)
    setError(null)
    try {
      await onDecide(decision)
    } catch (failure) {
      setSending(null)
      setError(failure instanceof Error && failure.message ? failure.message : "The decision didn't reach the agent.")
    }
  }

  const view = permissionApprovalPresentation(request, toolInput)
  const options = request.options?.length ? request.options : PERMISSION_DECISIONS
  return (
    <ApprovalCard
      role={outcome ? undefined : "group"}
      aria-label={outcome ? undefined : `Approval for ${request.toolName}`}
      data-slot="permission-approval-card"
      data-outcome={outcome ?? "pending"}
      data-tool-use-id={request.toolUseId ?? undefined}
      className={className}
      icon={view.icon}
      kind={view.kind}
      title={view.title}
      reason={view.reason}
      outcome={outcome ? OUTCOME_COPY[outcome] : null}
      error={outcome ? null : error}
      actions={!outcome && onDecide && options.map(decision => (
        <Button
          key={decision}
          type="button"
          size="sm"
          variant={decision === "deny" ? "ghost" : decision === "allow_once" ? "default" : "secondary"}
          disabled={!!sending}
          onClick={() => void decide(decision)}
          data-decision={decision}
        >
          {sending === decision && <i aria-hidden="true" className="ph-bold ph-circle-notch animate-spin text-xs" />}
          {DECISION_LABELS[decision]}
        </Button>
      ))}
    >
      {(view.action || view.missingCommand || view.encoded || request.cwd) && (
        <>
          {view.encoded && (
            <p data-slot="permission-encoded-warning" className="mb-1.5 flex items-center gap-1.5 font-medium text-accent-gold">
              <i aria-hidden="true" className="ph-bold ph-warning" />
              Command contains encoded content
            </p>
          )}
          {view.missingCommand && <p className="text-text-muted">Full command unavailable.</p>}
          {view.action && (
            <pre data-slot="permission-approval-action" tabIndex={0}
              className="max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono outline-none focus-visible:ring-2 focus-visible:ring-ring-a50"
            >{view.action}</pre>
          )}
          {request.cwd && <p data-slot="permission-approval-cwd" className="mt-1.5 break-all text-[11px] text-text-muted">In {request.cwd}</p>}
        </>
      )}
    </ApprovalCard>
  )
}
