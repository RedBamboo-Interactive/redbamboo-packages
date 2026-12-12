/**
 * A provider failed a model request inside the running turn and is waiting to retry it on its own
 * (rate limit, capacity, network). RedCompute carries it as `providerRetry` on the session read and
 * on every `session.updated`; it is live state, never a transcript row, and it disappears when the
 * model streams again, the turn ends, or the turn is interrupted.
 */
export interface ProviderRetryStatus {
  /** rate_limited | at_capacity | transport | other */
  reason: string
  /** The retry the provider is waiting to make, 1-based. */
  attempt?: number | null
  maxAttempts?: number | null
  httpStatus?: number | null
  delaySeconds?: number | null
  /** ISO time of the retry, when the provider's delay is known. */
  retryAt?: string | null
  /** ISO time RedCompute learned of the retry. */
  observedAt: string
  /** The provider's own reason, safe to show. */
  message?: string | null
  model?: string | null
  /** The service the provider calls: OpenAI, Anthropic. */
  service?: string | null
}

export interface ProviderRetryPresentation {
  label: string
  /** The longer explanation for hover and assistive technology. */
  title: string
}

/** Retry statuses are amber: the turn is alive but blocked upstream, which is neither working nor failed. */
export const PROVIDER_RETRY_COLOR = "#f59e0b"
export const PROVIDER_RETRY_ICON = "ph-bold ph-hourglass-medium"

/** Reads the wire value defensively: anything without a reason is no retry. */
export function readProviderRetry(value: unknown): ProviderRetryStatus | null {
  if (!value || typeof value !== "object") return null
  const retry = value as Partial<ProviderRetryStatus>
  if (typeof retry.reason !== "string" || !retry.reason) return null
  return {
    reason: retry.reason,
    attempt: finite(retry.attempt),
    maxAttempts: finite(retry.maxAttempts),
    httpStatus: finite(retry.httpStatus),
    delaySeconds: finite(retry.delaySeconds),
    retryAt: typeof retry.retryAt === "string" ? retry.retryAt : null,
    observedAt: typeof retry.observedAt === "string" ? retry.observedAt : new Date().toISOString(),
    message: typeof retry.message === "string" ? retry.message : null,
    model: typeof retry.model === "string" ? retry.model : null,
    service: typeof retry.service === "string" ? retry.service : null,
  }
}

/**
 * "OpenAI busy (429), retry 2/5 in 5:46", "gpt-6.2-sol at capacity, retry 3/5 in 5:01",
 * "Connection to Anthropic lost, retry 1/10 in 0:04". Without a known delay the clock counts the
 * wait so far instead: "OpenAI busy (429), retry 2/5, waiting 0:42".
 */
export function formatProviderRetry(retry: ProviderRetryStatus, now: number = Date.now()): ProviderRetryPresentation {
  const service = retry.service || "The provider"
  const status = retry.httpStatus ? ` (${retry.httpStatus})` : ""
  const cause = (() => {
    switch (retry.reason) {
      case "rate_limited": return `${service} busy${status || " (rate limit)"}`
      case "at_capacity": return `${retry.model || service} at capacity${status}`
      case "transport": return `Connection to ${retry.service || "the provider"} lost${status}`
      default: return `${service} error${status}`
    }
  })()
  const counter = retry.attempt && retry.maxAttempts ? `retry ${retry.attempt}/${retry.maxAttempts}`
    : retry.attempt ? `retry ${retry.attempt}` : "retrying"

  const retryAt = retry.retryAt ? Date.parse(retry.retryAt) : NaN
  let timing: string
  if (Number.isFinite(retryAt)) {
    const remaining = Math.ceil((retryAt - now) / 1000)
    timing = remaining > 0 ? ` in ${clock(remaining)}` : " now"
  } else {
    const observed = Date.parse(retry.observedAt)
    const waited = Number.isFinite(observed) ? Math.max(0, Math.floor((now - observed) / 1000)) : 0
    timing = `, waiting ${clock(waited)}`
  }
  const label = `${cause}, ${counter}${timing}`

  const title = [
    `${retry.service || "The provider"} could not answer and will retry automatically${retry.maxAttempts ? ` (up to ${retry.maxAttempts} times)` : ""}.`,
    retry.message ? `Reason: ${retry.message}` : null,
    retry.delaySeconds ? `Wait before this retry: ${clock(Math.round(retry.delaySeconds))}.` : null,
  ].filter(Boolean).join(" ")
  return { label, title }
}

function clock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = String(seconds % 60).padStart(2, "0")
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}
