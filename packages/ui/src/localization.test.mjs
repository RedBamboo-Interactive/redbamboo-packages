import assert from "node:assert/strict"
import test from "node:test"
import {
  detectUiLanguage,
  getLocaleFormatter,
  registerMessages,
  setUiLanguage,
  translate,
} from "./localization.ts"

test("detects the first supported browser language", () => {
  assert.equal(detectUiLanguage(["de-CH", "FR-ch", "en-US"]), "fr")
  assert.equal(detectUiLanguage(["en-GB", "fr"]), "en")
  assert.equal(detectUiLanguage(["de-CH"]), "en")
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
