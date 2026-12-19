import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

// The unsaved dot (PropertyRow `changed`) is a non-text indicator: it needs 3:1 against the
// panels it sits on (WCAG 1.4.11). Accent gold reaches about 2:1 on light panels, so light mode
// gives the dot its own darker gold and dark mode keeps accent gold.
const tokens = readFileSync(new URL("./tokens.css", import.meta.url), "utf8")

const channel = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16) / 255))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const block = selector => {
  const start = tokens.indexOf("\n" + selector + " {")
  assert.ok(start >= 0, "missing block " + selector)
  return tokens.slice(start, tokens.indexOf("}", start))
}
const value = (css, name) => new RegExp(name + ":\\s*([^;]+);").exec(css)?.[1].trim()

test("the light unsaved dot reaches 3:1 on every light panel surface", () => {
  const light = block(":root")
  const low = block(':root:not(.dark)[data-contrast="low"]')
  const dot = value(light, "--color-status-unsaved")
  assert.match(dot ?? "", /^#[0-9A-Fa-f]{6}$/)
  const surfaces = [
    ...["--background", "--card", "--secondary", "--color-surface-deep", "--color-surface-elevated"].map(name => value(light, name)),
    ...["--background", "--card", "--secondary", "--color-surface-deep"].map(name => value(low, name)),
    "#F2F2F2", // a bg-overlay-5 header strip on white
  ]
  for (const surface of surfaces) assert.ok(ratio(dot, surface) >= 3, dot + " on " + surface + ": " + ratio(dot, surface).toFixed(2))
})

test("dark mode keeps accent gold for the dot, and accent gold itself is unchanged", () => {
  assert.equal(value(block(":root.dark"), "--color-status-unsaved"), "var(--color-accent-gold)")
  assert.match(tokens, /--color-status-unsaved:\s*var\(--color-accent-gold\);/)
  assert.match(tokens, /--color-accent-gold:\s*#D4AA4F;/)
  const gold = "#D4AA4F"
  for (const surface of ["#262830", "#2E3038", "#363842", "#111318", "#1A1C22", "#232530"]) {
    assert.ok(ratio(gold, surface) >= 3, gold + " on " + surface)
  }
})
