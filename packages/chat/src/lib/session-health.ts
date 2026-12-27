import type { ChatMaintenanceStatus, PromptCacheInvalidation, ProviderUsageBucket, ProviderUsageSnapshot, ProviderUsageWindow, SessionStats } from "../types"
import { formatProviderUsageWindow } from "./provider-usage.ts"
import { maintenanceNotice } from "./maintenance-status.ts"
import { projectProviderAuthenticationRecovery, type ProviderAuthenticationRecoveryProps } from "./provider-authentication-recovery.ts"

/**
 * Session health: the few conditions worth telling a person before they send the next message.
 * Everything here is pure; the composer status badge re-runs it at `nextChangeAt` and on new data.
 *
 * The tone says what happens if the person sends right now: muted is worth knowing with nothing
 * to do, amber means the next message costs something or waits, red means it is blocked or fails.
 */

/** Below this much context, rewriting the cache costs too little to mention. */
export const CACHE_MIN_CONTEXT_TOKENS = 20_000
/** A cold cache is muted below this many tokens to rewrite and amber from here. */
export const CACHE_COLD_WARNING_TOKENS = 100_000
/**
 * "Cache expiring" shows only in the last part of the TTL: the last sixth of it, at most ten
 * minutes (1 h -> 10 min, 5 min -> 50 s), so a short TTL does not show it after every turn.
 */
export const CACHE_EXPIRING_MAX_WINDOW_MS = 10 * 60_000
export const CACHE_EXPIRING_TTL_FRACTION = 1 / 6

/** How long before expiry "Cache expiring" starts, for a TTL in seconds. */
export function cacheExpiringWindowMs(ttlSeconds: number): number {
  return Math.min(CACHE_EXPIRING_MAX_WINDOW_MS, Math.round(ttlSeconds * 1000 * CACHE_EXPIRING_TTL_FRACTION))
}
/** A planned keep-warm refresh this late is no longer expected, so the expiry countdown shows again. */
export const KEEP_WARM_OVERDUE_MS = 2 * 60_000
/** One or two compactions are normal; from this many, early detail is mostly lost. */
export const COMPACTION_WARNING_COUNT = 3
/** Provider usage, percent of the most used window: muted from here... */
export const USAGE_NOTICE_PERCENT = 75
/** ...amber from here... */
export const USAGE_WARNING_PERCENT = 90
/** ...and red ("Limit reached") from here. */
export const USAGE_BLOCKED_PERCENT = 100
/** Context fill, fraction of the context window: muted from here. Compaction handles the rest. */
export const CONTEXT_NOTICE_RATIO = 0.8
/**
 * @deprecated A full context is muted at every fill now; nothing reads this. Kept so existing
 * imports still compile.
 */
export const CONTEXT_WARNING_RATIO = 0.9

export type SessionHealthSignalKind =
  | "provider-authentication"
  | "offline-node"
  | "maintenance"
  | "cache-cold"
  | "compacted"
  | "usage-limit"
  | "context-full"
  | "cache-expiring"

/** Muted: worth knowing. Amber: the next message costs something or waits. Red: it is blocked or fails. */
export type SessionHealthTone = "muted" | "amber" | "red"

/** An action a row can offer. Hosts enable it by passing the matching callback. */
export type SessionHealthAction = "start-fresh" | "compact"

/** Base priority, highest first. Red signals rank above amber ones, amber above muted. */
export const SESSION_HEALTH_PRIORITY: readonly SessionHealthSignalKind[] = [
  "provider-authentication",
  "offline-node",
  "maintenance",
  "cache-cold",
  "compacted",
  "usage-limit",
  "context-full",
  "cache-expiring",
]

export interface SessionHealthSignal {
  kind: SessionHealthSignalKind
  tone: SessionHealthTone
  /** Phosphor icon name, used with `ph-bold`. */
  icon: string
  /** Short text naming the signal. The composer badge is icon-only; hosts may still show this. */
  label: string
  /** Popover row title. */
  title: string
  /** Popover row explanation, one or two sentences. */
  detail: string
  /** 0..1 fill for a thin progress bar under the row. */
  progress?: number
  action?: SessionHealthAction
  /** A link the row offers instead of a callback action, opened in a new tab. */
  link?: { href: string; label: string }
}

/** The delivery state behind the maintenance signal; the same values ChatPanel takes. */
export interface SessionHealthMaintenanceInput {
  status?: ChatMaintenanceStatus | null
  /** The chat already has a server session, so accepted messages are saved across the restart. */
  hasServerSession?: boolean
  /** The status could not be read; only a last-known paused state still shows. */
  unavailable?: boolean
}

/** The session's execution node while Compute reports it offline. */
export interface SessionHealthOfflineNodeInput {
  name: string
  /** Text messages waiting for the node. */
  queued?: number
}

export interface SessionHealthInput {
  stats?: SessionStats | null
  providerUsage?: ProviderUsageSnapshot | null
  maintenance?: SessionHealthMaintenanceInput | null
  offlineNode?: SessionHealthOfflineNodeInput | null
  /** The same props `ProviderAuthenticationRecovery` takes. */
  providerAuthentication?: ProviderAuthenticationRecoveryProps | null
}

export interface SessionHealth {
  /** Active signals, highest priority first. Empty when the session is healthy. */
  signals: SessionHealthSignal[]
  /** Epoch ms when the result can next change by time alone, or null when only new data can change it. */
  nextChangeAt: number | null
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const INVALIDATION_REASONS: Record<PromptCacheInvalidation, string> = {
  "model-changed": "The model changed.",
  "tools-changed": "The available tools changed.",
  "system-prompt-changed": "The system prompt changed.",
  compacted: "The conversation was just compacted.",
}

export function deriveSessionHealth(input: SessionHealthInput | null | undefined, now: number | Date): SessionHealth {
  const at = typeof now === "number" ? now : now.getTime()
  const stats = input?.stats ?? null
  const signals: SessionHealthSignal[] = []
  const changes: number[] = []

  // Delivery signals need no session stats: maintenance can show before a chat has a session.
  const provider = providerAuthenticationSignal(input?.providerAuthentication ?? null)
  if (provider) signals.push(provider)
  const offline = offlineNodeSignal(input?.offlineNode ?? null)
  if (offline) signals.push(offline)
  const maintenance = maintenanceSignal(input?.maintenance ?? null)
  if (maintenance) signals.push(maintenance)

  if (stats) {
    const cache = cacheSignal(stats, input?.providerUsage?.displayName, at, changes)
    if (cache) signals.push(cache)
    const compacted = compactionSignal(stats)
    if (compacted) signals.push(compacted)
  }
  const usage = usageSignal(input?.providerUsage ?? null, at, changes)
  if (usage) signals.push(usage)
  if (stats) {
    const context = contextSignal(stats)
    if (context) signals.push(context)
  }

  signals.sort((a, b) => toneRank(a.tone) - toneRank(b.tone)
    || SESSION_HEALTH_PRIORITY.indexOf(a.kind) - SESSION_HEALTH_PRIORITY.indexOf(b.kind))

  const future = changes.filter(time => Number.isFinite(time) && time > at)
  return { signals, nextChangeAt: future.length > 0 ? Math.min(...future) : null }
}

function toneRank(tone: SessionHealthTone): number {
  return tone === "red" ? 0 : tone === "amber" ? 1 : 2
}

function providerAuthenticationSignal(props: ProviderAuthenticationRecoveryProps | null): SessionHealthSignal | null {
  if (!props) return null
  const recovery = projectProviderAuthenticationRecovery(props)
  if (!recovery) return null
  return {
    kind: "provider-authentication",
    tone: "red",
    icon: recovery.action === "replace_key" ? "ph-key" : "ph-link-break",
    label: recovery.action === "replace_key" ? "Replace API key" : "Reconnect provider",
    title: recovery.status,
    detail: recovery.guidance,
    ...(recovery.link ? { link: recovery.link } : {}),
  }
}

function offlineNodeSignal(node: SessionHealthOfflineNodeInput | null): SessionHealthSignal | null {
  if (!node) return null
  const queued = Math.max(0, Math.floor(node.queued ?? 0))
  if (queued > 0) {
    const title = `${queued} ${queued === 1 ? "message" : "messages"} queued`
    return { kind: "offline-node", tone: "amber", icon: "ph-clock-countdown", label: title, title, detail: `Waiting for ${node.name}.` }
  }
  const title = `${node.name} is offline`
  return { kind: "offline-node", tone: "amber", icon: "ph-plugs", label: title, title, detail: "Text messages will queue until it reconnects." }
}

function maintenanceSignal(input: SessionHealthMaintenanceInput | null): SessionHealthSignal | null {
  const status = input?.status
  if (!status) return null
  const unavailable = input?.unavailable ?? false
  const notice = maintenanceNotice(status, input?.hasServerSession ?? false, unavailable)
  if (!notice) return null
  // Only an actual restart holds the next message; pending, failed and unknown are worth knowing.
  const restarting = !unavailable && status.state === "launching"
  return {
    kind: "maintenance",
    tone: restarting ? "amber" : "muted",
    icon: "ph-arrows-clockwise",
    label: notice.title,
    title: notice.title,
    detail: notice.detail,
  }
}

function cacheSignal(stats: SessionStats, providerName: string | undefined, now: number, changes: number[]): SessionHealthSignal | null {
  const tokens = stats.contextTokens ?? 0
  if (!(tokens >= CACHE_MIN_CONTEXT_TOKENS)) return null
  const cache = stats.promptCache
  const rewrite = formatTokenCount(tokens)
  const cold = (reason: string): SessionHealthSignal => ({
    kind: "cache-cold",
    tone: tokens >= CACHE_COLD_WARNING_TOKENS ? "amber" : "muted",
    icon: "ph-snowflake",
    label: `Cache cold · ${rewrite} to rewrite`,
    title: "Prompt cache is cold",
    detail: `${reason} Your next message rewrites about ${rewrite} tokens.`,
  })

  if (cache?.invalidatedBy) return cold(INVALIDATION_REASONS[cache.invalidatedBy] ?? "The cache was discarded.")

  const ttlSeconds = cache?.ttlSeconds
  // Without an exact lifetime, only what the provider guarantees at least.
  const lifetimeSeconds = ttlSeconds ?? cache?.guaranteedSeconds
  const lastRequestAt = parseTime(cache?.lastRequestAt)
  if (lifetimeSeconds == null || !(lifetimeSeconds > 0) || lastRequestAt == null) return null

  // A keep-warm refresh can hold the cache past what the last real request gave it.
  const expiresAt = Math.max(lastRequestAt + lifetimeSeconds * 1000, parseTime(cache?.keepWarm?.warmUntil) ?? 0)
  if (ttlSeconds == null) {
    if (now < expiresAt) {
      changes.push(expiresAt)
      return null
    }
    // Past the guarantee the cache is often still warm: worth knowing, never a warning.
    const idle = now - lastRequestAt
    changes.push(lastRequestAt + nextElapsedTick(idle))
    return {
      kind: "cache-cold",
      tone: "muted",
      icon: "ph-snowflake",
      label: `Cache may be cold · ${rewrite} to rewrite`,
      title: "Prompt cache may be cold",
      detail: `Idle ${formatElapsed(idle)}. ${providerName || "The provider"} keeps the cache for at least ${formatTtl(lifetimeSeconds)}, so your next message may rewrite about ${rewrite} tokens.`,
    }
  }
  if (now >= expiresAt) {
    const idle = now - lastRequestAt
    changes.push(lastRequestAt + nextElapsedTick(idle))
    return cold(`Idle ${formatElapsed(idle)}, past the ${formatTtl(ttlSeconds)} cache.`)
  }

  // No countdown while a refresh planned before the expiry is still expected to come.
  const nextRefreshAt = parseTime(cache?.keepWarm?.nextRefreshAt)
  const expectedUntil = nextRefreshAt != null && nextRefreshAt < expiresAt ? nextRefreshAt + KEEP_WARM_OVERDUE_MS : 0
  const countdownFrom = Math.min(expiresAt, Math.max(expiresAt - cacheExpiringWindowMs(ttlSeconds), expectedUntil))
  if (now < countdownFrom) {
    changes.push(countdownFrom)
    return null
  }
  const remaining = expiresAt - now
  const minutes = Math.ceil(remaining / MINUTE)
  // The label drops a minute at each whole-minute boundary, and the last one is expiry itself.
  changes.push(expiresAt - (minutes - 1) * MINUTE)
  // The last minute reads "<1m": a short TTL's whole window can sit inside it.
  const underMinute = minutes <= 1
  return {
    kind: "cache-expiring",
    tone: "muted",
    icon: "ph-timer",
    label: underMinute ? "Cache <1m" : `Cache ${minutes}m`,
    title: underMinute ? "Prompt cache expires in under a minute" : `Prompt cache expires in ${minutes} min`,
    detail: `Send within ${underMinute ? "a minute" : `${minutes} min`} to keep it warm. After that, the next message rewrites about ${rewrite} tokens.`,
  }
}

function compactionSignal(stats: SessionStats): SessionHealthSignal | null {
  const count = stats.compactionCount ?? 0
  if (!(count >= COMPACTION_WARNING_COUNT)) return null
  return {
    kind: "compacted",
    tone: "muted",
    icon: "ph-stack",
    label: `Compacted ${count}×`,
    title: `Compacted ${count} times`,
    detail: "The early conversation now survives only as summaries of summaries. A fresh session with a handoff will remember it more precisely.",
    action: "start-fresh",
  }
}

function usageSignal(usage: ProviderUsageSnapshot | null, now: number, changes: number[]): SessionHealthSignal | null {
  if (!usage) return null
  let top: { bucket: ProviderUsageBucket; window: ProviderUsageWindow; resetAt: number | null } | null = null
  for (const bucket of usage.buckets ?? []) {
    for (const window of bucket.windows ?? []) {
      if (!Number.isFinite(window.usedPercent)) continue
      const resetAt = parseTime(window.resetsAt)
      // A window whose reset time has passed has reset, whatever this snapshot still says.
      if (resetAt != null && resetAt <= now) continue
      if (resetAt != null && window.usedPercent >= USAGE_NOTICE_PERCENT) changes.push(resetAt)
      if (!top || window.usedPercent > top.window.usedPercent) top = { bucket, window, resetAt }
    }
  }
  if (!top || top.window.usedPercent < USAGE_NOTICE_PERCENT) return null

  const { bucket, window, resetAt } = top
  const percent = Math.min(100, Math.floor(window.usedPercent))
  const windowLabel = formatProviderUsageWindow(window.windowDurationMinutes)
  const label = usage.buckets.length === 1 || bucket.name === usage.displayName
    ? windowLabel
    : `${bucket.name} · ${windowLabel}`
  let reset = ""
  if (resetAt != null) {
    const remaining = resetAt - now
    reset = ` Resets in ${formatRemaining(remaining)}.`
    changes.push(resetAt - nextRemainingTick(remaining))
  }
  return {
    kind: "usage-limit",
    tone: window.usedPercent >= USAGE_BLOCKED_PERCENT ? "red" : window.usedPercent >= USAGE_WARNING_PERCENT ? "amber" : "muted",
    icon: "ph-hourglass-medium",
    label: percent >= 100 ? "Limit reached" : `Limit ${percent}%`,
    title: percent >= 100 ? "Usage limit reached" : `Usage limit ${percent}% used`,
    detail: `${label} window.${reset}`,
  }
}

function contextSignal(stats: SessionStats): SessionHealthSignal | null {
  const tokens = stats.contextTokens ?? 0
  const window = stats.contextWindow ?? 0
  if (!(tokens > 0) || !(window > 0)) return null
  const ratio = tokens / window
  if (ratio < CONTEXT_NOTICE_RATIO) return null
  const percent = Math.min(100, Math.floor(ratio * 100))
  return {
    kind: "context-full",
    tone: "muted",
    icon: "ph-gauge",
    label: `Context ${percent}%`,
    title: `Context ${percent}% full`,
    detail: "Compaction runs automatically near the limit.",
    progress: Math.min(1, ratio),
    action: "compact",
  }
}

/** 184_000 -> "184k", 1_250_000 -> "1.3M". */
export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens))
  if (tokens < 999_500) return `${Math.round(tokens / 1000)}k`
  return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
}

/** 3600 -> "1 h", 300 -> "5 min". */
export function formatTtl(seconds: number): string {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600} h`
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

/** Time already spent, rounded down: "14m", "1h 14m", "2d 3h". */
function formatElapsed(ms: number): string {
  if (ms >= DAY) {
    const hours = Math.floor(ms / HOUR)
    return joinUnits(Math.floor(hours / 24), "d", hours % 24, "h")
  }
  const minutes = Math.floor(ms / MINUTE)
  if (minutes < 60) return `${minutes}m`
  return joinUnits(Math.floor(minutes / 60), "h", minutes % 60, "m")
}

/** Distance from `elapsed` to the next value where formatElapsed's text changes. */
function nextElapsedTick(elapsed: number): number {
  return elapsed >= DAY
    ? (Math.floor(elapsed / HOUR) + 1) * HOUR
    : (Math.floor(elapsed / MINUTE) + 1) * MINUTE
}

/** Time still to wait, rounded up: "12m", "2h 10m", "3d 4h". */
function formatRemaining(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE)
  if (minutes <= 24 * 60) {
    if (minutes < 60) return `${minutes}m`
    return joinUnits(Math.floor(minutes / 60), "h", minutes % 60, "m")
  }
  const hours = Math.ceil(ms / HOUR)
  return joinUnits(Math.floor(hours / 24), "d", hours % 24, "h")
}

/** Remaining time at which formatRemaining's text next changes. */
function nextRemainingTick(remaining: number): number {
  const minutes = Math.ceil(remaining / MINUTE)
  if (minutes <= 24 * 60) return (minutes - 1) * MINUTE
  return (Math.ceil(remaining / HOUR) - 1) * HOUR
}

function joinUnits(major: number, majorUnit: string, minor: number, minorUnit: string): string {
  return minor > 0 ? `${major}${majorUnit} ${minor}${minorUnit}` : `${major}${majorUnit}`
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : null
}
