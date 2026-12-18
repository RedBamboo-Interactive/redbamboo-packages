import assert from "node:assert/strict"
import { register } from "node:module"
import { test } from "node:test"

// store.ts imports its siblings without an extension, as the bundler allows; resolve them to `.ts` here.
register("data:text/javascript," + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context) } catch (error) {
      if (specifier.startsWith(".") && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context)
      throw error
    }
  }
`))
// Only for `instanceof HTMLElement` while recording focus before a move; no DOM is needed otherwise.
globalThis.HTMLElement ??= class HTMLElement {}

const { DockStore } = await import("./components/dock/store.ts")
const { findPanel } = await import("./components/dock/layout.ts")

const FRAME = { left: 0, top: 0, width: 1400, height: 900 }
const LANE = 300

/** A stand-in for the rendered frame: one element per visible lane and group, laid out from the snapshot. */
function fakeFrame(store) {
  const element = (rect, dataset = {}) => ({ dataset, getBoundingClientRect: () => rect })
  const geometry = () => {
    const { visible } = store.getSnapshot()
    const lanes = []
    const groups = []
    const sideWidth = { left: visible.zones.left.length * LANE, right: visible.zones.right.length * LANE }
    for (const zone of ["left", "right"]) {
      visible.zones[zone].forEach((lane, index) => {
        // Lanes are ordered from the centre outward on both sides.
        const left = zone === "right" ? FRAME.width - sideWidth.right + index * LANE : sideWidth.left - (index + 1) * LANE
        const laneRect = { left, top: 0, width: LANE, height: FRAME.height }
        lanes.push(element(laneRect, { dockLane: lane.id }))
        const height = FRAME.height / lane.groups.length
        lane.groups.forEach((group, at) => {
          groups.push(element({ left, top: at * height, width: LANE, height }, { dockGroup: group.id, dockGroupZone: zone }))
        })
      })
    }
    const column = { left: sideWidth.left, top: 0, width: FRAME.width - sideWidth.left - sideWidth.right, height: FRAME.height }
    return { lanes, groups, column }
  }
  return {
    getBoundingClientRect: () => FRAME,
    querySelectorAll(selector) {
      const { lanes, groups } = geometry()
      if (selector === "[data-dock-group]") return groups
      if (selector === "[data-dock-lane]") return lanes
      return []
    },
    querySelector(selector) {
      const { column } = geometry()
      if (selector === "[data-dock-column]" || selector === "[data-dock-center]") return element(column)
      return null
    },
  }
}

function meta(title, extra = {}) {
  return { title, defaultZone: "right", surface: "elevated", affinity: "tools", collapsible: false, closable: true, ...extra }
}

/** A dock with Settings and History stacked on the right, and the list on the left. */
function dock() {
  const store = new DockStore({ defaultView: null, activeElement: null }, { layoutId: "test", storagePrefix: null, enabled: true })
  store.claim("list", {}, meta("Discussions", { defaultZone: "left", affinity: "list" }))
  store.claim("settings", {}, meta("Settings", { order: 40 }))
  store.claim("history", {}, meta("History", { order: 20 }))
  store.setFrame(fakeFrame(store))
  return store
}

const targets = (drag) => drag.candidates.map(({ target }) => JSON.stringify(target))
const centre = ({ hit }) => [hit.left + hit.width / 2, hit.top + hit.height / 2]
const groupOf = (store, panelId) => findPanel(store.getSnapshot().layout, panelId).group.id

/** Moves the dragged pointer onto the candidate that matches `target`. */
function hover(store, target) {
  const candidate = store.getDrag().candidates.find((entry) => Object.entries(target).every(([key, value]) => entry.target[key] === value))
  assert.ok(candidate, `a ${JSON.stringify(target)} candidate`)
  store.updateDrag(...centre(candidate))
  assert.deepEqual(store.getDrag().active?.target, candidate.target)
}

test("an external source drags a panel that is not registered, without registering or placing it", () => {
  const store = dock()
  const layout = store.getSnapshot().layout
  assert.equal(store.startDrag("pane:1", 700, 450), false, "no source: an unknown panel cannot drag")
  assert.equal(store.startDrag("pane:1", 700, 450, { title: "Discussion one", icon: "ph-bold ph-push-pin" }), true)
  const drag = store.getDrag()
  assert.equal(drag.panelId, "pane:1")
  assert.equal(drag.title, "Discussion one")
  assert.equal(drag.icon, "ph-bold ph-push-pin")
  assert.equal(drag.external, true)
  assert.equal(drag.floating, false)
  // Every group of the dock is a target; the source has no group of its own to exclude.
  for (const panelId of ["list", "settings", "history"]) {
    const group = groupOf(store, panelId)
    for (const side of ["before", "after"]) assert.ok(targets(drag).includes(JSON.stringify({ kind: "split", groupId: group, side })))
    assert.ok(targets(drag).includes(JSON.stringify({ kind: "tab", groupId: group })))
  }
  assert.ok(!store.getSnapshot().panels.has("pane:1"), "nothing registered")
  assert.equal(store.getSnapshot().layout, layout, "nothing placed while dragging")
})

test("a drop records the placement, and the panel registers into it", () => {
  const store = dock()
  store.startDrag("pane:1", 0, 0, { title: "Discussion one" })
  const settings = groupOf(store, "settings")
  hover(store, { kind: "split", groupId: settings, side: "after" })
  assert.equal(store.drop(), true)
  assert.equal(store.getDrag(), null)
  const placed = findPanel(store.getSnapshot().layout, "pane:1")
  assert.ok(placed, "placement recorded for the unregistered id")
  assert.equal(placed.zone, "right")
  const lane = placed.lane.groups.map((group) => group.panels)
  assert.deepEqual(lane.findIndex((panels) => panels.includes("pane:1")), lane.findIndex((panels) => panels.includes("settings")) + 1, "split after Settings")
  const visible = () => store.getSnapshot().visible.zones.right.flatMap((entry) => entry.groups.map((group) => group.panels))
  assert.ok(!visible().flat().includes("pane:1"), "not shown until it registers")

  const before = store.getSnapshot().layout
  store.claim("pane:1", {}, meta("Discussion one", { tabs: false }))
  assert.deepEqual(store.getSnapshot().layout.zones, before.zones, "registering keeps the dropped placement")
  assert.deepEqual(visible().find((panels) => panels.includes("pane:1")), ["pane:1"], "shown in its own group")
})

test("a cancelled external drag, or one released off target, leaves nothing behind", () => {
  const store = dock()
  const layout = store.getSnapshot().layout
  store.startDrag("pane:1", 0, 0, { title: "Discussion one" })
  hover(store, { kind: "split", groupId: groupOf(store, "settings"), side: "before" })
  store.cancelDrag()
  assert.equal(store.getDrag(), null)
  assert.equal(store.getSnapshot().layout, layout)

  store.startDrag("pane:1", 700, 450, { title: "Discussion one" })
  assert.equal(store.getDrag().active, null, "the centre is not a target")
  assert.equal(store.drop(), false)
  assert.equal(store.getSnapshot().layout, layout)
  assert.equal(findPanel(layout, "pane:1"), null)
})

test("locked or disabled docks start no external drag", () => {
  const store = dock()
  store.setLocked(true)
  assert.equal(store.startDrag("pane:1", 0, 0, { title: "Discussion one" }), false)
  assert.equal(store.startDrag("settings", 0, 0), false)
  store.setLocked(false)
  store.configure({ layoutId: "test", storagePrefix: null, enabled: false })
  assert.equal(store.startDrag("pane:1", 0, 0, { title: "Discussion one" }), false)
  assert.equal(store.getDrag(), null)
})

test("tabs: false removes every tab target, for a source and for a registered panel", () => {
  const store = dock()
  const kinds = () => new Set(store.getDrag().candidates.map(({ target }) => target.kind))

  store.startDrag("pane:1", 0, 0, { title: "Discussion one", tabs: false })
  assert.ok(!kinds().has("tab"))
  assert.ok(kinds().has("split") && kinds().has("lane"), "splits and columns stay")
  const withoutTabs = targets(store.getDrag())
  store.cancelDrag()
  store.startDrag("pane:1", 0, 0, { title: "Discussion one" })
  assert.deepEqual(targets(store.getDrag()).filter((target) => !target.includes('"tab"')), withoutTabs, "nothing else changes")
  store.cancelDrag()

  store.claim("pane:2", {}, meta("Discussion two", { tabs: false }))
  store.startDrag("pane:2", 0, 0)
  assert.ok(!kinds().has("tab"))
  store.cancelDrag()
  store.startDrag("history", 0, 0)
  assert.ok(kinds().has("tab"), "other panels still tab onto ordinary groups")
  store.cancelDrag()
})

test("a group holding a tabs:false panel refuses every incoming tab, registered or external", () => {
  const store = dock()
  store.claim("pane:2", {}, meta("Discussion two", { tabs: false }))
  const pane = groupOf(store, "pane:2")
  const onPane = () => targets(store.getDrag()).filter((target) => target.includes(`"groupId":"${pane}"`))
  const tabOn = (groupId) => JSON.stringify({ kind: "tab", groupId })

  for (const start of [() => store.startDrag("history", 0, 0), () => store.startDrag("pane:1", 0, 0, { title: "Discussion one" })]) {
    start()
    assert.ok(!onPane().includes(tabOn(pane)), "no tab onto the pane")
    assert.deepEqual(onPane(), [
      JSON.stringify({ kind: "split", groupId: pane, side: "before" }),
      JSON.stringify({ kind: "split", groupId: pane, side: "after" }),
    ], "splits beside the pane are still offered")
    assert.ok(targets(store.getDrag()).includes(tabOn(groupOf(store, "settings"))), "ordinary groups still take tabs")
    store.cancelDrag()
  }
  // Dropped onto the pane's centre, nothing happens: no candidate is active there.
  store.startDrag("history", 0, 0)
  const paneSplit = store.getDrag().candidates.find(({ target }) => target.kind === "split" && target.groupId === pane && target.side === "before")
  const { hit } = paneSplit
  store.updateDrag(hit.left + hit.width / 2, hit.top + hit.height + 20)
  assert.equal(store.getDrag().active, null)
  assert.equal(store.drop(), false)
  assert.deepEqual(findPanel(store.getSnapshot().layout, "pane:2").group.panels, ["pane:2"])
})

test("a registered panel drags exactly as before, with or without a source", () => {
  const store = dock()
  store.startDrag("history", 0, 0)
  const plain = store.getDrag()
  assert.equal(plain.external, false)
  assert.equal(plain.title, "History")
  assert.ok(!targets(plain).some((target) => target.includes(`"groupId":"${groupOf(store, "history")}"`) && target.includes('"tab"')), "never onto its own sole group")
  store.cancelDrag()
  store.startDrag("history", 0, 0, { title: "Ignored", tabs: false })
  assert.deepEqual(targets(store.getDrag()), targets(plain))
  assert.equal(store.getDrag().title, "History")
  assert.equal(store.getDrag().external, false)
  hover(store, { kind: "split", groupId: groupOf(store, "list"), side: "after" })
  assert.equal(store.drop(), true)
  assert.equal(findPanel(store.getSnapshot().layout, "history").zone, "left")
})

test("an external drop decides where a closed slot goes; its old placement is forgotten", () => {
  const store = dock()
  const token = {}
  store.claim("pane:1", token, meta("Discussion one"))
  assert.equal(findPanel(store.getSnapshot().layout, "pane:1").zone, "right")
  store.release("pane:1", token)
  assert.ok(findPanel(store.getSnapshot().layout, "pane:1"), "a closed panel keeps its placement")

  store.startDrag("pane:1", 0, 0, { title: "Discussion two" })
  hover(store, { kind: "split", groupId: groupOf(store, "list"), side: "before" })
  assert.equal(store.drop(), true)
  const layout = store.getSnapshot().layout
  const placed = findPanel(layout, "pane:1")
  assert.equal(placed.zone, "left")
  assert.equal(placed.group.panels.length, 1)
  assert.equal(layout.zones.right.flatMap((lane) => lane.groups.flatMap((group) => group.panels)).includes("pane:1"), false, "placed once")
  assert.equal(layout.affinity["pane:1"], "tools", "its recorded kind is kept")
})
