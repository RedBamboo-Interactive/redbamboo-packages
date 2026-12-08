import { test } from "node:test"
import assert from "node:assert/strict"
import { MAX_SERIES, donutCentre, formatShare, formatTick, formatValue, parts, progressRatio, seriesData, sparklinePath, trendPoints } from "./chart-data.ts"

test("series become rows parallel to the labels, with gaps for anything missing", () => {
  const data = seriesData(["Mon", "Tue", "Wed"], [[1, 2, 3], [4, "x", null]], ["Nova", "Code"])
  assert.deepEqual(data.keys, ["s0", "s1"])
  assert.deepEqual(data.names, ["Nova", "Code"])
  assert.deepEqual(data.rows, [
    { label: "Mon", s0: 1, s1: 4 },
    { label: "Tue", s0: 2, s1: null },
    { label: "Wed", s0: 3, s1: null },
  ])
})

test("a flat list is one series, extra values are cut and names default", () => {
  const data = seriesData(["a", "b"], [5, 6, 7])
  assert.deepEqual(data.rows, [{ label: "a", s0: 5 }, { label: "b", s0: 6 }])
  assert.deepEqual(data.names, ["Series 1"])
})

test("streaming leftovers never throw and never exceed the series cap", () => {
  assert.deepEqual(seriesData(undefined, undefined), { rows: [], keys: [], names: [] })
  assert.deepEqual(seriesData(["a"], [[1], "oops", [2]]).keys, ["s0", "s1"])
  const many = Array.from({ length: 9 }, (_, i) => [i])
  assert.equal(seriesData(["a"], many).keys.length, MAX_SERIES)
})

test("donut parts keep order, drop non-positive values and carry shares", () => {
  assert.deepEqual(parts(["A", "B", "C", "D"], [3, 0, -2, 1]), [
    { name: "A", value: 3, share: 0.75 },
    { name: "D", value: 1, share: 0.25 },
  ])
  assert.deepEqual(parts(["A"], [0]), [])
  assert.deepEqual(parts(undefined, undefined), [])
})

test("past six parts the largest five stay in place and the rest fold into Other", () => {
  const out = parts(["a", "b", "c", "d", "e", "f", "g", "h"], [1, 8, 2, 7, 6, 5, 4, 3])
  assert.deepEqual(out.map(p => p.name), ["b", "d", "e", "f", "g", "Other"])
  const other = out.at(-1)!
  assert.equal(other.value, 6)
  assert.equal(other.other, true)
  assert.ok(Math.abs(out.reduce((s, p) => s + p.share, 0) - 1) < 1e-9)
})

test("sparklines need two points and fit their box", () => {
  assert.deepEqual(trendPoints([1, "x", 2, Infinity, 3]), [1, 2, 3])
  assert.equal(sparklinePath([4]), null)
  const line = sparklinePath([0, 10])!
  assert.equal(line.d, "M0 22 L100 2")
  assert.deepEqual(line.end, [100, 2])
  assert.equal(sparklinePath([5, 5, 5])!.d, "M0 22 L50 22 L100 22")
})

test("numbers read like people write them", () => {
  assert.equal(formatValue(1234.567, " h"), "1,234.57 h")
  assert.equal(formatValue(null), "–")
  assert.equal(formatTick(9_500), "9,500")
  assert.equal(formatTick(12_900), "12.9K")
  assert.equal(formatShare(0.456), "46%")
})

test("progress clamps to its maximum", () => {
  assert.equal(progressRatio(3, 4), 0.75)
  assert.equal(progressRatio(40, undefined), 0.4)
  assert.equal(progressRatio(12, 10), 1)
  assert.equal(progressRatio(-1, 10), 0)
  assert.equal(progressRatio(1, 0), 0)
})

test("a donut of percentages names its largest part; anything else shows its total", () => {
  assert.deepEqual(donutCentre(parts(["Sword", "Shield", "Dodge"], [41, 22, 37]), " %"), { value: "41 %", caption: "Sword" })
  assert.deepEqual(donutCentre(parts(["a", "b"], [14, 13]), "%"), { value: "14%", caption: "a" })
  assert.deepEqual(donutCentre(parts(["a", "b"], [14, 13]), " h"), { value: "27 h", caption: "total" })
  assert.equal(donutCentre([], " h"), null)
})
