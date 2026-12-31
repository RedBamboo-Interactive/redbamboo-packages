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
  const links = DEFAULT_DIGEST_SOURCES.map(fallback => {
    const source = sources?.find(candidate => candidate.id === fallback.id)
    return source?.url && source.name ? { id: fallback.id, name: source.name, url: source.url } : fallback
  })
  const venice = sources?.find(source => source.id === "venice")
  if (venice?.url && venice.name) links.push({ id: venice.id, name: venice.name, url: venice.url })
  return links
}

function amount(value: number, whole: boolean, listPrice = false): string {
  if (value > 0 && value < 0.01) return "<$0.01"
  if (listPrice && value < 1 && Number(value.toFixed(2)) !== value) return "$" + value.toFixed(3)
  return whole ? "$" + value : "$" + value.toFixed(2)
}

/**
 * A price pair per million tokens, `in / out`: `$4 / $20` when both are whole dollars,
 * otherwise two decimals (`$0.09 / $0.47`), and `<$0.01` for anything under a cent.
 * API list prices below $1 can show a third decimal.
 * `cents` always shows two decimals (`$4.00 / $20.00`).
 */
export function formatDigestPrice(price: ModelDigestPrice | null | undefined, options?: { cents?: boolean; listPrice?: boolean }): string {
  if (!price || !Number.isFinite(price.inputPerM) || !Number.isFinite(price.outputPerM)) return DIGEST_NONE
  const { inputPerM, outputPerM } = price
  const whole = !options?.cents && [inputPerM, outputPerM].every(value => value >= 1 && Number.isInteger(value))
  const list = options?.listPrice && !options.cents
  return amount(inputPerM, whole, list) + " / " + amount(outputPerM, whole, list)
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
  /** Null when the digest has nothing on this provider and tier. */
  entry: ModelDigestEntry | null
  /** The model the row runs: the digest's, else the provider option's own. Null when the tier has none on the provider. */
  model: string | null
  rank: string
  score: string
  /** A local runtime: both prices read Free (`api` and `plan` are then empty). */
  free: boolean
  /** API list price. */
  api: string
  /** The plan's full-week effective price. */
  plan: string
}

/**
 * Whether a digest menu has something to show: at least one entry for its fixed side (the tier in
 * `provider` mode, the provider in `tier` mode). Otherwise a host keeps its plain list.
 */
export function digestCoversMenu({ mode, entries, provider, qualityTier, providerOptions, qualityTierOptions }: {
  mode: ModelDigestMenuMode
  entries: readonly ModelDigestEntry[]
  provider?: string | null
  qualityTier?: string | null
  providerOptions?: readonly SessionConfigOption[]
  qualityTierOptions?: readonly SessionConfigOption[]
}): boolean {
  const fixed = mode === "provider" ? qualityTier : provider
  if (!fixed) return false
  return entries.some(entry => mode === "provider"
    ? sameDigestSlug(qualityTierOptions, fixed, entry.qualityTier)
    : sameDigestSlug(providerOptions, fixed, entry.provider))
}

/**
 * A provider option's `tierModels`, from RedCompute's provider list: each quality tier's model there,
 * named as the provider names it. An older RedCompute only has the tiers of local agents, in `profile`.
 */
export function providerTierModels({ modes, profile, models }: {
  modes?: Readonly<Record<string, string>>
  profile?: { modes?: Readonly<Record<string, string>> } | null
  models?: readonly { id: string; name?: string }[]
}): Record<string, string> {
  return Object.fromEntries(Object.entries(modes ?? profile?.modes ?? {})
    .map(([tier, model]) => [tier, models?.find(candidate => candidate.id === model)?.name || model]))
}

/** The model a provider option runs for a tier, by the tier's value or one of its aliases. */
function tierModel(provider: SessionConfigOption | undefined, tier: Pick<SessionConfigOption, "value" | "aliases">): string | null {
  return Object.entries(provider?.tierModels ?? {}).find(([slug, model]) => model && optionMatches(tier, slug))?.[1] ?? null
}

/**
 * Picker rows. `provider` mode compares one tier across the options (providers); `tier` mode
 * compares the options (tiers) on one provider. A local runtime is `free`. No row is singled out:
 * the numbers are approximations and the best ones often sit within each other's range.
 */
export function deriveModelDigestRows({ mode, entries, options, provider, qualityTier, providerOptions, qualityTierOptions }: {
  mode: ModelDigestMenuMode
  entries: readonly ModelDigestEntry[]
  /** The rows: providers in `provider` mode, tiers in `tier` mode. */
  options: readonly SessionConfigOption[]
  /** The fixed provider, in `tier` mode. */
  provider?: string
  /** The fixed tier, in `provider` mode. */
  qualityTier?: string
  /** Used to resolve the fixed side's aliases. */
  providerOptions?: readonly SessionConfigOption[]
  qualityTierOptions?: readonly SessionConfigOption[]
}): ModelDigestRow[] {
  const fixed = mode === "provider" ? qualityTier : provider
  const relevant = fixed == null ? [] : entries.filter(entry => mode === "provider"
    ? sameDigestSlug(qualityTierOptions, fixed, entry.qualityTier)
    : sameDigestSlug(providerOptions, fixed, entry.provider))
  const fixedOption = fixed == null ? undefined
    : (mode === "provider" ? qualityTierOptions : providerOptions)?.find(option => optionMatches(option, fixed))
  return options.map(option => {
    const entry = relevant.find(candidate => optionMatches(option, mode === "provider" ? candidate.provider : candidate.qualityTier)) ?? null
    return {
      option,
      entry,
      model: entry?.modelLabel ?? (mode === "provider"
        ? fixed == null ? null : tierModel(option, fixedOption ?? { value: fixed })
        : tierModel(fixedOption, option)),
      rank: formatDigestRank(entry?.benchmark?.rank),
      score: formatDigestScore(entry?.benchmark?.score),
      free: !!entry?.local,
      api: entry?.local ? "" : formatDigestPrice(entry?.price, { listPrice: true }),
      plan: entry?.local ? "" : formatDigestPrice(entry?.plan?.effective),
    }
  })
}
