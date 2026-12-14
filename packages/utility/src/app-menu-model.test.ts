import assert from "node:assert/strict"
import test from "node:test"
import {
  appGroupId,
  groupApps,
  isGroupOpen,
  matchText,
  reorderWithinGroup,
  resolvePinnedApps,
  rowHint,
  searchSwitcher,
  splitAtMatch,
  stepHighlight,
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

test("rowHint lists an app's sections only when there are at least two", () => {
  assert.equal(rowHint({ name: "TuneSmith", sections: [{ name: "Cues" }, { name: "Settings" }] }), "Cues, Settings")
  assert.equal(rowHint({ name: "Alpha", sections: [{ name: "Chat" }] }), undefined)
  assert.equal(rowHint({ name: "Beta" }), undefined)
  assert.equal(
    rowHint({ name: "Glow", sections: [{ name: "Today" }, { name: "glow" }, { name: "Themes" }] }),
    "Today, Themes",
  )
  assert.equal(rowHint({ name: "Glow", sections: [{ name: "Glow" }, { name: "Today" }] }), undefined)
})
