import assert from "node:assert/strict"
import { test } from "node:test"
import {
  DOCK_PANEL_MIME,
  DOCK_PAYLOAD_LIMIT,
  DOCK_TRANSFER_PARAM,
  DockPanelTransfer,
  spendDockTransferClaim,
  takeDockTransferClaim,
  withDockTransferClaim,
} from "./components/dock/panel-transfer.ts"

/** Windows on one origin: each gets a channel end; messages are delivered when `flush` runs. */
function channels() {
  const ends = []
  const queue = []
  const open = () => {
    const target = new EventTarget()
    ends.push(target)
    return {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      postMessage: (data) => {
        // Structured clone, as BroadcastChannel delivers it.
        const copy = structuredClone(data)
        for (const other of ends) if (other !== target) queue.push(() => other.dispatchEvent(new MessageEvent("message", { data: copy })))
      },
    }
  }
  return { open, flush: () => { while (queue.length) queue.shift()() } }
}

/** A native drag's data: readable at the drop, only its types before. */
function dragData() {
  const values = new Map()
  return {
    effectAllowed: "",
    dropEffect: "",
    types: [],
    setData(type, value) { if (!values.has(type)) this.types.push(type); values.set(type, value) },
    getData: (type) => values.get(type) ?? "",
    setDragImage() {},
  }
}

function fixture() {
  const network = channels()
  const source = new DockPanelTransfer(network.open(), "source", () => "token-0001")
  const target = new DockPanelTransfer(network.open(), "target", () => "token-0002")
  return { source, target, data: dragData(), flush: network.flush, dispose: () => { source.dispose(); target.dispose() } }
}

const panel = { id: "nova-anchor-0", title: "Art review", icon: "ph-bold ph-push-pin", tabs: false }

test("the destination docks before the source removes the panel", (t) => {
  const f = fixture()
  t.after(f.dispose)
  const actions = []
  f.source.startDrag(f.data, panel, { payload: () => ({ discussionId: "art-review" }), onMoved: () => actions.push("remove source") })
  assert.equal(f.source.incoming(f.data), null, "the source window never receives its own drag")
  f.flush()
  assert.equal(f.target.incoming(f.data)?.id, "nova-anchor-0")
  assert.equal(f.target.drop(f.data, ({ panel: { id }, payload }) => { actions.push(`dock ${id} ${payload.discussionId}`); return true }), true)
  assert.deepEqual(actions, [])
  f.flush()
  assert.deepEqual(actions, ["dock nova-anchor-0 art-review", "remove source"])
  assert.equal(f.source.isDragging(), false, "the accepted drag is released")
})

test("native drag data carries only the opaque address; title and payload travel on the channel", (t) => {
  const f = fixture()
  t.after(f.dispose)
  f.source.startDrag(f.data, panel, { payload: () => ({ secret: "kept off the drag" }), onMoved: () => {} })
  assert.deepEqual(JSON.parse(f.data.getData(DOCK_PANEL_MIME)), { source: "source", token: "token-0001", id: "nova-anchor-0" })
  const all = f.data.types.map((type) => type + "=" + f.data.getData(type)).join("\n")
  assert.ok(!all.includes("Art review") && !all.includes("secret"))
  assert.equal(f.data.effectAllowed, "move")
})

test("a declined or cancelled drop leaves the source intact", (t) => {
  const f = fixture()
  t.after(f.dispose)
  let removed = false
  f.source.startDrag(f.data, panel, { onMoved: () => { removed = true } })
  f.flush()
  f.target.drop(f.data, () => false)
  f.source.endDrag()
  f.flush()
  assert.equal(removed, false)
})

test("a grant goes to one window only: a second drop of the same drag gets nothing", (t) => {
  const network = channels()
  const source = new DockPanelTransfer(network.open(), "source", () => "token-0001")
  const first = new DockPanelTransfer(network.open(), "first", () => "x")
  const second = new DockPanelTransfer(network.open(), "second", () => "y")
  t.after(() => { source.dispose(); first.dispose(); second.dispose() })
  const data = dragData()
  const docked = []
  source.startDrag(data, panel, { onMoved: () => docked.push("removed") })
  network.flush()
  first.drop(data, () => { docked.push("first"); return true })
  second.drop(data, () => { docked.push("second"); return true })
  network.flush()
  assert.deepEqual(docked, ["first", "removed"])
})

test("drag data without a live offer cannot create a panel", (t) => {
  const f = fixture()
  t.after(f.dispose)
  f.data.setData(DOCK_PANEL_MIME, JSON.stringify({ source: "another-tab", token: "fake", id: "nova-anchor-0" }))
  let added = false
  f.target.drop(f.data, () => { added = true; return true })
  f.flush()
  assert.equal(added, false)
})

test("the receiving window has the panel facts during a protected drag and loses them on cancel", (t) => {
  const f = fixture()
  t.after(f.dispose)
  const withdrawn = []
  f.target.onWithdraw((token) => withdrawn.push(token))
  f.source.startDrag(f.data, panel, { onMoved: () => assert.fail("cancelled") })
  const protectedDrag = { types: [...f.data.types] }
  assert.equal(f.target.incoming(protectedDrag), null, "nothing before the announcement")
  f.flush()
  assert.deepEqual(f.target.incoming(protectedDrag), { ...panel, token: "token-0001" })
  assert.equal(f.target.incoming({ types: [DOCK_PANEL_MIME] }), null, "an unannounced drag shows nothing")
  f.source.endDrag()
  f.flush()
  assert.equal(f.target.incoming(protectedDrag), null)
  assert.deepEqual(withdrawn, ["token-0001"])
})

test("a payload over the cap is never granted: the source keeps its panel", (t) => {
  const f = fixture()
  t.after(f.dispose)
  let removed = false
  let docked = false
  f.source.startDrag(f.data, panel, { payload: () => "x".repeat(DOCK_PAYLOAD_LIMIT), onMoved: () => { removed = true } })
  f.flush()
  f.target.drop(f.data, () => { docked = true; return true })
  f.flush()
  assert.equal(docked, false)
  assert.equal(removed, false)
})

test("a late request after the drag offer expired moves nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const f = fixture()
  t.after(f.dispose)
  let removed = false
  f.source.startDrag(f.data, panel, { onMoved: () => { removed = true } })
  f.flush()
  f.source.endDrag()
  t.mock.timers.tick(5_001)
  let docked = false
  f.target.drop(f.data, () => { docked = true; return true })
  f.flush()
  assert.equal(docked, false)
  assert.equal(removed, false)
})

test("a window offer is claimed by its token; the source removes the panel after the window accepts", async (t) => {
  const f = fixture()
  t.after(f.dispose)
  const actions = []
  const token = f.source.offerWindow(panel, { payload: () => ({ discussionId: "art-review" }), onMoved: () => actions.push("remove source") })
  assert.equal(token, "token-0001")
  let release
  const ready = new Promise((resolve) => { release = resolve })
  // The new window's owner is still loading: it answers later.
  assert.equal(f.target.claim(token, (grant) => { actions.push(`granted ${grant.panel.title} ${grant.payload.discussionId}`); return ready }), true)
  f.flush()
  assert.deepEqual(actions, ["granted Art review art-review"])
  release(true)
  await ready
  await Promise.resolve()
  f.flush()
  assert.deepEqual(actions, ["granted Art review art-review", "remove source"])
})

test("a window that never accepts, or a wrong token, leaves the source intact", async (t) => {
  const f = fixture()
  t.after(f.dispose)
  let removed = false
  const token = f.source.offerWindow(panel, { onMoved: () => { removed = true } })
  assert.equal(f.target.claim("wrong-token-123", () => true), true)
  f.flush()
  assert.equal(removed, false)
  f.target.claim(token, () => Promise.resolve(false))
  f.flush()
  await Promise.resolve()
  f.flush()
  assert.equal(removed, false)
  assert.equal(f.target.claim("not a token!", () => true), false, "malformed tokens are not even sent")
})

test("a withdrawn window offer (the window did not open) cannot be claimed", (t) => {
  const f = fixture()
  t.after(f.dispose)
  const token = f.source.offerWindow(panel, { onMoved: () => assert.fail("withdrawn") })
  f.source.withdraw(token)
  let granted = false
  f.target.claim(token, () => { granted = true; return true })
  f.flush()
  assert.equal(granted, false)
})

test("the claim rides in the new window's address once, then leaves it", () => {
  const path = withDockTransferClaim("/apps/nova?tab=chat", "token-12345", "http://127.0.0.1:18804/apps/codered")
  assert.equal(path, `/apps/nova?tab=chat&${DOCK_TRANSFER_PARAM}=token-12345`)
  const replaced = []
  const view = {
    location: { href: "http://127.0.0.1:18804" + path },
    history: { state: { key: 1 }, replaceState: (state, _title, url) => replaced.push([state, String(url)]) },
  }
  assert.equal(takeDockTransferClaim(view), "token-12345")
  assert.deepEqual(replaced, [[{ key: 1 }, "http://127.0.0.1:18804/apps/nova?tab=chat"]])
  assert.equal(takeDockTransferClaim(view), "token-12345", "the same claim on a later read")
  assert.equal(replaced.length, 1, "the address is rewritten once")
})

/** A source that makes a new token per offer, and a window opened for it. */
function counted() {
  const network = channels()
  let next = 0
  const source = new DockPanelTransfer(network.open(), "source", () => `token-${String(++next).padStart(4, "0")}`)
  const opened = new DockPanelTransfer(network.open(), "opened", () => "opened-0001")
  return { source, opened, flush: network.flush, dispose: () => { source.dispose(); opened.dispose() } }
}

const tools = { id: "tools", title: "Tools" }

test("a granted window offer outlives a newer drag and window offer: its window's accept still removes the source", async (t) => {
  const f = counted()
  t.after(f.dispose)
  const actions = []
  const token = f.source.offerWindow(panel, { payload: () => ({ discussionId: "art-review" }), onMoved: () => actions.push("source removed") })
  let release
  const ready = new Promise((resolve) => { release = resolve })
  f.opened.claim(token, (grant) => { actions.push(`granted ${grant.payload.discussionId}`); return ready })
  f.flush()
  assert.deepEqual(actions, ["granted art-review"])
  // While the new window waits for its owner, the source drags another panel and opens another window.
  assert.equal(f.source.startDrag(dragData(), tools, { onMoved: () => actions.push("tools moved") }), true)
  f.source.endDrag()
  assert.ok(f.source.offerWindow(tools, { onMoved: () => actions.push("tools moved") }))
  f.flush()
  release(true)
  await ready
  await Promise.resolve()
  f.flush()
  assert.deepEqual(actions, ["granted art-review", "source removed"])
})

test("an unclaimed window offer outlives a newer drag and window offer: its window still claims it", (t) => {
  const f = counted()
  t.after(f.dispose)
  const actions = []
  const token = f.source.offerWindow(panel, { payload: () => ({ discussionId: "art-review" }), onMoved: () => actions.push("source removed") })
  assert.equal(f.source.startDrag(dragData(), tools, { onMoved: () => {} }), true)
  f.source.offerWindow(tools, { onMoved: () => {} })
  f.opened.claim(token, (grant) => { actions.push(`granted ${grant.panel.id} ${grant.payload.discussionId}`); return true })
  f.flush()
  f.flush()
  assert.deepEqual(actions, ["granted nova-anchor-0 art-review", "source removed"])
  f.source.endDrag()
})

test("a drag offer cannot be claimed by its token alone, and a window offer cannot be requested by a drop", (t) => {
  const f = counted()
  t.after(f.dispose)
  const data = dragData()
  f.source.startDrag(data, panel, { onMoved: () => assert.fail("moved") })
  const dragToken = JSON.parse(data.getData(DOCK_PANEL_MIME)).token
  let granted = false
  f.opened.claim(dragToken, () => { granted = true; return true })
  f.flush()
  assert.equal(granted, false)
  f.source.endDrag()
})

test("the payload is read when the offer is made: what the source shows by the grant does not travel", (t) => {
  const f = counted()
  t.after(f.dispose)
  let current = "x"
  const token = f.source.offerWindow(panel, { payload: () => ({ discussionId: current }), onMoved: () => {} })
  current = "y"
  const payloads = []
  f.opened.claim(token, (grant) => { payloads.push(grant.payload.discussionId); return false })
  f.flush()
  assert.deepEqual(payloads, ["x"])
})

test("a payload over the cap makes no offer at all", (t) => {
  const f = counted()
  t.after(f.dispose)
  assert.equal(f.source.offerWindow(panel, { payload: () => "x".repeat(DOCK_PAYLOAD_LIMIT), onMoved: () => {} }), null)
  assert.equal(f.source.startDrag(dragData(), panel, { payload: () => "x".repeat(DOCK_PAYLOAD_LIMIT), onMoved: () => {} }), false)
})

/** A tab's window: its address, history and session storage, which a reload keeps. */
function tabWindow(href, storage = new Map()) {
  return {
    location: { href },
    history: { state: null, replaceState(_state, _title, url) { this.owner.location.href = String(url) } },
    sessionStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    storage,
  }
}
const withOwner = (view) => { view.history.owner = view; return view }

test("a claim is single-use per tab: once sent, a remounted dock or a reload with the address restored never claims it again", () => {
  const href = "http://127.0.0.1:18804/apps/nova?" + DOCK_TRANSFER_PARAM + "=token-77777"
  const view = withOwner(tabWindow(href))
  assert.equal(takeDockTransferClaim(view), "token-77777", "the host reads it before its router does")
  assert.equal(view.location.href, "http://127.0.0.1:18804/apps/nova", "and the address no longer has it")
  assert.equal(takeDockTransferClaim(view), "token-77777", "the dock host gets the same claim until it sends it")
  spendDockTransferClaim(view, "token-77777")
  assert.equal(takeDockTransferClaim(view), null, "a remounted dock host claims nothing")
  // A reload of this tab with the token back in its address (a remembered path restored).
  const reloaded = withOwner(tabWindow(href, view.storage))
  assert.equal(takeDockTransferClaim(reloaded), null)
  assert.equal(reloaded.location.href, "http://127.0.0.1:18804/apps/nova", "still taken out of the address")
  // Another tab (its own session storage) opened for another panel claims its own.
  const other = withOwner(tabWindow("http://127.0.0.1:18804/apps/nova?" + DOCK_TRANSFER_PARAM + "=token-88888"))
  assert.equal(takeDockTransferClaim(other), "token-88888")
})
