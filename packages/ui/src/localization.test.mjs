import assert from "node:assert/strict"
import test from "node:test"
import {
  detectUiLanguage,
  enablePseudoLocale,
  getAvailableUiLanguages,
  getUiLanguage,
  getUiLanguageChoice,
  getLocaleFormatter,
  registerMessages,
  setUiLanguage,
  translate,
} from "./localization.ts"

test("detects the first supported browser language", () => {
  registerMessages("shell", { en: { title: "Leaf settings" } }, {
    fr: { coverage: 100, load: async () => ({ default: { title: "Paramètres Leaf" } }) },
  })
  assert.equal(detectUiLanguage(["es-ES", "FR-ch", "en-US"]), "fr-CH")
  assert.equal(detectUiLanguage(["en-GB", "fr"]), "en-GB")
  assert.equal(detectUiLanguage(["de-CH", "it-CH"]), "de-CH")
  assert.equal(detectUiLanguage(["it-CH"]), "it-CH")
  assert.equal(detectUiLanguage(["es-ES"]), "en")
})

test("late plugin registration uses the active locale and English fallback", async () => {
  await setUiLanguage("fr")
  registerMessages("fixture", {
    en: {
      files: "{count, plural, one {# file} other {# files}}",
      saved: "Saved by {name}",
      "marker.tool:read-only": "Reads",
      onlyEnglish: "{count, plural, one {# item} other {# items}}",
      owner: "{gender, select, feminine {She owns it} other {They own it}}",
    },
    fr: {
      files: "{count, plural, one {# fichier} other {# fichiers}}",
      saved: "Enregistré par {name}",
      "marker.tool:read-only": "Lectures",
      owner: "{gender, select, feminine {Elle en est propriétaire} other {Iel en est propriétaire}}",
    },
  })
  assert.equal(translate("fixture", "files", { count: 2 }), "2 fichiers")
  assert.equal(translate("fixture", "onlyEnglish", { count: 0 }), "0 items")
  assert.equal(translate("fixture", "saved", { name: "<Nova>" }), "Enregistré par <Nova>")
  assert.equal(translate("fixture", "owner", { gender: "feminine" }), "Elle en est propriétaire")
  assert.equal(translate("fixture", "marker.tool:read-only"), "Lectures")
  assert.equal(translate("fixture", "missing"), "Text unavailable")
  assert.equal(getLocaleFormatter().number(1.5), "1,5")
  assert.equal(getLocaleFormatter().list(["a", "b"]), "a et b")
  await setUiLanguage("en")
  assert.equal(translate("fixture", "files", { count: 1 }), "1 file")
  assert.equal(getLocaleFormatter().number(1.5), "1.5")
})

test("loads only supported catalogue parents and keeps the latest language choice", async () => {
  const calls = []
  let resolveFrench
  const french = new Promise(resolve => { resolveFrench = resolve })
  registerMessages("shell", { en: { title: "Leaf settings", sourceOnly: "Settings" } }, {
    fr: { coverage: 50, load: () => {
      calls.push("fr")
      return french
    } },
    de: { coverage: 50, load: async () => {
      calls.push("de")
      return { default: { title: "Leaf-Einstellungen" } }
    } },
    es: { coverage: 50, load: async () => {
      calls.push("es")
      return { default: { title: "Ajustes de Leaf" } }
    } },
  })
  assert.deepEqual(calls, [])
  const first = setUiLanguage("fr-CH")
  await setUiLanguage("en")
  resolveFrench({ default: { title: "Paramètres Leaf" } })
  await first
  assert.equal(getUiLanguage(), "en")
  assert.equal(translate("shell", "title"), "Leaf settings")
  assert.equal(translate("shell", "sourceOnly"), "Settings")
  await setUiLanguage("fr-CH")
  assert.equal(translate("shell", "title"), "Paramètres Leaf")
  assert.equal(getUiLanguageChoice(), "fr")
  assert.deepEqual(calls, ["fr"])
  assert.equal(getAvailableUiLanguages().find(option => option.language === "fr").name, "Français")
  assert.equal(getAvailableUiLanguages().some(option => option.language === "es"), false)
  assert.equal(getAvailableUiLanguages().find(option => option.language === "it").name, "Italiano")
  await setUiLanguage("de-CH")
  assert.equal(getAvailableUiLanguages().find(option => option.language === "de").name, "Deutsch")
  assert.equal(translate("shell", "title"), "Leaf-Einstellungen")
  assert.equal(translate("shell", "sourceOnly"), "Settings")
  assert.equal(getUiLanguageChoice(), "de")
  assert.deepEqual(calls, ["fr", "de"])
  await setUiLanguage("en")
})

test("generates a pseudo locale without modifying ICU syntax or interpolated values", async () => {
  registerMessages("pseudo-fixture", { en: {
    welcome: "Hello, {name}",
    files: "{count, plural, one {# file} other {# files}}",
  } })
  assert.equal(getAvailableUiLanguages().some(option => option.language === "en-XA"), false)
  enablePseudoLocale()
  await setUiLanguage("en-XA")
  const welcome = translate("pseudo-fixture", "welcome", { name: "Leaf" })
  assert.match(welcome, /^⟦[^,]+, Leaf⟧$/)
  assert.ok(welcome.length > "Hello, Leaf".length)
  assert.match(translate("pseudo-fixture", "files", { count: 2 }), /^⟦2 .+⟧$/)
  assert.equal(getAvailableUiLanguages().filter(option => option.language === "en-XA").length, 1)
  await setUiLanguage("en")
})

test("formatters are built once per language and options, and still format each value", async () => {
  await setUiLanguage("en")
  const format = getLocaleFormatter()
  const original = Intl.DateTimeFormat
  let built = 0
  Intl.DateTimeFormat = function (...args) { built += 1; return new original(...args) }
  try {
    const day = Date.UTC(2026, 11, 19, 12)
    const first = format.date(day, { dateStyle: "long", timeZone: "UTC" })
    for (let i = 0; i < 50; i++) assert.equal(format.date(day, { dateStyle: "long", timeZone: "UTC" }), first)
    assert.equal(format.date(day + 86_400_000, { dateStyle: "long", timeZone: "UTC" }), "December 20, 2026")
    assert.equal(built, 1)
    format.date(day, { dateStyle: "short", timeZone: "UTC" })
    assert.equal(built, 2)
  } finally {
    Intl.DateTimeFormat = original
  }
  assert.equal(format.relativeFrom(Date.now() - 5 * 60_000), "5 min. ago")
  assert.equal(format.dateTimeFormat({ timeZone: "UTC" }), format.dateTimeFormat({ timeZone: "UTC" }))
})
