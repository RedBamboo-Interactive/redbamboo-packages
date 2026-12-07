import { NodeIcon } from "@redbamboo/ui"
import type { OfflineSessionNode } from "../hooks/use-offline-session-nodes"

export function OfflineSessionNodeIcon({ node }: { node?: OfflineSessionNode | null }) {
  if (!node) return null

  const label = `${node.name} · Offline`
  return (
    <span data-slot="offline-session-node" role="img" aria-label={label} title={label}
      className="relative inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground">
      <NodeIcon icon={node.icon} os={node.os} muted />
      <i className="ph-fill ph-minus-circle absolute -bottom-px -right-px rounded-full bg-background text-[9px]" aria-hidden="true" />
    </span>
  )
}

export function OfflineSessionNotice({ node, queued }: { node: OfflineSessionNode; queued: number }) {
  return (
    <div className="px-3 pt-2">
      <div data-slot="offline-session-notice" role="status"
        className="mx-auto flex max-w-3xl items-center gap-2 rounded-lg border border-overlay-10 bg-overlay-4 px-2.5 py-1.5 text-xs text-text-muted">
        <i className={queued ? "ph-bold ph-clock-countdown" : "ph-bold ph-plugs"} aria-hidden="true" />
        {queued ? (
          <span><strong className="font-medium text-contrast">{queued} {queued === 1 ? "message" : "messages"} queued</strong> · Waiting for {node.name}</span>
        ) : (
          <span><strong className="font-medium text-contrast">{node.name} is offline.</strong> Text messages will queue until it reconnects.</span>
        )}
      </div>
    </div>
  )
}
