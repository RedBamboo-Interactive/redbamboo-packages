import { test } from "node:test"
import assert from "node:assert/strict"
import { addDays, addMonths, calendarEvents, initialMonth, monthGrid, moveItem, parseDate, parseMonth, rankOrder, weekday } from "./calendar-data.ts"

test("dates parse as written, with no time zone, and impossible dates are refused", () => {
  assert.deepEqual(parseDate("2026-12-08"), { year: 2026, month: 12, day: 8 })
  assert.deepEqual(parseDate("2026-12-08T09:30"), { year: 2026, month: 12, day: 8, time: "09:30" })
  assert.deepEqual(parseDate("2026-12-08T23:59:00Z"), { year: 2026, month: 12, day: 8, time: "23:59" })
  assert.equal(parseDate("2026-02-30"), null)
  assert.equal(parseDate("2026-13-01"), null)
  assert.equal(parseDate("2026-12-08T24:00"), null)
  assert.equal(parseDate("tomorrow"), null)
  assert.equal(parseDate(20261208), null)
  assert.deepEqual(parseMonth("2026-12"), { year: 2026, month: 12 })
  assert.equal(parseMonth("2026-00"), null)
})

test("month and day arithmetic crosses years and leap days", () => {
  assert.deepEqual(addMonths(2026, 12, 1), { year: 2027, month: 1 })
  assert.deepEqual(addMonths(2026, 1, -1), { year: 2025, month: 12 })
  assert.deepEqual(addDays({ year: 2028, month: 2, day: 28 }, 1), { year: 2028, month: 2, day: 29 })
  assert.equal(weekday({ year: 2026, month: 12, day: 7 }), 0, "7 Dec 2026 is a Monday")
  assert.equal(weekday({ year: 2026, month: 12, day: 13 }), 6)
})

test("December 2026 lays out Monday first in whole weeks with its events", () => {
  const events = calendarEvents(["2026-12-24T18:00", "2026-12-08", "bad", "2026-12-24T12:00", "2027-01-01"], ["Dinner", "Cards", "x", "Lunch", "New year"])
  assert.deepEqual(events.map(e => [e.date, e.time, e.title].filter(Boolean).join(" ")), [
    "2026-12-08 Cards", "2026-12-24 12:00 Lunch", "2026-12-24 18:00 Dinner", "2027-01-01 New year",
  ])
  const weeks = monthGrid(2026, 12, events)
  assert.equal(weeks.length, 5)
  assert.ok(weeks.every(w => w.length === 7))
  assert.equal(weeks[0]![0]!.date, "2026-11-30")
  assert.equal(weeks[0]![1]!.date, "2026-12-01")
  assert.equal(weeks[0]![0]!.inMonth, false)
  const christmasEve = weeks.flat().find(d => d.date === "2026-12-24")!
  assert.deepEqual(christmasEve.events.map(e => e.title), ["Lunch", "Dinner"])
  assert.equal(weeks[4]![4]!.date, "2027-01-01")
  assert.equal(weeks[4]![4]!.events[0]!.title, "New year")
})

test("a calendar opens on the explicit month, then the picked date, then the first event, then today", () => {
  const today = { year: 2026, month: 12, day: 8 }
  const events = calendarEvents(["2027-03-02"], ["Trip"])
  assert.deepEqual(initialMonth("2027-05", "2027-01-10", events, today), { year: 2027, month: 5 })
  assert.deepEqual(initialMonth(undefined, "2027-01-10", events, today), { year: 2027, month: 1 })
  assert.deepEqual(initialMonth(undefined, undefined, events, today), { year: 2027, month: 3 })
  assert.deepEqual(initialMonth(undefined, undefined, [], today), { year: 2026, month: 12 })
})

test("rankings keep a valid bound order, add what is missing and drop strangers", () => {
  assert.deepEqual(rankOrder(["a", "b", "c"], ["c", "a"]), ["c", "a", "b"])
  assert.deepEqual(rankOrder(["a", "b", "c"], ["x", "b", "b"]), ["b", "a", "c"])
  assert.deepEqual(rankOrder(["a", "b"], undefined), ["a", "b"])
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"])
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"])
  assert.deepEqual(moveItem(["a", "b"], 1, 2), ["a", "b"])
})
