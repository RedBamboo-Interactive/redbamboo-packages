import assert from "node:assert/strict"
import test from "node:test"
import { getChatStatusPresentation } from "./chat-status.ts"
import { formatProviderRetry, PROVIDER_RETRY_COLOR, readProviderRetry, type ProviderRetryStatus } from "./provider-retry.ts"

const observedAt = "2026-12-12T14:00:00.000Z"
const at = (seconds: number) => Date.parse(observedAt) + seconds * 1000

const rateLimited: ProviderRetryStatus = {
  reason: "rate_limited", attempt: 2, maxAttempts: 5, httpStatus: 429,
  delaySeconds: 346, retryAt: "2026-12-12T14:05:46.000Z", observedAt,
  message: "exceeded retry limit, last status: 429 Too Many Requests", model: "gpt-6.2-sol", service: "OpenAI",
}

test("a rate-limited retry names the service, the status, the counter and a ticking countdown", () => {
  assert.equal(formatProviderRetry(rateLimited, at(0)).label, "OpenAI busy (429), retry 2/5 in 5:46")
  assert.equal(formatProviderRetry(rateLimited, at(45)).label, "OpenAI busy (429), retry 2/5 in 5:01")
  assert.equal(formatProviderRetry(rateLimited, at(346)).label, "OpenAI busy (429), retry 2/5 now")
  assert.match(formatProviderRetry(rateLimited, at(0)).title, /Reason: exceeded retry limit/)
  assert.match(formatProviderRetry(rateLimited, at(0)).title, /up to 5 times/)
})

test("capacity names the model; transport names the connection", () => {
  assert.equal(formatProviderRetry({
    reason: "at_capacity", attempt: 3, maxAttempts: 5, retryAt: "2026-12-12T14:05:01.000Z", observedAt,
    model: "gpt-6.2-sol", service: "OpenAI",
  }, at(0)).label, "gpt-6.2-sol at capacity, retry 3/5 in 5:01")
  assert.equal(formatProviderRetry({
    reason: "transport", attempt: 1, maxAttempts: 10, retryAt: "2026-12-12T14:00:04.000Z", observedAt, service: "Anthropic",
  }, at(0)).label, "Connection to Anthropic lost, retry 1/10 in 0:04")
})

test("without a known delay the clock counts the wait so far", () => {
  assert.equal(formatProviderRetry({ reason: "rate_limited", attempt: 2, maxAttempts: 5, httpStatus: 429, observedAt, service: "OpenAI" }, at(42)).label,
    "OpenAI busy (429), retry 2/5, waiting 0:42")
  assert.equal(formatProviderRetry({ reason: "transport", observedAt }, at(3)).label,
    "Connection to the provider lost, retrying, waiting 0:03")
})

test("a retry replaces Responding while streaming but never reconnecting or idle", () => {
  const retrying = getChatStatusPresentation({ isStreaming: true, isReconnecting: false, streamingColor: "#14b8a6", providerRetry: rateLimited, now: at(0) })
  assert.equal(retrying?.label, "OpenAI busy (429), retry 2/5 in 5:46")
  assert.equal(retrying?.color, PROVIDER_RETRY_COLOR)
  assert.equal(getChatStatusPresentation({ isStreaming: true, isReconnecting: true, streamingColor: "#14b8a6", providerRetry: rateLimited })?.label, "Reconnecting...")
  assert.equal(getChatStatusPresentation({ isStreaming: false, isReconnecting: false, streamingColor: "#14b8a6", providerRetry: rateLimited }), null)
  assert.equal(getChatStatusPresentation({ isStreaming: true, isReconnecting: false, streamingColor: "#14b8a6", providerRetry: null })?.label, "Responding...")
})

test("the wire value is read defensively", () => {
  assert.equal(readProviderRetry(null), null)
  assert.equal(readProviderRetry({ attempt: 1 }), null)
  assert.deepEqual(readProviderRetry({ reason: "other", attempt: "2", observedAt, extra: true }), {
    reason: "other", attempt: null, maxAttempts: null, httpStatus: null, delaySeconds: null, retryAt: null,
    observedAt, message: null, model: null, service: null,
  })
})
