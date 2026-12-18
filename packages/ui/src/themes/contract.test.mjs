import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { test } from "node:test"

import { APPEARANCE_THEMES } from "./registry.ts"

const dir = new URL("./", import.meta.url)
const read = (name) => readFileSync(new URL(name, dir), "utf8")
const contract = read("contract.css")
// The contract is the first `:root { … }` block: every token a theme must set.
const tokens = [...contract.match(/^:root \{([^}]*)\}/m)[1].matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1])
// Flat is the contract's own defaults; every other theme has `<id>.css`.
const cssFile = (id) => (id === "flat" ? "contract.css" : `${id}.css`)

test("the contract declares tokens", () => {
  assert.ok(tokens.length > 0)
})

for (const theme of APPEARANCE_THEMES) {
  test(`${theme.id} defines every contract token`, () => {
    const css = read(cssFile(theme.id))
    const missing = tokens.filter((token) => !new RegExp(`${token}\\s*:`).test(css))
    assert.deepEqual(missing, [], `${cssFile(theme.id)} is missing contract tokens`)
  })
}

test("every theme stylesheet has a registry entry and is imported by tokens.css", () => {
  const ids = new Set(APPEARANCE_THEMES.map((theme) => theme.id))
  const tokensCss = readFileSync(new URL("../tokens.css", import.meta.url), "utf8")
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".css"))) {
    if (file !== "contract.css") assert.ok(ids.has(file.slice(0, -4)), `${file} has no registry entry`)
    assert.match(tokensCss, new RegExp(`@import "\\./themes/${file.replace(".", "\\.")}";`), `tokens.css does not import ${file}`)
  }
})

test("every registered theme says whether it draws panes", () => {
  for (const theme of APPEARANCE_THEMES) assert.equal(typeof theme.panes, "boolean", `${theme.id} has no panes flag`)
})

test("shared rules key on data-panes, never on a list of theme ids", () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".css"))) {
    assert.doesNotMatch(read(file), /\[data-theme\]:not\(/, `${file} gates on a negative theme selector`)
  }
})

test("every registered theme has a label in the ui catalogue", () => {
  const en = JSON.parse(readFileSync(new URL("../locales/en.json", import.meta.url), "utf8"))
  for (const theme of APPEARANCE_THEMES) assert.ok(en[theme.labelKey], `${theme.labelKey} is not in en.json`)
})
