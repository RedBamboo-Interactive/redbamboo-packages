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
