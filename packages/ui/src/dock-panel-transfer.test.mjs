import assert from "node:assert/strict"
import { test } from "node:test"
import {
  DOCK_PANEL_MIME,
  DOCK_PAYLOAD_LIMIT,
  DOCK_TRANSFER_PARAM,
  DockPanelTransfer,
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
