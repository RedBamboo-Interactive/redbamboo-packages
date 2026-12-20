import { useEffect, useState } from "react"
import { cn } from "@redbamboo/ui"
import type { ModelDigest, ModelDigestClient, ModelDigestEntry, ModelDigestSource } from "../types"
import { useUiText } from "../localization"
import { formatDigestInterval, formatDigestPrice, formatDigestRank, formatDigestScore } from "../lib/model-digest"
import { Bar, SectionLabel, Tile } from "./session-info-panels"
import { DigestSourceLinks } from "./model-digest-menu"

/**
 * Loads the digest once each time `open` turns true and aborts the request when it turns false.
 * Null until it has loaded, and on any failure: a host then shows nothing of it.
 * Pass a stable client; a new one reloads.
 */
export function useModelDigest(client: ModelDigestClient | undefined, open: boolean): ModelDigest | null {
  const [digest, setDigest] = useState<ModelDigest | null>(null)
  useEffect(() => {
    setDigest(null)
    if (!client || !open) return
    const controller = new AbortController()
    client.load(controller.signal).then(result => {
      if (!controller.signal.aborted && Array.isArray(result?.entries)) setDigest(result)
    }).catch(() => {})
    return () => controller.abort()
  }, [client, open])
  return digest
}

/** The rank badge inside the hero's provider · model chip. */
export function DigestRankBadge({ entry }: { entry: ModelDigestEntry }) {
  const { t } = useUiText()
  if (!entry.benchmark) return null
  const rank = formatDigestRank(entry.benchmark.rank)
  const base = entry.benchmark.baseModel
  return (
    <span data-slot="model-digest-rank-badge" title={[base, t("digest.rankBadge", { rank })].filter(Boolean).join(" · ")}
      className="-mr-1 inline-flex h-4 shrink-0 items-center rounded bg-overlay-10 px-1 text-[10px] tabular-nums text-contrast">
      {base && t("digest.baseModel") + " "}{rank}
    </span>
  )
}

const CATEGORIES = ["coding", "agentic", "reasoning"] as const

/**
 * The session model's digest on the Usage tab, in one card: rank and score, the three category
 * bars, and the price (the plan's full-week price as the headline, the API key price under it).
 * Without a plan the API key price is the headline; a local model is Free. Without a benchmark
 * only the price is drawn. Below 480 px the categories go under the rank and price.
 */
export function ModelDigestDetails({ entry, totalRanked, sources, className }: {
  entry: ModelDigestEntry
  totalRanked: number | null
  sources?: readonly ModelDigestSource[] | null
  /** Replaces the default top margin. */
  className?: string
}) {
  const { t } = useUiText()
  const { benchmark, price, plan, local } = entry
  const range = formatDigestInterval(benchmark?.interval)
  const categories = CATEGORIES.flatMap(key => {
    const category = benchmark?.categories?.[key]
    return category ? [{ key, ...category }] : []
  })
  const categoryLabels = { coding: t("digest.coding"), agentic: t("digest.agentic"), reasoning: t("digest.reasoning") }
  const planPrice = !local && plan?.effective ? plan.effective : null
  const priced = local
    ? { label: t("digest.runsLocally"), headline: t("digest.free"), api: null }
    : planPrice
      ? { label: t("digest.perMillion", { label: plan!.label }), headline: formatDigestPrice(planPrice), api: price ? formatDigestPrice(price, { listPrice: true }) : null }
      : price
        ? { label: t("digest.perMillion", { label: t("digest.apiKey") }), headline: formatDigestPrice(price, { listPrice: true }), api: null }
        : null

  if (!benchmark && !priced) return null
  const score = benchmark && [
    range ? t("digest.scoreLikely", { score: formatDigestScore(benchmark.score), range }) : t("digest.scoreOnly", { score: formatDigestScore(benchmark.score) }),
    benchmark.evidence === "estimated" ? t("digest.estimated") : null,
  ].filter(Boolean).join(" · ")
  const columns = !!benchmark && !!priced

  return (
    <div className={className ?? "mt-4"} data-slot="model-digest-details">
      <SectionLabel trailing={
        <span className="text-[11px] text-text-muted">{t("digest.approximations")} · <DigestSourceLinks sources={sources} /></span>
      }>
        {entry.modelLabel}
      </SectionLabel>
      <Tile data-slot="model-digest-card" className={cn("grid items-center gap-x-5 gap-y-3 px-4 py-3",
        columns ? "grid-cols-[minmax(0,1fr)_auto] min-[480px]:grid-cols-[9rem_minmax(0,1fr)_11.5rem] min-[480px]:gap-5"
          : benchmark ? "grid-cols-1 min-[480px]:grid-cols-[9rem_minmax(0,1fr)] min-[480px]:gap-5" : "grid-cols-1")}>
        {benchmark && (
          <div className="flex min-w-0 flex-col" data-slot="model-digest-rank">
            {benchmark.baseModel && (
              <span className="text-[11px] text-text-muted">{t("digest.baseModel")} · {benchmark.baseModel}</span>
            )}
            <span className="text-2xl font-semibold tabular-nums text-contrast">
              {formatDigestRank(benchmark.rank)}
              {totalRanked != null && <>{" "}<span className="text-xs font-normal text-text-muted">{t("digest.rankOf", { total: totalRanked })}</span></>}
            </span>
            <span className="whitespace-nowrap text-[11px] tabular-nums text-text-muted" data-slot="model-digest-score-line">{score}</span>
          </div>
        )}
        {benchmark && (
          <div data-slot="model-digest-categories"
            className={cn("flex min-w-0 flex-col gap-1.5 border-t border-overlay-6 pt-3 text-xs min-[480px]:border-t-0 min-[480px]:pt-0",
              columns
                ? "order-last col-span-2 min-[480px]:order-none min-[480px]:col-span-1 min-[480px]:border-x min-[480px]:px-5"
                : "min-[480px]:border-l min-[480px]:pl-5",
              !categories.length && "hidden min-[480px]:flex")}>
            {categories.map(category => (
              <div key={category.key} data-slot="model-digest-category" data-category={category.key}
                className="grid grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-2">
                <span className="truncate text-text-muted">{categoryLabels[category.key]}</span>
                <Bar pct={category.score} />
                <span className="text-right tabular-nums">
                  {formatDigestScore(category.score)} <span className="text-text-muted">{formatDigestRank(category.rank)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        {priced && (
          <div data-slot="model-digest-price" className={cn("flex min-w-0 flex-col gap-1", columns && "text-right")}>
            <span className="text-[11px] text-text-muted" data-slot="model-digest-price-label">{priced.label}</span>
            <span className="text-lg font-semibold tabular-nums text-contrast" data-slot="model-digest-price-headline">{priced.headline}</span>
            {priced.api && (
              <span className="text-[11px] tabular-nums text-text-muted" data-slot="model-digest-api-price">
                {t("digest.apiKeyPrice", { price: priced.api })}
              </span>
            )}
          </div>
        )}
      </Tile>
    </div>
  )
}
