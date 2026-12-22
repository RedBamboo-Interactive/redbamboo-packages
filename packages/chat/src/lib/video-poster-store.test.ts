import assert from "node:assert/strict"
import test from "node:test"
import { createVideoPosterStore } from "./video-poster-store.ts"

const tick = () => new Promise<void>(resolve => setImmediate(resolve))

function harness(limit?: number) {
  const started: string[] = []
  const aborted: string[] = []
  const finish = new Map<string, (poster: string | null) => void>()
  const gate = { open: true, release: () => {} }
  const store = createVideoPosterStore({
    limit,
    settle: () => gate.open ? Promise.resolve() : new Promise(resolve => { gate.release = resolve }),
    capture: (src, _size, signal) => new Promise(resolve => {
      started.push(src)
      finish.set(src, resolve)
      signal.addEventListener("abort", () => { aborted.push(src); resolve(null) })
    }),
  })
  return { store, started, aborted, finish, gate }
}

test("captures one video at a time and only after the view has settled", async () => {
  const { store, started, finish, gate } = harness()
  gate.open = false
  const seen: string[] = []
  store.request("a", 160, poster => seen.push(poster))
  store.request("b", 160, poster => seen.push(poster))
  await tick()
  assert.deepEqual(started, [])
  gate.open = true
  gate.release()
  await tick()
  assert.deepEqual(started, ["a"])
  finish.get("a")!("poster-a")
  await tick()
  assert.deepEqual(started, ["a", "b"])
  finish.get("b")!("poster-b")
  await tick()
  assert.deepEqual(seen, ["poster-a", "poster-b"])
})

test("a request that arrives while settling makes the wait start again", async () => {
  const { store, started, gate } = harness()
  gate.open = false
  store.request("a", 160, () => {})
  await tick()
  await new Promise(resolve => setTimeout(resolve, 2))
  store.request("b", 160, () => {})
  gate.release()
  await tick()
  assert.deepEqual(started, [])
  gate.release()
  await tick()
  assert.deepEqual(started, ["a"])
})

test("a captured poster is answered at once and never captured again", async () => {
  const { store, started, finish } = harness()
  store.request("a", 160, () => {})
  await tick()
  finish.get("a")!("poster-a")
  await tick()
  assert.equal(store.peek("a", 160), "poster-a")
  assert.equal(store.peek("a", 256), null)
  const seen: string[] = []
  store.request("a", 160, poster => seen.push(poster))
  assert.deepEqual(seen, ["poster-a"])
  assert.deepEqual(started, ["a"])
})

test("two thumbnails of one video share a capture, and one leaving does not stop it", async () => {
  const { store, started, aborted, finish } = harness()
  const seen: string[] = []
  const cancel = store.request("a", 160, () => seen.push("first"))
  store.request("a", 160, () => seen.push("second"))
  await tick()
  cancel()
  finish.get("a")!("poster-a")
  await tick()
  assert.deepEqual(started, ["a"])
  assert.deepEqual(aborted, [])
  assert.deepEqual(seen, ["second"])
})

test("leaving drops waiting captures, stops the running one, and a return starts over", async () => {
  const { store, started, aborted, finish } = harness()
  const cancelA = store.request("a", 160, () => assert.fail("cancelled"))
  const cancelB = store.request("b", 160, () => assert.fail("cancelled"))
  await tick()
  cancelA()
  cancelB()
  const seen: string[] = []
  store.request("a", 160, poster => seen.push(poster))
  await tick()
  assert.deepEqual(aborted, ["a"])
  assert.deepEqual(started, ["a", "a"])
  finish.get("a")!("poster-a")
  await tick()
  assert.deepEqual(seen, ["poster-a"])
})

test("a video that cannot be read does not hold up the next one", async () => {
  const { store, started, finish } = harness()
  store.request("broken", 160, () => assert.fail("no poster"))
  const seen: string[] = []
  store.request("b", 160, poster => seen.push(poster))
  await tick()
  finish.get("broken")!(null)
  await tick()
  finish.get("b")!("poster-b")
  await tick()
  assert.deepEqual(started, ["broken", "b"])
  assert.deepEqual(seen, ["poster-b"])
})

test("keeps the most recently used posters within its limit", async () => {
  const { store, finish } = harness(2)
  for (const src of ["a", "b"]) {
    store.request(src, 160, () => {})
    await tick()
    finish.get(src)!(`poster-${src}`)
    await tick()
  }
  store.request("a", 160, () => {})
  store.request("c", 160, () => {})
  await tick()
  finish.get("c")!("poster-c")
  await tick()
  assert.equal(store.peek("a", 160), "poster-a")
  assert.equal(store.peek("b", 160), null)
})
