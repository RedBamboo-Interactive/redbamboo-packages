const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-queue-test-"))
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const server = await createServer({ configFile: false, root: __dirname,
    cacheDir: path.join(scratch, "queue-ui-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch] } },
  })
  let browser
  const results = []
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] })
    for (const width of [1440, 390]) {
      for (const scenario of ["active", "turn-ended", "unsupported", "session-switched"]) {
        const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width === 390 })
        const errors = []
        page.on("pageerror", error => errors.push(error.message))
        const query = scenario === "unsupported" ? "&unsupported" : ""
        await page.goto(origin + "?voice" + query)
        await page.waitForFunction(() => queueTest.requests.length === 1)
        await page.evaluate(() => queueTest.requests.shift()({ items: [], queue: { depth: 0, state: "empty" } }))
        const mic = page.getByTitle("Hold to talk")
        await mic.waitFor()
        if (scenario === "active" && width === 390) {
          const touch = await page.context().newCDPSession(page)
          const { x, y, width: buttonWidth, height: buttonHeight } = await mic.boundingBox()
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + buttonWidth / 2, y: y + buttonHeight / 2 }] })
          await mic.getByText("Recording", { exact: true }).waitFor()
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
        } else if (scenario === "active") {
          await mic.hover()
          await page.mouse.down()
          await mic.getByText("Recording", { exact: true }).waitFor()
          await page.mouse.up()
        } else if (scenario === "turn-ended") {
          await page.keyboard.down("F8")
          await mic.getByText("Recording", { exact: true }).waitFor()
          await page.keyboard.up("F8")
        } else {
          await page.evaluate(() => queueTest.globalPress(true))
          await mic.getByText("Recording", { exact: true }).waitFor()
          await page.evaluate(() => queueTest.globalPress(false))
        }
        await page.waitForFunction(() => queueTest.recordings.length === 1)
        assert(await page.evaluate(() => queueTest.recordings[0].bytes > 0), "the microphone produced audio")
        if (scenario === "turn-ended") {
          await page.evaluate(() => queueTest.settleTurn())
          await page.getByRole("button", { name: /Interrupt \(Escape\)/ }).waitFor({ state: "detached" })
        }
        if (scenario === "session-switched") {
          await page.evaluate(() => queueTest.switchSession())
          await page.waitForFunction(() => queueTest.recordings[0].signal.aborted)
        }
        await page.evaluate(() => queueTest.recordings[0].resolve("Spoken follow-up"))
        if (scenario === "session-switched") {
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
          assert.equal(await page.evaluate(() => queueTest.submissions.length), 0, "transcription cannot send to the new discussion")
        } else {
          await page.waitForFunction(() => queueTest.submissions.length === 1)
          const { text, options } = await page.evaluate(() => queueTest.submissions[0])
          assert.equal(text, "Spoken follow-up")
          assert.equal(options.inputMethod, "voice")
          assert.equal(options.delivery, scenario === "active" ? "steer-current" : "after-current")
          assert.match(options.messageUid, /^[a-f0-9]{32}$/)
          assert.equal(options.idempotencyKey, "q-" + options.messageUid)
          await page.evaluate(() => queueTest.submissions[0].resolve({ disposition: "queued" }))
        }
        assert.equal(await page.evaluate(() => queueTest.stopCount), 0)
        assert.deepEqual(errors, [])
        results.push({ scenario: "voice-" + scenario, width, passed: true })
        await page.close()
      }
      for (const scenario of ["waiting-ack", "maintenance-refresh", "idle-ready"]) {
        const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } })
        const errors = []; page.on("pageerror", error => errors.push(error.message))
        await page.goto(origin)
        if (process.env.QUEUE_UI_THEME_CSS) {
          await page.addStyleTag({ path: process.env.QUEUE_UI_THEME_CSS })
          await page.evaluate(() => { document.documentElement.classList.add("dark"); document.body.className = "bg-bg-base text-text-primary" })
        }
        await page.waitForFunction(() => queueTest.requests.length === 1)
        await page.evaluate(() => queueTest.requests.shift()({ items: [], queue: { depth: 0, state: "empty" } }))
        await page.locator("textarea").first().fill("waiting presentation fixture")
        await page.locator("textarea").first().press("Enter")
        await page.waitForFunction(() => queueTest.submissions.length === 1)
        const row = page.locator("[data-queue-item-id]").first()
        await row.waitFor()
        await row.evaluate(node => { window.originalQueueNode = node })
        assert.equal(await page.evaluate(() => queueTest.read()[0].appearance), "message", "idle optimism remains solid")
        await page.evaluate(scenario => {
          const snapshot = queueTest.snapshot("pending")
          snapshot.queue = scenario === "idle-ready" ? { depth: 1, state: "ready" }
            : { depth: 1, state: "waiting_for_session", blockedReason: scenario === "waiting-ack" ? "active_turn" : "maintenance" }
          if (scenario === "maintenance-refresh") {
            queueTest.listeners.forEach(listener => listener())
            window.confirmedSnapshot = snapshot
          } else queueTest.submissions[0].resolve({ disposition: "queued", item: snapshot.items[0], queue: snapshot.queue })
        }, scenario)
        await page.waitForFunction(() => queueTest.requests.length === 1)
        await page.evaluate(scenario => {
          const snapshot = window.confirmedSnapshot || queueTest.snapshot("pending")
          if (!window.confirmedSnapshot) snapshot.queue = scenario === "idle-ready" ? { depth: 1, state: "ready" } : { depth: 1, state: "waiting_for_session", blockedReason: "active_turn" }
          queueTest.requests.shift()(snapshot)
        }, scenario)
        await page.waitForFunction(expected => queueTest.read()[0]?.appearance === expected, scenario === "idle-ready" ? "message" : "queue")
        assert.equal(await row.evaluate(node => node === window.originalQueueNode), true, "correction keeps the same DOM node")
        const queued = scenario !== "idle-ready"
        assert.equal(await row.getAttribute("data-slot"), queued ? "queued-message" : "outgoing-message")
        if (queued) {
          await row.getByText(scenario === "maintenance-refresh" ? "Saved, waiting for the update to finish" : "Queued, sends after this turn", { exact: true }).waitFor()
          assert(await row.getByRole("button", { name: "Cancel queued message", exact: true }).isEnabled())
          assert.equal(await row.getByRole("button", { name: "Send queued message now", exact: true }).isEnabled(), scenario !== "maintenance-refresh")
        }
        if (process.env.QUEUE_UI_THEME_CSS) {
          const border = await row.locator("[data-chat-user-bubble]").evaluate(node => getComputedStyle(node).borderStyle)
          assert.equal(border, queued ? "dashed" : "none")
        }
        await row.evaluate(async node => {
          await Promise.all(node.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})))
        })
        await page.screenshot({ path: path.join(scratch, `${scenario}-${width}.png`), fullPage: true })
        await page.evaluate(() => queueTest.listeners.forEach(listener => listener()))
        await page.waitForFunction(() => queueTest.requests.length === 1)
        await page.evaluate(() => { const s = queueTest.snapshot("delivering"); s.queue = { depth: 1, state: "delivering" }; queueTest.requests.shift()(s) })
        await page.waitForFunction(() => queueTest.read()[0]?.remoteState === "delivering")
        assert.equal(await page.evaluate(() => queueTest.read()[0].appearance), scenario === "idle-ready" ? "message" : "queue")
        await page.evaluate(() => queueTest.listeners.forEach(listener => listener()))
        await page.waitForFunction(() => queueTest.requests.length === 1)
        await page.evaluate(() => queueTest.requests.shift()(queueTest.snapshot("delivered")))
        await page.waitForFunction(() => queueTest.read()[0]?.remoteState === "delivered")
        if (scenario === "maintenance-refresh") await page.evaluate(() => queueTest.submissions[0].resolve({ disposition: "queued", item: queueTest.snapshot("pending").items[0], queue: { depth: 1, state: "waiting_for_session", blockedReason: "maintenance" } }))
        assert.equal(await row.evaluate(node => node === window.originalQueueNode), true, "delivery keeps the same DOM node")
        await page.evaluate(() => queueTest.canonical())
        await page.waitForFunction(() => document.querySelectorAll('[data-slot="outgoing-message"], [data-slot="queued-message"]').length === 0)
        assert.deepEqual(errors, [])
        results.push({ scenario, width, passed: true, scope: "deterministic shared ChatPanel fixture" })
        await page.close()
      }
      // 1df298f5: the exact refused record found in the browser, after a reload.
      const refused = {
        id: "q-6852f49a262c41b6b91e7caefe1aa2e0", messageUid: "6852f49a262c41b6b91e7caefe1aa2e0", sessionId: "outbox-test",
        text: "Make a video like the Cookbook video", delivery: "after-current", appearance: "queue",
        createdAt: "2026-11-25T18:36:25.644Z", timelineAt: "2026-11-25T18:36:25.644Z", optimistic: true, admissionUncertain: false,
        deliveryError: "Not sent: an update is waiting to restart Leaf. Your draft is kept on this device. Retry after the update finishes.",
      }
      for (const action of ["retry", "edit"]) {
        const outbox = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } })
        const outboxErrors = []
        outbox.on("pageerror", error => outboxErrors.push(error.message))
        await outbox.addInitScript(record => {
          if (!sessionStorage.getItem("seeded")) {
            localStorage.setItem("rb-chat-queue:outbox-test", JSON.stringify({ items: [record], savedAt: Date.now() }))
            sessionStorage.setItem("seeded", "1")
          }
        }, refused)
        await outbox.goto(origin + "?outbox")
        const ghost = outbox.locator('[data-slot="queued-message"][data-queue-state="failed"]')
        await ghost.waitFor()
        await ghost.getByText(refused.text).waitFor()
        await outbox.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
        assert.equal(await outbox.evaluate(() => outboxTest.submissions.length), 0, "a refused record is never re-sent on mount")
        await outbox.evaluate(() => outboxTest.remount())
        await outbox.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
        assert.equal(await ghost.count(), 1, "remount shows one failed ghost")
        assert.equal(await outbox.evaluate(() => outboxTest.submissions.length), 0)
        if (action === "retry") {
          await ghost.getByRole("button", { name: "Retry queued message", exact: true }).click()
          await outbox.waitForFunction(() => outboxTest.submissions.length === 1)
          const sent = await outbox.evaluate(() => outboxTest.submissions[0])
          assert.equal(sent.options.idempotencyKey, refused.id, "retry keeps the record's idempotency key")
          assert.equal(sent.options.messageUid, refused.messageUid)
          await outbox.waitForFunction(() => !localStorage.getItem("rb-chat-queue:outbox-test"))
        } else {
          await ghost.locator("[data-chat-user-bubble]").click()
          await outbox.waitForFunction(text => document.querySelector("textarea")?.value.includes(text), refused.text)
          assert.equal(await outbox.evaluate(() => localStorage.getItem("rb-chat-queue:outbox-test")), null, "edit clears the outbox record")
          await outbox.reload()
          await outbox.locator("textarea").first().waitFor()
          await outbox.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
          assert.equal(await outbox.locator('[data-slot="queued-message"]').count(), 0, "the edited text does not come back as a ghost")
          assert.equal(await outbox.evaluate(() => outboxTest.submissions.length), 0)
        }
        assert.deepEqual(outboxErrors, [])
        await outbox.screenshot({ path: path.join(scratch, `outbox-${action}-${width}.png`), fullPage: true })
        results.push({ scenario: `refused-outbox-${action}`, width, passed: true })
        await outbox.close()
      }
      // 582f3a8e: the server took the message, the answer was lost, and the page sent it again a day later.
      for (const offline of [false, true]) {
        const lost = await browser.newPage({ viewport: { width, height: 850 } })
        await lost.goto(origin + "?outbox")
        const box = lost.locator("textarea").first()
        await box.waitFor()
        await lost.evaluate(value => { outboxTest.loseAnswer = true; outboxTest.offline = value }, offline)
        await box.fill("Please take the time to properly audit")
        await box.press("Enter")
        await lost.waitForFunction(() => outboxTest.submissions.length === 1)
        if (offline) {
          // Nothing proves the delivery yet, so the text stays recoverable.
          await lost.locator('[data-slot="queued-message"][data-queue-state="failed"]').waitFor()
          assert.ok(await lost.evaluate(() => localStorage.getItem("rb-chat-queue:outbox-test")))
          await lost.evaluate(() => { outboxTest.offline = false; outboxTest.changed() })
        }
        await lost.waitForFunction(() => !localStorage.getItem("rb-chat-queue:outbox-test"), undefined, { timeout: 5000 })
          .catch(() => { throw new Error(`a delivered message is still in the page's store (offline: ${offline})`) })
        await lost.evaluate(() => { outboxTest.loseAnswer = false; outboxTest.remount() })
        await lost.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
        assert.equal(await lost.evaluate(() => outboxTest.submissions.length), 1, "a delivered message is not sent again on mount")
        results.push({ scenario: `lost-answer-${offline ? "offline" : "online"}`, width, passed: true })
        await lost.close()
      }
      // The server took the message; only the queue read after it failed. That says nothing about the send.
      const failed = '[data-slot="queued-message"][data-queue-state="failed"]'
      const read = await browser.newPage({ viewport: { width, height: 850 } })
      await read.goto(origin + "?outbox")
      await read.locator("textarea").first().waitFor()
      await read.evaluate(() => { outboxTest.readFails = true })
      await read.locator("textarea").first().fill("sent, read failed")
      await read.locator("textarea").first().press("Enter")
      await read.waitForFunction(() => outboxTest.submissions.length === 1)
      await read.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
      assert.equal(await read.locator(failed).count(), 0, "a sent message is not shown as failed because the queue read failed")
      assert.equal(await read.getByText("sent, read failed", { exact: true }).count(), 1, "it stays visible as sent")
      assert.equal(await read.evaluate(() => localStorage.getItem("rb-chat-queue:outbox-test")), null, "it is not kept in the page's store")
      await read.evaluate(() => { outboxTest.readFails = false; outboxTest.remount() })
      await read.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
      assert.equal(await read.locator(failed).count(), 0)
      assert.equal(await read.evaluate(() => outboxTest.submissions.length), 1)
      results.push({ scenario: "sent-then-read-fails", width, passed: true })
      await read.close()
      // The send itself was refused: failed with Retry, whatever the queue read says.
      for (const readFails of [false, true]) {
        const refusedSend = await browser.newPage({ viewport: { width, height: 850 } })
        await refusedSend.goto(origin + "?outbox")
        await refusedSend.locator("textarea").first().waitFor()
        await refusedSend.evaluate(value => { outboxTest.refuse = true; outboxTest.readFails = value }, readFails)
        await refusedSend.locator("textarea").first().fill("not sent")
        await refusedSend.locator("textarea").first().press("Enter")
        await refusedSend.locator(failed).getByText("RedCompute did not answer").waitFor()
        const kept = await refusedSend.evaluate(() => JSON.parse(localStorage.getItem("rb-chat-queue:outbox-test")).items)
        assert.equal(kept.length, 1)
        assert.equal(kept[0].deliveryError, "RedCompute did not answer")
        await refusedSend.evaluate(() => { outboxTest.refuse = false })
        await refusedSend.locator(failed).getByRole("button", { name: "Retry queued message", exact: true }).click()
        await refusedSend.waitForFunction(() => outboxTest.submissions.length === 2 && !localStorage.getItem("rb-chat-queue:outbox-test"))
        await refusedSend.locator(failed).waitFor({ state: "detached", timeout: 5000 })
        const keys = await refusedSend.evaluate(() => outboxTest.submissions.map(item => item.options.idempotencyKey))
        assert.equal(keys[0], keys[1], "Retry sends the same message")
        results.push({ scenario: `send-refused-read-${readFails ? "fails" : "works"}`, width, passed: true })
        await refusedSend.close()
      }
      // The page was closed before any answer: the store cannot know, so it asks, and says that it is a re-send.
      const killed = await browser.newPage({ viewport: { width, height: 850 } })
      await killed.addInitScript(() => localStorage.setItem("rb-chat-queue:outbox-test", JSON.stringify({ savedAt: Date.now(),
        items: [{ id: "q-288e", messageUid: "288e", sessionId: "outbox-test", text: "audit", delivery: "after-current" }] })))
      await killed.goto(origin + "?outbox")
      await killed.waitForFunction(() => outboxTest.submissions.length === 1 && !localStorage.getItem("rb-chat-queue:outbox-test"))
      const again = await killed.evaluate(() => outboxTest.submissions[0].options)
      assert.equal(again.idempotencyKey, "q-288e")
      assert.equal(again.recovered, true, "a re-send nobody asked for is marked")
      results.push({ scenario: "page-closed-before-answer", width, passed: true })
      await killed.close()
      const events = await browser.newPage({ viewport: { width, height: 850 } })
      const eventErrors = []
      events.on("pageerror", error => eventErrors.push(error.message))
      await events.goto(origin + "?events")
      await events.getByRole("button", { name: /coordination: Queued/ }).first().waitFor()
      assert.equal(await events.locator("[data-queue-item-id]").count(), 0)
      assert.equal(await events.locator("[data-input-message-uid]").count(), 2)
      await events.locator('[data-input-message-uid="second"]').click()
      await events.getByRole("button", { name: "Send queued event now", exact: true }).waitFor()
      await events.evaluate(() => eventQueueTest.change("failed"))
      // This lightweight harness omits the theme CSS. Exercise the accessible
      // keyboard action; pointer interaction is covered in the Leaf-shell replay.
      await events.getByRole("button", { name: "Retry queued event", exact: true }).focus()
      await events.getByRole("button", { name: "Retry queued event", exact: true }).press("Enter")
      await events.getByRole("button", { name: "Send queued event now", exact: true }).waitFor()
      assert.deepEqual(await events.evaluate(() => eventQueueTest.actions), ["retry:second"])
      await events.evaluate(() => eventQueueTest.change("delivering"))
      await events.getByText("Delivering update", { exact: true }).waitFor()
      await events.evaluate(() => eventQueueTest.change("delivered"))
      await events.locator('[data-slot="nova-event-queue-status"]').waitFor({ state: "hidden" })
      assert.equal(await events.locator("[data-input-message-uid]").count(), 2)
      await events.keyboard.press("Escape")
      await events.evaluate(() => eventQueueTest.remount())
      await events.locator('[data-input-message-uid="first"]').click()
      assert.equal(await events.locator('[data-slot="nova-event-queue-status"]').count(), 0)
      assert.deepEqual(eventErrors, [])
      results.push({ scenario: "projected-event-queue-lifecycle", width, passed: true })
      await events.close()

      const wait = await browser.newPage({ viewport: { width, height: 850 } })
      const waitErrors = []
      wait.on("pageerror", error => waitErrors.push(error.message))
      await wait.goto(origin + "?wait&compact")
      await wait.getByText("Text after", { exact: true }).waitFor()
      const marker = uid => wait.locator('button[data-input-message-uid="' + uid + '"]')
      const ghost = uid => wait.locator('[data-slot="queued-nova-event"][data-input-message-uid="' + uid + '"]')
      const note = marker("note")
      const dialog = wait.getByRole("dialog")
      const send = dialog.getByRole("button", { name: "Send queued event now", exact: true })
      const above = async (upper, lower) => {
        const [a, b] = [await upper.boundingBox(), await lower.boundingBox()]
        return a.y + a.height <= b.y + 1
      }
      await wait.evaluate(() => waitTest.apply({ states: { note: "pending", dot: "pending", person: "pending" } }))
      await note.and(wait.locator("[data-pending]")).waitFor()
      assert.equal(await note.count(), 1)
      assert.equal(await ghost("note").count(), 0)
      assert.equal(await wait.getByText("Note from Another thread", { exact: true }).count(), 0)
      assert.match(await note.locator("span").getAttribute("style"), /box-shadow/)
      assert(await above(wait.getByText("Text after", { exact: true }), note), "waiting note is in the trailing frieze")
      const person = wait.locator('[data-slot="queued-message"][data-queue-item-id="q-person"]')
      await person.getByText("A person's follow-up", { exact: true }).waitFor()
      await person.getByText("Queued, sends after this turn", { exact: true }).waitFor()
      assert.match(await ghost("dot").innerText(), /Delegation finished · Worker · Queued, sends after this turn/)
      await note.click()
      await dialog.getByText("Queued, sends after this turn", { exact: true }).waitFor()
      assert.equal(await send.getAttribute("title"), "Send into this turn (does not interrupt it)")
      await send.press("Enter")
      await wait.waitForFunction(() => waitTest.actions.length === 1)
      assert.deepEqual(await wait.evaluate(() => waitTest.actions), ["steer:q-note"])
      await wait.keyboard.press("Escape")
      await dialog.waitFor({ state: "hidden" })

      // A delivery receipt is not transcript placement, including in the gap between turns.
      await wait.evaluate(() => waitTest.apply({ states: { note: "delivered", dot: "delivered", person: "pending" } }))
      await ghost("dot").getByText("Delivering update", { exact: true }).waitFor()
      assert.equal(await ghost("dot").getByRole("button").count(), 0)
      await wait.evaluate(() => waitTest.apply({ streaming: false }))
      await note.and(wait.locator("[data-pending]")).waitFor()
      await note.click()
      await dialog.getByText("Delivering update", { exact: true }).waitFor()
      assert.equal(await send.count(), 0)
      assert.equal(await dialog.getByRole("button", { name: "Cancel queued event" }).count(), 0)
      await wait.keyboard.press("Escape")
      await dialog.waitFor({ state: "hidden" })

      await wait.evaluate(() => waitTest.apply({ placed: true }))
      await note.and(wait.locator(":not([data-pending])")).waitFor()
      assert.equal(await note.count(), 1)
      assert.match(await note.locator("span").getAttribute("style"), /background-color/)
      assert(await above(wait.getByText("Text before", { exact: true }), note))
      assert(await above(note, wait.getByText("Text after", { exact: true })), "placed at the transcript position")
      await wait.evaluate(() => waitTest.remount())
      await note.waitFor()
      assert.equal(await note.count(), 1)
      assert.equal(await ghost("note").count(), 0)
      assert.deepEqual(waitErrors, [])
      results.push({ scenario: "queued-note-frieze-placement-steer-and-person-row", width, passed: true })
      await wait.close()

      const plain = await browser.newPage({ viewport: { width, height: 850 } })
      await plain.goto(origin + "?wait&nosteercall&minimal")
      await plain.getByText("Text after", { exact: true }).waitFor()
      await plain.evaluate(() => waitTest.apply({ states: { note: "pending", spark: "pending", orchestration: "pending", stamped: "pending", dot: "pending" } }))
      const plainNote = plain.locator('button[data-input-message-uid="note"][data-pending]')
      await plainNote.waitFor()
      assert.equal(await plain.locator("button[data-pending]").count(), 4, "Agent notes are visible even in Minimal mode")
      assert.equal(await plain.locator('[data-slot="queued-nova-event"]').count(), 1, "the machine event keeps its row")
      assert.equal(await plain.locator('[data-slot="test-note-row"]').count(), 0)
      assert.equal(await plain.locator('[data-slot="event-inline-label"]').count(), 0)
      await plainNote.click()
      const plainDialog = plain.getByRole("dialog")
      assert.equal(await plainDialog.getByRole("button", { name: "Send queued event now", exact: true }).getAttribute("title"), "Send now (interrupts the current turn)")
      await plainDialog.getByRole("button", { name: "Cancel queued event", exact: true }).press("Enter")
      await plain.waitForFunction(() => waitTest.actions.length === 1)
      assert.deepEqual(await plain.evaluate(() => waitTest.actions), ["cancel:q-note"])
      await plainNote.waitFor({ state: "detached" })
      assert.equal(await plain.locator('[data-input-message-uid="note"], [data-slot="test-note-row"]').count(), 0)
      await plain.evaluate(() => waitTest.remount())
      await plain.locator('button[data-input-message-uid="spark"][data-pending]').waitFor()
      assert.equal(await plain.locator('[data-input-message-uid="note"], [data-slot="test-note-row"]').count(), 0)
      results.push({ scenario: "queued-agent-event-minimal-mode-and-dialog-cancel", width, passed: true })
      await plain.close()

      const failedNote = await browser.newPage({ viewport: { width, height: 850 } })
      await failedNote.goto(origin + "?wait&compact")
      await failedNote.getByText("Text after", { exact: true }).waitFor()
      await failedNote.evaluate(() => waitTest.apply({ states: { note: "failed" }, blockedReason: "failed_head" }))
      const failedNoteRow = failedNote.locator('[data-slot="queued-nova-event"][data-input-message-uid="note"]')
      await failedNoteRow.getByText("Provider rejected the note", { exact: true }).waitFor()
      assert.equal(await failedNoteRow.getByRole("button", { name: "Retry queued event" }).count(), 0)
      assert(await failedNoteRow.getByRole("button", { name: "Cancel queued event" }).isEnabled())
      await failedNote.evaluate(() => waitTest.apply({ states: { note: "pending" } }))
      const blockedLabel = failedNoteRow.getByText("Blocked by an earlier failed message", { exact: true })
      await blockedLabel.waitFor()
      assert.match(await blockedLabel.locator("..").getAttribute("class"), /text-red-400/)
      assert.equal(await failedNoteRow.getByRole("button", { name: "Send queued event now" }).isEnabled(), false)
      assert(await failedNoteRow.getByRole("button", { name: "Cancel queued event" }).isEnabled())
      results.push({ scenario: "failed-and-blocked-note-stay-visible", width, passed: true })
      await failedNote.close()
      const blocked = await browser.newPage({ viewport: { width, height: 850 } })
      const blockedErrors = []
      blocked.on("pageerror", error => blockedErrors.push(error.message))
      await blocked.goto(origin)
      await blocked.waitForFunction(() => queueTest.requests.length === 1)
      await blocked.evaluate(() => queueTest.requests.shift()({ items: [], queue: { depth: 0, state: "empty" } }))
      await blocked.locator("textarea").first().fill("already answered")
      await blocked.locator("textarea").first().press("Enter")
      await blocked.waitForFunction(() => queueTest.submissions.length === 1)
      await blocked.evaluate(() => {
        queueTest.canonical(1)
        queueTest.listeners.forEach(listener => listener())
      })
      await blocked.waitForFunction(() => queueTest.requests.length === 1)
      await blocked.evaluate(() => {
        const snapshot = queueTest.snapshot("pending")
        const failed = { ...snapshot.items[0], state: "failed", error: { code: "provider_rejected", message: "Provider rejected the input", retryable: false } }
        const behind = { ...snapshot.items[0], id: "server-behind", clientId: "behind", sequence: 2, displayContent: "sent afterwards", messageUid: "behind-uid" }
        queueTest.requests.shift()({ items: [failed, behind], queue: { depth: 2, state: "failed", blockedReason: "failed_head", headItemId: failed.id, errorCode: "provider_rejected" } })
      })
      const failedRow = blocked.locator('[data-queue-state="failed"]')
      const behindRow = blocked.locator('[data-queue-state="pending"]')
      await failedRow.getByText("Provider rejected the input", { exact: true }).waitFor()
      assert(await failedRow.getByRole("button", { name: "Cancel queued message", exact: true }).isEnabled())
      assert.equal(await failedRow.getByRole("button", { name: "Retry queued message", exact: true }).count(), 0, "no retry the server would refuse")
      await behindRow.getByText("Blocked by an earlier failed message", { exact: true }).waitFor()
      assert.equal(await behindRow.getByRole("button", { name: "Send queued message now", exact: true }).isEnabled(), false)
      assert(await behindRow.getByRole("button", { name: "Cancel queued message", exact: true }).isEnabled())
      assert.deepEqual(blockedErrors, [])
      results.push({ scenario: "canonical-failed-head-stays-visible", width, passed: true })
      await blocked.close()
      const links = await browser.newPage({ viewport: { width, height: 850 } })
      await links.goto(origin + "?links")
      await links.getByRole("button", { name: /Open L:/ }).click()
      await links.getByRole("button", { name: /Open T:/ }).click()
      assert.deepEqual(await links.evaluate(() => queueTest.opened), [
        { filePath: "L:/Workspaces/Nova/memory/projects/Double Message Audit 2026-09-13.md", line: undefined, column: undefined },
        { filePath: "T:/Projects/file.cs", line: 12, column: 4 },
      ])
      assert.equal(await links.locator('[data-slot="internal-leaf-link"]').getAttribute("href"), "/apps/nova/journal/memory/note.md")
      assert.equal(links.url(), origin + "?links")
      results.push({ scenario: "local-file-links", width, passed: true })
      await links.close()
      for (const scenario of ["single", "batch", "opaque-batch", "stale-list", "late-admission", "same-text", "rich-input"]) {
        const page = await browser.newPage({ viewport: { width, height: 850 } })
        const errors = []
        page.on("pageerror", error => errors.push(error.message))
        await page.goto(origin + (scenario === "rich-input" ? "?rich" : ""))
        await page.waitForFunction(() => window.queueTest?.requests.length === 1)
        const count = scenario === "single" ? 1 : scenario === "same-text" ? 3 : 2
        for (let i = 0; i < count; i++) {
          await page.locator("textarea").first().fill(scenario === "same-text" ? "same text" : `input-${i}`)
          await page.locator("textarea").first().press("Enter")
        }
        await page.waitForFunction(count => queueTest.submissions.length === count, count)
        assert.equal(await page.evaluate(() => queueTest.submissions.every(s => typeof s.options.messageUid === "string")), true, "the real send contract must forward identity")
        if (scenario === "stale-list") {
          await page.evaluate(() => queueTest.submissions.forEach((s, i) => s.resolve({
            disposition: "delivered", item: queueTest.snapshot("delivered").items[i],
          })))
          await page.waitForFunction(() => queueTest.read().every(m => m.remoteState === "delivered"))
          await page.evaluate(() => queueTest.requests.shift()(queueTest.snapshot("pending")))
          await page.waitForFunction(() => queueTest.requests.length === 1)
          assert.deepEqual(await page.evaluate(() => queueTest.read().map(m => m.remoteState)), ["delivered", "delivered"])
        }
        if (scenario === "late-admission") {
          await page.evaluate(() => queueTest.requests.shift()(queueTest.snapshot("delivered")))
          await page.waitForFunction(() => queueTest.read().every(m => m.remoteState === "delivered"))
          await page.evaluate(() => queueTest.submissions[1].resolve({ disposition: "queued", item: queueTest.snapshot("pending").items[1] }))
          await page.waitForFunction(() => queueTest.requests.length === 1)
          assert.deepEqual(await page.evaluate(() => queueTest.read().map(m => m.remoteState)), ["delivered", "delivered"])
        }
        if (scenario === "opaque-batch") await page.evaluate(() => queueTest.listeners.forEach(listener => listener()))
        await page.evaluate(count => queueTest.canonical(count), scenario === "same-text" ? 2 : count)
        await page.waitForFunction(() => document.querySelectorAll("[data-chat-user-bubble]").length > 0)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const outgoing = await page.locator('[data-slot="outgoing-message"], [data-slot="queued-message"]').count()
        assert.equal(outgoing, scenario === "same-text" ? 1 : 0, `${scenario} at ${width}px: duplicate outgoing bubble`)
        assert.equal(await page.locator("[data-chat-user-bubble]").count(), 1 + outgoing, `${scenario}: canonical user record`)
        await page.evaluate(() => queueTest.remount())
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.locator('[data-slot="outgoing-message"], [data-slot="queued-message"]').count(), outgoing, "reopen must preserve presentation")
        assert.deepEqual(errors, [], `${scenario}: browser exceptions`)
        results.push({ scenario, width, passed: true })
        await page.close()
      }
    }
  } finally {
    await browser?.close()
    await server.close()
  }
  fs.writeFileSync(path.join(scratch, "queue-ui-results.json"), JSON.stringify(results, null, 2))
  console.log(`${results.length} mounted queue presentation cases passed`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
