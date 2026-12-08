/** Pure helpers shared by the card renderer, hosts and their tests. No React, no OpenUI. */

export type CardValues = Record<string, unknown>

/** Card state as the renderer reports it uses `$name` keys; people and Agents read plain names. */
export function cardValues(state: Record<string, unknown> | null | undefined): CardValues {
  const values: CardValues = {}
  for (const [key, value] of Object.entries(state ?? {})) values[key.replace(/^\$/, "")] = value
  return values
}

function formatValue(value: unknown, max: number): string {
  const text = Array.isArray(value)
    ? value.map(v => (typeof v === "string" ? v : JSON.stringify(v))).join(", ")
    : typeof value === "string" ? value
      : value === null || value === undefined ? "none"
        : typeof value === "object" ? JSON.stringify(value) : String(value)
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** `look = Cobalt merino, accent = #c74b7a`: one line for a values chip or an Agent's context. */
export function formatCardValues(values: CardValues, options: { maxValue?: number; maxEntries?: number } = {}): string {
  const maxValue = options.maxValue ?? 80
  const maxEntries = options.maxEntries ?? 12
  const entries = Object.entries(values)
  const shown = entries.slice(0, maxEntries).map(([key, value]) => `${key} = ${formatValue(value, maxValue)}`)
  if (entries.length > maxEntries) shown.push(`+${entries.length - maxEntries} more`)
  return shown.join(", ")
}

/** The card's title, for footers and context lines, read from its root `Card("Title", ...)` call. */
export function cardTitle(source: string): string {
  const match = /(?:^|\n)\s*root\s*=\s*Card\(\s*"((?:[^"\\]|\\.)*)"/.exec(source)
  return match ? match[1].replace(/\\(.)/g, "$1") : "Card"
}

/**
 * Media a card may load: http(s), protocol-relative excluded, and same-origin paths. Anything else (javascript:,
 * data:, file:, blob:) is dropped. Hosts may still rewrite allowed URLs through their own resolver.
 */
export function safeCardMediaSrc(src: string): string | undefined {
  const value = src.trim()
  if (!value) return undefined
  if (value.startsWith("/") && !value.startsWith("//")) return value
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

/** Links a card may open: http(s) only. */
export function safeCardLink(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined
  try {
    const url = new URL(href.trim())
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}
