import assert from "node:assert/strict"
import test from "node:test"
import { GoToMessageController, type GoToMessageView } from "./go-to-message.ts"

/** A transcript of `total` pages where the wanted message sits on page `target` counting back from the newest. */
function harness(options: { loadedPages: number; targetPage: number; totalPages: number; maxPages?: number }) {
  const timers: Array<() => void> = []
  const state = { loaded: options.loadedPages, loading: false, missing: 0, seeking: [] as boolean[], focused: [] as Array<{ uid: string; nonce: number }>, reads: 0 }
  const view: GoToMessageView = {
    hasEarlier: () => state.loaded < options.totalPages,
    isLoadingEarlier: () => state.loading,
    loadEarlier: async () => { state.reads++; state.loaded++ },
    focus: request => { state.focused.push(request) },
    missing: () => { state.missing++ },
    seeking: active => { state.seeking.push(active) },
  }
  const controller = new GoToMessageController(view, options.maxPages, callback => { timers.push(callback); return timers.length as unknown as ReturnType<typeof setTimeout> }, () => {})
  /** What the chat would answer to the latest request. */
  const answer = () => {
    const request = state.focused.at(-1)!
    controller.result({ uid: request.uid, nonce: request.nonce, found: state.loaded >= options.targetPage })
  }
  const flush = async () => {
    await Promise.resolve()
    await Promise.resolve()
    for (const callback of timers.splice(0)) callback()
  }
  return { controller, state, answer, flush }
}

test("a message already loaded is focused with one request and no paging", () => {
  const h = harness({ loadedPages: 1, targetPage: 1, totalPages: 10 })

  h.controller.go("uid-1")
  h.answer()

  assert.equal(h.state.reads, 0)
  assert.equal(h.controller.active, false)
  assert.deepEqual(h.state.seeking, [false])
  assert.equal(h.state.missing, 0)
})

test("an unloaded page is read earlier page by page until the chat finds the message", async () => {
  const h = harness({ loadedPages: 1, targetPage: 4, totalPages: 10 })

  h.controller.go("uid-1")
  for (let guard = 0; guard < 10 && h.controller.active; guard++) {
    h.answer()
    await h.flush()
  }

  assert.equal(h.state.reads, 3)
  assert.equal(h.controller.active, false)
  assert.equal(h.state.missing, 0)
  assert.deepEqual(h.state.seeking, [true, true, true, false])
  // Every retry is a fresh request, so the chat treats it as new work.
  assert.deepEqual(h.state.focused.map(request => request.nonce), [1, 2, 3, 4])
})

test("the search is bounded and then reports the message as gone", async () => {
  const h = harness({ loadedPages: 1, targetPage: 1000, totalPages: 1000, maxPages: 25 })

  h.controller.go("uid-1")
  for (let guard = 0; guard < 100 && h.controller.active; guard++) {
    h.answer()
    await h.flush()
  }

  assert.equal(h.state.reads, 25)
  assert.equal(h.state.missing, 1)
  assert.equal(h.controller.active, false)
})

test("history that runs out ends the search at once", async () => {
  const h = harness({ loadedPages: 3, targetPage: 99, totalPages: 3 })

  h.controller.go("uid-1")
  h.answer()

  assert.equal(h.state.reads, 0)
  assert.equal(h.state.missing, 1)
  assert.equal(h.controller.active, false)
})

test("an answer to an old request is ignored", () => {
  const h = harness({ loadedPages: 1, targetPage: 99, totalPages: 10 })

  h.controller.go("uid-1")
  h.controller.go("uid-2")
  h.controller.result({ uid: "uid-1", nonce: 1, found: false })

  assert.equal(h.state.reads, 0)
  assert.equal(h.controller.active, true)
})

test("cancelling stops a pending retry and clears the loading state", async () => {
  const h = harness({ loadedPages: 1, targetPage: 99, totalPages: 10 })

  h.controller.go("uid-1")
  h.answer()
  h.controller.cancel()
  await h.flush()

  assert.equal(h.state.focused.length, 1)
  assert.equal(h.state.seeking.at(-1), false)
  assert.equal(h.controller.active, false)
})

test("a retry waits while another earlier read is still running", async () => {
  const h = harness({ loadedPages: 1, targetPage: 2, totalPages: 10 })

  h.controller.go("uid-1")
  h.state.loading = true
  h.answer()
  await h.flush()
  assert.equal(h.state.focused.length, 1)

  h.state.loading = false
  await h.flush()
  assert.equal(h.state.focused.length, 2)
})

test("a request keeps its alignment while it pages, and may read further back than the default", async () => {
  const h = harness({ loadedPages: 1, targetPage: 5, totalPages: 10, maxPages: 2 })

  h.controller.go("uid-1", { align: "start", maxPages: 50 })
  for (let i = 0; i < 4; i++) { h.answer(); await h.flush() }
  h.answer()

  assert.equal(h.state.missing, 0)
  assert.equal(h.controller.active, false)
  assert.ok(h.state.focused.length === 5 && h.state.focused.every(request => (request as { align?: string }).align === "start"))

  h.controller.go("uid-2")
  assert.equal("align" in h.state.focused.at(-1)!, false)
})

/** A host that opens the transcript at a message; `answers` is what the chat says each time it is asked. */
function opening(opens: boolean, answers: boolean[]) {
  const log: string[] = []
  const timers: Array<() => void> = []
  let nonce = 0
  const controller: GoToMessageController = new GoToMessageController({
    hasEarlier: () => true,
    isLoadingEarlier: () => false,
    loadEarlier: async () => { log.push("earlier") },
    openAt: async uid => { log.push(`open ${uid}`); return opens },
    focus: request => { log.push("ask"); nonce = request.nonce },
    missing: () => { log.push("missing") },
    seeking: active => { log.push(active ? "seeking" : "done") },
  }, 2, callback => { timers.push(callback); return timers.length as unknown as ReturnType<typeof setTimeout> }, () => {})
  const run = async () => {
    for (const found of answers) {
      controller.result({ uid: "far", nonce, found })
      for (let tick = 0; tick < 5; tick++) await Promise.resolve()
      for (const callback of timers.splice(0)) callback()
    }
    return log
  }
  return { controller, run }
}

test("a message that isn't loaded is opened directly, without reading the pages between", async () => {
  const h = opening(true, [false, true])
  h.controller.go("far")
  assert.deepEqual(await h.run(), ["ask", "seeking", "open far", "ask", "done"])
})

test("when it can't be opened, the search reads earlier pages as before", async () => {
  const h = opening(false, [false, false, true])
  h.controller.go("far")
  assert.deepEqual(await h.run(), ["ask", "seeking", "open far", "ask", "seeking", "earlier", "ask", "done"])
})

test("an opened page the chat can't show the message in ends the search instead of paging away from it", async () => {
  const h = opening(true, [false, false, false, false])
  h.controller.go("far")
  assert.deepEqual(await h.run(), ["ask", "seeking", "open far", "ask", "ask", "ask", "done", "missing"])
})

test("a page that opens after the reader went elsewhere is ignored", async () => {
  const h = opening(true, [false])
  h.controller.go("far")
  const running = h.run()
  h.controller.cancel()
  assert.deepEqual(await running, ["ask", "seeking", "open far", "done"])
})
