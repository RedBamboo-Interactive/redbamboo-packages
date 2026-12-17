import type { HastLike } from "./chat-actions"

/** A `pre` or `code` node as react-markdown hands it over: hast with its element properties. */
export interface HastElementLike extends HastLike {
  properties?: { className?: unknown }
  children?: readonly HastElementLike[]
}

const LANGUAGE_PREFIX = "language-"

/**
 * The info-string language of a fenced block (```lang), from its `pre` node, or null.
 * rehype-highlight may add `hljs` beside the `language-*` class; only the language counts.
 */
export function fencedBlockLanguage(pre: HastElementLike | undefined): string | null {
  const code = pre?.children?.find(child => child.type === "element" && child.tagName === "code")
  const className = code?.properties?.className
  const classes = Array.isArray(className) ? className : typeof className === "string" ? className.split(/\s+/) : []
  for (const name of classes) {
    if (typeof name === "string" && name.startsWith(LANGUAGE_PREFIX) && name.length > LANGUAGE_PREFIX.length)
      return name.slice(LANGUAGE_PREFIX.length).toLowerCase()
  }
  return null
}

export { hostBlockKey } from "./block-key.ts"

/**
 * A message key a host can store side data against: the provider-minted turn uid or one of its segments.
 * Client-made fallback ids (`assistant-<time>`, `db-<record>`) change between a live stream and a reload.
 */
export function stableMessageKey(id: string | undefined | null): string | undefined {
  if (!id) return undefined
  if (/^(assistant|db)-\d+$/.test(id)) return undefined
  return id
}
