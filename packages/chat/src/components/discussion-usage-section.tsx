import { cn } from "@redbamboo/ui"
import type { ModelDigestPlan, ModelDigestSource } from "../types"
import { useUiText } from "../localization"
import { digestSources } from "../lib/model-digest"
import {
  formatUsageCost, formatUsagePercent, formatUsageWholeCost, groupUsagePercent,
  type DiscussionUsageShares, type UsageSessionShare,
} from "../lib/discussion-usage"
import { MorphSpinner } from "./morph-spinner"
import { SectionLabel, Tile } from "./session-info-panels"

type Translate = ReturnType<typeof useUiText>["t"]

function knownCost(item: UsageSessionShare): number | null {
  const cost = item.session.costUsd
  return cost != null && Number.isFinite(cost) && cost >= 0 ? cost : null
}

function sumCosts(items: readonly UsageSessionShare[]): number | null {
  return items.reduce<number | null>((sum, item) => {
    const cost = knownCost(item)
    return cost == null ? sum : (sum ?? 0) + cost
  }, null)
}

/** The headline and sub-line of the Overview's Usage tile. Null when nothing is known. */
export function discussionUsageGlance(shares: DiscussionUsageShares, t: Translate): { value: string; sub: string | null } | null {
  const delegations = shares.sessions.filter(item => item.session.role === "delegated").length
  const count = delegations ? t("usage.delegations", { count: delegations }) : null
  if (shares.plans.length) {
    // The first plan (the current session's) heads the tile; any others lead the sub-line.
    const [value, ...others] = shares.plans.map(line => t("usage.overviewShare", { percent: formatUsagePercent(line.percent), plan: line.label }))
    const cost = shares.totalCostUsd != null ? t("usage.overviewCost", { cost: formatUsageCost(shares.totalCostUsd) }) : null
    return { value, sub: [...others, cost, count].filter(Boolean).join(" · ") || null }
  }
  if (shares.totalCostUsd == null) return null
  return { value: formatUsageCost(shares.totalCostUsd), sub: [t("usage.atApiPrices"), count].filter(Boolean).join(" · ") }
}

/** The plan's name over its subscription windows, with its price and its week's API value. */
export function planUsageSummary(plan: Pick<ModelDigestPlan, "monthlyUsd" | "weeklyApiValueUsd">, t: Translate): string {
  return t("usage.planHeader", { monthly: formatUsageWholeCost(plan.monthlyUsd), weekly: formatUsageWholeCost(plan.weeklyApiValueUsd) })
}

function Headline({ shares }: { shares: DiscussionUsageShares }) {
  const { t } = useUiText()
  const total = shares.totalCostUsd
  const totalBlock = (
    <div className="flex shrink-0 flex-col text-right" data-slot="discussion-usage-total">
      <span className="text-lg font-semibold tabular-nums text-contrast">{total != null ? formatUsageCost(total) : "--"}</span>
      <span className="text-[11px] text-text-muted">{t("usage.atApiPrices")}</span>
    </div>
  )

  // API keys only, or no digest: the dollar total is the headline.
  if (!shares.plans.length) {
    return (
      <div className="flex flex-col" data-slot="discussion-usage-total">
        <span className="text-2xl font-semibold tabular-nums text-contrast">{total != null ? formatUsageCost(total) : "--"}</span>
        <span className="text-[11px] text-text-muted">{t("usage.atApiPrices")}</span>
      </div>
    )
  }

  // One plan: the share over what it is a share of.
  if (shares.plans.length === 1 && shares.apiKeyCostUsd == null) {
    const [line] = shares.plans
    return (
      <div className="flex items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col" data-slot="discussion-usage-plan" data-plan={line.slug}>
          <span className="text-2xl font-semibold tabular-nums text-contrast">{t("usage.share", { percent: formatUsagePercent(line.percent) })}</span>
          <span className="text-[11px] text-text-muted">{t("usage.ofPlanWeek", { plan: line.label })}</span>
        </div>
        {totalBlock}
      </div>
    )
  }

  // Several plans: one line each, and API-key spend stays in dollars.
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
        {shares.plans.map(line => (
          <div key={line.slug} className="contents" data-slot="discussion-usage-plan" data-plan={line.slug}>
            <span className="text-lg font-semibold tabular-nums text-contrast">{t("usage.share", { percent: formatUsagePercent(line.percent) })}</span>
            <span className="truncate text-[11px] text-text-muted">{t("usage.ofPlanWeek", { plan: line.label })}</span>
          </div>
        ))}
        {shares.apiKeyCostUsd != null && (
          <div className="contents" data-slot="discussion-usage-api-key">
            <span className="text-sm font-semibold tabular-nums text-contrast">{formatUsageCost(shares.apiKeyCostUsd)}</span>
            <span className="truncate text-[11px] text-text-muted">{t("usage.paidOnApiKeys")}</span>
          </div>
        )}
      </div>
      {totalBlock}
    </div>
  )
}

function Row({ label, model, cost, percent, showPercent, muted, slot, title }: {
  label: React.ReactNode
  model?: string | null
  cost: number | null
  percent: number | null
  showPercent: boolean
  muted?: boolean
  slot: string
  title?: string
}) {
  return (
    <div data-slot={slot} title={title}
      className={cn("grid items-baseline gap-2",
        showPercent ? "grid-cols-[minmax(0,1fr)_minmax(0,8rem)_4.5rem_3.5rem]" : "grid-cols-[minmax(0,1fr)_minmax(0,8rem)_4.5rem]",
        muted ? "py-0.5" : "py-1")}>
      {label}
      <span className="truncate text-text-muted" data-slot="discussion-usage-model">{model ?? ""}</span>
      <span className={cn("text-right tabular-nums", muted && "text-text-muted")} data-slot="discussion-usage-cost">
        {cost != null ? formatUsageCost(cost) : "--"}
      </span>
      {showPercent && (
        <span className="text-right tabular-nums text-text-muted" data-slot="discussion-usage-percent">
          {percent != null ? formatUsagePercent(percent) : ""}
        </span>
      )}
    </div>
  )
}

/**
 * The Usage tab's first card: the discussion's share of its subscription weeks, delegations
 * included, with the dollar total at API prices, then one row per session. Without plans
 * (API keys only, or no digest) it shows dollars only.
 */
export function DiscussionUsageCard({ shares, discussion, loading, failed, sources, onNavigate }: {
  shares: DiscussionUsageShares
  /** The host passed the discussion's sessions: titled for the discussion and its delegations. */
  discussion: boolean
  /** The delegated sessions are still loading. */
  loading?: boolean
  /** The delegated sessions couldn't be loaded. */
  failed?: boolean
  sources?: readonly ModelDigestSource[] | null
  /** A delegated session's link was followed. */
  onNavigate?: () => void
}) {
  const { t } = useUiText()
  const current = shares.sessions.filter(item => item.session.role === "current")
  const delegated = shares.sessions.filter(item => item.session.role === "delegated")
  const showPercent = shares.plans.length > 0
  const wokey = digestSources(sources).find(source => source.id === "wokey")
  const planTitle = (item: UsageSessionShare) => item.plan ? t("usage.ofPlanWeek", { plan: item.plan.label }) : undefined
  const notes = [
    shares.estimated ? t("usage.estimated") : null,
    shares.unavailableCount > 0 ? t("usage.unavailable", { count: shares.unavailableCount }) : null,
    failed ? t("usage.delegationsFailed") : null,
  ].filter(Boolean)

  return (
    <div data-slot="discussion-usage" data-plans={shares.plans.length}>
      <SectionLabel trailing={showPercent && wokey ? (
        <span className="text-[11px] text-text-muted" data-slot="discussion-usage-source">
          {t("usage.approximation")} · {t("usage.planValue")}{" "}
          <a href={wokey.url} target="_blank" rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-foreground focus-visible:text-foreground focus-visible:outline-none">
            {wokey.name}<span className="sr-only"> {t("opensInANewTab")}</span>
          </a>
        </span>
      ) : undefined}>
        {discussion ? t("usage.discussionTitle") : t("usage.sessionTitle")}
      </SectionLabel>
      <Tile className="px-4 py-3" data-slot="discussion-usage-card">
        <Headline shares={shares} />
        <div className="mt-3 border-t border-overlay-6 pt-2.5 text-xs" data-slot="discussion-usage-rows">
          {current.map((item, index) => (
            <Row key={"current:" + index} slot="discussion-usage-current" showPercent={showPercent} title={planTitle(item)}
              label={<span className="truncate text-contrast">{t("usage.thisSession")}</span>}
              model={item.modelLabel} cost={knownCost(item)} percent={item.percent} />
          ))}
          {delegated.length > 0 && (
            <>
              <Row slot="discussion-usage-delegated" showPercent={showPercent}
                label={<span className="truncate text-contrast">{t("usage.delegated", { count: delegated.length })}</span>}
                cost={sumCosts(delegated)} percent={groupUsagePercent(delegated)} />
              <div className="pl-3">
                {delegated.map((item, index) => {
                  const name = item.session.title || t("usage.untitledSession")
                  return (
                    <Row key={(item.session.sessionId ?? "") + ":" + index} slot="discussion-usage-delegated-session" muted
                      showPercent={showPercent} title={planTitle(item)}
                      label={item.session.href ? (
                        <a href={item.session.href} onClick={onNavigate} title={name}
                          className="truncate text-primary underline-offset-2 hover:underline">{name}</a>
                      ) : <span className="truncate" title={name}>{name}</span>}
                      model={item.modelLabel} cost={knownCost(item)} percent={item.percent} />
                  )
                })}
              </div>
            </>
          )}
          {loading && (
            <div className="flex items-center gap-1.5 py-1 text-[11px] text-text-muted" data-slot="discussion-usage-loading">
              <MorphSpinner color="var(--muted-foreground)" />
              {t("usage.loadingDelegations")}
            </div>
          )}
        </div>
        {notes.length > 0 && (
          <p className="mt-2 text-[11px] text-text-muted" data-slot="discussion-usage-notes">{notes.join(" ")}</p>
        )}
      </Tile>
    </div>
  )
}
