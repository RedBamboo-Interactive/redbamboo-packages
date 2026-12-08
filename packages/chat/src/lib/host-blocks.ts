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

/**
 * A block's key within its message: a short FNV-1a hash of its authored source. It is the same live, after a
 * reload and whichever text part holds the block, because it depends on nothing but what the Agent wrote.
 * Two byte-identical blocks in one message share a key, which is right: they are the same card.
 */
export function hostBlockKey(source: string): string {
  let hash = 0x811c9dc5
  const text = source.replace(/\r\n/g, "\n").trim()
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, "0")
}

/**
 * A message key a host can store side data against: the provider-minted turn uid or one of its segments.
 * Client-made fallback ids (`assistant-<time>`, `db-<record>`) change between a live stream and a reload.
 */
export function stableMessageKey(id: string | undefined | null): string | undefined {
  if (!id) return undefined
  if (/^(assistant|db)-\d+$/.test(id)) return undefined
  return id
}
