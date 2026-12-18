import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_PUSH_TO_TALK_KEY, listenForPushToTalkKey, resolvePushToTalkKey } from "./push-to-talk-key.ts"

/** Records what is installed on it and lets a test dispatch key events. */
function fakeWindow() {
  const listeners = new Map<string, Set<(event: Event) => void>>()
  return {
    added: [] as string[],
    addEventListener(type: string, listener: (event: Event) => void) {
      this.added.push(type)
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      listeners.get(type)?.delete(listener)
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    key(type: "keydown" | "keyup", key: string, extra: { repeat?: boolean; shiftKey?: boolean } = {}) {
      let prevented = false
      const event = { key, repeat: false, shiftKey: false, ...extra, preventDefault: () => { prevented = true } }
      for (const listener of listeners.get(type) ?? []) listener(event as unknown as Event)
      return prevented
    },
  }
}

test("a null key turns push-to-talk off; undefined keeps the default", () => {
  assert.equal(resolvePushToTalkKey(null), null)
  assert.equal(resolvePushToTalkKey(undefined), DEFAULT_PUSH_TO_TALK_KEY)
  assert.equal(resolvePushToTalkKey("F9"), "F9")
})

test("a null key installs no window listeners and swallows no key", () => {
  const target = fakeWindow()
  const calls: string[] = []
  const stop = listenForPushToTalkKey(target, resolvePushToTalkKey(null), {
    press: () => calls.push("press"),
    release: () => calls.push("release"),
  })
  assert.deepEqual(target.added, [])
  assert.equal(target.key("keydown", DEFAULT_PUSH_TO_TALK_KEY), false, "the default key is not prevented")
  assert.equal(target.key("keyup", DEFAULT_PUSH_TO_TALK_KEY), false)
  assert.deepEqual(calls, [])
  stop()
})

test("the default key presses and releases; repeat and Shift are ignored; cleanup removes both listeners", () => {
  const target = fakeWindow()
  const calls: string[] = []
  const stop = listenForPushToTalkKey(target, resolvePushToTalkKey(undefined), {
    press: () => calls.push("press"),
    release: () => calls.push("release"),
  })
  assert.deepEqual(target.added, ["keydown", "keyup"])
  assert.equal(target.key("keydown", "F12"), false)
  assert.equal(target.key("keydown", "F13", { repeat: true }), false)
  assert.equal(target.key("keydown", "F13", { shiftKey: true }), false)
  assert.equal(target.key("keydown", "F13"), true)
  assert.equal(target.key("keyup", "F13"), true)
  assert.deepEqual(calls, ["press", "release"])
  stop()
  assert.equal(target.count(), 0)
})
