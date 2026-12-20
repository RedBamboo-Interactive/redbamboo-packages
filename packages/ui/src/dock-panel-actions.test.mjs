import assert from "node:assert/strict"
import { test } from "node:test"
import { dockPanelEntries } from "./components/dock/panel-actions.ts"

const zones = ["left", "right", "bottom"]
const ids = (entries) => entries.map((entry) => entry.id)

function handlers(calls) {
  return {
    moveToZone: (zone) => calls.push(`zone:${zone}`),
    moveToOwnLane: () => calls.push("own"),
    collapse: () => calls.push("collapse"),
    close: () => calls.push("close"),
  }
}

test("the grip menu's items, in its order, with the current zone disabled", () => {
  const calls = []
  const entries = dockPanelEntries({ zones, zone: "right", canMoveToOwnLane: true, collapsible: true, closable: true }, handlers(calls))
  assert.deepEqual(ids(entries), [
    "dock-move-left", "dock-move-right", "dock-move-bottom", "dock-own-column",
    "dock-collapse-separator", "dock-collapse", "dock-close-separator", "dock-close",
  ])
  assert.deepEqual(entries.slice(0, 3).map((entry) => [entry.label, entry.disabled]), [
    ["Move to left", false], ["Move to right", true], ["Move to bottom", false],
  ])
  for (const entry of entries) entry.run?.()
  assert.deepEqual(calls, ["zone:left", "zone:right", "zone:bottom", "own", "collapse", "close"])
})

test("bottom panels have no own column; fixed panels have no Collapse or Close", () => {
  const entries = dockPanelEntries({ zones, zone: "bottom", canMoveToOwnLane: false, collapsible: false, closable: false }, handlers([]))
  assert.deepEqual(ids(entries), ["dock-move-left", "dock-move-right", "dock-move-bottom"])
  const side = dockPanelEntries({ zones, zone: "left", canMoveToOwnLane: false, collapsible: false, closable: false }, handlers([]))
  assert.equal(side.find((entry) => entry.id === "dock-own-column").disabled, true)
})

test("Open in new window sits with the moves, after own column, and runs its handler", () => {
  const calls = []
  const state = { zones, zone: "right", canMoveToOwnLane: true, collapsible: true, closable: true, openInNewWindow: "Ouvrir dans une nouvelle fenêtre" }
  const entries = dockPanelEntries(state, { ...handlers(calls), openInNewWindow: () => calls.push("window") })
  assert.deepEqual(ids(entries), [
    "dock-move-left", "dock-move-right", "dock-move-bottom", "dock-own-column", "dock-new-window",
    "dock-collapse-separator", "dock-collapse", "dock-close-separator", "dock-close",
  ])
  const entry = entries.find((item) => item.id === "dock-new-window")
  assert.equal(entry.label, "Ouvrir dans une nouvelle fenêtre", "the caller's localized label")
  assert.equal(entry.icon, "ph-bold ph-arrow-square-out", "the app switcher's new-window icon")
  assert.equal(entry.disabled, false)
  entry.run()
  assert.deepEqual(calls, ["window"])
  // A bottom panel has no own column: the entry follows the zone moves.
  const bottom = dockPanelEntries({ ...state, zone: "bottom", collapsible: false, closable: false }, { ...handlers([]), openInNewWindow: () => {} })
  assert.deepEqual(ids(bottom), ["dock-move-left", "dock-move-right", "dock-move-bottom", "dock-new-window"])
})

test("Open in new window is absent unless the panel can travel, and disabled while locked", () => {
  const base = { zones, zone: "left", canMoveToOwnLane: true, collapsible: false, closable: true }
  const open = { ...handlers([]), openInNewWindow: () => {} }
  assert.ok(!ids(dockPanelEntries(base, open)).includes("dock-new-window"), "no label: the host cannot open windows or the panel cannot travel")
  assert.ok(!ids(dockPanelEntries({ ...base, openInNewWindow: "Open in new window" }, handlers([]))).includes("dock-new-window"), "no handler")
  const locked = dockPanelEntries({ ...base, locked: true, openInNewWindow: "Open in new window" }, open)
  assert.equal(locked.find((entry) => entry.id === "dock-new-window").disabled, true)
})
