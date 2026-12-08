/*
 * Calendar maths for leaf-cards, on plain "YYYY-MM-DD" strings. Nothing here goes through Date's UTC parsing or a
 * time zone: a card's date is the date the Agent wrote, on every device. Weeks start on Monday (ISO 8601).
 */

export interface DayParts { year: number; month: number; day: number }
export interface CalendarEvent { date: string; time?: string; title: string; index: number }
export interface CalendarDay { date: string; day: number; inMonth: boolean; events: CalendarEvent[] }

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/
const MONTH = /^(\d{4})-(\d{2})$/

const pad = (n: number) => String(n).padStart(2, "0")
export const isoDate = ({ year, month, day }: DayParts) => `${year}-${pad(month)}-${pad(day)}`
export const isoMonth = (year: number, month: number) => `${year}-${pad(month)}`

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** A real calendar date (and optional HH:mm) from a string, or null. "2026-02-30" is null. */
export function parseDate(value: unknown): (DayParts & { time?: string }) | null {
  const m = typeof value === "string" ? DATE.exec(value.trim()) : null
  if (!m) return null
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
  const time = m[4] != null ? `${m[4]}:${m[5]}` : undefined
  if (time && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null
  return { year, month, day, ...(time ? { time } : {}) }
}

export function parseMonth(value: unknown): { year: number; month: number } | null {
  const m = typeof value === "string" ? MONTH.exec(value.trim()) : null
  if (!m) return null
  const [year, month] = [Number(m[1]), Number(m[2])]
  return month >= 1 && month <= 12 ? { year, month } : null
}

export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta
  return { year: Math.floor(total / 12), month: (total % 12 + 12) % 12 + 1 }
}

/** Monday = 0 … Sunday = 6, for a real date. */
export function weekday({ year, month, day }: DayParts): number {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

/** The date `delta` days away, staying in plain calendar arithmetic. */
export function addDays(parts: DayParts, delta: number): DayParts {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + delta))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** Parallel dates and titles into events, sorted by date then time; unreadable dates are dropped. */
export function calendarEvents(dates: unknown, titles: unknown): CalendarEvent[] {
  const ds = Array.isArray(dates) ? dates : []
  const ts = Array.isArray(titles) ? titles : []
  return ds
    .map((value, index) => {
      const parts = parseDate(value)
      if (!parts) return null
      const title = ts[index] == null ? "" : String(ts[index])
      return { date: isoDate(parts), ...(parts.time ? { time: parts.time } : {}), title, index }
    })
    .filter((e): e is CalendarEvent => e !== null)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "") || a.index - b.index)
}

/** Whole weeks (Monday first) covering the month, each day with its events. */
export function monthGrid(year: number, month: number, events: CalendarEvent[]): CalendarDay[][] {
  const first = { year, month, day: 1 }
  const start = addDays(first, -weekday(first))
  const count = daysInMonth(year, month)
  const cells = Math.ceil((weekday(first) + count) / 7) * 7
  const byDate = new Map<string, CalendarEvent[]>()
  for (const e of events) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e])
  const weeks: CalendarDay[][] = []
  for (let i = 0; i < cells; i++) {
    const d = addDays(start, i)
    const date = isoDate(d)
    if (i % 7 === 0) weeks.push([])
    weeks[weeks.length - 1]!.push({ date, day: d.day, inMonth: d.month === month, events: byDate.get(date) ?? [] })
  }
  return weeks
}

/** Which month a calendar opens on: an explicit month, else the picked date's, else the first event's, else today's. */
export function initialMonth(month: unknown, value: unknown, events: CalendarEvent[], today: DayParts): { year: number; month: number } {
  return parseMonth(month)
    ?? (() => { const v = parseDate(value); return v ? { year: v.year, month: v.month } : null })()
    ?? (() => { const e = events[0] && parseDate(events[0].date); return e ? { year: e.year, month: e.month } : null })()
    ?? { year: today.year, month: today.month }
}

export function todayParts(now = new Date()): DayParts {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

/** The new order after moving one item; out-of-range moves return the same order. */
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) return items
  const next = [...items]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item!)
  return next
}

/** A ranking: the bound order where it is valid, then any options it is missing, never duplicates or strangers. */
export function rankOrder(options: unknown, value: unknown): string[] {
  const opts = Array.isArray(options) ? [...new Set(options.map(o => String(o)))] : []
  const bound = Array.isArray(value) ? value.map(v => String(v)).filter(v => opts.includes(v)) : []
  const seen = new Set<string>()
  const ordered = bound.filter(v => (seen.has(v) ? false : (seen.add(v), true)))
  return [...ordered, ...opts.filter(o => !seen.has(o))]
}
