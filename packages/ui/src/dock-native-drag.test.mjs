import assert from "node:assert/strict"
import { register } from "node:module"
import { after, test } from "node:test"

// store.ts imports its siblings without an extension, as the bundler allows; resolve them to `.ts` here.
register("data:text/javascript," + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    try { return await next(specifier, context) } catch (error) {
      if (specifier.startsWith(".") && !/\\.[cm]?[jt]sx?$/.test(specifier)) return next(specifier + ".ts", context)
      throw error
    }
  }
`))
globalThis.HTMLElement ??= class HTMLElement {}

const { DockStore } = await import("./components/dock/store.ts")
const { DOCK_DRAG_LIMIT, DockPanelTransfer } = await import("./components/dock/panel-transfer.ts")
const { findPanel } = await import("./components/dock/layout.ts")

const FRAME = { left: 0, top: 0, width: 1400, height: 900 }
const LANE = 300

/** A stand-in for the rendered frame, laid out from the snapshot (as in dock-drag-source.test.mjs). */
function fakeFrame(store) {
  const element = (rect, dataset = {}) => ({ dataset, getBoundingClientRect: () => rect })
  const geometry = () => {
    const { visible } = store.getSnapshot()
    const lanes = []
    const groups = []
    const sideWidth = { left: visible.zones.left.length * LANE, right: visible.zones.right.length * LANE }
    for (const zone of ["left", "right"]) {
      visible.zones[zone].forEach((lane, index) => {
        const left = zone === "right" ? FRAME.width - sideWidth.right + index * LANE : sideWidth.left - (index + 1) * LANE
        lanes.push(element({ left, top: 0, width: LANE, height: FRAME.height }, { dockLane: lane.id }))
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

/** Every transfer the tests open: disposed at the end, so no offer timer keeps the process waiting. */
const opened = []
after(() => { for (const transfer of opened) transfer.dispose() })

/** Windows on one origin, as BroadcastChannel joins them; messages arrive on `flush`. */
function network() {
  const ends = []
  const queue = []
  let next = 0
  const open = (windowId) => {
    const target = new EventTarget()
    ends.push(target)
    const channel = {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      postMessage: (data) => {
        const copy = structuredClone(data)
        for (const other of ends) if (other !== target) queue.push(() => other.dispatchEvent(new MessageEvent("message", { data: copy })))
      },
    }
    const transfer = new DockPanelTransfer(channel, windowId, () => `${windowId}-token-${++next}`)
    opened.push(transfer)
    return transfer
  }
  return { open, flush: () => { while (queue.length) queue.shift()() } }
}

function dragData() {
  const values = new Map()
  return {
    effectAllowed: "",
    dropEffect: "",
    types: [],
    setData(type, value) { if (!values.has(type)) this.types.push(type); values.set(type, value) },
    getData: (type) => values.get(type) ?? "",
  }
}

/** What another window sees of a drag before the drop: its types only. */
const protectedView = (data) => ({ types: [...data.types], getData: () => "" })

function meta(title, extra = {}) {
  return { title, defaultZone: "right", surface: "elevated", affinity: "tools", collapsible: false, closable: true, ...extra }
}

/** A window's dock: the list on the left, Settings and History on the right. */
function dock(transfer = null, view = null) {
  const store = new DockStore({ defaultView: view, activeElement: null }, { layoutId: "test", storagePrefix: null, enabled: true })
  store.claim("list", {}, meta("Discussions", { defaultZone: "left", affinity: "list" }))
  store.claim("settings", {}, meta("Settings", { order: 40 }))
  store.claim("history", {}, meta("History", { order: 20 }))
  store.setFrame(fakeFrame(store))
  store.setTransfer(transfer)
  return store
}

const targets = (drag) => drag.candidates.map(({ target }) => JSON.stringify(target))
const centre = ({ hit }) => [hit.left + hit.width / 2, hit.top + hit.height / 2]
const groupOf = (store, panelId) => findPanel(store.getSnapshot().layout, panelId).group.id
const pick = (store, target) => {
  const candidate = store.getDrag().candidates.find((entry) => Object.entries(target).every(([key, value]) => entry.target[key] === value))
  assert.ok(candidate, `a ${JSON.stringify(target)} candidate`)
  return centre(candidate)
}

/** Two windows of one app: A holds a travelling pane, B takes panes as `pane-b`. */
function twoWindows({ receiver } = {}) {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { tabs: false, icon: "ph-bold ph-push-pin", travels: true }), () => moved.push("closed"), {
    payload: { discussionId: "art-review" },
    onMoved: () => moved.push("moved"),
  })
  const accepted = []
  b.addReceiver(receiver ?? {
    match: (panelId) => (panelId === "pane" ? "pane-b" : null),
    accept: (panelId, payload, localId) => {
      accepted.push({ panelId, payload, localId, placed: findPanel(b.getSnapshot().layout, localId)?.group.id ?? null })
      b.claim(localId, {}, meta("Art review", { tabs: false, travels: true }))
      return true
    },
  })
  return { a, b, flush: net.flush, moved, accepted }
}

test("in one window a native drag offers the pointer drag's targets and drops the same way", () => {
  const net = network()
  const native = dock(net.open("window-a"))
  const pointer = dock()
  for (const store of [native, pointer]) store.claim("pane", {}, meta("Art review", { travels: true }), undefined, { payload: {} })
  const data = dragData()
  assert.equal(native.dragsNatively("pane"), true)
  assert.equal(native.startNativeDrag("pane", 0, 0, data), true)
  assert.equal(native.getDrag().native, "local")
  pointer.startDrag("pane", 0, 0)
  assert.deepEqual(targets(native.getDrag()), targets(pointer.getDrag()), "same targets, tabs and splits included")

  const settings = { kind: "split", groupId: groupOf(native, "settings"), side: "after" }
  const [x, y] = pick(native, settings)
  assert.equal(native.nativeDragOver(x, y, data), true, "a target allows the drop")
  assert.equal(native.getDrag().active.label, pointer.getDrag().candidates.find(({ target }) => JSON.stringify(target) === JSON.stringify(settings)).label)
  assert.equal(native.nativeDrop(x, y, data), true)
  native.nativeDragEnd()
  pointer.updateDrag(x, y)
  pointer.drop()
  assert.equal(native.getDrag(), null)
  assert.deepEqual(native.getSnapshot().layout.zones, pointer.getSnapshot().layout.zones, "docked exactly as a pointer drop")
})

test("off target the drop is refused, and dragend clears the indicator without moving anything", () => {
  const { a } = twoWindows()
  const layout = a.getSnapshot().layout
  const data = dragData()
  a.startNativeDrag("pane", 700, 450, data)
  assert.equal(a.nativeDragOver(700, 450, data), false, "the centre is no target: no-drop")
  a.nativeDragLeave()
  assert.equal(a.getDrag().hidden, true, "left the window: no indicator here")
  a.nativeDragOver(700, 450, data)
  assert.equal(a.getDrag().hidden, undefined, "back in the window")
  a.nativeDragEnd()
  assert.equal(a.getDrag(), null)
  assert.equal(a.getSnapshot().layout, layout)
})

test("panels without transfer keep the pointer drag", () => {
  const { a } = twoWindows()
  assert.equal(a.dragsNatively("history"), false)
  assert.equal(a.startNativeDrag("history", 0, 0, dragData()), false)
  assert.equal(a.getDrag(), null)
  assert.equal(a.canOpenInNewWindow("history"), false)
  const plain = dock()
  plain.claim("pane", {}, meta("Art review", { travels: true }), undefined, {})
  assert.equal(plain.dragsNatively("pane"), false, "no channel in this window: nothing travels")
})

test("another window shows its own full targets for the incoming panel and docks it where dropped, before the source removes it", () => {
  const { a, b, flush, moved, accepted } = twoWindows()
  const data = dragData()
  assert.equal(a.startNativeDrag("pane", 1300, 450, data), true)
  flush()
  const view = protectedView(data)
  const [x0, y0] = [100, 100]
  b.nativeDragOver(x0, y0, view)
  const drag = b.getDrag()
  assert.equal(drag.native, "incoming")
  assert.equal(drag.panelId, "pane-b", "the id this window renders it as")
  assert.equal(drag.title, "Art review")
  assert.equal(drag.icon, "ph-bold ph-push-pin")
  assert.equal(drag.external, true)
  // Exactly the targets a local drag of an unregistered tabs:false panel gets.
  const local = dock()
  local.startDrag("pane-b", x0, y0, { title: "Art review", tabs: false })
  assert.deepEqual(targets(drag), targets(local.getDrag()))
  assert.ok(!targets(drag).some((target) => target.includes('"tab"')), "tabs: false travels with the panel")

  const split = { kind: "split", groupId: groupOf(b, "history"), side: "before" }
  const [x, y] = pick(b, split)
  assert.equal(b.nativeDragOver(x, y, view), true)
  assert.equal(b.nativeDrop(x, y, data), true)
  assert.equal(b.getDrag(), null)
  assert.deepEqual(accepted, [], "nothing docks before the source grants")
  assert.deepEqual(moved, [])
  flush()
  assert.equal(accepted.length, 1)
  assert.deepEqual(accepted[0].payload, { discussionId: "art-review" })
  assert.equal(accepted[0].panelId, "pane")
  assert.equal(accepted[0].localId, "pane-b")
  assert.equal(accepted[0].placed, groupOf(b, "pane-b"), "the drop's placement was recorded before the receiver rendered it")
  const lane = findPanel(b.getSnapshot().layout, "pane-b").lane.groups.map((group) => group.panels)
  assert.equal(lane.findIndex((panels) => panels.includes("pane-b")) + 1, lane.findIndex((panels) => panels.includes("history")), "split above History")
  flush()
  assert.deepEqual(moved, ["moved"], "the source removes its panel after the receiver confirmed")
  a.nativeDragEnd()
  assert.equal(a.getDrag(), null)
})

test("a window no receiver of which takes the panel shows no targets and refuses the drop", () => {
  const { a, b, flush, moved } = twoWindows({ receiver: { match: () => null, accept: () => assert.fail("refused") } })
  const data = dragData()
  a.startNativeDrag("pane", 0, 0, data)
  flush()
  assert.equal(b.nativeDragOver(100, 100, protectedView(data)), false)
  assert.equal(b.getDrag(), null, "no indicator")
  assert.equal(b.nativeDrop(100, 100, data), false)
  a.nativeDragEnd()
  flush()
  assert.deepEqual(moved, [])
})

test("a receiver that declines at the drop leaves the source intact and puts the layout back", () => {
  let accept = true
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { travels: true }), () => moved.push("closed"), {})
  b.addReceiver({ match: () => "pane-b", accept: () => accept })
  accept = false
  const data = dragData()
  a.startNativeDrag("pane", 0, 0, data)
  net.flush()
  const layout = b.getSnapshot().layout
  b.nativeDragOver(100, 100, protectedView(data))
  const [x, y] = pick(b, { kind: "split", groupId: groupOf(b, "settings"), side: "after" })
  b.nativeDragOver(x, y, protectedView(data))
  b.nativeDrop(x, y, data)
  net.flush()
  assert.deepEqual(b.getSnapshot().layout.zones, layout.zones)
  assert.equal(findPanel(b.getSnapshot().layout, "pane-b"), null)
  a.nativeDragEnd()
  net.flush()
  assert.deepEqual(moved, [])
})

test("Escape in the source window takes the indicator off the window it was over", () => {
  const { a, b, flush, moved } = twoWindows()
  const data = dragData()
  a.startNativeDrag("pane", 0, 0, data)
  flush()
  b.nativeDragOver(100, 100, protectedView(data))
  assert.equal(b.getDrag()?.native, "incoming")
  a.nativeDragEnd()
  flush()
  assert.equal(b.getDrag(), null)
  assert.deepEqual(moved, [])
})

test("a locked dock offers no targets to an incoming panel", () => {
  const { a, b, flush } = twoWindows()
  b.setLocked(true)
  const data = dragData()
  a.startNativeDrag("pane", 0, 0, data)
  flush()
  assert.equal(b.nativeDragOver(100, 100, protectedView(data)), false)
  assert.equal(b.getDrag(), null)
})

test("Open in new window: the new window docks the panel once its receiver is there, then the source removes it", async () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { travels: true }), () => moved.push("closed"), { payload: { discussionId: "art-review" } })
  const opened = []
  assert.equal(a.canOpenInNewWindow("pane"), false, "no opener: the host cannot open windows")
  a.setWindowOpener((token) => { opened.push(token); return true })
  assert.equal(a.canOpenInNewWindow("pane"), true)
  assert.equal(a.openInNewWindow("pane"), true)
  assert.equal(opened.length, 1)

  // The new window loads: its dock claims first, its owner's receiver comes later.
  const layout = b.getSnapshot().layout
  assert.equal(b.claimTransfer(opened[0]), true)
  net.flush()
  assert.deepEqual(moved, [], "nothing moves while no receiver takes it")
  const accepted = []
  b.addReceiver({
    match: (panelId) => (panelId === "pane" ? "pane-b" : null),
    accept: (panelId, payload, localId) => {
      accepted.push([panelId, payload, localId])
      assert.equal(b.getSnapshot().layout, layout, "no drop, no placement: the panel takes its default place")
      return true
    },
  })
  assert.deepEqual(accepted, [["pane", { discussionId: "art-review" }, "pane-b"]])
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["closed"], "no onMoved given: the panel's own close removes it")
})

test("Open in new window is refused while locked, and a window that did not open leaves no claimable offer", () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  a.claim("pane", {}, meta("Art review", { travels: true }), () => assert.fail("kept"), {})
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return false })
  a.setLocked(true)
  assert.equal(a.openInNewWindow("pane"), false)
  assert.deepEqual(opened, [])
  a.setLocked(false)
  assert.equal(a.openInNewWindow("pane"), false, "the opener reported no window")
  b.addReceiver({ match: () => true, accept: () => assert.fail("withdrawn") })
  b.claimTransfer(opened[0])
  net.flush()
})

test("a source that is not a dock panel (a page's centre) drags into another window's targets; a window that takes none here offers none", () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const accepted = []
  b.addReceiver({
    match: (panelId) => (panelId === "centre" ? "pane-b" : null),
    accept: (panelId, payload, localId) => { accepted.push([panelId, payload, localId]); return true },
  })
  const moved = []
  const centre = { id: "centre", title: "Art review", icon: "ph-bold ph-push-pin", tabs: false }
  const hooks = { payload: () => ({ discussionId: "art-review" }), onMoved: () => moved.push("centre emptied") }
  const data = dragData()
  assert.equal(a.startSourceDrag(centre, hooks, data, 0, 0), true)
  assert.equal(a.getDrag(), null, "no receiver here: no indicator in its own window")
  assert.equal(a.nativeDragOver(100, 100, protectedView(data)), false, "and no drop there")
  net.flush()
  b.nativeDragOver(100, 100, protectedView(data))
  assert.equal(b.getDrag().panelId, "pane-b")
  assert.ok(!targets(b.getDrag()).some((target) => target.includes('"tab"')))
  const [x, y] = pick(b, { kind: "split", groupId: groupOf(b, "settings"), side: "after" })
  b.nativeDragOver(x, y, protectedView(data))
  b.nativeDrop(x, y, data)
  net.flush()
  assert.deepEqual(accepted, [["centre", { discussionId: "art-review" }, "pane-b"]])
  assert.ok(findPanel(b.getSnapshot().layout, "pane-b"), "placed where dropped")
  net.flush()
  assert.deepEqual(moved, ["centre emptied"], "the source empties only after the receiver confirmed")
  a.nativeDragEnd()
})

test("dragged in its own window, a centre source offers the targets its title's pointer drag does and docks through the receiver", () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const pointer = dock()
  const accepted = []
  a.addReceiver({
    match: (panelId) => (panelId === "centre" ? "anchor-0" : null),
    accept: (panelId, payload, localId) => {
      accepted.push([panelId, payload, localId, findPanel(a.getSnapshot().layout, localId)?.group.id ?? null])
      return true
    },
  })
  b.addReceiver({ match: () => "pane-b", accept: () => assert.fail("dropped in its own window") })
  const moved = []
  const centre = { id: "centre", title: "Art review", icon: "ph-bold ph-push-pin", tabs: false }
  const data = dragData()
  assert.equal(a.startSourceDrag(centre, { payload: () => ({ discussionId: "art-review" }), onMoved: () => moved.push("moved") }, data, 0, 0), true)
  // The title's drag today: an external source for the pane the drop will create.
  pointer.startDrag("anchor-0", 0, 0, { title: "Art review", icon: "ph-bold ph-push-pin", tabs: false })
  assert.equal(a.getDrag().native, "local")
  assert.equal(a.getDrag().panelId, "anchor-0")
  assert.deepEqual(targets(a.getDrag()), targets(pointer.getDrag()), "same targets, no tabs")
  const below = { kind: "split", groupId: groupOf(a, "settings"), side: "after" }
  const [x, y] = pick(a, below)
  assert.equal(a.nativeDragOver(x, y, data), true)
  assert.equal(a.nativeDrop(x, y, data), true)
  pointer.updateDrag(x, y)
  pointer.drop()
  assert.deepEqual(accepted, [["centre", { discussionId: "art-review" }, "anchor-0", groupOf(pointer, "anchor-0")]], "placed where dropped before the receiver takes it")
  assert.deepEqual(a.getSnapshot().layout.zones, pointer.getSnapshot().layout.zones, "docked exactly as the title's drop")
  a.nativeDragEnd()
  assert.equal(a.getDrag(), null)
  // Nothing left the window, and the offer is gone: another window cannot take it any more.
  net.flush()
  assert.equal(b.nativeDragOver(10, 10, protectedView(data)), false)
  assert.deepEqual(moved, [])
})

test("a centre source dragged in its own window and released off target, or cancelled, moves nothing", () => {
  const a = dock(network().open("window-a"))
  const accepted = []
  a.addReceiver({ match: () => "anchor-0", accept: () => { accepted.push("accepted"); return true } })
  const layout = a.getSnapshot().layout
  const centre = { id: "centre", title: "Art review", tabs: false }
  const data = dragData()
  a.startSourceDrag(centre, { onMoved: () => assert.fail("moved") }, data, 0, 0)
  assert.equal(a.nativeDragOver(700, 450, data), false, "no-drop off target")
  assert.equal(a.nativeDrop(700, 450, data), false)
  a.nativeDragEnd()
  a.startSourceDrag(centre, { onMoved: () => assert.fail("moved") }, dragData(), 0, 0)
  a.cancelDrag()
  a.nativeDragEnd()
  assert.deepEqual(accepted, [])
  assert.equal(a.getSnapshot().layout, layout)
})

test("a centre source opens in a new window, only where the host opens windows and the dock is not locked", async () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const centre = { id: "centre", title: "Art review" }
  const moved = []
  const hooks = { payload: () => ({ discussionId: "art-review" }), onMoved: () => moved.push("centre emptied") }
  assert.equal(a.canOpenWindows(), false)
  assert.equal(a.openSourceInNewWindow(centre, hooks), false)
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return true })
  assert.equal(a.canOpenWindows(), true)
  a.setLocked(true)
  assert.equal(a.openSourceInNewWindow(centre, hooks), false)
  assert.equal(a.startSourceDrag(centre, hooks, dragData(), 0, 0), false, "a locked dock moves nothing")
  a.setLocked(false)
  assert.equal(a.openSourceInNewWindow(centre, hooks), true)
  b.addReceiver({ match: () => "pane-b", accept: () => true })
  b.claimTransfer(opened[0])
  net.flush()
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["centre emptied"])
  const off = dock(net.open("window-c"))
  off.configure({ layoutId: "test", storagePrefix: null, enabled: false })
  assert.equal(off.canTransfer(), false, "docking off: no grip, nothing moves")
})

test("a window opened for a panel is pending from its first render and shows it as its own content through claim", async () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { travels: true }), () => moved.push("closed"), { payload: { discussionId: "art-review" } })
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return true })
  a.openInNewWindow("pane")

  // The new window's dock reads its claim before anything renders.
  b.expectClaim(opened[0])
  assert.equal(b.isClaimPending(), true)
  const layout = b.getSnapshot().layout
  const shown = []
  assert.equal(b.claimTransfer(opened[0]), true)
  assert.equal(b.claimTransfer(opened[0]), false, "claimed once")
  net.flush()
  assert.equal(b.isClaimPending(), true, "granted, still waiting for the owner's receiver (it is loading)")
  b.addReceiver({
    match: () => "pane-b",
    accept: () => assert.fail("a fresh window shows it as its own content, not as a dock panel"),
    claim: (panelId, payload) => { shown.push([panelId, payload]); return true },
  })
  assert.deepEqual(shown, [["pane", { discussionId: "art-review" }]])
  assert.equal(b.isClaimPending(), false)
  assert.equal(b.getSnapshot().layout, layout, "nothing docked")
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["closed"], "the source removes it once the new window showed it")
})

test("without claim, or when claim declines, a fresh window docks the panel in its default place", async () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { travels: true }), () => moved.push("closed"), {})
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return true })
  a.openInNewWindow("pane")
  const accepted = []
  b.addReceiver({ match: () => "pane-b", accept: (_id, _payload, localId) => { accepted.push(localId); return true }, claim: () => false })
  b.claimTransfer(opened[0])
  net.flush()
  assert.deepEqual(accepted, ["pane-b"])
  assert.equal(b.isClaimPending(), false)
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["closed"])
})

test("drops never ask claim: dragged into an open window, the panel docks where it was dropped", () => {
  const { a, b, flush, accepted } = twoWindows({
    receiver: undefined,
  })
  b.addReceiver({ match: () => null, accept: () => false, claim: () => assert.fail("a drop is not a claim") })
  const data = dragData()
  a.startNativeDrag("pane", 0, 0, data)
  flush()
  b.nativeDragOver(100, 100, protectedView(data))
  const [x, y] = pick(b, { kind: "split", groupId: groupOf(b, "settings"), side: "after" })
  b.nativeDragOver(x, y, protectedView(data))
  b.nativeDrop(x, y, data)
  flush()
  assert.equal(accepted.length, 1)
  a.nativeDragEnd()
})

/** Window A with two travelling panes, window B whose receiver comes later; A opens windows. */
function openedWindows() {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  a.claim("pane", {}, meta("Art review", { travels: true }), () => moved.push("pane closed"), {})
  a.claim("tools", {}, meta("Tools", { travels: true }), () => moved.push("tools closed"), {})
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return true })
  const accepted = []
  const receive = () => b.addReceiver({
    match: (panelId) => (panelId === "pane" ? "pane-b" : null),
    accept: (panelId, payload, localId) => { accepted.push(localId); return true },
  })
  return { net, a, b, moved, opened, accepted, receive }
}

test("a granted window offer survives a newer drag and a newer window offer: the source lets go once, after the window docked it", async () => {
  const { net, a, b, moved, opened, accepted, receive } = openedWindows()
  a.openInNewWindow("pane")
  b.claimTransfer(opened[0])
  net.flush()
  // B has the grant and waits for its owner's receiver. Meanwhile A drags another pane and opens another window.
  const data = dragData()
  assert.equal(a.startNativeDrag("tools", 0, 0, data), true)
  a.nativeDragEnd()
  assert.equal(a.openInNewWindow("tools"), true)
  receive()
  assert.deepEqual(accepted, ["pane-b"])
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["pane closed"], "the source removed it: never shown in both windows")
})

test("a window offer not claimed yet survives a newer drag and window offer: its window still gets it", async () => {
  const { net, a, b, moved, opened, accepted, receive } = openedWindows()
  receive()
  a.openInNewWindow("pane")
  // Before B's claim arrives, A starts a drag and opens a window for another pane.
  assert.equal(a.startNativeDrag("tools", 0, 0, dragData()), true)
  a.nativeDragEnd()
  a.openInNewWindow("tools")
  b.claimTransfer(opened[0])
  net.flush()
  assert.deepEqual(accepted, ["pane-b"], "claimed at once: no empty window waiting for a lost offer")
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(moved, ["pane closed"])
})

test("what moves is what was offered: a panel that changed meanwhile sends the old payload and runs the old removal", async () => {
  const net = network()
  const a = dock(net.open("window-a"))
  const b = dock(net.open("window-b"))
  const moved = []
  const owner = {}
  a.claim("pane", owner, meta("Art review", { travels: true }), undefined, { payload: { discussionId: "x" }, onMoved: () => moved.push("x removed") })
  const opened = []
  a.setWindowOpener((token) => { opened.push(token); return true })
  a.openInNewWindow("pane")
  // The pane now shows another discussion (the owner re-registered it with its latest props).
  a.claim("pane", owner, meta("Other", { travels: true }), undefined, { payload: { discussionId: "y" }, onMoved: () => moved.push("y removed") })
  const payloads = []
  b.addReceiver({ match: () => "pane-b", accept: (_panelId, payload) => { payloads.push(payload); return true } })
  b.claimTransfer(opened[0])
  net.flush()
  await new Promise((resolve) => setImmediate(resolve))
  net.flush()
  assert.deepEqual(payloads, [{ discussionId: "x" }])
  assert.deepEqual(moved, ["x removed"], "never the discussion the pane shows now")
})

test("a source drag whose dragend never comes (its grip unmounted) ends on the next press here: the window takes incoming panels again", () => {
  const net = network()
  const view = new EventTarget()
  const transferA = net.open("window-a")
  const a = dock(transferA, view)
  const b = dock(net.open("window-b"))
  b.claim("pane", {}, meta("Art review", { travels: true }), () => {}, {})
  assert.equal(a.startSourceDrag({ id: "centre", title: "Art review", tabs: false }, { onMoved: () => {} }, dragData(), 0, 0), true)
  assert.equal(transferA.isDragging(), true)
  a.addReceiver({ match: () => "pane-a", accept: () => true })
  // The drag ended without a dragend reaching the dock. B now drags a pane over A.
  const data = dragData()
  b.startNativeDrag("pane", 0, 0, data)
  net.flush()
  assert.equal(a.nativeDragOver(100, 100, protectedView(data)), false, "while A counts itself dragging, it refuses")
  view.dispatchEvent(new Event("pointerdown"))
  assert.equal(transferA.isDragging(), false)
  assert.equal(a.getDrag(), null)
  const [x, y] = [FRAME.width - LANE / 2, 100]
  a.nativeDragOver(x, y, protectedView(data))
  assert.equal(a.getDrag()?.native, "incoming", "A shows its targets for the incoming pane")
  b.nativeDragEnd()
  a.cancelDrag()
})

test("a source drag never stays dragging past the drag limit, even with no press", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const net = network()
  const transferA = net.open("window-a")
  const a = dock(transferA)
  a.addReceiver({ match: () => "pane-a", accept: () => true })
  a.startSourceDrag({ id: "centre", title: "Art review", tabs: false }, { onMoved: () => {} }, dragData(), 0, 0)
  assert.equal(a.getDrag()?.native, "local")
  t.mock.timers.tick(DOCK_DRAG_LIMIT)
  assert.equal(transferA.isDragging(), false)
  assert.equal(a.getDrag(), null)
})

test("a dock host letting go of the window's transfer drops its withdraw subscription", () => {
  const listeners = new Set()
  const transfer = { onWithdraw: (listener) => { listeners.add(listener); return () => listeners.delete(listener) } }
  const a = dock()
  a.setTransfer(transfer)
  assert.equal(listeners.size, 1)
  a.setTransfer(null)
  assert.equal(listeners.size, 0)
})
