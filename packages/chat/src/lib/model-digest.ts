import type { ModelDigestEntry, ModelDigestPrice, ModelDigestSource, SessionConfigOption } from "../types"

/**
 * Formatting and row derivation for the model digest (BenchLM rank and score, API list price,
 * subscription plan price). Every figure is an approximation; the UI says so next to it.
 */

/** Shown for a value the digest doesn't have: an unmapped model, an unknown price, no plan. */
export const DIGEST_NONE = "–"

/** The two sources, credited with a link wherever their numbers show. The digest's own list wins. */
export const DEFAULT_DIGEST_SOURCES: readonly Pick<ModelDigestSource, "id" | "name" | "url">[] = [
  { id: "benchlm", name: "BenchLM.ai", url: "https://benchlm.ai" },
  { id: "wokey", name: "Wokey", url: "https://wokey.ai/claude-usage-limits" },
]

export function digestSources(sources?: readonly ModelDigestSource[] | null): Pick<ModelDigestSource, "id" | "name" | "url">[] {
  return DEFAULT_DIGEST_SOURCES.map(fallback => {
    const source = sources?.find(candidate => candidate.id === fallback.id)
    return source?.url && source.name ? { id: fallback.id, name: source.name, url: source.url } : fallback
  })
}

function amount(value: number, whole: boolean): string {
  if (value > 0 && value < 0.01) return "<$0.01"
  return whole ? "$" + value : "$" + value.toFixed(2)
}

/**
 * A price pair per million tokens, `in / out`: `$4 / $20` when both are whole dollars,
 * otherwise two decimals (`$0.09 / $0.47`), and `<$0.01` for anything under a cent.
 * `cents` always shows two decimals (`$4.00 / $20.00`).
 */
export function formatDigestPrice(price: ModelDigestPrice | null | undefined, options?: { cents?: boolean }): string {
  if (!price || !Number.isFinite(price.inputPerM) || !Number.isFinite(price.outputPerM)) return DIGEST_NONE
  const { inputPerM, outputPerM } = price
  const whole = !options?.cents && [inputPerM, outputPerM].every(value => value >= 1 && Number.isInteger(value))
  return amount(inputPerM, whole) + " / " + amount(outputPerM, whole)
}

export function formatDigestRank(rank: number | null | undefined): string {
  return rank == null || !Number.isFinite(rank) ? DIGEST_NONE : "#" + Math.round(rank)
}

export function formatDigestScore(score: number | null | undefined): string {
  return score == null || !Number.isFinite(score) ? DIGEST_NONE : String(Math.round(score))
}

/** `78–86`, BenchLM's likely range for the score. */
export function formatDigestInterval(interval: { lower: number; upper: number } | null | undefined): string | null {
  if (!interval || !Number.isFinite(interval.lower) || !Number.isFinite(interval.upper)) return null
  return Math.round(interval.lower) + "–" + Math.round(interval.upper)
}

/** Input and output together: how two prices are compared to find the cheaper one. */
function blended(price: ModelDigestPrice): number {
  return price.inputPerM + price.outputPerM
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** Whether an option (by its value or one of its aliases) stands for a digest slug. */
export function optionMatches(option: Pick<SessionConfigOption, "value" | "aliases">, slug: string): boolean {
  return same(option.value, slug) || !!option.aliases?.some(alias => same(alias, slug))
}

/** Whether `value` (an option value or alias the host uses) and `slug` (the digest's) name the same thing. */
export function sameDigestSlug(options: readonly SessionConfigOption[] | undefined, value: string, slug: string): boolean {
  if (same(value, slug)) return true
  const option = options?.find(candidate => optionMatches(candidate, value))
  return !!option && optionMatches(option, slug)
}

/** Strips a trailing date stamp, as model ids often carry one (`claude-x-20260101`). */
function modelKey(model: string): string {
  return model.toLowerCase().replace(/-\d{8}$/, "")
}

/**
 * The digest entry for what the session runs: its provider and tier, as long as the tier's
 * model is the one running. A model picked by hand falls back to any of the provider's
 * entries for that model. Without a match, null: the numbers of another model aren't shown.
 */
export function findCurrentDigestEntry(entries: readonly ModelDigestEntry[], current: {
  provider?: string | null
  qualityTier?: string | null
  model?: string | null
}, options?: { providerOptions?: readonly SessionConfigOption[]; qualityTierOptions?: readonly SessionConfigOption[] }): ModelDigestEntry | null {
  const { provider, qualityTier, model } = current
  if (!provider) return null
  const onProvider = entries.filter(entry => sameDigestSlug(options?.providerOptions, provider, entry.provider))
  const runs = (entry: ModelDigestEntry) => !model || modelKey(entry.model) === modelKey(model)
  const tier = qualityTier
    ? onProvider.find(entry => sameDigestSlug(options?.qualityTierOptions, qualityTier, entry.qualityTier))
    : undefined
  if (tier && runs(tier)) return tier
  return model ? onProvider.find(runs) ?? null : null
}

export type ModelDigestMenuMode = "provider" | "tier"

/** One row of a digest picker: an option and the cells drawn for it. */
export interface ModelDigestRow {
  option: SessionConfigOption
  /** Null when this provider has no mode for the tier (or this tier no mode on the provider). */
  entry: ModelDigestEntry | null
  rank: string
  score: string
  /** A local runtime: both prices read Free (`api` and `plan` are then empty). */
  free: boolean
  /** API list price. */
  api: string
  /** The plan's full-week effective price. */
  plan: string
  /** The best (lowest) rank among the rows. */
  bestRank: boolean
  /** The lowest plan price among the rows. */
  lowestPlan: boolean
}

/** The options, followed by one plain option for each digest slug none of them stands for. */
export function withDigestOptions(options: readonly SessionConfigOption[] | undefined, slugs: readonly string[]): SessionConfigOption[] {
  const all = [...(options ?? [])]
  for (const slug of slugs) {
    if (!all.some(option => optionMatches(option, slug))) all.push({ value: slug, label: slug })
  }
  return all
}

/**
 * Picker rows. `provider` mode compares one tier across the options (providers); `tier` mode
 * compares the options (tiers) on one provider. A local runtime is `free`. Highlights mark the best
 * rank and the lowest plan price, and only when at least two rows have one to compare.
 */
export function deriveModelDigestRows({ mode, entries, options, provider, qualityTier, highlight = true, providerOptions, qualityTierOptions }: {
  mode: ModelDigestMenuMode
  entries: readonly ModelDigestEntry[]
  /** The rows: providers in `provider` mode, tiers in `tier` mode. */
  options: readonly SessionConfigOption[]
  /** The fixed provider, in `tier` mode. */
  provider?: string
  /** The fixed tier, in `provider` mode. */
  qualityTier?: string
  highlight?: boolean
  /** Used to resolve the fixed side's aliases. */
  providerOptions?: readonly SessionConfigOption[]
  qualityTierOptions?: readonly SessionConfigOption[]
}): ModelDigestRow[] {
  const fixed = mode === "provider" ? qualityTier : provider
  const relevant = fixed == null ? [] : entries.filter(entry => mode === "provider"
    ? sameDigestSlug(qualityTierOptions, fixed, entry.qualityTier)
    : sameDigestSlug(providerOptions, fixed, entry.provider))
  const rows = options.map(option => {
    const entry = relevant.find(candidate => optionMatches(option, mode === "provider" ? candidate.provider : candidate.qualityTier)) ?? null
    return {
      option,
      entry,
      rank: formatDigestRank(entry?.benchmark?.rank),
      score: formatDigestScore(entry?.benchmark?.score),
      free: !!entry?.local,
      api: entry?.local ? "" : formatDigestPrice(entry?.price),
      plan: entry?.local ? "" : formatDigestPrice(entry?.plan?.effective),
      bestRank: false,
      lowestPlan: false,
    }
  })
  if (!highlight) return rows
  const ranked = rows.filter(row => row.entry?.benchmark)
  if (ranked.length > 1) {
    const best = Math.min(...ranked.map(row => row.entry!.benchmark!.rank))
    for (const row of ranked) row.bestRank = row.entry!.benchmark!.rank === best
  }
  const priced = rows.filter(row => row.entry && !row.entry.local && row.entry.plan?.effective)
  if (priced.length > 1) {
    const lowest = Math.min(...priced.map(row => blended(row.entry!.plan!.effective!)))
    for (const row of priced) row.lowestPlan = blended(row.entry!.plan!.effective!) === lowest
  }
  return rows
}

/**
 * When the weekly window resets, said relative to `now` in local time: `tonight` (the same day,
 * 18:00 or later), `today`, `tomorrow`, else the short weekday. `time` is the local clock time.
 */
export function describeDigestReset(resetsAt: string | null | undefined, now = new Date(), locale?: string): {
  day: "tonight" | "today" | "tomorrow" | "weekday"
  weekday: string
  time: string
} | null {
  if (!resetsAt) return null
  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return null
  const dayNumber = (value: Date) => Math.round(new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime() / 86_400_000)
  const days = dayNumber(date) - dayNumber(now)
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date)
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date)
  const day = days === 0 ? (date.getHours() >= 18 ? "tonight" : "today") : days === 1 ? "tomorrow" : "weekday"
  return { day, weekday, time }
}
