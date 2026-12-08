import { test } from "node:test"
import assert from "node:assert/strict"
import { cardTitle, cardValues, formatCardValues, safeCardLink, safeCardMediaSrc } from "./card-values.ts"

test("renderer state reads as plain names", () => {
  assert.deepEqual(cardValues({ $look: "Cobalt merino", $accent: "#c74b7a", plain: 1 }), { look: "Cobalt merino", accent: "#c74b7a", plain: 1 })
  assert.deepEqual(cardValues(undefined), {})
})

test("values format as one readable line, bounded", () => {
  assert.equal(formatCardValues({ look: "Cobalt merino", accent: "#c74b7a" }), "look = Cobalt merino, accent = #c74b7a")
  assert.equal(formatCardValues({ picks: ["a", "b"], on: true, none: null }), "picks = a, b, on = true, none = none")
  assert.equal(formatCardValues({ note: "x".repeat(100) }, { maxValue: 10 }), `note = ${"x".repeat(9)}…`)
  const many = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`k${i}`, i]))
  assert.match(formatCardValues(many), /, \+2 more$/)
})

test("the title comes from the root Card call", () => {
  assert.equal(cardTitle('root = Card("Tomorrow\'s look", [a])\na = Text("x")'), "Tomorrow's look")
  assert.equal(cardTitle('a = Text("x")\nroot = Card("Say \\"hi\\"", [a])'), 'Say "hi"')
  assert.equal(cardTitle('root = Stack([a])'), "Card")
})

test("cards load media only over http(s) or from the same origin", () => {
  assert.equal(safeCardMediaSrc("/api/assets/x.png"), "/api/assets/x.png")
  assert.equal(safeCardMediaSrc("https://example.com/a.png"), "https://example.com/a.png")
  assert.equal(safeCardMediaSrc("//evil.example/a.png"), undefined)
  assert.equal(safeCardMediaSrc("javascript:alert(1)"), undefined)
  assert.equal(safeCardMediaSrc("data:image/png;base64,AAAA"), undefined)
  assert.equal(safeCardMediaSrc("file:///C:/x.png"), undefined)
  assert.equal(safeCardMediaSrc("  "), undefined)
})

test("cards open http(s) links only", () => {
  assert.equal(safeCardLink("https://leaf.example/docs"), "https://leaf.example/docs")
  assert.equal(safeCardLink("javascript:alert(1)"), undefined)
  assert.equal(safeCardLink("/relative"), undefined)
  assert.equal(safeCardLink(42), undefined)
})
