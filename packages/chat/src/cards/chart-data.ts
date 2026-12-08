/*
 * Data shaping for leaf-cards charts, kept free of React and Recharts so it is testable and cheap to load.
 *
 * Agents write charts positionally and cards stream, so every input may be partial, ragged or wrong-typed. Each
 * function here turns whatever arrived into something safe to draw, never throws, and never invents a value:
 * a missing point stays a gap.
 */

/** Categorical series are capped: a seventh line or column set is never a generated colour. */
export const MAX_SERIES = 6
/** A donut shows at most this many parts; past it the smallest fold into "Other". */
export const MAX_PARTS = 6

const str = (value: unknown) => (value == null ? "" : String(value))
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

export type ChartRow = { label: string } & Record<`s${number}`, number | null>

export interface SeriesData {
  rows: ChartRow[]
  names: string[]
  keys: `s${number}`[]
}

/**
 * Parallel labels and series (a list of value lists) into chart rows. A flat list of numbers is read as one
 * series. Each series is cut or padded to the labels; anything that is not a finite number is a gap.
 */
export function seriesData(labels: unknown, series: unknown, names?: unknown): SeriesData {
  const xs = Array.isArray(labels) ? labels.map(str) : []
  let lists: unknown[] = Array.isArray(series) ? series : []
  if (lists.length > 0 && lists.every(v => !Array.isArray(v))) lists = [lists]
  lists = lists.filter(Array.isArray).slice(0, MAX_SERIES)
  const given = Array.isArray(names) ? names.map(str) : []
  const keys = lists.map((_, i) => `s${i}` as const)
  const rows = xs.map((label, x) => {
    const row: ChartRow = { label }
    lists.forEach((list, i) => { row[keys[i]!] = num((list as unknown[])[x]) })
    return row
  })
  return { rows, keys, names: lists.map((_, i) => given[i]?.trim() || `Series ${i + 1}`) }
}

export interface Part {
  name: string
  value: number
  /** 0..1 of the positive total. */
  share: number
  other?: boolean
}

/**
 * Parallel labels and values into donut parts: only positive finite values count. Past MAX_PARTS, the largest
 * MAX_PARTS - 1 keep their place and the rest become one "Other" part at the end.
 */
export function parts(labels: unknown, values: unknown): Part[] {
  const names = Array.isArray(labels) ? labels.map(str) : []
  const vals = Array.isArray(values) ? values : []
  const kept = names
    .map((name, i) => ({ name, value: num(vals[i]) ?? 0, index: i }))
    .filter(p => p.value > 0)
  const total = kept.reduce((sum, p) => sum + p.value, 0)
  if (total <= 0) return []
  let shown = kept
  let other = 0
  if (kept.length > MAX_PARTS) {
    const largest = new Set([...kept].sort((a, b) => b.value - a.value || a.index - b.index).slice(0, MAX_PARTS - 1).map(p => p.index))
    shown = kept.filter(p => largest.has(p.index))
    other = kept.filter(p => !largest.has(p.index)).reduce((sum, p) => sum + p.value, 0)
  }
  const out: Part[] = shown.map(p => ({ name: p.name, value: p.value, share: p.value / total }))
  if (other > 0) out.push({ name: "Other", value: other, share: other / total, other: true })
  return out
}

/** Finite numbers only, for a sparkline; fewer than two points draw nothing. */
export function trendPoints(values: unknown): number[] {
  return Array.isArray(values) ? values.map(num).filter((v): v is number => v !== null) : []
}

/** A sparkline path in a 100 x 24 box, or null when there is nothing to draw. */
export function sparklinePath(values: number[]): { d: string; end: [number, number] } | null {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pad = 2
  const points = values.map((v, i): [number, number] => [
    (i / (values.length - 1)) * 100,
    pad + (1 - (v - min) / span) * (24 - pad * 2),
  ])
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${round(x)} ${round(y)}`).join(" ")
  return { d, end: points[points.length - 1]! }
}

const round = (n: number) => Math.round(n * 100) / 100

const full = new Intl.NumberFormat("en", { maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

/** A value as people read it, with the card's unit appended the way BarChart always has. */
export function formatValue(value: number | null | undefined, unit?: string): string {
  if (value == null || !Number.isFinite(value)) return "–"
  return `${full.format(value)}${unit ?? ""}`
}

/** Axis ticks: in full under 10,000, compact from there. */
export function formatTick(value: number): string {
  return Math.abs(value) >= 10_000 ? compact.format(value) : full.format(value)
}

export function formatShare(share: number): string {
  return `${Math.round(share * 100)}%`
}

/** A progress value against its maximum, clamped, as 0..1. */
export function progressRatio(value: unknown, max: unknown): number {
  const v = num(value) ?? 0
  const m = num(max) ?? 100
  if (m <= 0) return 0
  return Math.min(1, Math.max(0, v / m))
}

/**
 * What the middle of a donut says. A total of shares ("100 %") says nothing, so when the unit is a percentage the
 * centre names the largest part instead; otherwise it is the total.
 */
export function donutCentre(shown: Part[], unit?: string): { value: string; caption: string } | null {
  if (shown.length === 0) return null
  if ((unit ?? "").trim() === "%") {
    const top = shown.reduce((a, b) => (b.value > a.value ? b : a))
    return { value: formatValue(top.value, unit), caption: top.name }
  }
  return { value: formatValue(shown.reduce((sum, p) => sum + p.value, 0), unit), caption: "total" }
}
