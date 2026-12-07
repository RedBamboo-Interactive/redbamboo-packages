import { useEffect, useState } from "react"
import { useWsSubscribe } from "@redbamboo/utility"

export interface OfflineSessionNode {
  sessionId: string
  name: string
  icon: string | null
  os: string | null
}

type OfflineNodes = ReadonlyMap<string, OfflineSessionNode>
type ReadOfflineNodes = <T>(path: string, signal?: AbortSignal) => Promise<T>
const EMPTY: OfflineNodes = new Map()
const BATCH_SIZE = 64

export function useOfflineSessionNodes(
  sessionIds: readonly (string | null | undefined)[],
  read: ReadOfflineNodes,
  connected: boolean,
): OfflineNodes {
  const key = [...new Set(sessionIds.filter((id): id is string => !!id))].sort().join(",")
  const [snapshot, setSnapshot] = useState<{ key: string; nodes: OfflineNodes }>()
  const [revision, setRevision] = useState(0)

  useWsSubscribe(event => {
    if (!connected || !key) return
    const sessionId = (event.data as { sessionId?: string } | null)?.sessionId
    if (event.type === "node.status" || event.type === "node.updated"
      || (event.type === "ai-session.changed" && sessionId && key.split(",").includes(sessionId))) {
      setRevision(value => value + 1)
    }
  })

  useEffect(() => {
    if (!connected || !key) {
      setSnapshot(undefined)
      return
    }

    const controller = new AbortController()
    // The link can send both a status change and updated metadata during one transition.
    const timer = setTimeout(async () => {
      try {
        const ids = key.split(",")
        const nodes = new Map<string, OfflineSessionNode>()
        for (let start = 0; start < ids.length; start += BATCH_SIZE) {
          const params = new URLSearchParams()
          for (const id of ids.slice(start, start + BATCH_SIZE)) params.append("sessionId", id)
          const response = await read<{ items: OfflineSessionNode[] }>(
            `/ai-session/sessions/offline-nodes?${params}`, controller.signal,
          )
          if (controller.signal.aborted) return
          for (const node of response.items) nodes.set(node.sessionId, node)
        }
        if (!controller.signal.aborted) setSnapshot({ key, nodes })
      } catch {
        // A failed read (including an older Compute without this route) is not evidence of an offline node.
        if (!controller.signal.aborted) setSnapshot(undefined)
      }
    }, 150)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [connected, key, read, revision])

  return connected && snapshot?.key === key ? snapshot.nodes : EMPTY
}
