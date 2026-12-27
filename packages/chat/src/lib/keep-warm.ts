import type { KeepWarmTotals, PromptCacheKeepWarm, ProviderKeepWarmUsage } from "../types"
import type { MessageKey } from "../locales/catalogue"
import { formatUsageCost, formatUsageWholeCost } from "./discussion-usage.ts"
import { formatTokenCount } from "./session-health.ts"

/**
 * What keeping idle prompt caches warm saved, in words. Every amount is an estimate at API prices.
 * A net cost is never worded as a saving, and an unknown price falls back to tokens.
 */

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

/** Under a cent is not worth calling a saving, or a cost over the week. */
const SMALLEST_AMOUNT = 0.01
/** From here the provider's 7-day total drops its cents. */
const WHOLE_DOLLARS_FROM = 10

function known(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

/** `640K`, as the modal's other token counts write it. */
function formatSavedTokens(totals: KeepWarmTotals): string | null {
  const tokens = known(totals.tokensSaved)
  return tokens != null && tokens > 0 ? formatTokenCount(tokens).replace("k", "K") : null
}

/** The "Kept warm" row: what it saved with the refreshes beside it, or only the refreshes and their cost. */
export function describeSessionKeepWarm(keepWarm: PromptCacheKeepWarm | null | undefined, t: Translate): { value: string; detail: string | null } | null {
  if (!keepWarm || !(keepWarm.refreshes > 0)) return null
  const count = keepWarm.refreshes
  const cost = known(keepWarm.refreshCostUsd)
  const net = known(keepWarm.netSavedUsd)
  const tokens = net == null ? formatSavedTokens(keepWarm) : null
  const saved = net != null && net >= SMALLEST_AMOUNT ? t("usage.keepWarmSaved", { amount: formatUsageCost(net) })
    : tokens ? t("usage.keepWarmSavedTokens", { tokens })
    : null
  if (saved) {
    return { value: saved, detail: cost != null
      ? t("usage.keepWarmRefreshesCost", { count, cost: formatUsageCost(cost) })
      : t("usage.keepWarmRefreshes", { count }) }
  }
  return { value: cost != null
    ? t("usage.keepWarmCostSoFar", { count, cost: formatUsageCost(cost) })
    : t("usage.keepWarmRefreshes", { count }), detail: null }
}

/** The line under the subscription's windows: the net over the last days, or null with nothing to report. */
export function describeProviderKeepWarm(keepWarm: ProviderKeepWarmUsage | null | undefined, t: Translate): string | null {
  if (!keepWarm || !(keepWarm.refreshes > 0 || keepWarm.rewritesAvoided > 0)) return null
  const { days } = keepWarm
  const net = known(keepWarm.netSavedUsd)
  if (net == null) {
    const tokens = formatSavedTokens(keepWarm)
    return tokens ? t("usage.providerKeepWarmSavedTokens", { tokens, days }) : null
  }
  const size = Math.abs(net)
  if (size < SMALLEST_AMOUNT) return null
  const amount = size >= WHOLE_DOLLARS_FROM ? formatUsageWholeCost(size) : formatUsageCost(size)
  return net > 0 ? t("usage.providerKeepWarmSaved", { amount, days }) : t("usage.providerKeepWarmCost", { amount, days })
}
