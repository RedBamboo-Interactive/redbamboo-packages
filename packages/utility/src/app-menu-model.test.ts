import assert from "node:assert/strict"
import test from "node:test"
import {
  appGroupId,
  groupApps,
  isGroupOpen,
  matchText,
  movePinned,
  planPinDrag,
  reorderWithinGroup,
  resolvePinnedApps,
  pinTitle,
  searchSwitcher,
  splitAtMatch,
  stepHighlight,
  stepPinned,
  toggleCollapsedGroup,
  togglePinned,
} from "./app-menu-model.ts"

interface FixtureSection { id: string; name: string }
interface FixtureApp { id: string; name: string; group?: string; disabled?: boolean; sections?: FixtureSection[] }

const apps: FixtureApp[] = [
  { id: "alpha", name: "Alpha", group: "core", sections: [{ id: "alpha-chat", name: "Chat" }] },
  { id: "tune-smith", name: "TuneSmith", group: "create", sections: [
    { id: "tune-cues", name: "Cues" },
    { id: "tune-settings", name: "Settings" },
  ] },
  { id: "house", name: "House Panel", group: "life", sections: [
    { id: "house-tunes", name: "Tunes" },
    { id: "house-lights", name: "Lights" },
  ] },
  { id: "beta", name: "Beta", group: "core" },
  { id: "loose", name: "Loose", group: "experimental" },
  { id: "bare", name: "Bare" },
  { id: "ops", name: "Ops", group: " RUN " },
]

test("groups follow the known order, keep app order inside, and collect unknown or missing groups last", () => {
  const groups = groupApps(apps)
  assert.deepEqual(groups.map((group) => [group.id, group.label]), [
    ["core", "Core"],
    ["create", "Create"],
    ["life", "Life"],
    ["run", "Run"],
    ["more", "More"],
  ])
  assert.deepEqual(groups[0].apps.map((app) => app.id), ["alpha", "beta"])
  assert.deepEqual(groups[3].apps.map((app) => app.id), ["ops"])
  assert.deepEqual(groups[4].apps.map((app) => app.id), ["loose", "bare"])
  assert.equal(appGroupId(undefined), "more")
  assert.equal(appGroupId("Create"), "create")
})

test("empty groups are left out", () => {
  assert.deepEqual(groupApps([{ id: "x", group: "life" }]).map((group) => group.id), ["life"])
  assert.deepEqual(groupApps([]), [])
})

test("reordering moves an app inside its group and keeps every other app in place", () => {
  const groups = groupApps(apps)
  assert.deepEqual(reorderWithinGroup(groups, "beta", "alpha", "before"), [
    "beta", "alpha", "tune-smith", "house", "ops", "loose", "bare",
  ])
  assert.deepEqual(reorderWithinGroup(groups, "loose", "bare", "after"), [
    "alpha", "beta", "tune-smith", "house", "ops", "bare", "loose",
  ])
})

test("reordering refuses a drop into another group and a drop that changes nothing", () => {
  const groups = groupApps(apps)
  assert.equal(reorderWithinGroup(groups, "alpha", "tune-smith", "before"), null)
  assert.equal(reorderWithinGroup(groups, "alpha", "beta", "before"), null)
  assert.equal(reorderWithinGroup(groups, "alpha", "alpha", "after"), null)
  assert.equal(reorderWithinGroup(groups, "missing", "alpha", "after"), null)
})

test("matching is case-insensitive and prefers the start of a word, camelCase included", () => {
  assert.deepEqual(matchText("TuneSmith", "smi"), { start: 4, end: 7 })
  assert.deepEqual(matchText("House Panel", "PAN"), { start: 6, end: 9 })
  assert.deepEqual(matchText("Unsmith", "smi"), { start: 2, end: 5 })
  assert.deepEqual(matchText("aXa", "a"), { start: 0, end: 1 })
  assert.equal(matchText("Alpha", "zz"), null)
  assert.equal(matchText("Alpha", "   "), null)
  assert.deepEqual(splitAtMatch("TuneSmith", { start: 0, end: 2 }), ["", "Tu", "neSmith"])
  assert.deepEqual(splitAtMatch("TuneSmith", null), ["TuneSmith", "", ""])
})

test("search returns apps by name and sections by their own name or their app's name", () => {
  const results = searchSwitcher(apps, "tu")
  assert.deepEqual(results.apps.map((hit) => hit.app.id), ["tune-smith"])
  assert.deepEqual(
    results.sections.map((hit) => [hit.app.id, hit.section.id, !!hit.appMatch, !!hit.sectionMatch]),
    [
      ["tune-smith", "tune-cues", true, false],
      ["tune-smith", "tune-settings", true, false],
      ["house", "house-tunes", false, true],
    ],
  )
})

test("search ranks a name start ahead of a word start ahead of a match inside a word", () => {
  const ranked = searchSwitcher([
    { id: "inner", name: "Prelight" },
    { id: "word", name: "Room Light" },
    { id: "start", name: "Lighthouse" },
  ], "light")
  assert.deepEqual(ranked.apps.map((hit) => hit.app.id), ["start", "word", "inner"])
})

test("a disabled app still lists in search but its sections don't, and a blank query finds nothing", () => {
  const results = searchSwitcher([
    { id: "off", name: "Tuner", disabled: true, sections: [{ id: "off-1", name: "Tunes" }] },
  ], "tun")
  assert.deepEqual(results.apps.map((hit) => hit.app.id), ["off"])
  assert.deepEqual(results.sections, [])
  assert.deepEqual(searchSwitcher(apps, "  "), { apps: [], sections: [] })
})

test("pins toggle in and out, resolve in pin order and skip apps that are gone", () => {
  assert.deepEqual(togglePinned([], "beta"), ["beta"])
  assert.deepEqual(togglePinned(["beta", "alpha"], "beta"), ["alpha"])
  assert.deepEqual(togglePinned(["beta"], "ops"), ["beta", "ops"])
  assert.deepEqual(
    resolvePinnedApps(apps, ["ops", "gone", "alpha", "ops"]).map((app) => app.id),
    ["ops", "alpha"],
  )
  assert.deepEqual(resolvePinnedApps(apps, []), [])
})

test("a dragged pin lands before or after its target and pins of missing apps keep their place", () => {
  assert.deepEqual(movePinned(["a", "b", "c"], "c", "a", "before"), ["c", "a", "b"])
  assert.deepEqual(movePinned(["a", "b", "c"], "a", "c", "after"), ["b", "c", "a"])
  assert.deepEqual(movePinned(["a", "b", "c"], "a", "c", "before"), ["b", "a", "c"])
  assert.deepEqual(movePinned(["a", "gone", "b"], "b", "a", "before"), ["b", "a", "gone"])
  // Dropping beside itself, on itself, or with an id that isn't pinned changes nothing.
  assert.equal(movePinned(["a", "b", "c"], "a", "b", "before"), null)
  assert.equal(movePinned(["a", "b", "c"], "b", "a", "after"), null)
  assert.equal(movePinned(["a", "b"], "a", "a", "after"), null)
  assert.equal(movePinned(["a", "b"], "x", "a", "before"), null)
  assert.equal(movePinned(["a", "b"], "a", "x", "before"), null)
})

test("move left and right step over the shown pins only, and stop at the ends", () => {
  const pinned = ["a", "gone", "b", "c"]
  const shown = ["a", "b", "c"]
  assert.deepEqual(stepPinned(pinned, shown, "b", -1), ["b", "a", "gone", "c"])
  assert.deepEqual(stepPinned(pinned, shown, "b", 1), ["a", "gone", "c", "b"])
  assert.deepEqual(stepPinned(pinned, shown, "a", 1), ["gone", "b", "a", "c"])
  assert.equal(stepPinned(pinned, shown, "a", -1), null)
  assert.equal(stepPinned(pinned, shown, "c", 1), null)
  assert.equal(stepPinned(pinned, shown, "gone", 1), null)
})

test("folded groups stay folded except the one holding the open app", () => {
  const folded = toggleCollapsedGroup([], "life")
  assert.deepEqual(folded, ["life"])
  assert.deepEqual(toggleCollapsedGroup(folded, "life"), [])
  assert.equal(isGroupOpen("life", folded, "core"), false)
  assert.equal(isGroupOpen("life", folded, "life"), true)
  assert.equal(isGroupOpen("core", folded, null), true)
})

test("arrow keys wrap and skip rows that can't be opened", () => {
  assert.equal(stepHighlight(-1, 1, 3), 0)
  assert.equal(stepHighlight(-1, -1, 3), 2)
  assert.equal(stepHighlight(2, 1, 3), 0)
  assert.equal(stepHighlight(0, -1, 3), 2)
  assert.equal(stepHighlight(0, 1, 3, (index) => index === 1), 2)
  assert.equal(stepHighlight(0, 1, 2, () => true), -1)
  assert.equal(stepHighlight(0, 1, 0), -1)
})

test("pinTitle adds the live status after the app name", () => {
  assert.equal(pinTitle({ name: "Code", liveStatus: { text: "2 running" } }), "Code · 2 running")
  assert.equal(pinTitle({ name: "Code", liveStatus: { text: "  " } }), "Code")
  assert.equal(pinTitle({ name: "Gallery" }), "Gallery")
})

// Four 24-wide pins with 6 of gap: a=0, b=30, c=60, d=90.
const slots = ["a", "b", "c", "d"].map((id, index) => ({ id, left: index * 30, width: 24 }))

test("a pin dragged less than half way past its neighbour stays put", () => {
  const plan = planPinDrag(slots, "a", 10)!
  assert.equal(plan.target, null)
  assert.deepEqual(plan.shifts, {})
  assert.equal(plan.offset, 10)
  assert.equal(plan.settleOffset, 0)
})

test("dragging a pin right opens the gap by sliding the pins it passes left", () => {
  const plan = planPinDrag(slots, "a", 66)!
  assert.deepEqual(plan.target, { id: "d", position: "before" })
  assert.deepEqual(plan.shifts, { b: -30, c: -30 })
  assert.equal(plan.settleOffset, 60)
})

test("dragging a pin left slides the pins it passes right", () => {
  const plan = planPinDrag(slots, "d", -90)!
  assert.deepEqual(plan.target, { id: "a", position: "before" })
  assert.deepEqual(plan.shifts, { a: 30, b: 30, c: 30 })
  assert.equal(plan.settleOffset, -90)
})

test("a pin dragged past the last one lands after it, and never leaves the bar", () => {
  const plan = planPinDrag(slots, "b", 500)!
  assert.deepEqual(plan.target, { id: "d", position: "after" })
  assert.equal(plan.offset, 90 + 24 - (30 + 24))
  assert.deepEqual(plan.shifts, { c: -30, d: -30 })
  assert.equal(planPinDrag(slots, "b", -500)!.offset, -30)
})

test("unequal widths settle each pin at the start of its new slot", () => {
  const uneven = [{ id: "a", left: 0, width: 40 }, { id: "b", left: 46, width: 20 }]
  const plan = planPinDrag(uneven, "a", 40)!
  assert.deepEqual(plan.target, { id: "b", position: "after" })
  assert.deepEqual(plan.shifts, { b: -46 })
  assert.equal(plan.settleOffset, 26)
})

test("planning needs the dragged pin to be on the bar", () => {
  assert.equal(planPinDrag(slots, "x", 10), null)
  assert.equal(planPinDrag([slots[0]], "a", 10)!.target, null)
})
