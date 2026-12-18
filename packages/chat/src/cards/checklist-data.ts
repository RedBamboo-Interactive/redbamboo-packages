/** Pure helpers for the Checklist card component. No React, no OpenUI. */

import { safeCardLink } from "./card-values.ts"

export interface ChecklistRow {
  /** Stable identity of the row: what the bound value stores. Never shown. */
  id: string
  label: string
  detail?: string
  price?: string
  /** Raw image source; the renderer resolves and filters it like every card image. */
  image?: string
  /** An http(s) link, already validated. */
  link?: string
}

const text = (value: unknown): string | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

/**
 * Rows the Agent wrote, made safe to render:
 * - an entry that is not an object, or has no label, is skipped (so a row still streaming in does not flash);
 * - a row with no `id` is identified by its label;
 * - a row whose id repeats an earlier one is skipped: the first wins, so one id never ticks two rows;
 * - a link that is not http(s) is dropped, the row stays.
 */
export function checklistRows(items: unknown): ChecklistRow[] {
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  const rows: ChecklistRow[] = []
  for (const item of items) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue
    const raw = item as Record<string, unknown>
    const label = text(raw.label)
    if (!label) continue
    const id = text(raw.id) ?? label
    if (seen.has(id)) continue
    seen.add(id)
    rows.push({ id, label, detail: text(raw.detail), price: text(raw.price), image: text(raw.image), link: safeCardLink(raw.link) })
  }
  return rows
}

/** The ticked ids that belong to these rows, in row order. Saved ids no row has any more are ignored; anything that is not a list of strings is nothing ticked. */
export function checkedIds(rows: readonly ChecklistRow[], saved: unknown): string[] {
  if (!Array.isArray(saved)) return []
  const set = new Set(saved.filter((v): v is string => typeof v === "string"))
  return rows.filter(row => set.has(row.id)).map(row => row.id)
}

/** The bound value after ticking or unticking `id`: row order, no stale ids. */
export function toggleChecked(rows: readonly ChecklistRow[], saved: unknown, id: string): string[] {
  const on = new Set(checkedIds(rows, saved))
  if (on.has(id)) on.delete(id)
  else on.add(id)
  return rows.filter(row => on.has(row.id)).map(row => row.id)
}

/** `www.coop.ch` -> `coop.ch`: where a row's link goes, for its accessible name. */
export function linkHost(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "")
  } catch {
    return ""
  }
}
