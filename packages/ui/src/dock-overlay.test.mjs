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
globalThis.HTMLElement ??= class HTMLElement {}

const { DockStore } = await import("./components/dock/store.ts")
const { DockOverlaySlot, dockOverlaySupport, dockOverlaySizeKey, fallbackOverlaySize, resolveOverlaySize, resizeOverlayWindow } = await import("./components/dock/overlay.ts")
const { dockPanelEntries } = await import("./components/dock/panel-actions.ts")
const { findPanel, dockStorageKey } = await import("./components/dock/layout.ts")

// --- fakes ------------------------------------------------------------------

function fakeElement() {
  const attributes = new Map()
  return {
    dataset: {},
    style: {},
    inert: false,
    isConnected: false,
    parentElement: null,
    setAttribute(name, value) { attributes.set(name, String(value)) },
    getAttribute: (name) => attributes.get(name) ?? null,
    removeAttribute(name) { attributes.delete(name) },
    remove() { this.isConnected = false; this.parentElement = null },
    getBoundingClientRect: () => ({ width: 360, height: 500 }),
    // What scroll memory reads of a host laid out on the page: nothing scrolled.
    scrollTop: 0,
    scrollLeft: 0,
    querySelectorAll: () => [],
  }
}

function memoryStorage() {
  const values = new Map()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

/**
 * A Document Picture-in-Picture window: closing it fires `pagehide`, once. Its frame adds
 * 16 x 42 pixels outside the viewport; `resizeTo` (outer size) is refused while `refuseResize`.
 */
function fakeOverlayWindow(size = { width: 500, height: 640 }) {
  const target = new EventTarget()
  const win = {
    closed: false,
    closeCalls: 0,
    focusCalls: 0,
    innerWidth: size.width,
    innerHeight: size.height,
    get outerWidth() { return this.innerWidth + 16 },
    get outerHeight() { return this.innerHeight + 42 },
    resizes: [],
    refuseResize: false,
    resizeTo(width, height) {
      if (this.refuseResize) throw new DOMException("resizeTo() requires user activation in document picture-in-picture", "NotAllowedError")
      this.innerWidth = width - 16
      this.innerHeight = height - 42
      this.resizes.push({ width: this.innerWidth, height: this.innerHeight })
    },
    document: { title: "" },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    focus() { this.focusCalls++ },
    /** The browser closed it (its close button, or another tab's request). */
    hide() {
      if (this.closed) return
      this.closed = true
      target.dispatchEvent(new Event("pagehide"))
    },
    close() {
      this.closeCalls++
      this.hide()
    },
  }
  return win
}

/**
 * One browser window of the app: its own `window`, a fake `documentPictureInPicture`
 * that records every request (and whether it came before `popOut` returned), a dock,
 * and the slot every dock of the window shares.
 */
function appWindow({ id = "window-a", channel = null, support = {}, reject = false, defer = false } = {}) {
  const target = new EventTarget()
  const requests = []
  const opened = []
  const prepared = []
  /** With `defer`, each request's window arrives only when its `deliver()` runs. */
  const deferred = []
  let deliver = null
  const view = {
    navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140" },
    matchMedia: () => ({ matches: false }),
    localStorage: memoryStorage(),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    documentPictureInPicture: {
      requestWindow(options) {
        const win = fakeOverlayWindow(options)
        requests.push({ options, inside: deliver !== null })
        opened.push(win)
        if (reject) return Promise.reject(new DOMException("No activation", "NotAllowedError"))
        if (defer) return new Promise((resolve) => deferred.push(() => resolve(win)))
        return Promise.resolve(win)
      },
    },
    ...support,
  }
  view.top = support.top === undefined ? view : support.top
  const prepare = (_opener, win) => {
    const record = { window: win, disposed: 0 }
    prepared.push(record)
    return { surface: { window: win, root: fakeElement(), portal: fakeElement() }, dispose: () => { record.disposed++ } }
  }
  const slot = new DockOverlaySlot(view, channel, id, prepare)
  const document = { defaultView: view, activeElement: null, createElement: () => fakeElement() }
  const events = []
  const store = new DockStore(document, { layoutId: "test", storagePrefix: "story:dock", enabled: true })
  store.setOverlayHooks({
    opened: (win, panelId) => events.push(["opened", panelId, opened.indexOf(win)]),
    closed: (reason, panelId) => events.push(["closed", reason, panelId]),
    failed: (reason, panelId) => events.push(["failed", reason, panelId]),
  })
  store.setOverlaySlot(slot)
  store.claim("list", {}, meta("Discussions", { defaultZone: "left", affinity: "list" }))
  store.claim("voice", {}, meta("Leaf Voice", { order: 10 }))
  store.claim("settings", {}, meta("Settings", { order: 40 }))
  store.claim("history", {}, meta("History", { order: 20 }))
  /** `popOut` as a click calls it: whether the window was requested before it returned. */
  const popOut = (panelId) => {
    const before = requests.length
    deliver = panelId
    const result = store.popOut(panelId)
    deliver = null
    return { result, requestedInside: requests.length > before && requests.at(-1).inside }
  }
  /** `popOutSource` as the transfer grip's menu item calls it. */
  const popOutSource = (panel, hooks) => {
    const before = requests.length
    deliver = panel.id
    const result = store.popOutSource(panel, hooks)
    deliver = null
    return { result, requestedInside: requests.length > before && requests.at(-1).inside }
  }
  return { view, slot, store, requests, opened, prepared, events, deferred, popOut, popOutSource }
}

function meta(title, extra = {}) {
  return { title, defaultZone: "right", surface: "elevated", affinity: "tools", collapsible: false, closable: true, ...extra }
}

/** Promise callbacks (the window arriving) run before the next assertion. */
const settle = () => new Promise((resolve) => setImmediate(resolve))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const placement = (store, panelId) => {
  const found = findPanel(store.getSnapshot().layout, panelId)
  return found && { zone: found.zone, lane: found.lane.id, group: found.group.id, index: found.index }
}
const visibleIds = (store) => Object.values(store.getSnapshot().visible.zones).flat()
  .flatMap((lane) => lane.groups.flatMap((group) => group.panels))

/** Windows of one origin, as BroadcastChannel joins them; messages arrive on `flush`. */
function network() {
  const ends = []
  const queue = []
  const open = () => {
    const target = new EventTarget()
    ends.push(target)
    return {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      postMessage: (data) => {
        const copy = structuredClone(data)
        for (const other of ends) if (other !== target) queue.push(() => other.dispatchEvent(new MessageEvent("message", { data: copy })))
      },
    }
  }
  return { open, flush: () => { while (queue.length) queue.shift()() } }
}

// --- support ------------------------------------------------------------------

test("the overlay is supported only in a top-level desktop window with Document Picture-in-Picture", () => {
  const desktop = { navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140" }, matchMedia: () => ({ matches: false }), documentPictureInPicture: { requestWindow() {} } }
  desktop.top = desktop
  assert.deepEqual(dockOverlaySupport(desktop), { supported: true })
  assert.deepEqual(dockOverlaySupport(null), { supported: false, reason: "unavailable" })
  assert.equal(dockOverlaySupport({ ...desktop, top: desktop }).reason, "iframe", "a framed window")
  const bare = { ...desktop, documentPictureInPicture: undefined }
  bare.top = bare
  assert.equal(dockOverlaySupport(bare).reason, "unavailable")
  const phone = { ...desktop, navigator: { userAgent: "Mozilla/5.0 (Linux; Android 14) Mobile Chrome/140" } }
  phone.top = phone
  assert.equal(dockOverlaySupport(phone).reason, "mobile")
  const hinted = { ...desktop, navigator: { userAgent: "Mozilla/5.0 Chrome/140", userAgentData: { mobile: true } } }
  hinted.top = hinted
  assert.equal(dockOverlaySupport(hinted).reason, "mobile")
  const touch = { ...desktop, matchMedia: (query) => ({ matches: query === "(pointer: coarse)" }) }
  touch.top = touch
  assert.equal(dockOverlaySupport(touch).reason, "coarse-pointer")
})

test("a panel offers the overlay only where it is supported, docking is on and its owner allows it", () => {
  const w = appWindow()
  assert.equal(w.store.overlayAvailable("voice"), true)
  w.store.claim("private", {}, meta("Private", { overlay: false }))
  assert.equal(w.store.overlayAvailable("private"), false, "opted out")
  assert.equal(w.store.overlayAvailable("nope"), false, "not registered")
  for (const support of [{ documentPictureInPicture: undefined }, { top: {} }, { matchMedia: () => ({ matches: true }) }]) {
    const other = appWindow({ support })
    assert.equal(other.store.overlayAvailable("voice"), false, JSON.stringify(Object.keys(support)))
    assert.equal(other.popOut("voice").result, false)
    assert.equal(other.requests.length, 0, "nothing requested where unsupported")
  }
  w.store.configure({ layoutId: "test", storagePrefix: "story:dock", enabled: false })
  assert.equal(w.store.overlayAvailable("voice"), false, "docking off")
})

test("the menu item sits beside Open in new window, absent without a label, enabled while locked", () => {
  const zones = ["left", "right", "bottom"]
  const calls = []
  const handlers = {
    moveToZone: () => {}, moveToOwnLane: () => {}, collapse: () => {}, close: () => {},
    openInNewWindow: () => calls.push("window"), popOut: () => calls.push("overlay"),
  }
  const state = { zones, zone: "right", canMoveToOwnLane: true, collapsible: true, closable: true, openInNewWindow: "Open in new window", overlay: "Pop out as overlay" }
  const ids = (entries) => entries.map((entry) => entry.id)
  const entries = dockPanelEntries(state, handlers)
  assert.deepEqual(ids(entries), [
    "dock-move-left", "dock-move-right", "dock-move-bottom", "dock-own-column", "dock-new-window", "dock-overlay",
    "dock-collapse-separator", "dock-collapse", "dock-close-separator", "dock-close",
  ])
  const item = entries.find((entry) => entry.id === "dock-overlay")
  assert.equal(item.label, "Pop out as overlay")
  assert.equal(item.icon, "ph-bold ph-picture-in-picture")
  assert.equal(item.disabled, false)
  item.run()
  assert.deepEqual(calls, ["overlay"])
  assert.ok(!ids(dockPanelEntries({ ...state, overlay: undefined }, handlers)).includes("dock-overlay"), "unsupported or opted out: absent")
  const locked = dockPanelEntries({ ...state, locked: true }, handlers)
  assert.equal(locked.find((entry) => entry.id === "dock-overlay").disabled, false, "a locked layout still pops out")
  assert.equal(locked.find((entry) => entry.id === "dock-move-left").disabled, true, "while the moves stay locked")
  // Without Open in new window it follows the moves.
  assert.deepEqual(ids(dockPanelEntries({ ...state, zone: "bottom", openInNewWindow: undefined, collapsible: false, closable: false }, handlers)),
    ["dock-move-left", "dock-move-right", "dock-move-bottom", "dock-overlay"])
})

// --- one window -------------------------------------------------------------------

test("popping out requests the window inside the call, then takes the panel out of the layout, not its placement", async () => {
  const w = appWindow()
  const home = placement(w.store, "voice")
  const { result, requestedInside } = w.popOut("voice")
  assert.equal(result, true)
  assert.equal(requestedInside, true, "requestWindow ran before popOut returned: nothing awaited first")
  assert.equal(w.requests.length, 1)
  assert.deepEqual(w.requests[0].options, { width: 420, height: 600 }, "no saved size and no laid-out host: the default")
  assert.equal(w.store.getSnapshot().overlayPanelId, null, "out of the layout only once the window exists")
  await settle()
  const snapshot = w.store.getSnapshot()
  assert.equal(snapshot.overlayPanelId, "voice")
  assert.ok(!visibleIds(w.store).includes("voice"), "the frame no longer shows it")
  assert.deepEqual(placement(w.store, "voice"), home, "its placement is kept for the way back")
  assert.equal(w.store.headerMode("voice"), "single", "its own header takes the overlay's row")
  assert.equal(w.store.overlaySurface().window, w.opened[0])
  assert.equal(w.opened[0].document.title, "Leaf Voice")
  assert.deepEqual(w.events, [["opened", "voice", 0]])
  assert.equal(w.store.overlayAvailable("voice"), false, "already there")
  assert.equal(w.store.attach("voice", fakeElement()), false, "a group never pulls it back while it is there")
})

test("a second pop-out replaces the first in the same window: the first returns to its exact place", async () => {
  const w = appWindow()
  // Voice and History share a tab group, Voice active; Settings below them.
  w.store.move("voice", { kind: "tab", groupId: findPanel(w.store.getSnapshot().layout, "history").group.id })
  w.store.activate("voice")
  const home = placement(w.store, "voice")
  w.popOut("voice")
  await settle()
  const { requestedInside } = w.popOut("settings")
  assert.equal(requestedInside, false, "the open window is reused, no second request")
  assert.equal(w.requests.length, 1, "one window requested in all")
  assert.equal(w.opened[0].closeCalls, 0, "never closed and reopened")
  assert.equal(w.store.getSnapshot().overlayPanelId, "settings")
  assert.deepEqual(placement(w.store, "voice"), home, "Voice is back in its group, at its index")
  const group = Object.values(w.store.getSnapshot().visible.zones).flat().flatMap((lane) => lane.groups).find((entry) => entry.panels.includes("voice"))
  assert.equal(group.active, "voice", "and the active tab again")
  assert.ok(!visibleIds(w.store).includes("settings"))
  assert.deepEqual(w.events, [["opened", "voice", 0]], "the window stays this dock's: no closed, no second opened")
})

test("Dock back and closing the window both return the panel and stop what kept the window in sync", async () => {
  const w = appWindow()
  const home = placement(w.store, "voice")
  w.popOut("voice")
  await settle()
  w.opened[0].innerWidth = 512
  w.opened[0].innerHeight = 700
  w.opened[0].dispatchEvent(new Event("resize"))
  const key = dockOverlaySizeKey("story:dock", "test", "voice")
  assert.deepEqual(JSON.parse(w.view.localStorage.getItem(key)), { width: 512, height: 700 }, "the size is kept for the panel")
  w.store.dockBack()
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.ok(visibleIds(w.store).includes("voice"))
  assert.deepEqual(placement(w.store, "voice"), home)
  assert.equal(w.opened[0].closeCalls, 1, "Dock back closes the window")
  assert.equal(w.prepared[0].disposed, 1, "its observers are disconnected")
  assert.deepEqual(w.events.at(-1), ["closed", "docked", "voice"])

  // The next request uses the saved size; the user closes that window.
  w.popOut("voice")
  assert.deepEqual(w.requests[1].options, { width: 512, height: 700 })
  await settle()
  w.opened[1].hide()
  assert.equal(w.store.getSnapshot().overlayPanelId, null, "pagehide: the snapshot is clear")
  assert.deepEqual(placement(w.store, "voice"), home, "the panel is home")
  assert.equal(w.prepared[1].disposed, 1, "observers disconnected once")
  assert.equal(w.opened[1].closeCalls, 0)
  assert.deepEqual(w.events.at(-1), ["closed", "closed", "voice"])
  assert.equal(w.slot.isOpen(), false)
})

test("a panel that closes in the overlay closes the window; one closed while it opened never enters", async () => {
  const w = appWindow()
  const token = {}
  w.store.claim("transient", token, meta("Transient"))
  w.popOut("transient")
  await settle()
  w.store.release("transient", token)
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.equal(w.opened[0].closeCalls, 1)
  assert.deepEqual(w.events.at(-1), ["closed", "released", "transient"])

  const late = {}
  w.store.claim("late", late, meta("Late"))
  w.popOut("late")
  w.store.release("late", late)
  await settle()
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.equal(w.opened[1].closeCalls, 1, "the window that arrived for nobody is closed")
})

test("a locked layout pops out and docks back, the layout untouched", async () => {
  const w = appWindow()
  w.store.setLocked(true)
  const layout = w.store.getSnapshot().layout
  const stored = w.view.localStorage.getItem(dockStorageKey("story:dock", "test"))
  const home = placement(w.store, "voice")
  assert.equal(w.store.overlayAvailable("voice"), true)
  const { result, requestedInside } = w.popOut("voice")
  assert.equal(result, true)
  assert.equal(requestedInside, true)
  await settle()
  assert.equal(w.store.getSnapshot().overlayPanelId, "voice")
  assert.equal(w.store.getSnapshot().layout, layout, "the layout object itself is unchanged")
  assert.ok(!visibleIds(w.store).includes("voice"))
  // Another panel takes the open window, still locked; then Dock back.
  w.popOut("settings")
  assert.equal(w.store.getSnapshot().overlayPanelId, "settings")
  assert.deepEqual(placement(w.store, "voice"), home)
  w.store.dockBack()
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.equal(w.opened[0].closeCalls, 1)
  assert.ok(visibleIds(w.store).includes("settings"))
  assert.equal(w.store.getSnapshot().layout, layout, "nothing was rearranged or saved")
  assert.equal(w.view.localStorage.getItem(dockStorageKey("story:dock", "test")), stored)
  assert.equal(w.store.isLocked(), true)
  assert.deepEqual(w.events, [["opened", "voice", 0], ["closed", "docked", "settings"]])
})

test("a refused request changes nothing and is reported", async () => {
  const refused = appWindow({ reject: true })
  const before = refused.store.getSnapshot().layout
  assert.equal(refused.popOut("voice").result, true, "requested")
  await settle()
  assert.equal(refused.store.getSnapshot().overlayPanelId, null)
  assert.equal(refused.store.getSnapshot().layout, before)
  assert.equal(refused.slot.isOpen(), false, "the slot is free for the next click")
  assert.deepEqual(refused.events, [["failed", "denied", "voice"]])
})

test("saved and exported layouts never contain the overlay; a reload restores the panel home", async () => {
  const w = appWindow()
  const home = placement(w.store, "voice")
  const stored = () => w.view.localStorage.getItem(dockStorageKey("story:dock", "test"))
  const savedBefore = stored()
  const exportedBefore = w.store.exportLayout()
  w.popOut("voice")
  await settle()
  // A layout change while it is out is saved without it being out.
  w.store.moveToZone("settings", "bottom")
  for (const text of [stored(), w.store.exportLayout()]) {
    assert.ok(!/overlay/i.test(text), "no overlay state in a saved layout")
    const layout = JSON.parse(text)
    assert.ok(findPanel(layout, "voice"), "the panel is placed where it lives")
  }
  assert.equal(JSON.parse(stored()).zones.right.length, JSON.parse(savedBefore).zones.right.length)
  assert.ok(exportedBefore.length > 0)
  assert.equal(w.store.restoreLayout(exportedBefore), true, "restoring a layout keeps the overlay")
  assert.equal(w.store.getSnapshot().overlayPanelId, "voice")

  // A reload: a new dock on the same storage. Nothing is in the overlay; the panel is home.
  const reloaded = new DockStore({ defaultView: w.view, activeElement: null, createElement: () => fakeElement() }, { layoutId: "test", storagePrefix: "story:dock", enabled: true })
  reloaded.claim("list", {}, meta("Discussions", { defaultZone: "left", affinity: "list" }))
  reloaded.claim("voice", {}, meta("Leaf Voice", { order: 10 }))
  reloaded.claim("settings", {}, meta("Settings", { order: 40 }))
  reloaded.claim("history", {}, meta("History", { order: 20 }))
  assert.equal(reloaded.getSnapshot().overlayPanelId, null)
  assert.deepEqual(placement(reloaded, "voice"), home)
  assert.ok(visibleIds(reloaded).includes("voice"))
})

test("two docks of one window share the slot: a hand-over is a close for one and an open for the other", async () => {
  const w = appWindow()
  const document = { defaultView: w.view, activeElement: null, createElement: () => fakeElement() }
  const second = new DockStore(document, { layoutId: "other", storagePrefix: null, enabled: true })
  const events = []
  second.setOverlayHooks({ opened: (_win, id) => events.push(["opened", id]), closed: (reason, id) => events.push(["closed", reason, id]) })
  second.setOverlaySlot(w.slot)
  second.claim("chat", {}, meta("Chat"))
  w.popOut("voice")
  await settle()
  assert.equal(second.popOut("chat"), true)
  assert.equal(w.requests.length, 1)
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.equal(second.getSnapshot().overlayPanelId, "chat")
  assert.deepEqual(w.events.at(-1), ["closed", "replaced", "voice"])
  assert.deepEqual(events, [["opened", "chat"]])
  // The first dock going away does not touch the second's overlay.
  w.store.setOverlaySlot(null)
  assert.equal(second.getSnapshot().overlayPanelId, "chat")
})

// --- across windows ------------------------------------------------------------------

test("another window sees the overlay as taken, and taking it there is a clean hand-back here", async () => {
  const net = network()
  const a = appWindow({ id: "window-a", channel: net.open() })
  const b = appWindow({ id: "window-b", channel: net.open() })
  net.flush()
  const home = placement(a.store, "voice")
  a.popOut("voice")
  await settle()
  net.flush()
  assert.equal(b.store.getSnapshot().overlayElsewhere, true, "B knows A holds the overlay")
  assert.equal(a.store.getSnapshot().overlayElsewhere, false)

  // B takes it. The request is still B's very first act; A hands back on the claim.
  const { requestedInside } = b.popOut("settings")
  assert.equal(requestedInside, true)
  net.flush()
  assert.equal(a.store.getSnapshot().overlayPanelId, null, "A's panel is home")
  assert.deepEqual(placement(a.store, "voice"), home)
  assert.equal(a.opened[0].closeCalls, 1, "A closed its own window, not left for the browser to kill")
  assert.equal(a.prepared[0].disposed, 1)
  assert.deepEqual(a.events.at(-1), ["closed", "taken", "voice"])
  await settle()
  net.flush()
  assert.equal(b.store.getSnapshot().overlayPanelId, "settings")
  assert.equal(a.store.getSnapshot().overlayElsewhere, true, "now A sees B holding it")
  assert.equal(b.store.getSnapshot().overlayElsewhere, false)
  assert.equal(a.requests.length + b.requests.length, 2, "one request per pop-out, none retried")

  // B docks back: A sees the slot free again.
  b.store.dockBack()
  net.flush()
  assert.equal(a.store.getSnapshot().overlayElsewhere, false)
  for (const w of [a, b]) w.slot.disconnect()
})

test("without user activation nothing is requested or announced: the holder keeps its overlay", async () => {
  const net = network()
  const a = appWindow({ id: "window-a", channel: net.open() })
  const posted = []
  const channel = net.open()
  const post = channel.postMessage
  channel.postMessage = (data) => { posted.push(data.type); post(data) }
  const activation = { isActive: false }
  const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140"
  const b = appWindow({ id: "window-b", channel, support: { navigator: { userAgent: desktop, userActivation: activation } } })
  net.flush()
  a.popOut("voice")
  await settle()
  net.flush()
  assert.equal(b.store.getSnapshot().overlayElsewhere, true)
  posted.length = 0

  // A timer, a socket event, an automation: no activation.
  const { result } = b.popOut("settings")
  assert.equal(result, false)
  assert.equal(b.requests.length, 0, "requestWindow never called")
  assert.deepEqual(posted, [], "no claim posted")
  net.flush()
  await settle()
  assert.equal(a.store.getSnapshot().overlayPanelId, "voice", "the other window keeps its overlay")
  assert.equal(a.opened[0].closeCalls, 0)
  assert.ok(!a.events.some(([kind]) => kind === "closed"))
  assert.equal(b.slot.isOpen(), false)

  // The same call inside a click (activation active) takes it.
  activation.isActive = true
  const { result: taken, requestedInside } = b.popOut("settings")
  assert.equal(taken, true)
  assert.equal(requestedInside, true)
  assert.deepEqual(posted, ["claim"])
  net.flush()
  assert.deepEqual(a.events.at(-1), ["closed", "taken", "voice"])
  for (const w of [a, b]) w.slot.disconnect()
})

test("the browser closing the holder's window first ends the same way; a window opened later learns who holds it", async () => {
  const net = network()
  const a = appWindow({ id: "window-a", channel: net.open() })
  a.popOut("voice")
  await settle()
  net.flush()
  const late = appWindow({ id: "window-late", channel: net.open() })
  assert.equal(late.store.getSnapshot().overlayElsewhere, false)
  net.flush()
  assert.equal(late.store.getSnapshot().overlayElsewhere, true, "answered its query")
  // The browser replaced A's window before the claim arrived: pagehide ends it, the claim then finds nothing.
  late.popOut("history")
  a.opened[0].hide()
  assert.equal(a.store.getSnapshot().overlayPanelId, null)
  assert.deepEqual(a.events.at(-1), ["closed", "closed", "voice"])
  net.flush()
  assert.equal(a.events.filter(([kind]) => kind === "closed").length, 1, "handed back once")
  assert.equal(a.prepared[0].disposed, 1)
  for (const w of [a, late]) w.slot.disconnect()
})

test("a window still opening its overlay gives it up to a later claim", async () => {
  const net = network()
  const a = appWindow({ id: "window-a", channel: net.open() })
  const b = appWindow({ id: "window-b", channel: net.open() })
  a.popOut("voice")
  b.popOut("settings")
  net.flush()
  await settle()
  net.flush()
  assert.equal(a.store.getSnapshot().overlayPanelId, null, "A's request lost to B's later one")
  assert.equal(a.opened[0].closeCalls, 1, "A closes the window it got for nobody")
  assert.equal(b.store.getSnapshot().overlayPanelId, "settings")
  for (const w of [a, b]) w.slot.disconnect()
})

test("a panel's own size is the first request's hint, within bounds", () => {
  assert.deepEqual(fallbackOverlaySize(null), { width: 420, height: 600 })
  assert.deepEqual(fallbackOverlaySize({ width: 360, height: 500 }), { width: 360, height: 500 })
  assert.deepEqual(fallbackOverlaySize({ width: 1600, height: 100 }), { width: 720, height: 240 })
})

// --- per-panel size ------------------------------------------------------------------

test("the requested size: the panel's saved size, else its overlaySize, else its own size, else the default", () => {
  const rect = { width: 360, height: 500 }
  assert.deepEqual(resolveOverlaySize({ width: 300, height: 400 }, { width: 380, height: 760 }, rect), { width: 300, height: 400 })
  assert.deepEqual(resolveOverlaySize(null, { width: 380.4, height: 759.6 }, rect), { width: 380, height: 760 })
  assert.deepEqual(resolveOverlaySize(null, { width: 50, height: 760 }, rect), rect, "an unusable hint is ignored")
  assert.deepEqual(resolveOverlaySize(null, undefined, rect), rect)
  assert.deepEqual(resolveOverlaySize(null, undefined, null), { width: 420, height: 600 })
})

test("each panel keeps its own overlay size: saved per panel id, its hint first, the layout-wide key ignored", async () => {
  const w = appWindow()
  const storage = w.view.localStorage
  // A size saved by the previous build, once per layout: ignored.
  storage.setItem("story:dock:test:overlay-size", JSON.stringify({ width: 999, height: 999 }))
  w.store.claim("tall", {}, meta("Tall", { overlaySize: { width: 380, height: 760 } }))
  // Laid out on the page (its host connected): the fake host measures 360 x 500.
  w.store.hostElement("tall").isConnected = true
  w.store.hostElement("voice").isConnected = true

  w.popOut("tall")
  assert.deepEqual(w.requests[0].options, { width: 380, height: 760 }, "the hint beats the panel's own size")
  await settle()
  w.opened[0].innerWidth = 400
  w.opened[0].innerHeight = 820
  w.opened[0].dispatchEvent(new Event("resize"))
  w.store.dockBack()
  assert.deepEqual(JSON.parse(storage.getItem(dockOverlaySizeKey("story:dock", "test", "tall"))), { width: 400, height: 820 })

  w.popOut("voice")
  assert.deepEqual(w.requests[1].options, { width: 360, height: 500 }, "another panel: its own size, not the tall one's")
  await settle()
  w.opened[1].innerWidth = 520
  w.opened[1].innerHeight = 380
  w.opened[1].dispatchEvent(new Event("resize"))
  w.store.dockBack()

  w.popOut("tall")
  assert.deepEqual(w.requests[2].options, { width: 400, height: 820 }, "the saved size beats the hint")
  await settle()
  w.store.dockBack()
  w.popOut("voice")
  assert.deepEqual(w.requests[3].options, { width: 520, height: 380 })
  assert.deepEqual(JSON.parse(storage.getItem("story:dock:test:overlay-size")), { width: 999, height: 999 }, "the old key is left alone")
})

test("an open window handed to another panel is resized to that panel's size, best effort", async () => {
  const w = appWindow()
  w.store.claim("tall", {}, meta("Tall", { overlaySize: { width: 380, height: 760 } }))
  w.popOut("voice")
  await settle()
  const win = w.opened[0]
  assert.deepEqual(win.resizes, [], "a window requested for the panel is not resized")
  w.popOut("tall")
  assert.deepEqual(win.resizes, [{ width: 380, height: 760 }], "resizeTo with the frame added: the viewport is the size")
  assert.deepEqual(JSON.parse(w.view.localStorage.getItem(dockOverlaySizeKey("story:dock", "test", "voice"))), { width: 420, height: 600 },
    "the panel leaving kept the size it had")

  // Without the user's activation the browser refuses: the panel still moves in, the window keeps its size.
  win.refuseResize = true
  w.popOut("settings")
  assert.equal(w.store.getSnapshot().overlayPanelId, "settings")
  assert.deepEqual({ width: win.innerWidth, height: win.innerHeight }, { width: 380, height: 760 })
  assert.equal(resizeOverlayWindow(win, { width: 300, height: 300 }), false)
  assert.equal(resizeOverlayWindow(win, { width: 380, height: 760 }), true, "already that size: nothing to ask")
})

// --- a panel that is about to register ------------------------------------------------

test("a pop-out for a panel not registered yet takes it as it registers, whichever comes first", async () => {
  // The window opens first, empty; the panel registers after.
  const w = appWindow()
  const { result, requestedInside } = w.popOut("pane")
  assert.equal(result, true)
  assert.equal(requestedInside, true, "requested inside the click, before the panel exists")
  assert.deepEqual(w.requests[0].options, { width: 420, height: 600 }, "nothing known of it: the default")
  await settle()
  assert.equal(w.store.getSnapshot().overlayPanelId, null)
  assert.equal(w.opened[0].closeCalls, 0, "the window waits for it")
  assert.deepEqual(w.events, [])
  w.store.claim("pane", {}, meta("Pane", { overlaySize: { width: 380, height: 700 } }))
  assert.equal(w.store.getSnapshot().overlayPanelId, "pane")
  assert.ok(!visibleIds(w.store).includes("pane"))
  assert.ok(placement(w.store, "pane"), "placed in the layout for the way back")
  assert.deepEqual(w.events, [["opened", "pane", 0]])
  assert.deepEqual(w.opened[0].resizes, [{ width: 380, height: 700 }], "its hint, once known, is asked for")
  w.store.dockBack()
  assert.ok(visibleIds(w.store).includes("pane"), "docked back to its default place")

  // The panel registers first, the window comes after.
  const late = appWindow({ defer: true })
  late.popOut("pane")
  late.store.claim("pane", {}, meta("Pane"))
  assert.equal(late.store.getSnapshot().overlayPanelId, null)
  late.deferred[0]()
  await settle()
  assert.equal(late.store.getSnapshot().overlayPanelId, "pane")

  // An open window is reused: the panel it held goes home, the new one enters as it registers.
  const open = appWindow()
  open.popOut("voice")
  await settle()
  open.popOut("pane")
  assert.equal(open.requests.length, 1)
  assert.equal(open.store.getSnapshot().overlayPanelId, null, "Voice went home; the window waits")
  assert.ok(visibleIds(open.store).includes("voice"))
  open.store.claim("pane", {}, meta("Pane"))
  assert.equal(open.store.getSnapshot().overlayPanelId, "pane")
  assert.deepEqual(open.events, [["opened", "voice", 0]], "the window stayed this dock's throughout")
})

test("a panel that never registers: the window closes, the failure is reported, no claim is left behind", async () => {
  const net = network()
  const a = appWindow({ id: "window-a", channel: net.open() })
  const b = appWindow({ id: "window-b", channel: net.open() })
  a.store.arrivalLimit = 20
  net.flush()
  a.popOut("ghost")
  net.flush()
  assert.equal(b.store.getSnapshot().overlayElsewhere, true, "the request claimed the overlay, as any take does")
  await settle()
  await sleep(40)
  assert.equal(a.opened[0].closeCalls, 1, "its window closed")
  assert.equal(a.slot.isOpen(), false)
  assert.deepEqual(a.events, [["failed", "timeout", "ghost"]], "never opened, so never closed: only the failure")
  net.flush()
  assert.equal(b.store.getSnapshot().overlayElsewhere, false, "the other window hears it is free")
  // Registering late docks it as usual, nowhere else.
  a.store.claim("ghost", {}, meta("Ghost"))
  assert.equal(a.store.getSnapshot().overlayPanelId, null)
  assert.ok(visibleIds(a.store).includes("ghost"))
  assert.equal(a.requests.length, 1)

  // Timed out before the window even arrived: it is closed as it comes, and the slot is released.
  const c = appWindow({ id: "window-c", channel: net.open(), defer: true })
  c.store.arrivalLimit = 20
  c.popOut("ghost-2")
  net.flush()
  assert.equal(b.store.getSnapshot().overlayElsewhere, true)
  await sleep(40)
  assert.deepEqual(c.events, [["failed", "timeout", "ghost-2"]])
  c.deferred[0]()
  await settle()
  net.flush()
  assert.equal(c.opened[0].closeCalls, 1)
  assert.equal(c.slot.isOpen(), false)
  assert.equal(b.store.getSnapshot().overlayElsewhere, false)

  // A reused window given up for a panel that never came is closed, and the dock's host hears both.
  const d = appWindow()
  d.store.arrivalLimit = 20
  d.popOut("voice")
  await settle()
  d.popOut("ghost")
  await sleep(40)
  assert.equal(d.opened[0].closeCalls, 1)
  assert.deepEqual(d.events, [["opened", "voice", 0], ["closed", "released", "ghost"], ["failed", "timeout", "ghost"]])
  for (const w of [a, b, c]) w.slot.disconnect()
})

test("a waiting pop-out ends cleanly: the browser refusing, the panel opting out, the window closed meanwhile", async () => {
  const refused = appWindow({ reject: true })
  refused.popOut("pane")
  await settle()
  assert.deepEqual(refused.events, [["failed", "denied", "pane"]])
  refused.store.claim("pane", {}, meta("Pane"))
  assert.equal(refused.store.getSnapshot().overlayPanelId, null)

  const optOut = appWindow()
  optOut.popOut("private")
  await settle()
  optOut.store.claim("private", {}, meta("Private", { overlay: false }))
  assert.equal(optOut.store.getSnapshot().overlayPanelId, null)
  assert.equal(optOut.opened[0].closeCalls, 1)
  assert.deepEqual(optOut.events, [["failed", "refused", "private"]])

  const closed = appWindow()
  closed.store.arrivalLimit = 20
  closed.popOut("pane")
  await settle()
  closed.opened[0].hide()
  await sleep(40)
  assert.deepEqual(closed.events, [], "the user closed it: no failure to report")
  closed.store.claim("pane", {}, meta("Pane"))
  assert.equal(closed.store.getSnapshot().overlayPanelId, null)
  assert.ok(visibleIds(closed.store).includes("pane"))

  // The host docks back while the window still waits: given up, not a failure.
  const cancelled = appWindow()
  cancelled.popOut("pane")
  await settle()
  cancelled.store.dockBack()
  assert.equal(cancelled.opened[0].closeCalls, 1)
  assert.equal(cancelled.slot.isOpen(), false)
  cancelled.store.claim("pane", {}, meta("Pane"))
  assert.equal(cancelled.store.getSnapshot().overlayPanelId, null)
  assert.deepEqual(cancelled.events, [])
})

// --- from a transfer grip -------------------------------------------------------------

/** Nova's centre receiver in small: the centre discussion becomes the pane in the first free slot. */
function centreReceiver(w, { refuse = false } = {}) {
  const calls = []
  const receiver = {
    rendered: null,
    match: (panelId) => (panelId === "centre" ? "pane:0" : null),
    accept(panelId, payload, localId) {
      calls.push(["accept", panelId, payload, localId, w.requests.length])
      if (refuse) return false
      // State set now, the panel registers in the next commit.
      receiver.rendered = () => w.store.claim(localId, {}, meta("Pane 0", { overlaySize: { width: 400, height: 720 } }))
      return true
    },
  }
  w.store.addReceiver(receiver)
  return { receiver, calls }
}

test("a transfer grip pops its content out: window first, then the receiver's pane, which lands in the overlay", async () => {
  const w = appWindow()
  const { receiver, calls } = centreReceiver(w)
  assert.equal(w.store.sourceOverlayAvailable("centre"), true)
  assert.equal(w.store.sourceOverlayAvailable("other"), false, "no receiver here makes a panel of it")
  const moved = []
  const centre = { id: "centre", title: "Chat", tabs: false }
  const { result, requestedInside } = w.popOutSource(centre, { payload: () => ({ discussionId: "d1" }), onMoved: () => moved.push("d1") })
  assert.equal(result, true)
  assert.equal(requestedInside, true, "requested inside the click")
  assert.deepEqual(calls, [["accept", "centre", { discussionId: "d1" }, "pane:0", 1]], "the receiver ran after the request, with the payload")
  assert.deepEqual(moved, [], "nothing moved until the pane holds it")
  receiver.rendered()
  assert.deepEqual(moved, ["d1"], "onMoved once the pane registered")
  await settle()
  assert.equal(w.store.getSnapshot().overlayPanelId, "pane:0")
  assert.deepEqual(w.events, [["opened", "pane:0", 0]])
  assert.equal(w.store.sourceOverlayAvailable("centre"), false, "the receiver's panel exists now")
  w.store.dockBack()
  assert.ok(visibleIds(w.store).includes("pane:0"), "Dock back leaves it a pane")
  assert.deepEqual(moved, ["d1"], "once")
})

test("a transfer grip's pop-out that cannot happen makes nothing: lock, refusal, no pane in time", async () => {
  const locked = appWindow()
  centreReceiver(locked)
  locked.store.setLocked(true)
  assert.equal(locked.store.sourceOverlayAvailable("centre"), true, "offered (the grip shows it disabled)")
  assert.equal(locked.popOutSource({ id: "centre", title: "Chat" }, { onMoved: () => assert.fail("moved") }).result, false)
  assert.equal(locked.requests.length, 0, "locked: no window, no pane")

  const refusing = appWindow()
  const { calls } = centreReceiver(refusing, { refuse: true })
  const moved = []
  assert.equal(refusing.popOutSource({ id: "centre", title: "Chat" }, { onMoved: () => moved.push(1) }).result, false)
  assert.equal(calls.length, 1)
  await settle()
  assert.equal(refusing.opened[0].closeCalls, 1, "the window requested for it is given up")
  assert.equal(refusing.slot.isOpen(), false)
  refusing.store.claim("pane:0", {}, meta("Pane 0"))
  assert.deepEqual(moved, [], "a refused pop-out never removes the source")
  assert.equal(refusing.store.getSnapshot().overlayPanelId, null)

  const slow = appWindow()
  slow.store.arrivalLimit = 20
  const { receiver } = centreReceiver(slow)
  const late = []
  slow.popOutSource({ id: "centre", title: "Chat" }, { onMoved: () => late.push(1) })
  await settle()
  await sleep(40)
  assert.deepEqual(slow.events, [["failed", "timeout", "pane:0"]])
  assert.equal(slow.opened[0].closeCalls, 1)
  receiver.rendered()
  assert.deepEqual(late, [], "past the limit the source is left as it was")
  assert.equal(slow.store.getSnapshot().overlayPanelId, null)

  const unsupported = appWindow({ support: { documentPictureInPicture: undefined } })
  centreReceiver(unsupported)
  assert.equal(unsupported.store.sourceOverlayAvailable("centre"), false)
})
