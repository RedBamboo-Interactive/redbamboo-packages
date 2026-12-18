import { useEffect, useState } from "react"
import { Button, cn } from "@redbamboo/ui"
import type { ModelDigest, ModelDigestClient, ModelDigestEntry, ModelDigestSource } from "../types"
import { useUiText } from "../localization"
import {
  describeDigestReset, formatDigestInterval, formatDigestPrice, formatDigestRank, formatDigestScore,
  type ModelDigestRow,
} from "../lib/model-digest"
import { usageToneColor } from "../lib/provider-usage"
import { Bar, SectionLabel, Tile } from "./session-info-panels"
import { DigestOptionIcon, DigestSourceLinks } from "./model-digest-menu"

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
  return (
    <span data-slot="model-digest-rank-badge" title={t("digest.rankBadge", { rank })}
      className="-mr-1 inline-flex h-4 shrink-0 items-center rounded bg-overlay-10 px-1 text-[10px] tabular-nums text-contrast">
      {rank}
    </span>
  )
}

const CATEGORIES = ["coding", "agentic", "reasoning"] as const

function PriceRow({ label, value, strong, slot }: { label: string; value: string; strong?: boolean; slot: string }) {
  return (
    <div data-slot={slot} className="flex items-baseline justify-between gap-3 text-xs">
      <span className={strong ? "font-medium text-contrast" : "text-text-muted"}>{label}</span>
      <span className={cn("tabular-nums", strong ? "text-base font-semibold text-contrast" : slot === "model-digest-api-price" && "text-text-muted")}>
        {value}
      </span>
    </div>
  )
}

/**
 * The session model's digest on the Settings tab: rank, score and categories on the left; list,
 * plan and at-your-pace prices on the right. Rows whose data is null are left out, and a tile
 * with nothing to show is not drawn.
 */
export function ModelDigestDetails({ entry, totalRanked, sources, now }: {
  entry: ModelDigestEntry
  totalRanked: number | null
  sources?: readonly ModelDigestSource[] | null
  now?: Date
}) {
  const { t } = useUiText()
  const { benchmark, price, plan, local } = entry
  const pace = plan?.pace
  const range = formatDigestInterval(benchmark?.interval)
  const categories = CATEGORIES.flatMap(key => {
    const category = benchmark?.categories?.[key]
    return category ? [{ key, ...category }] : []
  })
  // The browser's locale for the clock time, as the Usage tab's reset times use.
  const reset = describeDigestReset(pace?.resetsAt, now)
  const categoryLabels = { coding: t("digest.coding"), agentic: t("digest.agentic"), reasoning: t("digest.reasoning") }
  const hasPrice = local || !!price || !!plan?.effective || !!pace?.effective

  if (!benchmark && !hasPrice) return null
  const score = benchmark && [
    range ? t("digest.scoreLikely", { score: formatDigestScore(benchmark.score), range }) : t("digest.scoreOnly", { score: formatDigestScore(benchmark.score) }),
    benchmark.evidence === "estimated" ? t("digest.estimated") : null,
  ].filter(Boolean).join(" · ")

  return (
    <div className="mt-4" data-slot="model-digest-details">
      <SectionLabel trailing={
        <span className="text-[11px] text-text-muted">{t("digest.approximations")} · <DigestSourceLinks sources={sources} /></span>
      }>
        {entry.modelLabel}
      </SectionLabel>
      <div className={cn("grid grid-cols-1 gap-2.5", benchmark && hasPrice && "min-[480px]:grid-cols-2")}>
        {benchmark && (
          <Tile className="flex min-w-0 flex-col gap-2.5 py-3" data-slot="model-digest-rank-tile">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-[11px] text-text-muted">{t("digest.rank")}</span>
              <span className="text-[11px] tabular-nums text-text-muted" data-slot="model-digest-score-line">{score}</span>
            </div>
            <span className="-mt-1.5 text-2xl font-semibold tabular-nums text-contrast">
              {formatDigestRank(benchmark.rank)}
              {totalRanked != null && <>{" "}<span className="text-xs font-normal text-text-muted">{t("digest.rankOf", { total: totalRanked })}</span></>}
            </span>
            {categories.length > 0 && (
              <div className="flex flex-col gap-1.5 text-xs">
                {categories.map(category => (
                  <div key={category.key} data-slot="model-digest-category" data-category={category.key}
                    className="grid grid-cols-[4.5rem_minmax(0,1fr)_3.5rem] items-center gap-2">
                    <span className="truncate text-text-muted">{categoryLabels[category.key]}</span>
                    <Bar pct={category.score} />
                    <span className="text-right tabular-nums">
                      {formatDigestScore(category.score)} <span className="text-text-muted">{formatDigestRank(category.rank)}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Tile>
        )}
        {hasPrice && (
          <Tile className="flex min-w-0 flex-col gap-2 py-3" data-slot="model-digest-price-tile">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[11px] text-text-muted">{t("digest.pricePerMillion")}</span>
              <span className="text-[11px] text-text-muted">{t("digest.inOut")}</span>
            </div>
            {local ? (
              <PriceRow slot="model-digest-local-price" label={t("digest.runsLocally")} value={t("digest.free")} />
            ) : (
              <>
                {price && <PriceRow slot="model-digest-api-price" label={t("digest.apiKey")} value={formatDigestPrice(price, { cents: true })} />}
                {plan?.effective && (
                  <PriceRow slot="model-digest-plan-price" label={t("digest.planFullWeek", { plan: plan.label })} value={formatDigestPrice(plan.effective)} />
                )}
                {pace?.effective && (
                  <PriceRow slot="model-digest-pace-price" label={t("digest.atYourPace")} value={formatDigestPrice(pace.effective)} strong />
                )}
                {pace && (
                  <div className="mt-auto flex flex-col gap-1" data-slot="model-digest-pace">
                    <Bar pct={pace.usedPercent} color={usageToneColor(pace.usedPercent)} />
                    <div className="flex flex-wrap justify-between gap-x-3 text-[10px] text-text-muted">
                      <span>{t("digest.weekUsed", { percent: Math.round(pace.usedPercent) })}</span>
                      {reset && <span>{t("digest.resets", reset)}</span>}
                    </div>
                  </div>
                )}
              </>
            )}
          </Tile>
        )}
      </div>
    </div>
  )
}

// Icon, provider, model, rank, score, plan, switch. Below 480 px the model goes under the
// provider's name and the Score column is dropped.
const OTHER_COLUMNS = "grid-cols-[1.25rem_minmax(0,1fr)_2.25rem_auto_3.75rem] min-[480px]:grid-cols-[1.25rem_6.5rem_minmax(0,1fr)_2.25rem_2rem_6.5rem_4rem]"

/**
 * "<Tier> on your other providers": the session's tier on each other configured provider, with a
 * Switch that changes the session's provider. Without `onSwitch`, no Switch is drawn.
 */
export function ModelDigestOtherProviders({ tierLabel, rows, onSwitch, canSwitch, switching }: {
  tierLabel: string
  rows: readonly ModelDigestRow[]
  onSwitch?: (row: ModelDigestRow) => void
  /** Whether this provider can be switched to. Default: every row. */
  canSwitch?: (row: ModelDigestRow) => boolean
  switching?: boolean
}) {
  const { t } = useUiText()
  if (!rows.length) return null
  const muted = "text-text-muted"
  return (
    <div className="mt-4" data-slot="model-digest-other-providers">
      <SectionLabel>{t("digest.otherProviders", { tier: tierLabel })}</SectionLabel>
      <div aria-hidden="true" className={cn("grid items-center gap-x-2 border-b border-overlay-6 pb-1 text-[10px] text-text-muted min-[480px]:gap-x-2.5", OTHER_COLUMNS)}>
        <span /><span />
        <span className="hidden min-[480px]:block">{t("digest.model")}</span>
        <span className="text-right">{t("digest.rank")}</span>
        <span className="hidden text-right min-[480px]:block">{t("digest.score")}</span>
        <span className="text-right">{t("digest.onYourPlan")}</span>
        <span />
      </div>
      {rows.map((row, index) => {
        const entry = row.entry!
        const model = entry.local ? t("digest.localModel", { model: entry.modelLabel }) : entry.modelLabel
        const switchable = onSwitch && (canSwitch?.(row) ?? true)
        return (
          <div key={row.option.value} data-slot="model-digest-other-row" data-value={row.option.value}
            className={cn("grid items-center gap-x-2 py-1.5 text-xs min-[480px]:gap-x-2.5", OTHER_COLUMNS,
              index < rows.length - 1 && "border-b border-overlay-6")}>
            <DigestOptionIcon option={row.option} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{row.option.label}</span>
              <span className="truncate text-[11px] text-text-muted min-[480px]:hidden">{model}</span>
            </span>
            <span className="hidden truncate text-text-muted min-[480px]:block" title={model}>{model}</span>
            <span data-slot="model-digest-rank" className={cn("text-right tabular-nums",
              row.bestRank ? "font-medium text-accent-teal" : !entry.benchmark && muted)}>{row.rank}</span>
            <span data-slot="model-digest-score" className="hidden text-right tabular-nums text-text-muted min-[480px]:block">{row.score}</span>
            <span data-slot="model-digest-plan" className={cn("truncate text-right tabular-nums",
              row.lowestPlan ? "font-medium text-accent-teal" : (row.free || !entry.plan?.effective) && muted)}>
              {row.free ? t("digest.free") : row.plan}
            </span>
            {switchable ? (
              <Button type="button" size="xs" variant={entry.benchmark ? "secondary" : "ghost"} disabled={switching}
                data-slot="model-digest-switch" aria-label={t("digest.switchTo", { provider: row.option.label })}
                onClick={() => onSwitch(row)}
                className={cn("justify-self-end", entry.benchmark ? "font-medium text-contrast" : "text-text-muted")}>
                {t("digest.switch")}
              </Button>
            ) : <span />}
          </div>
        )
      })}
    </div>
  )
}
