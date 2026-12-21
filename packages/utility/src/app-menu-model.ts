// Pure model behind the dropdown app switcher: groups, in-group reordering,
// search over apps and their sections, pins and folded groups. No React and no
// DOM, so node tests run it directly.

export interface AppGroupDefinition {
  id: string
  label: string
}

/** The known switcher groups, in display order. */
export const APP_GROUPS: readonly AppGroupDefinition[] = [
  { id: "core", label: "Core" },
  { id: "create", label: "Create" },
  { id: "life", label: "Life" },
  { id: "run", label: "Run" },
]

/** Where an app without a group, or with one this shell doesn't know, is listed. Always last. */
export const FALLBACK_APP_GROUP: AppGroupDefinition = { id: "more", label: "More" }

const KNOWN_GROUP_IDS = new Set(APP_GROUPS.map((group) => group.id))

/** The group an app is listed under: its declared group when known, else "more". */
export function appGroupId(group: string | undefined | null): string {
  const id = group?.trim().toLowerCase()
  return id && KNOWN_GROUP_IDS.has(id) ? id : FALLBACK_APP_GROUP.id
}

export interface AppGroup<T> {
  id: string
  label: string
  apps: T[]
}

/**
 * Splits apps into their groups in display order, keeping the caller's app
 * order inside each group. Empty groups are left out.
 */
export function groupApps<T extends { group?: string }>(apps: readonly T[]): AppGroup<T>[] {
  const byId = new Map<string, T[]>()
  for (const app of apps) {
    const id = appGroupId(app.group)
    const list = byId.get(id)
    if (list) list.push(app)
    else byId.set(id, [app])
  }
  return [...APP_GROUPS, FALLBACK_APP_GROUP]
    .filter((group) => byId.has(group.id))
    .map((group) => ({ id: group.id, label: group.label, apps: byId.get(group.id)! }))
}

/**
 * The full app order after dropping `sourceId` before or after `targetId`.
 * Moves only within one group: returns null when the two are in different
 * groups, either is unknown, or nothing would change.
 */
export function reorderWithinGroup<T extends { id: string }>(
  groups: readonly AppGroup<T>[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
): string[] | null {
  const group = groups.find((candidate) => candidate.apps.some((app) => app.id === sourceId))
  if (!group || !group.apps.some((app) => app.id === targetId)) return null

  const ids = group.apps.map((app) => app.id)
  const from = ids.indexOf(sourceId)
  let to = ids.indexOf(targetId) + (position === "after" ? 1 : 0)
  if (from < to) to--
  if (from === to) return null
  ids.splice(from, 1)
  ids.splice(to, 0, sourceId)

  return groups.flatMap((candidate) => (candidate === group ? ids : candidate.apps.map((app) => app.id)))
}

export interface TextMatch {
  start: number
  end: number
}

/** 0: the text starts with the query, 1: a word starts with it, 2: it appears inside a word. */
export type MatchRank = 0 | 1 | 2

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true
  const before = text[index - 1]
  const at = text[index]
  if (!/[\p{L}\p{N}]/u.test(before)) return true
  // camelCase and PascalCase joins: "MusicForge" has a word at "Forge".
  return before === before.toLowerCase() && at !== at.toLowerCase()
}

/**
 * Case-insensitive match of `query` in `text`, preferring an occurrence at the
 * start of a word. Null when there is no match or the query is blank.
 */
export function matchText(text: string, query: string): TextMatch | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return null
  const haystack = text.toLowerCase()
  let first = -1
  for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + 1)) {
    if (first === -1) first = index
    if (isWordStart(text, index)) return { start: index, end: index + needle.length }
  }
  return first === -1 ? null : { start: first, end: first + needle.length }
}

export function matchRank(text: string, match: TextMatch): MatchRank {
  if (match.start === 0) return 0
  return isWordStart(text, match.start) ? 1 : 2
}

/** Splits text around a match for highlighting: [before, matched, after]. */
export function splitAtMatch(text: string, match: TextMatch | null): [string, string, string] {
  if (!match) return [text, "", ""]
  return [text.slice(0, match.start), text.slice(match.start, match.end), text.slice(match.end)]
}

export interface SearchableSection {
  id: string
  name: string
}

export interface SearchableApp<S extends SearchableSection = SearchableSection> {
  id: string
  name: string
  disabled?: boolean
  sections?: readonly S[]
}

export interface AppSearchHit<A> {
  app: A
  match: TextMatch
}

export interface SectionSearchHit<A, S> {
  app: A
  section: S
  /** Where the query matched the app's name, if it did. */
  appMatch: TextMatch | null
  /** Where the query matched the section's name, if it did. */
  sectionMatch: TextMatch | null
}

export interface SwitcherSearchResults<A, S> {
  apps: AppSearchHit<A>[]
  sections: SectionSearchHit<A, S>[]
}

function stableRankSort<T>(items: T[], rank: (item: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item)
}

/**
 * Searches apps by name, and sections by their own name or their app's name.
 * Better matches (start of the name, then start of a word) come first; ties
 * keep the caller's order. A disabled app still lists (greyed) but its
 * sections don't, since none of them can be opened.
 */
export function searchSwitcher<S extends SearchableSection, A extends SearchableApp<S>>(
  apps: readonly A[],
  query: string,
): SwitcherSearchResults<A, S> {
  if (!query.trim()) return { apps: [], sections: [] }

  const appHits: (AppSearchHit<A> & { rank: number })[] = []
  const sectionHits: (SectionSearchHit<A, S> & { rank: number })[] = []

  for (const app of apps) {
    const appMatch = matchText(app.name, query)
    if (appMatch) appHits.push({ app, match: appMatch, rank: matchRank(app.name, appMatch) })
    if (app.disabled) continue
    for (const section of app.sections ?? []) {
      const sectionMatch = matchText(section.name, query)
      if (!appMatch && !sectionMatch) continue
      const rank = Math.min(
        appMatch ? matchRank(app.name, appMatch) : 3,
        sectionMatch ? matchRank(section.name, sectionMatch) : 3,
      )
      sectionHits.push({ app, section, appMatch, sectionMatch, rank })
    }
  }

  return {
    apps: stableRankSort(appHits, (hit) => hit.rank).map(({ app, match }) => ({ app, match })),
    sections: stableRankSort(sectionHits, (hit) => hit.rank).map(({ app, section, appMatch, sectionMatch }) => ({
      app,
      section,
      appMatch,
      sectionMatch,
    })),
  }
}

/** Adds the id at the end of the pins, or removes it when already pinned. */
export function togglePinned(pinnedIds: readonly string[], id: string): string[] {
  return pinnedIds.includes(id) ? pinnedIds.filter((pinned) => pinned !== id) : [...pinnedIds, id]
}

/** The pinned apps in pin order; pins for apps that aren't in the list are skipped. */
export function resolvePinnedApps<T extends { id: string }>(apps: readonly T[], pinnedIds: readonly string[]): T[] {
  const byId = new Map(apps.map((app) => [app.id, app]))
  const seen = new Set<string>()
  const pinned: T[] = []
  for (const id of pinnedIds) {
    const app = byId.get(id)
    if (app && !seen.has(id)) {
      seen.add(id)
      pinned.push(app)
    }
  }
  return pinned
}

/**
 * The pins after dropping `sourceId` before or after `targetId`. Pins for apps
 * that aren't listed keep their place relative to the others. Returns null when
 * either id isn't pinned, they are the same, or nothing would change.
 */
export function movePinned(
  pinnedIds: readonly string[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
): string[] | null {
  if (sourceId === targetId || !pinnedIds.includes(sourceId) || !pinnedIds.includes(targetId)) return null
  const rest = pinnedIds.filter((id) => id !== sourceId)
  const at = rest.indexOf(targetId) + (position === "after" ? 1 : 0)
  const next = [...rest.slice(0, at), sourceId, ...rest.slice(at)]
  return next.every((id, index) => id === pinnedIds[index]) ? null : next
}

/**
 * The pins after moving `id` one place left (-1) or right (1) among the pins
 * shown (`shownIds`, in pin order). Null at either end or for an unknown id.
 */
export function stepPinned(
  pinnedIds: readonly string[],
  shownIds: readonly string[],
  id: string,
  direction: -1 | 1,
): string[] | null {
  const index = shownIds.indexOf(id)
  const neighbour = index === -1 ? undefined : shownIds[index + direction]
  if (neighbour === undefined) return null
  return movePinned(pinnedIds, id, neighbour, direction === -1 ? "before" : "after")
}

/** A pin's resting box on the bar, measured before a drag moves anything. */
export interface PinSlot {
  id: string
  left: number
  width: number
}

export interface PinDragPlan {
  /** Where the dragged pin would land, as `movePinned` takes it. Null when it would stay put. */
  target: { id: string; position: "before" | "after" } | null
  /** The dragged pin's horizontal offset, kept inside the bar. */
  offset: number
  /** How far each other pin slides to open the gap, by id. Pins that stay put are absent. */
  shifts: Record<string, number>
  /** The offset that puts the dragged pin exactly in the gap it is heading for. */
  settleOffset: number
}

/**
 * Plans a horizontal drag along a single row of pins: `dx` is how far the pointer has moved
 * since the press. The dragged pin follows it (kept inside the bar), lands before the pins whose
 * centres are right of its own, and the pins it passes slide by the width it vacates and fills.
 * Spacing between pins is taken from the first two, so rows with a uniform gap lay out exactly.
 */
export function planPinDrag(slots: readonly PinSlot[], sourceId: string, dx: number): PinDragPlan | null {
  const from = slots.findIndex((slot) => slot.id === sourceId)
  if (from === -1) return null
  const source = slots[from]
  const first = slots[0]
  const last = slots[slots.length - 1]
  const min = first.left - source.left
  const max = last.left + last.width - (source.left + source.width)
  const offset = Math.min(Math.max(dx, min), max)
  const centre = source.left + source.width / 2 + offset
  const rest = slots.filter((slot) => slot.id !== sourceId)
  // Against the bar's ends the pin can't get its centre past a wider neighbour's, so an end is an end.
  const to = dx >= max ? rest.length : dx <= min ? 0 : rest.filter((slot) => slot.left + slot.width / 2 < centre).length
  const gap = slots.length > 1 ? Math.max(0, slots[1].left - (slots[0].left + slots[0].width)) : 0

  const order = [...rest.slice(0, to), source, ...rest.slice(to)]
  const shifts: Record<string, number> = {}
  let cursor = first.left
  let settleOffset = 0
  for (const slot of order) {
    const shift = cursor - slot.left
    if (slot.id === sourceId) settleOffset = shift
    else if (Math.abs(shift) > 0.01) shifts[slot.id] = shift
    cursor += slot.width + gap
  }

  const target = to === from
    ? null
    : to >= rest.length
      ? { id: rest[rest.length - 1].id, position: "after" as const }
      : { id: rest[to].id, position: "before" as const }
  return { target, offset, shifts, settleOffset }
}

/** Folds or unfolds a group. */
export function toggleCollapsedGroup(collapsedIds: readonly string[], groupId: string): string[] {
  return collapsedIds.includes(groupId)
    ? collapsedIds.filter((id) => id !== groupId)
    : [...collapsedIds, groupId]
}

/** A group is open unless folded, and the group holding the open app is always open. */
export function isGroupOpen(groupId: string, collapsedIds: readonly string[], activeGroupId?: string | null): boolean {
  return groupId === activeGroupId || !collapsedIds.includes(groupId)
}

/**
 * Next highlighted index for ↑/↓ over `count` rows, wrapping at both ends and
 * skipping rows `isSkipped` rejects. -1 (nothing highlighted) steps to the
 * first or last row. Returns -1 when no row can be highlighted.
 */
export function stepHighlight(
  current: number,
  delta: 1 | -1,
  count: number,
  isSkipped: (index: number) => boolean = () => false,
): number {
  if (count <= 0) return -1
  let index = current < 0 ? (delta === 1 ? -1 : count) : current
  for (let tries = 0; tries < count; tries++) {
    index = (index + delta + count) % count
    if (!isSkipped(index)) return index
  }
  return -1
}

/** A pin's tooltip: the app's name, then its live status when it has one. */
export function pinTitle(app: { name: string; liveStatus?: { text: string } }): string {
  const status = app.liveStatus?.text.trim()
  return status ? `${app.name} · ${status}` : app.name
}
