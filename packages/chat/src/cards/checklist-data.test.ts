import { test } from "node:test"
import assert from "node:assert/strict"
import { checkedIds, checklistRows, linkHost, toggleChecked } from "./checklist-data.ts"

test("rows are normalised: label required, id falls back to the label, first duplicate wins", () => {
  const rows = checklistRows([
    { id: "a", label: " Cloths ", detail: "3", price: "CHF 1.70", link: "https://www.coop.ch/p/1", image: "/x.png" },
    { label: "Mop head" },
    { id: "a", label: "Again" },
    { id: "b" },
    "text",
    null,
    { id: 7, label: "Numeric id" },
    { label: "Bad link", link: "javascript:alert(1)" },
  ])
  assert.deepEqual(rows.map(r => [r.id, r.label]), [["a", "Cloths"], ["Mop head", "Mop head"], ["7", "Numeric id"], ["Bad link", "Bad link"]])
  assert.equal(rows[0].link, "https://www.coop.ch/p/1")
  assert.equal(rows[3].link, undefined)
  assert.deepEqual(checklistRows(undefined), [])
  assert.deepEqual(checklistRows("nope"), [])
})

test("saved state: unknown ids are ignored, junk is nothing ticked, order follows the rows", () => {
  const rows = checklistRows([{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }])
  assert.deepEqual(checkedIds(rows, ["c", "gone", "a", "a", 3]), ["a", "c"])
  assert.deepEqual(checkedIds(rows, "a"), [])
  assert.deepEqual(checkedIds(rows, undefined), [])
  assert.deepEqual(toggleChecked(rows, ["c", "gone"], "a"), ["a", "c"])
  assert.deepEqual(toggleChecked(rows, ["a", "c"], "a"), ["c"])
  assert.deepEqual(toggleChecked(rows, null, "b"), ["b"])
})

test("an edited label or price keeps its tick because state is by id", () => {
  const before = checklistRows([{ id: "x", label: "Sponges", price: "CHF 4.85" }])
  const after = checklistRows([{ id: "x", label: "Sponges 2-pack", price: "CHF 5.10" }])
  const saved = toggleChecked(before, [], "x")
  assert.deepEqual(checkedIds(after, saved), ["x"])
})

test("linkHost names where a link goes", () => {
  assert.equal(linkHost("https://www.coop.ch/de/p/1"), "coop.ch")
  assert.equal(linkHost("not a url"), "")
})
