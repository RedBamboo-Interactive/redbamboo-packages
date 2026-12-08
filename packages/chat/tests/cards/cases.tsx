import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { createParser } from "@openuidev/react-lang"
import { MarkdownRenderer } from "../../src/components/streaming-text"
import { HostBlockScope } from "../../src/components/host-blocks"
import { CardHostProvider, type CardHost } from "../../src/cards/host"
import { leafCards } from "../../src/cards/library"
import { leafCardsAuthoringContract } from "../../src/cards/prompt"
import { preloadCards } from "../../src/cards/builtin"

export { preloadCards }

export { leafCards, leafCardsAuthoringContract }

export function parse(program: string) {
  return createParser(leafCards.toJSONSchema(), leafCards.root).parse(program)
}

/** Zod v4 schemas of every component, keyed by name, for the contract lint. */
export function componentSchemas(): Record<string, { shape: Record<string, unknown> }> {
  const out: Record<string, { shape: Record<string, unknown> }> = {}
  for (const [name, def] of Object.entries(leafCards.components)) out[name] = { shape: (def as any).props.shape }
  return out
}

export function fakeHost(stored?: Record<string, unknown>): CardHost & { saves: unknown[]; sends: unknown[] } {
  const saves: unknown[] = []
  const sends: unknown[] = []
  const entry = stored ? { state: stored, revision: 3, remote: true } : undefined
  return {
    saves, sends, agentName: "Nova",
    subscribe: () => () => {},
    get: () => entry,
    save: (key, state) => { saves.push({ key, state }) },
    send: (key, event) => { sends.push({ key, event }) },
  }
}

export function render(content: string, options: { host?: CardHost; messageKey?: string; streaming?: boolean; userText?: boolean } = {}): string {
  let body = <MarkdownRenderer content={content} userText={options.userText} />
  if (options.messageKey || options.streaming) body = <HostBlockScope messageKey={options.messageKey} streaming={options.streaming}>{body}</HostBlockScope>
  if (options.host) body = <CardHostProvider host={options.host}>{body}</CardHostProvider>
  return renderToStaticMarkup(body)
}
