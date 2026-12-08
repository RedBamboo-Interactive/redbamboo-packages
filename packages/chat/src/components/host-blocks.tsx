import { createContext, useContext, useMemo, type ComponentType, type ReactNode } from "react"

/** What a host block renderer receives: the fenced block's authored source, as it streams in. */
export interface ChatBlockProps {
  /** The block's text exactly as authored, without the fences. While a turn streams it can end mid-line. */
  source: string
  /** The block's info-string language, lower case. */
  language: string
  /**
   * The owning message's key (its `MessageBlock.id`) when the block renders inside a `ChatMessage` whose id is
   * provider-minted. Absent elsewhere and for client-made fallback ids: such a block must not store state.
   */
  messageKey?: string
  /** This block's key within its message, a hash of its authored source (see `hostBlockKey`). */
  blockKey: string
  /** True while the message is still streaming: the source may be incomplete and the block must not store state. */
  streaming: boolean
  /** Resolves a media URL the way the surrounding message resolves its images. */
  resolveMediaSrc?: (src: string) => string | undefined
}

/** Fenced block languages a host renders itself, mapped to their components. */
export type ChatBlockRenderers = Readonly<Record<string, ComponentType<ChatBlockProps>>>

const ChatBlockRenderersContext = createContext<ChatBlockRenderers | null>(null)

/**
 * Lets a host render its own fenced blocks (```nova-report …```) in authored messages. Only blocks whose
 * language is registered change; every other block, and every user-typed message, renders as before.
 * The transcript keeps the plain source, so copy, export and other clients still read the lines.
 * Pass a stable object: a new one re-creates the Markdown components.
 */
export function ChatBlockRenderersProvider({ renderers, children }: { renderers: ChatBlockRenderers; children: ReactNode }) {
  return <ChatBlockRenderersContext.Provider value={renderers}>{children}</ChatBlockRenderersContext.Provider>
}

export function useChatBlockRenderers(): ChatBlockRenderers | null {
  return useContext(ChatBlockRenderersContext)
}

/** Where a host block sits: its message and whether that message is still streaming. */
export interface HostBlockScopeValue {
  messageKey?: string
  streaming: boolean
}

const HostBlockScopeContext = createContext<HostBlockScopeValue>({ streaming: false })

/**
 * Tells host blocks below which message they belong to (`ChatMessage` sets the key) or that the text is still
 * streaming (`StreamingText` sets it). Unset fields are inherited from the enclosing scope.
 */
export function HostBlockScope({ messageKey, streaming, children }: { messageKey?: string; streaming?: boolean; children: ReactNode }) {
  const parent = useContext(HostBlockScopeContext)
  const value = useMemo<HostBlockScopeValue>(() => ({
    messageKey: messageKey ?? parent.messageKey,
    streaming: streaming ?? parent.streaming,
  }), [messageKey, streaming, parent.messageKey, parent.streaming])
  return <HostBlockScopeContext.Provider value={value}>{children}</HostBlockScopeContext.Provider>
}

export function useHostBlockScope(): HostBlockScopeValue {
  return useContext(HostBlockScopeContext)
}
