import { createContext, useContext, type ReactNode } from "react"
import type { CardValues } from "./card-values"

/** Which card: the message it sits in and its key within that message. */
export interface CardKey {
  messageKey: string
  blockKey: string
}

/** What a host has stored for one card. */
export interface CardStoredState {
  /** Renderer state, with `$name` keys as the renderer reports it. */
  state: Record<string, unknown>
  revision: number
  changedAt?: string
  sentAt?: string
  /**
   * True when the state came from elsewhere (another client, or storage on load) rather than this card's own save.
   * The card re-mounts when it sees a remote revision higher than any it has seen, so it shows what was chosen
   * there; the card's own saves never re-mount it. Revisions must rise across remote updates.
   */
  remote?: boolean
}

/** A card's Send: the person's own turn, with the card's values. */
export interface CardSendEvent {
  /** The text of the turn, as the Agent wrote it in `@ToAssistant`. */
  message: string
  title: string
  values: CardValues
  /** The second argument of `@ToAssistant`, passed through unchanged. */
  context: unknown
}

/**
 * How a chat host gives cards memory and a voice. Without one, cards still render and work locally, but nothing
 * is stored and Send is unavailable.
 */
export interface CardHost {
  /** Re-render subscribed cards when stored state changes. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
  /** Stored state for a card, `"loading"` until the host has loaded the message's cards, undefined when none. */
  get(key: CardKey): CardStoredState | "loading" | undefined
  /** Called on every change after streaming ends; the host debounces and stores. */
  save(key: CardKey, state: Record<string, unknown>, meta: { title: string; library: string }): void
  /** Called when the person presses a sending button. */
  send(key: CardKey, event: CardSendEvent): void
  /** Opens an http(s) link the card asked for. Defaults to a new tab. */
  openUrl?(url: string): void
  /** Who sees the choices, for the card footer: "Nova sees your choices". */
  agentName?: string
}

const CardHostContext = createContext<CardHost | null>(null)

export function CardHostProvider({ host, children }: { host: CardHost | null; children: ReactNode }) {
  return <CardHostContext.Provider value={host}>{children}</CardHostContext.Provider>
}

export function useCardHost(): CardHost | null {
  return useContext(CardHostContext)
}
