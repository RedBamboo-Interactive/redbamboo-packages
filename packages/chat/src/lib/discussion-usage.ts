import type { DiscussionUsage, ModelDigest, ModelDigestEntry, ModelDigestPlan, SessionConfigOption, SessionStats, UsageSessionCost } from "../types"
import { findCurrentDigestEntry, sameDigestSlug } from "./model-digest.ts"

/**
 * A discussion's share of its subscription weeks: each session's API-equivalent cost divided by
 * the weekly API value of the plan its provider runs on (Wokey's figure, from the model digest).
 * An approximation, and the UI says so.
 */

export interface DigestSlugOptions {
  /** Resolve a host's provider value to the digest's slug through the option aliases. */
  providerOptions?: readonly SessionConfigOption[]
  qualityTierOptions?: readonly SessionConfigOption[]
}

/** One plan's line: how much of its week the sessions on it used. */
export interface UsagePlanShare {
  slug: string
  label: string
  monthlyUsd: number
  weeklyApiValueUsd: number
  /** Percent of the plan's week, 0–100+. */
  percent: number
  costUsd: number
}

export interface UsageSessionShare {
  session: UsageSessionCost
  /** The plan the session counts against; null for an API key, or without a digest. */
  plan: ModelDigestPlan | null
  /** Percent of its plan's week; null without a plan or a cost. */
  percent: number | null
  /** The digest's label for the session's model when it matches, else the raw model. */
  modelLabel: string | null
}

export interface DiscussionUsageShares {
  /** One per plan, in the order sessions first reach them (the current session's first). */
  plans: UsagePlanShare[]
  /** Spend by sessions with a cost and no plan; null when there is none. */
  apiKeyCostUsd: number | null
  /** Every known cost added up; null when no session has one. */
  totalCostUsd: number | null
  sessions: UsageSessionShare[]
  /** Whether any cost in the totals is an estimate. */
  estimated: boolean
  /** Sessions without a cost, the host's unavailable ones included. */
  unavailableCount: number
}

/**
 * The plan a session counts against: the digest entry for its provider and tier when that has a
 * plan; otherwise the provider's plan when every tier on it agrees on the weekly value (Claude and
 * Codex do; Antigravity's Carbon and Neon don't); otherwise none.
 */
export function findSessionPlan(entries: readonly ModelDigestEntry[], session: Pick<UsageSessionCost, "provider" | "qualityTier">,
  options?: DigestSlugOptions): ModelDigestPlan | null {
  const { provider, qualityTier } = session
  if (!provider) return null
  const planned = entries.filter(entry => entry.plan && Number.isFinite(entry.plan.weeklyApiValueUsd) && entry.plan.weeklyApiValueUsd > 0
    && sameDigestSlug(options?.providerOptions, provider, entry.provider))
  const tier = qualityTier ? planned.find(entry => sameDigestSlug(options?.qualityTierOptions, qualityTier, entry.qualityTier)) : undefined
  if (tier) return tier.plan
  const values = new Set(planned.map(entry => entry.plan!.weeklyApiValueUsd))
  return values.size === 1 ? planned[0].plan : null
}

function usable(cost: number | null | undefined): cost is number {
  return cost != null && Number.isFinite(cost) && cost >= 0
}

/**
 * Shares for every session, grouped by plan. A session with a cost and no plan counts as API-key
 * spend, in dollars; one without a cost is unavailable. Without a digest every cost is API-key
 * spend: the host then shows dollars only.
 */
export function computeDiscussionUsageShares(usage: DiscussionUsage, digest: Pick<ModelDigest, "entries"> | null | undefined,
  options?: DigestSlugOptions): DiscussionUsageShares {
  const entries = digest?.entries ?? []
  const plans = new Map<string, UsagePlanShare>()
  let apiKey: number | null = null
  let total: number | null = null
  let estimated = false
  let unavailable = Math.max(0, usage.unavailableCount || 0)

  const sessions = usage.sessions.map((session): UsageSessionShare => {
    const plan = findSessionPlan(entries, session, options)
    const entry = session.provider
      ? findCurrentDigestEntry(entries, { provider: session.provider, qualityTier: session.qualityTier, model: session.model }, options)
      : null
    const modelLabel = entry?.modelLabel ?? session.model ?? null
    if (!usable(session.costUsd)) {
      unavailable++
      return { session, plan, percent: null, modelLabel }
    }
    const cost = session.costUsd
    total = (total ?? 0) + cost
    if (session.costEstimated) estimated = true
    if (!plan) {
      apiKey = (apiKey ?? 0) + cost
      return { session, plan, percent: null, modelLabel }
    }
    const line = plans.get(plan.slug) ?? {
      slug: plan.slug, label: plan.label, monthlyUsd: plan.monthlyUsd, weeklyApiValueUsd: plan.weeklyApiValueUsd, percent: 0, costUsd: 0,
    }
    line.costUsd += cost
    line.percent = line.costUsd / line.weeklyApiValueUsd * 100
    plans.set(plan.slug, line)
    return { session, plan, percent: cost / plan.weeklyApiValueUsd * 100, modelLabel }
  })

  return { plans: [...plans.values()], apiKeyCostUsd: apiKey, totalCostUsd: total, sessions, estimated, unavailableCount: unavailable }
}

/**
 * The combined percent of a group of sessions, when they all count against one plan. Null when
 * any priced session in it has no plan or the plans differ: percents of different weeks don't add.
 */
export function groupUsagePercent(sessions: readonly UsageSessionShare[]): number | null {
  const priced = sessions.filter(item => usable(item.session.costUsd))
  if (!priced.length) return null
  const slug = priced[0].plan?.slug
  if (!slug || priced.some(item => item.plan?.slug !== slug)) return null
  return priced.reduce((sum, item) => sum + (item.percent ?? 0), 0)
}

/** The session's own entry, for a host that passes no discussion usage. */
export function currentSessionUsage(stats: Pick<SessionStats, "sessionId" | "provider" | "providerEntity" | "qualityTier" | "model" | "costUsd" | "costEstimated" | "name">): UsageSessionCost {
  return {
    sessionId: stats.sessionId ?? null,
    title: stats.name ?? null,
    role: "current",
    provider: stats.providerEntity ?? stats.provider ?? null,
    qualityTier: stats.qualityTier ?? null,
    model: stats.model ?? null,
    costUsd: stats.costUsd ?? null,
    costEstimated: !!stats.costEstimated,
  }
}

/** One decimal; `< 0.1%` below that; whole numbers from 10% up. Zero is `0%`. */
export function formatUsagePercent(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return "0%"
  if (percent < 0.1) return "< 0.1%"
  const tenth = Math.round(percent * 10) / 10
  return tenth >= 10 ? Math.round(percent) + "%" : tenth.toFixed(1) + "%"
}

const dollars = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const wholeDollars = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })

/** `$45.95`, `$1,974.00`; `< $0.01` for anything under a cent. */
export function formatUsageCost(cost: number): string {
  if (cost > 0 && cost < 0.01) return "< $0.01"
  return "$" + dollars.format(cost)
}

/** `$200`, `$1,974`: a plan's price and weekly value. */
export function formatUsageWholeCost(cost: number): string {
  return "$" + wholeDollars.format(cost)
}
