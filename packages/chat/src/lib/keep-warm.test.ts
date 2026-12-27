import assert from "node:assert/strict"
import { test } from "node:test"
import { registerMessages, setUiLanguage, translate } from "../../../ui/src/localization.ts"
import { catalogue, revision, translations } from "../locales/catalogue.ts"
import { describeProviderKeepWarm, describeSessionKeepWarm } from "./keep-warm.ts"
import type { PromptCacheKeepWarm, ProviderKeepWarmUsage } from "../types.ts"

// The real catalogues, so the assertions are the words on screen.
registerMessages("chat", catalogue, translations, revision)
const t = (key: string, values?: Record<string, string | number>) => translate("chat", key, values)

const totals = { refreshes: 3, refreshCostUsd: 0.15, rewritesAvoided: 2, tokensSaved: 640_000, grossSavedUsd: 4.35, netSavedUsd: 4.2 }
const nothingSaved = { refreshes: 2, refreshCostUsd: 0.1, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: 0, netSavedUsd: -0.1 }
const unpriced = { refreshCostUsd: null, grossSavedUsd: null, netSavedUsd: null }

function session(overrides: Partial<PromptCacheKeepWarm> = {}) {
  return describeSessionKeepWarm({ lastRefreshedAt: "2026-12-27T20:00:00Z", warmUntil: "2026-12-27T21:00:00Z", ...totals, ...overrides }, t)
}
function provider(overrides: Partial<ProviderKeepWarmUsage> = {}) {
  return describeProviderKeepWarm({ enabled: true, days: 7, ...totals, ...overrides }, t)
}

test("nothing shows without keep-warm data or without a refresh", () => {
  for (const absent of [undefined, null]) {
    assert.equal(describeSessionKeepWarm(absent, t), null)
    assert.equal(describeProviderKeepWarm(absent, t), null)
  }
  const zero = { refreshes: 0, refreshCostUsd: 0, rewritesAvoided: 0, tokensSaved: 0, grossSavedUsd: 0, netSavedUsd: 0 }
  assert.equal(session(zero), null)
  assert.equal(provider(zero), null)
  // Planned, but none done yet.
  assert.equal(session({ ...zero, ...unpriced, lastRefreshedAt: null, warmUntil: null, nextRefreshAt: "2026-12-27T21:00:00Z" }), null)
})

test("a session's saving leads, with its refreshes and their cost beside it", () => {
  assert.deepEqual(session(), { value: "Saved about $4.20", detail: "3 refreshes, $0.15" })
  assert.deepEqual(session({ refreshes: 1, refreshCostUsd: 0.004 }), { value: "Saved about $4.20", detail: "1 refresh, < $0.01" })
})

test("a session that has saved nothing yet says what the refreshes cost", () => {
  assert.deepEqual(session(nothingSaved), { value: "2 refreshes, $0.10 so far", detail: null })
  // Something was saved, but less than it cost; break-even; under a cent.
  for (const netSavedUsd of [-0.05, 0, 0.004])
    assert.deepEqual(session({ netSavedUsd }), { value: "3 refreshes, $0.15 so far", detail: null })
})

test("without a price a session shows tokens, or only its refreshes", () => {
  assert.deepEqual(session(unpriced), { value: "Saved about 640K tokens", detail: "3 refreshes" })
  assert.deepEqual(session({ ...unpriced, tokensSaved: 1_250_000 }), { value: "Saved about 1.3M tokens", detail: "3 refreshes" })
  assert.deepEqual(session({ ...unpriced, refreshCostUsd: 0.15 }), { value: "Saved about 640K tokens", detail: "3 refreshes, $0.15" })
  assert.deepEqual(session({ ...unpriced, tokensSaved: 0 }), { value: "3 refreshes", detail: null })
})

test("the provider line gives the net of the last days", () => {
  assert.equal(provider({ netSavedUsd: 31.4 }), "Keeping conversations warm saved about $31 in the last 7 days")
  assert.equal(provider({ netSavedUsd: 1234.5 }), "Keeping conversations warm saved about $1,235 in the last 7 days")
  assert.equal(provider(), "Keeping conversations warm saved about $4.20 in the last 7 days")
  assert.equal(provider(unpriced), "Keeping conversations warm saved about 640K tokens in the last 7 days")
  // Turned off since: the days it was on still count.
  assert.equal(provider({ enabled: false }), "Keeping conversations warm saved about $4.20 in the last 7 days")
})

test("the provider line never words a net cost as a saving, and hides an amount under a cent", () => {
  assert.equal(provider(nothingSaved), "Keeping conversations warm cost about $0.10 more than it saved in the last 7 days")
  for (const netSavedUsd of [0, 0.004, -0.004]) assert.equal(provider({ netSavedUsd }), null)
  assert.equal(provider({ ...unpriced, tokensSaved: 0 }), null)
})

test("the figures read in every language", async () => {
  const expected = {
    fr: ["Environ $4.20 économisés", "2 rafraîchissements, $0.10 jusqu’ici", "Garder les conversations au chaud a économisé environ $4.20 sur les 7 derniers jours"],
    de: ["Etwa $4.20 gespart", "2 Auffrischungen, bisher $0.10", "Warm gehaltene Unterhaltungen haben in den letzten 7 Tagen etwa $4.20 gespart"],
    it: ["Risparmiati circa $4.20", "2 aggiornamenti, $0.10 finora", "Mantenere calde le conversazioni ha fatto risparmiare circa $4.20 negli ultimi 7 giorni"],
  }
  try {
    for (const [language, words] of Object.entries(expected)) {
      await setUiLanguage(language)
      assert.deepEqual([session()?.value, session(nothingSaved)?.value, provider()], words)
    }
  } finally {
    await setUiLanguage("en")
  }
})
