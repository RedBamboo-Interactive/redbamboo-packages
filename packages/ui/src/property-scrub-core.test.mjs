import assert from "node:assert/strict"
import { test } from "node:test"
import {
  clampValue,
  decimalsOf,
  dragThreshold,
  finishValue,
  fineStep,
  formatScrubValue,
  parseScrubText,
  roundToDigits,
  scrubDigits,
  scrubDragValue,
  scrubFraction,
  scrubKeyAction,
  scrubStepValue,
} from "./components/property-scrub-core.ts"
import { findUiComponents } from "./component-catalog.ts"

const roughness = { min: 0, max: 1, step: 0.01 }
const depth = { min: 0, max: 100, step: 0.1, digits: 1 }
const raySteps = { min: 8, max: 64, step: 1 }
// RedMatter's light brightness: a 0..5 logarithmic track over 0..1e7 cd/m².
const nits = {
  min: 0, max: 1e7, step: 0.1,
  scale: { min: 0, max: 5, step: 0.01, toSlider: (v) => Math.log10(1 + v) * 5 / 7, fromSlider: (p) => 10 ** (p * 7 / 5) - 1 },
}
const key = (name, shift = false) => scrubKeyAction(name, shift)

test("dragging across the whole width covers the whole range", () => {
  assert.equal(scrubDragValue(roughness, 0, 200, 200), 1)
  assert.equal(scrubDragValue(roughness, 1, -200, 200), 0)
  assert.equal(scrubDragValue(raySteps, 8, 100, 200), 36)
})

test("a drag moves relative to where it started and lands on the step grid", () => {
  assert.equal(scrubDragValue(roughness, 0.5, 21, 200), 0.61) // 0.605 snaps to the nearer 0.61
  assert.equal(scrubDragValue(roughness, 0.5, -20, 200), 0.4)
  assert.equal(scrubDragValue(raySteps, 48, 3, 200), 49) // 0.84 of a step rounds to one step
  assert.equal(scrubDragValue(raySteps, 48, 1, 200), 48)
  assert.equal(scrubDragValue(depth, 4.5, 2, 400), 5)
})

test("Shift drags ten times slower and keeps the fine step", () => {
  assert.equal(scrubDragValue(roughness, 0.5, 20, 200, true), 0.51)
  assert.equal(scrubDragValue(roughness, 0.5, 24, 200, true), 0.512)
  assert.equal(scrubDragValue(raySteps, 48, 40, 200, true), 49) // whole-number steps stay whole
})

test("drags clamp at both ends", () => {
  assert.equal(scrubDragValue(roughness, 0.9, 500, 200), 1)
  assert.equal(scrubDragValue(roughness, 0.1, -500, 200), 0)
  assert.equal(scrubDragValue(raySteps, 60, 1000, 200), 64)
  assert.equal(scrubDragValue(raySteps, 9, -1000, 200), 8)
})

test("a zero-width field does not divide by zero", () => {
  assert.equal(scrubDragValue(roughness, 0.5, 0, 0), 0.5)
  assert.ok(Number.isFinite(scrubDragValue(roughness, 0.5, 3, 0)))
})

test("a scaled drag moves along the track and reports the value", () => {
  const start = 1000
  const moved = scrubDragValue(nits, start, 40, 200) // a fifth of the track: one unit of 0..5
  assert.ok(moved > start * 20 && moved < start * 30, String(moved))
  assert.ok(scrubDragValue(nits, start, 1000, 200) >= 1e7 - 1) // the track end, through the scale
  assert.equal(scrubDragValue(nits, start, -1000, 200), 0)
})

test("arrow keys step, Shift steps finely, Page keys take ten steps, Home and End go to the ends", () => {
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowRight")), 0.51)
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowUp")), 0.51)
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowLeft")), 0.49)
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowDown")), 0.49)
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowRight", true)), 0.501)
  assert.equal(scrubStepValue(roughness, 0.5, key("ArrowLeft", true)), 0.499)
  assert.equal(scrubStepValue(roughness, 0.5, key("PageUp")), 0.6)
  assert.equal(scrubStepValue(roughness, 0.5, key("PageDown")), 0.4)
  assert.equal(scrubStepValue(roughness, 0.5, key("Home")), 0)
  assert.equal(scrubStepValue(roughness, 0.5, key("End")), 1)
  assert.equal(scrubStepValue(depth, 4.5, key("ArrowRight")), 4.6)
  assert.equal(scrubStepValue(raySteps, 48, key("ArrowRight", true)), 49)
  assert.equal(scrubKeyAction("a", false), null)
  assert.equal(scrubKeyAction("Enter", false), null)
})

test("stepping from a value off the grid lands on the next grid line in that direction", () => {
  assert.equal(scrubStepValue(roughness, 0.333, key("ArrowRight")), 0.34)
  assert.equal(scrubStepValue(roughness, 0.333, key("ArrowLeft")), 0.33)
  assert.equal(scrubStepValue(roughness, 0.337, key("ArrowLeft")), 0.33)
  assert.equal(scrubStepValue(roughness, 0.337, key("ArrowRight")), 0.34)
})

test("steps clamp at the ends and repeated steps stay free of float noise", () => {
  assert.equal(scrubStepValue(roughness, 1, key("ArrowRight")), 1)
  assert.equal(scrubStepValue(roughness, 0, key("ArrowLeft")), 0)
  assert.equal(scrubStepValue(raySteps, 64, key("PageUp")), 64)
  let value = 0
  for (let i = 0; i < 30; i++) value = scrubStepValue(roughness, value, key("ArrowRight"))
  assert.equal(value, 0.3)
  value = 0.5
  for (let i = 0; i < 7; i++) value = scrubStepValue(roughness, value, key("ArrowRight", true))
  assert.equal(value, 0.507)
})

test("scaled steps move along the track", () => {
  const up = scrubStepValue(nits, 1000, key("ArrowRight"))
  assert.ok(up > 1000 && up < 1100, String(up))
  assert.ok(scrubStepValue(nits, 1000, key("End")) >= 1e7 - 1)
})

test("rounding keeps what the fine step needs unless digits are given", () => {
  assert.equal(scrubDigits(roughness), 3)
  assert.equal(scrubDigits(raySteps), 0)
  assert.equal(scrubDigits(depth), 1)
  assert.equal(scrubDigits({ min: 0, max: 1, step: 0.005 }), 4)
  assert.equal(scrubDigits({ min: 0, max: 10 }), 2) // default step 0.1
  assert.equal(roundToDigits(0.1 + 0.2, 3), 0.3)
  assert.equal(roundToDigits(-0.0001, 2), 0)
  assert.equal(roundToDigits(4.55, 1), 4.5) // binary 4.55 is just below; toFixed agrees
  assert.equal(finishValue(48.6, raySteps), 49)
  assert.equal(finishValue(4.56, depth), 4.6)
  assert.equal(finishValue(-3, depth), 0)
  assert.equal(finishValue(Number.NaN, depth), 0)
})

test("a field open at one end scrubs and steps along its track and types past it", () => {
  const open = { min: 0, max: Infinity, step: 0.01, scale: { min: 0, max: 10, step: 0.01, toSlider: v => v, fromSlider: p => p } }
  assert.equal(scrubDragValue(open, 2, 1000, 200), 10)
  assert.equal(scrubStepValue(open, 2, key("End")), 10)
  assert.equal(scrubStepValue(open, 2, key("Home")), 0)
  assert.equal(scrubFraction(25, open), 1)
  assert.equal(parseScrubText("25", open), 25)
  assert.equal(parseScrubText("-5", open), 0)
})

test("step helpers", () => {
  assert.equal(decimalsOf(0.01), 2)
  assert.equal(decimalsOf(0.005), 3)
  assert.equal(decimalsOf(1e-7), 7)
  assert.equal(decimalsOf(2.5e-7), 8)
  assert.equal(decimalsOf(5), 0)
  assert.equal(fineStep(0.1), 0.01)
  assert.equal(fineStep(1), 1)
  assert.equal(fineStep(10), 1)
  assert.equal(fineStep(50), 5)
  assert.equal(clampValue(5, 0, 1), 1)
})

test("the fill follows the track, clamped", () => {
  assert.equal(scrubFraction(0.25, roughness), 0.25)
  assert.equal(scrubFraction(36, raySteps), 0.5)
  assert.equal(scrubFraction(2, roughness), 1)
  assert.equal(scrubFraction(-2, roughness), 0)
  assert.equal(scrubFraction(5, { min: 5, max: 5 }), 0)
  assert.ok(Math.abs(scrubFraction(1e7, nits) - 1) < 1e-9)
})

test("typed text: decimal comma, the unit, clamping, rounding, refusals", () => {
  assert.equal(parseScrubText("0.25", roughness), 0.25)
  assert.equal(parseScrubText(" 4,5 cm ", depth, "cm"), 4.5)
  assert.equal(parseScrubText("4.56", depth, "cm"), 4.6)
  assert.equal(parseScrubText("250", depth), 100)
  assert.equal(parseScrubText("-1", roughness), 0)
  assert.equal(parseScrubText(".5", roughness), 0.5)
  assert.equal(parseScrubText("1e-1", roughness), 0.1)
  assert.equal(parseScrubText("48.4", raySteps), 48)
  assert.equal(parseScrubText("", roughness), null)
  assert.equal(parseScrubText("abc", roughness), null)
  assert.equal(parseScrubText("1,000.5", depth), null)
  assert.equal(parseScrubText("Infinity", depth), null)
})

test("shown text drops trailing zeros", () => {
  assert.equal(formatScrubValue(1, 2), "1")
  assert.equal(formatScrubValue(1.1, 2), "1.1")
  assert.equal(formatScrubValue(4.5, 1), "4.5")
  assert.equal(formatScrubValue(0.12345, 3), "0.123")
})

test("touch gets a larger click allowance than a mouse", () => {
  assert.equal(dragThreshold("mouse"), 3)
  assert.equal(dragThreshold("pen"), 3)
  assert.equal(dragThreshold("touch"), 6)
})

test("the catalogue lists the scrub and segmented controls", () => {
  const ids = findUiComponents("scrub").map(entry => entry.id)
  assert.ok(ids.includes("property-editor"), ids.join(", "))
  const editor = findUiComponents("segmented").find(entry => entry.id === "property-editor")
  assert.ok(editor?.exports.includes("PropertySegmented"))
  assert.ok(editor?.exports.includes("PropertyScrub"))
})
