import "./devtools-guard"
import { Renderer, type ActionEvent, type ParseResult } from "@openuidev/react-lang"
import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { ChatBlockProps } from "../components/host-blocks"
import { cardTitle, cardValues, safeCardLink } from "./card-values"
import { useCardHost, type CardKey, type CardStoredState } from "./host"
export { CARD_BLOCK_LANGUAGE } from "./language"
import { CardMediaContext, CardStatusContext, CardSendContext, LEAF_CARDS_LIBRARY_ID, leafCards } from "./library"

const noSubscribe = () => () => {}
const clock = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

/**
 * An Agent-written ```openui-lang``` block, rendered live with the leaf-cards library.
 *
 * While its message streams it renders progressively with inputs disabled and stores nothing. Once complete,
 * every change goes to the host (debounced there), and a remote revision (a reload, another client) re-mounts it
 * with that state. Send is the person's own turn, through the host.
 *
 * Without a host (a public share), `initialState` opens the card where its person left it: the viewer can play with
 * it locally, nothing is stored and Send stays unavailable. A host's stored state always wins over it.
 */
export const CardBlock = memo(function CardBlock({ source, messageKey, blockKey, streaming, resolveMediaSrc, initialState: seeded }: ChatBlockProps & {
  /** Renderer state (`$name` keys) to open on when no host stores this card. */
  initialState?: Record<string, unknown>
}) {
  const host = useCardHost()
  const key = useMemo<CardKey | null>(
    () => (host && messageKey && !streaming ? { messageKey, blockKey } : null),
    [host, messageKey, blockKey, streaming])
  const getSnapshot = useCallback(() => (key && host ? host.get(key) : undefined), [host, key])
  const stored = useSyncExternalStore(host && key ? host.subscribe : noSubscribe, getSnapshot, getSnapshot)
  const loaded: CardStoredState | undefined = stored && stored !== "loading" ? stored : undefined

  // Re-mount only for newer state that came from elsewhere. The revision is sticky: this card's own saves (which
  // are not remote) must neither reset what is on screen nor fall back to an older mount.
  const remoteSeen = useRef(0)
  if (loaded?.remote && loaded.revision > remoteSeen.current) remoteSeen.current = loaded.revision
  const mountKey = streaming ? "streaming" : `${blockKey}:${remoteSeen.current}`
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initialState = useMemo(() => (streaming ? undefined : loaded?.state ?? (key ? undefined : seeded)), [mountKey])

  const title = useMemo(() => cardTitle(source), [source])
  const latest = useRef<Record<string, unknown>>(initialState ?? {})
  const [unrenderable, setUnrenderable] = useState(false)

  const onStateUpdate = useCallback((state: Record<string, unknown>) => {
    latest.current = state
    if (key && host) host.save(key, state, { title, library: LEAF_CARDS_LIBRARY_ID })
  }, [host, key, title])

  const onAction = useCallback((event: ActionEvent) => {
    if (event.type === "open_url") {
      const url = safeCardLink(event.params?.url)
      if (!url) return
      if (host?.openUrl) host.openUrl(url)
      else globalThis.window?.open(url, "_blank", "noopener,noreferrer")
      return
    }
    if (event.type !== "continue_conversation" || !host || !key) return
    host.send(key, {
      message: event.humanFriendlyMessage,
      title,
      values: cardValues(event.formState ?? latest.current),
      context: event.params?.context ?? null,
    })
  }, [host, key, title])

  const onParseResult = useCallback((result: ParseResult | null) => {
    setUnrenderable(!result?.root)
  }, [])

  const agent = host?.agentName ?? "The assistant"
  const status = host && key && loaded?.sentAt
    ? { label: `Sent ${clock(loaded.sentAt)}`, detail: `Sent to ${agent} at ${clock(loaded.sentAt)}. Later changes still reach ${agent}.` }
    : null

  if (!streaming && unrenderable) {
    return (
      <div data-slot="leaf-card-unrenderable" className="rounded-xl px-4 py-3 text-sm text-muted-foreground ring-1 ring-foreground-a10">
        This card couldn't be shown.
        <details className="mt-1.5">
          <summary className="cursor-pointer text-xs">Source</summary>
          <pre className="mt-1.5 overflow-x-auto text-xs">{source}</pre>
        </details>
      </div>
    )
  }

  return (
    <CardMediaContext.Provider value={resolveMediaSrc}>
      <CardSendContext.Provider value={!!(host && key)}>
        <CardStatusContext.Provider value={status}>
          <Renderer
            key={mountKey}
            response={source}
            library={leafCards}
            isStreaming={streaming}
            initialState={initialState}
            onStateUpdate={onStateUpdate}
            onAction={onAction}
            onParseResult={onParseResult}
          />
        </CardStatusContext.Provider>
      </CardSendContext.Provider>
    </CardMediaContext.Provider>
  )
})
