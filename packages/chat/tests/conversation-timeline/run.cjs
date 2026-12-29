const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The mounted timeline: marks, preview, clicks that read earlier history, the keys, touch, and the end arrow.
async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-timeline-"))
  const shots = path.join(scratch, "conversation-timeline")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "timeline-vite-cache"), resolve: { dedupe: ["react", "react-dom"] },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch] } },
  })
  let browser
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })
    const errors = []
    const open = async (query, options = { viewport: { width: 1200, height: 800 } }) => {
      const page = await (await browser.newContext(options)).newPage()
      page.on("pageerror", error => errors.push(error.message))
      page.on("console", message => { if (message.type() === "error" || /command-palette/.test(message.text())) errors.push(message.text()) })
      await page.goto(origin + query)
      await page.locator('[data-message-uid="a30"]').waitFor()
      if (!/off|plain/.test(query)) await page.locator('[data-slot="conversation-timeline"] rect').last().waitFor({ state: "attached" })
      return page
    }
    const strip = page => page.locator('[data-slot="conversation-timeline"] > button')
    const marks = page => strip(page).locator("rect")
    const preview = page => page.locator('[data-slot="conversation-timeline-preview"]')
    const arrow = page => page.locator('[data-slot="scroll-to-bottom"]')
    const top = (page, uid) => page.evaluate(uid => {
      const row = document.querySelector(`[data-message-uid="${uid}"]`)
      return row && Math.round(row.getBoundingClientRect().top - row.closest(".overflow-y-auto").getBoundingClientRect().top)
    }, uid)
    const landed = async (page, uid) => {
      await page.waitForFunction(uid => {
        const row = document.querySelector(`[data-message-uid="${uid}"]`)
        return row && Math.abs(row.getBoundingClientRect().top - row.closest(".overflow-y-auto").getBoundingClientRect().top - 16) <= 4 // rows still sliding in are measured on the way
      }, uid, { timeout: 5000 }).catch(async () => assert.fail(`${uid} is at ${await top(page, uid)}, not at the top`))
    }
    // Wheel scrolling and the messages' entrance both animate.
    const still = page => page.waitForFunction(() => {
      const at = document.querySelector('[data-message-uid]').getBoundingClientRect().top
      const steady = window.__at === at
      window.__at = at
      return steady
    }, null, { polling: 150 })
    const lit = page => marks(page).evaluateAll(nodes => nodes.flatMap((node, i) => node.getAttribute("opacity") === "1" ? [i + 1] : []))
    const pointAt = async (page, n) => {
      const box = await marks(page).nth(n - 1).boundingBox()
      return [box.x + box.width / 2, box.y + box.height / 2]
    }

    let page = await open("")
    assert.equal(await marks(page).count(), 30, "one mark per message, loaded or not")
    const shapes = await marks(page).evaluateAll(nodes => nodes.map(node => [node.getAttribute("rx"), node.getAttribute("width"), Number(node.getAttribute("height"))]))
    assert.ok(shapes.every(([radius, width, height]) => radius === "1" && width === "6" && height >= 2), "small corners, one width")
    assert.ok(shapes[27][2] > shapes[29][2], "more work after question 28 makes a thicker mark")
    assert.deepEqual(await lit(page), [30], "it opens at the end")
    assert.equal(await arrow(page).count(), 0, "no arrow at the end")
    const text = await page.locator('[data-message-uid="a30"]').boundingBox()
    assert.ok((await strip(page).boundingBox()).x >= text.x + text.width, "the marks are beside the text")

    await page.mouse.move(...await pointAt(page, 26))
    await preview(page).getByText("Question 26").waitFor()
    assert.equal(await preview(page).locator("img").count(), 3)
    await preview(page).getByText("+2").waitFor()
    assert.deepEqual(await marks(page).evaluateAll(nodes => nodes.map(node => [node.getAttribute("rx"), node.getAttribute("width"), Number(node.getAttribute("height"))])), shapes, "hovering changes no shape")
    await page.screenshot({ path: path.join(shots, "hover-pictures.png") })
    await page.mouse.move(...await pointAt(page, 24))
    await preview(page).getByText("Question 24").waitFor()
    assert.equal(await preview(page).locator("img").count(), 1)
    await page.mouse.click(...await pointAt(page, 24))
    await landed(page, "q24")
    await page.mouse.move(10, 400)
    assert.equal(await preview(page).count(), 0)
    assert.deepEqual(await lit(page), [24])
    await page.screenshot({ path: path.join(shots, "at-24.png") })
    const box = await arrow(page).boundingBox()
    assert.ok(box.x >= text.x + text.width, "the arrow is beside the text too")

    // Not loaded: earlier pages are read until it is there.
    await page.mouse.click(...await pointAt(page, 3))
    await landed(page, "q3")
    assert.equal(await marks(page).count(), 30)

    // The wheel over the marks scrolls the conversation.
    const before = await top(page, "q3")
    await page.mouse.wheel(0, 300)
    await page.waitForFunction(([uid, before]) => document.querySelector(`[data-message-uid="${uid}"]`).getBoundingClientRect().top < before - 100, ["q3", before])
    await still(page)

    // Keys: the start of what is being read, then one further back each press; down, and at last the end.
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q3")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q2")
    await page.keyboard.press("Alt+Shift+ArrowDown")
    await landed(page, "q3")
    await page.getByLabel("Another field").focus()
    await page.keyboard.press("Alt+Shift+ArrowDown")
    await page.waitForTimeout(150)
    assert.ok(Math.abs(await top(page, "q3") - 16) <= 2, "another text field keeps its keys")
    await page.locator('[data-slot="composer"] textarea').focus()
    await page.keyboard.press("Alt+Shift+ArrowDown")
    await landed(page, "q4")
    await arrow(page).click()
    await arrow(page).waitFor({ state: "detached" })
    await still(page)
    assert.deepEqual(await lit(page), [30])
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q29") // question 30 is already in view
    for (let press = 0; press < 3; press++) await page.keyboard.press("Alt+Shift+ArrowDown")
    await arrow(page).waitFor({ state: "detached" })

    // A new question while the outline is older, then a streamed answer: the end stays in view until the reader leaves.
    await page.evaluate(() => window.__ask())
    await page.waitForFunction(() => document.querySelectorAll('[data-slot="conversation-timeline"] rect').length === 31)
    for (let words = 40; words <= 400; words += 40) { await page.evaluate(words => window.__stream(words), words); await page.waitForTimeout(30) }
    assert.equal(await arrow(page).count(), 0, "it follows the answer")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q31")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q30")
    await page.evaluate(() => window.__stream(900))
    await page.waitForTimeout(100)
    await landed(page, "q30")
    assert.equal(await arrow(page).locator(".text-status-live").count(), 1, "the arrow says an answer is being written")
    await page.evaluate(() => window.__settle())
    await page.waitForFunction(() => !document.querySelector('[data-slot="scroll-to-bottom"] .text-status-live'))

    // The keyboard opens the list.
    await strip(page).focus()
    await page.keyboard.press("Enter")
    const list = messageList(page)
    await list.getByRole("button", { name: /Question 12/ }).click()
    await landed(page, "q12")
    await list.waitFor({ state: "detached" })
    assert.equal(await page.evaluate(() => window.__missing), undefined)
    await page.context().close()

    // A host that opens the conversation at the message: one read, and the messages between stay unread.
    page = await open("?reading")
    const reading = page => page.evaluate(() => window.__reading)
    const later = page => page.locator('[data-slot="later-messages"]')
    await page.evaluate(() => { window.__ask(); window.__stream(40) })
    await page.mouse.click(...await pointAt(page, 5))
    await landed(page, "q5")
    assert.ok(await reading(page))
    assert.equal(await page.locator('[data-message-uid="a31"]').count(), 0, "the live end is not drawn under old messages")
    assert.equal(await page.locator('[data-slot="activity-status-row"]').count(), 0, "nor is the live status line")
    assert.equal(await marks(page).count(), 31, "the marks still know the newest message")
    assert.deepEqual(await lit(page), [5])
    // The pages above and below arrive without moving the reader, and an answer streaming at the end doesn't either.
    await page.waitForFunction(() => document.querySelector('[data-message-uid="q3"]') && document.querySelector('[data-message-uid="q7"]'))
    await page.evaluate(() => window.__stream(400))
    await still(page)
    await landed(page, "q5")
    assert.equal(await arrow(page).locator(".text-status-live").count(), 1)
    await page.screenshot({ path: path.join(shots, "reading.png") })

    // Down past what is loaded goes to the next message, not to the end; up works the same way.
    await page.mouse.click(...await pointAt(page, 12))
    await landed(page, "q12")
    for (let n = 13; n <= 16; n++) { await page.keyboard.press("Alt+Shift+ArrowDown"); await landed(page, `q${n}`) }
    for (let n = 15; n >= 13; n--) { await page.keyboard.press("Alt+Shift+ArrowUp"); await landed(page, `q${n}`) }
    assert.ok(await reading(page))

    // Reading on downwards meets the live messages: one list, no jump, everything there once.
    await page.mouse.move(600, 400)
    let place
    while (await reading(page)) {
      await page.mouse.wheel(0, 500)
      await page.waitForTimeout(40)
      place = await page.evaluate(() => [...document.querySelectorAll("[data-message-uid]")].map(row => [row.dataset.messageUid, Math.round(row.getBoundingClientRect().top)])
        .find(([, top]) => top > 0))
    }
    await still(page)
    const uids = await page.evaluate(() => [...document.querySelectorAll('[data-message-uid^="q"]')].map(row => Number(row.dataset.messageUid.slice(1))))
    assert.deepEqual(uids, Array.from({ length: 31 - uids[0] + 1 }, (_, i) => uids[0] + i), "no gap and no repeat where the two met")
    assert.equal(await later(page).count(), 0)
    assert.ok(place && await page.locator(`[data-message-uid="${place[0]}"]`).count(), "what was in view is still there")
    assert.equal(await arrow(page).count(), 1, "meeting the live messages doesn't pull the reader to the end")

    // The arrow leaves for the live end, and so does sending.
    await page.evaluate(() => window.__settle())
    await page.mouse.click(...await pointAt(page, 2))
    await landed(page, "q2")
    await arrow(page).click()
    await arrow(page).waitFor({ state: "detached" })
    assert.deepEqual(await lit(page), [31])
    await page.context().close()

    page = await open("?reading")
    await page.mouse.click(...await pointAt(page, 4))
    await landed(page, "q4")
    assert.ok(await reading(page))
    await page.locator('[data-slot="composer"] textarea').fill("And the gate?")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !window.__reading)
    await arrow(page).waitFor({ state: "detached" })
    // A message already in the live tail is shown there, without a second stretch.
    await page.mouse.click(...await pointAt(page, 24))
    await landed(page, "q24")
    assert.equal(await reading(page), null)
    assert.equal(await page.evaluate(() => window.__missing), undefined)
    await page.context().close()

    page = await open("?off")
    assert.equal(await strip(page).count(), 0, "off: no marks")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await landed(page, "q28")
    await arrow(page).click()
    await page.context().close()

    page = await open("?nokeys")
    await page.keyboard.press("Alt+Shift+ArrowUp")
    await page.waitForTimeout(150)
    assert.equal(await arrow(page).count(), 0, "a pane without the keyboard ignores the keys")
    await page.context().close()

    page = await open("?noserver")
    assert.equal(await marks(page).count(), 10, "without an outline, the loaded messages")
    await page.context().close()

    page = await open("?plain")
    assert.equal(await strip(page).count(), 0)
    await page.locator('[data-message-uid="a30"]').hover()
    await page.mouse.wheel(0, -900)
    await arrow(page).click()
    await arrow(page).waitFor({ state: "detached" })
    await page.context().close()

    page = await open("", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
    const phoneText = await page.locator('[data-message-uid="a30"]').boundingBox()
    const phoneMark = await marks(page).first().boundingBox()
    assert.ok(phoneMark.x >= phoneText.x + phoneText.width, "on a phone the marks are beside the text")
    await strip(page).tap()
    await page.waitForFunction(() => document.activeElement?.textContent.includes("Question 30"))
    const current = await messageList(page).locator('[aria-current="true"]').boundingBox()
    const listBox = await messageList(page).boundingBox()
    assert.ok(current.y >= listBox.y && current.y + current.height <= listBox.y + listBox.height, "the list opens on the current message")
    await still(page)
    await page.screenshot({ path: path.join(shots, "phone-list.png") })
    await messageList(page).getByRole("button", { name: /Question 25/ }).tap()
    await landed(page, "q25")
    await page.screenshot({ path: path.join(shots, "phone.png") })
    await page.context().close()

    assert.deepEqual(errors, [])
    console.log(`conversation timeline: all checks passed, captures in ${shots}`)
  } finally {
    await browser?.close()
    await server.close()
  }
}
const messageList = page => page.getByRole("dialog", { name: "Your messages" })

main().then(() => process.exit(0), error => { console.error(error); process.exit(1) })
