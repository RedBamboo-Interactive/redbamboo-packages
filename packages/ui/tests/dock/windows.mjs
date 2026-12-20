// Dock panels moving between windows of one origin, on the dock story in travel mode: pinned discussion
// panes (as Nova's anchored panes) with `transfer`, a receiver in every window, and a window opener.
//
// Inside one window the drag is a real (native) mouse drag. Across windows Playwright cannot carry an OS
// drag from one page to another, so the source's dragstart and the receiver's dragover/drop are dispatched
// with the same DataTransfer entries the browser would carry; everything after that (channel handshake,
// targets, indicator, placement, the source closing only after the receiver confirmed) is the real code.
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite"

const fixtureDir = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.join(process.env.REDLEAF_SCRATCH_DIR || process.env.TEMP, "ui-dock-windows")
await mkdir(outputDir, { recursive: true })

const server = await createServer({
  root: fixtureDir,
  configFile: path.join(fixtureDir, "vite.config.ts"),
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
})

const pins = async (page) => JSON.parse(await page.getByTestId("pins").textContent())
const groupOf = (page, panelId) => page.locator("[data-dock-group]", { has: page.locator(`[data-dock-panel="${panelId}"]`) })
const overlay = (page) => page.locator('[data-slot="dock-drag-overlay"]')
const box = async (locator) => {
  const rect = await locator.boundingBox()
  assert.ok(rect, "element has no box")
  return rect
}
async function until(check, message, timeout = 5_000) {
  const end = Date.now() + timeout
  for (;;) {
    if (await check()) return
    if (Date.now() > end) throw new Error(`Timed out: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The source window: arms the pane's grip as a press does, then starts its native drag. Returns the drag data. */
async function startDrag(page, panelId) {
  return page.evaluate((id) => {
    const group = [...document.querySelectorAll("[data-dock-group]")].find((element) => element.querySelector(`[data-dock-panel="${id}"]`))
    const grip = group.querySelector("[data-dock-grip]")
    const { left, top, width, height } = grip.getBoundingClientRect()
    const at = { clientX: left + width / 2, clientY: top + height / 2, bubbles: true, cancelable: true }
    grip.dispatchEvent(new PointerEvent("pointerdown", { ...at, button: 0, isPrimary: true, pointerType: "mouse", pointerId: 1 }))
    const data = new DataTransfer()
    grip.dispatchEvent(new DragEvent("dragstart", { ...at, dataTransfer: data }))
    window.__dragSource = grip
    return data.types.map((type) => [type, data.getData(type)])
  }, panelId)
}

/** The receiving window: the OS drag arrives with these entries at (x, y). */
async function dragEvent(page, entries, types, x, y) {
  return page.evaluate(({ entries, types, x, y }) => {
    const data = new DataTransfer()
    for (const [type, value] of entries) data.setData(type, value)
    const target = document.elementFromPoint(x, y) ?? document.body
    let allowed = false
    for (const type of types) {
      const event = new DragEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer: data })
      target.dispatchEvent(event)
      if (type === "dragover") allowed = event.defaultPrevented
    }
    return allowed
  }, { entries, types, x, y })
}

/** The source window: starts the native drag of the centre's grip. Returns the drag data. */
async function startCentreDrag(page) {
  return page.evaluate(() => {
    const grip = document.querySelector('[data-dock-transfer-grip="centre"]')
    const { left, top, width, height } = grip.getBoundingClientRect()
    const data = new DataTransfer()
    grip.dispatchEvent(new DragEvent("dragstart", { clientX: left + width / 2, clientY: top + height / 2, bubbles: true, cancelable: true, dataTransfer: data }))
    window.__dragSource = grip
    return data.types.map((type) => [type, data.getData(type)])
  })
}

async function endDrag(page) {
  await page.evaluate(() => {
    const source = window.__dragSource
    const end = new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })
    if (source?.isConnected) source.dispatchEvent(end)
    else { source?.dispatchEvent(end); window.dispatchEvent(new DragEvent("dragend", { dataTransfer: new DataTransfer() })) }
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }))
  })
}

let browser
try {
  await server.listen()
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl, "Vite did not expose a local story URL")
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const errors = []
  const watch = (page) => {
    page.on("pageerror", (error) => errors.push(error.message))
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().includes("404")) errors.push(message.text())
    })
  }
  context.on("page", watch)
  // Every text a window's centre shows, from its first render: a window opened for a moved discussion must
  // never show the source's centre, even for a frame.
  await context.addInitScript(() => {
    window.__centres = []
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="chat-body"]')?.textContent
      if (text && window.__centres.at(-1) !== text) window.__centres.push(text)
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
  const centres = (page) => page.evaluate(() => window.__centres)
  const centreTitle = (page) => page.getByTestId("centre-header").locator('[data-slot="panel-header"]')

  // --- window A: a pinned pane beside History and Settings -------------------
  const a = await context.newPage()
  await a.goto(`${baseUrl}?travel=1&app=a&pin=Art%20review`, { waitUntil: "networkidle" })
  await a.getByTestId("toggle-history").click()
  await a.getByTestId("toggle-settings").click()
  await a.locator('[data-dock-panel="pin:0"]').waitFor()
  const header = groupOf(a, "pin:0").locator("[data-dock-group-header]")
  // One handle: the dock's grip, at the left of the title. Nothing else in the header drags.
  assert.equal(await header.locator("[data-dock-grip]").count(), 1)
  assert.equal(await header.locator('[draggable="true"]').count(), 0, "nothing is draggable until a press arms it")
  const grip = header.locator("[data-dock-grip]")
  assert.ok((await box(grip)).x < (await box(header.getByText("Art review"))).x, "the grip is left of the title")
  const headerBox = await box(header)
  await a.screenshot({ path: path.join(outputDir, "1-single-left-grip.png"), clip: { x: headerBox.x - 8, y: headerBox.y - 4, width: headerBox.width + 16, height: headerBox.height + 120 } })

  // --- in one window: a real native mouse drag docks exactly as before ---------
  const history = groupOf(a, "history")
  const historyBox = await box(history)
  const gripBox = await box(grip)
  await a.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await a.mouse.down()
  await a.mouse.move(gripBox.x + 20, gripBox.y + 10, { steps: 4 })
  await a.mouse.move(historyBox.x + historyBox.width / 2, historyBox.y + historyBox.height * 0.12, { steps: 12 })
  await overlay(a).waitFor()
  const inWindowTarget = await overlay(a).getAttribute("data-dock-drop-target")
  assert.match(inWindowTarget, /^split:.*:before$/)
  assert.equal(await a.getByRole("menu").count(), 0, "dragging from the grip does not leave its menu open")
  await a.screenshot({ path: path.join(outputDir, "0-in-window-native-drag.png") })
  await a.mouse.up()
  await overlay(a).waitFor({ state: "detached" })
  await until(async () => {
    const lane = await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.querySelector("[data-dock-panel]")?.dataset.dockPanel))
    return lane.indexOf("pin:0") >= 0 && lane.indexOf("pin:0") + 1 === lane.indexOf("history")
  }, "the pane split above History")

  // A cancelled native drag (Escape) moves nothing.
  const placed = await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.dataset.dockGroup))
  const gripNow = await box(groupOf(a, "pin:0").locator("[data-dock-grip]"))
  await a.mouse.move(gripNow.x + gripNow.width / 2, gripNow.y + gripNow.height / 2)
  await a.mouse.down()
  await a.mouse.move(gripNow.x + 40, gripNow.y + 200, { steps: 8 })
  await overlay(a).waitFor()
  await a.keyboard.press("Escape")
  await a.mouse.up()
  await overlay(a).waitFor({ state: "detached" })
  assert.deepEqual(await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.dataset.dockGroup)), placed)

  // --- the grip menu: the keyboard opens it as before; a click after native drags still does ---
  await groupOf(a, "pin:0").locator("[data-dock-grip]").focus()
  await a.keyboard.press("Enter")
  await a.getByRole("menuitem", { name: "Open in new window" }).waitFor()
  await a.keyboard.press("Escape")
  await a.getByRole("menu").waitFor({ state: "detached" })

  // --- Open in new window moves the pane: the new window shows it as its centre ----------
  await groupOf(a, "pin:0").locator("[data-dock-grip]").click()
  const entry = a.getByRole("menuitem", { name: "Open in new window" })
  await entry.waitFor()
  await a.screenshot({ path: path.join(outputDir, "2-panel-menu-open-in-new-window.png") })
  const popup = context.waitForEvent("page", { timeout: 10_000 })
  await entry.click()
  const b = await popup
  await b.waitForLoadState("networkidle")
  await b.getByTestId("chat-body").getByText("Transcript for Art review").waitFor()
  await centreTitle(b).getByText("Art review").waitFor()
  assert.deepEqual(await pins(b), [null, null, null], "not docked beside a centre")
  assert.equal(await b.locator('[data-dock-panel^="pin:"]').count(), 0)
  assert.deepEqual(await centres(b), ["No discussion open", "Transcript for Art review"], "never a copy of the source's centre")
  assert.ok(!b.url().includes("dockTransfer"), "the claim left the new window's address")
  await until(async () => (await pins(a))[0] === null, "the source pane closed after the new window had it")
  assert.equal(await groupOf(a, "pin:0").count(), 0, "no group shows it any more")
  assert.equal(await a.getByTestId("chat-body").textContent(), "Transcript for Discussion 1", "the source keeps its own centre")
  await b.screenshot({ path: path.join(outputDir, "2b-new-window-shows-moved-pane-as-centre.png") })

  // --- across windows: drag a pane from an already open window E into A's dock -----------
  const e = await context.newPage()
  await e.goto(`${baseUrl}?travel=1&app=a&pin=Art%20review`, { waitUntil: "networkidle" })
  await e.locator('[data-dock-panel="pin:0"]').waitFor()
  const entries = await startDrag(e, "pin:0")
  assert.deepEqual(entries.map(([type]) => type).sort(), ["application/x-redbamboo-dock-panel-v1", expect(entries)].sort())
  assert.ok(!entries.some(([, value]) => value.includes("Art review")), "drag data carries no title or payload")
  const settingsBox = await box(groupOf(a, "settings"))
  const target = { x: settingsBox.x + settingsBox.width / 2, y: settingsBox.y + settingsBox.height * 0.88 }
  await until(() => dragEvent(a, entries, ["dragenter", "dragover"], target.x, target.y), "window A allows the drop over a target")
  await overlay(a).waitFor()
  const indicator = overlay(a)
  assert.match(await indicator.getAttribute("data-dock-drop-target"), /^split:.*:after$/)
  assert.ok((await indicator.locator("[data-dock-drop-candidate]").count()) > 3, "the full set of targets, not one zone")
  assert.ok(!(await indicator.locator("[data-dock-drop-candidate]").evaluateAll((els) => els.map((el) => el.dataset.dockDropCandidate))).some((name) => name.startsWith("tab:")), "tabs: false travelled with it")
  await a.screenshot({ path: path.join(outputDir, "3-cross-window-drop-indicator.png") })
  // Off target: no-drop.
  assert.equal(await dragEvent(a, entries, ["dragover"], 700, 450), false)
  await dragEvent(a, entries, ["dragover", "drop"], target.x, target.y)
  await a.locator('[data-dock-panel="pin:0"]').waitFor()
  await until(async () => (await pins(e))[0] === null, "E removed its pane after A docked it")
  await endDrag(e)
  assert.deepEqual(await pins(a), ["Art review", null, null], "a drop into an open window docks, it does not take the centre")
  assert.equal(await a.getByTestId("chat-body").textContent(), "Transcript for Discussion 1")
  await e.close()
  const order = await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.querySelector("[data-dock-panel]")?.dataset.dockPanel))
  assert.equal(order.indexOf("pin:0"), order.indexOf("settings") + 1, "docked where it was dropped: below Settings")

  // --- a drag that ends without a drop (Escape, a release elsewhere) moves nothing ---
  const again = await startDrag(a, "pin:0")
  await b.getByTestId("toggle-history").click()
  const bHistory = await box(groupOf(b, "history"))
  await until(() => dragEvent(b, again, ["dragenter", "dragover"], bHistory.x + bHistory.width / 2, bHistory.y + 40), "B shows targets")
  await overlay(b).waitFor()
  await endDrag(a)
  await overlay(b).waitFor({ state: "detached" })
  assert.deepEqual(await pins(a), ["Art review", null, null])
  assert.deepEqual(await pins(b), [null, null, null])

  // --- the header (not only the grip) drags natively too, and nothing stays draggable after ---
  const title = groupOf(a, "pin:0").locator("[data-dock-group-header]").getByText("Art review")
  const titleBox = await box(title)
  const historyNow = await box(groupOf(a, "history"))
  await a.mouse.move(titleBox.x + 10, titleBox.y + titleBox.height / 2)
  await a.mouse.down()
  await a.mouse.move(titleBox.x + 30, titleBox.y + 20, { steps: 4 })
  await a.mouse.move(historyNow.x + historyNow.width / 2, historyNow.y + historyNow.height * 0.12, { steps: 12 })
  await overlay(a).waitFor()
  assert.match(await overlay(a).getAttribute("data-dock-drop-target"), /^split:.*:before$/)
  await a.mouse.up()
  await overlay(a).waitFor({ state: "detached" })
  await until(async () => {
    const order = await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.querySelector("[data-dock-panel]")?.dataset.dockPanel))
    return order.indexOf("pin:0") + 1 === order.indexOf("history")
  }, "the header drag split the pane above History")
  assert.equal(await a.locator('[data-dock-group-header][draggable="true"], [data-dock-group-header] [data-dock-grip][draggable="true"]').count(), 0, "disarmed after the drag")

  // --- the centre (not a dock panel) has the same grip, left of its title, and moves the same way ---
  const centreHeader = a.getByTestId("centre-header").locator('[data-slot="panel-header"]')
  const centreGrip = centreHeader.locator("[data-dock-grip]")
  assert.equal(await centreGrip.count(), 1, "one grip in the centre header")
  assert.ok((await box(centreGrip)).x < (await box(centreHeader.getByText("Discussion 1"))).x, "left of the title")
  const panelGripClass = await groupOf(a, "pin:0").locator("[data-dock-grip]").getAttribute("class")
  assert.ok((await centreGrip.getAttribute("class")).startsWith(panelGripClass), "the dock grip's own look")
  const centreBox = await box(centreHeader)
  await a.screenshot({ path: path.join(outputDir, "4-centre-header-left-grip.png"), clip: { x: centreBox.x, y: centreBox.y - 4, width: Math.min(centreBox.width, 520), height: centreBox.height + 60 } })

  // Its menu: the same Open in new window entry. The new window shows it as its centre; this centre ends empty.
  await centreGrip.click()
  const centreEntry = a.getByRole("menuitem", { name: "Open in new window" })
  await centreEntry.waitFor()
  assert.equal(await a.getByRole("menuitem").count(), 1)
  await a.screenshot({ path: path.join(outputDir, "5-centre-menu-open-in-new-window.png"), clip: { x: centreBox.x, y: centreBox.y - 4, width: Math.min(centreBox.width, 520), height: centreBox.height + 120 } })
  const centrePopup = context.waitForEvent("page", { timeout: 10_000 })
  await centreEntry.click()
  const d = await centrePopup
  await d.waitForLoadState("networkidle")
  await d.getByTestId("chat-body").getByText("Transcript for Discussion 1").waitFor()
  await centreTitle(d).getByText("Discussion 1").waitFor()
  assert.deepEqual(await pins(d), [null, null, null], "the moved centre is the new window's centre, not a pane")
  assert.deepEqual(await centres(d), ["No discussion open", "Transcript for Discussion 1"])
  await a.getByTestId("chat-body").getByText("No discussion open").waitFor()
  await d.screenshot({ path: path.join(outputDir, "5b-new-window-shows-moved-centre.png") })

  // Dragged across: the other window shows its normal targets, docks it where dropped; this centre empties after.
  await a.getByTestId("row-1").click()
  await a.getByTestId("chat-body").getByText("Transcript for Discussion 2").waitFor()
  const centreDrag = await startCentreDrag(a)
  await overlay(a).waitFor()
  assert.equal(await overlay(a).getAttribute("data-dock-drop-target"), "none", "its own window's targets, none under the grip")
  // The drag leaves this window for B: no indicator here meanwhile.
  await a.evaluate((entries) => {
    const data = new DataTransfer()
    for (const [type, value] of entries) data.setData(type, value)
    window.dispatchEvent(new DragEvent("dragleave", { relatedTarget: null, dataTransfer: data }))
  }, centreDrag)
  await overlay(a).waitFor({ state: "detached" })
  const bHistoryNow = await box(groupOf(b, "history"))
  const centreTarget = { x: bHistoryNow.x + bHistoryNow.width / 2, y: bHistoryNow.y + bHistoryNow.height * 0.88 }
  await until(() => dragEvent(b, centreDrag, ["dragenter", "dragover"], centreTarget.x, centreTarget.y), "B allows the centre's drop")
  await overlay(b).waitFor()
  assert.match(await overlay(b).getAttribute("data-dock-drop-target"), /^split:.*:after$/)
  assert.equal(await overlay(b).getByText("Discussion 2").count(), 1)
  await b.screenshot({ path: path.join(outputDir, "6-centre-cross-window-drop-indicator.png") })
  assert.equal(await a.getByTestId("chat-body").getByText("Transcript for Discussion 2").count(), 1, "nothing moved while hovering")
  await dragEvent(b, centreDrag, ["dragover", "drop"], centreTarget.x, centreTarget.y)
  await until(async () => (await pins(b)).includes("Discussion 2"), "B docked the centre's discussion")
  await a.getByTestId("chat-body").getByText("No discussion open").waitFor()
  await endDrag(a)
  const bOrder = await b.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.querySelector("[data-dock-panel]")?.dataset.dockPanel))
  assert.equal(bOrder.indexOf("history") + 1, bOrder.findIndex((id) => id?.startsWith("pin:")), "below History, where it was dropped")
  await a.screenshot({ path: path.join(outputDir, "7-centre-empty-after-move.png") })

  // --- the centre grip inside its own window: this dock's targets, pinned where dropped (a real mouse drag) ---
  await a.getByTestId("row-2").click()
  await a.getByTestId("chat-body").getByText("Transcript for Discussion 3").waitFor()
  const ownGrip = await box(centreTitle(a).locator("[data-dock-grip]"))
  const settingsHere = await box(groupOf(a, "settings"))
  await a.mouse.move(ownGrip.x + ownGrip.width / 2, ownGrip.y + ownGrip.height / 2)
  await a.mouse.down()
  await a.mouse.move(ownGrip.x + 20, ownGrip.y + 10, { steps: 4 })
  await a.mouse.move(settingsHere.x + settingsHere.width / 2, settingsHere.y + settingsHere.height * 0.88, { steps: 12 })
  await overlay(a).waitFor()
  assert.match(await overlay(a).getAttribute("data-dock-drop-target"), /^split:.*:after$/)
  assert.ok((await overlay(a).locator("[data-dock-drop-candidate]").count()) > 3, "the full set of targets")
  assert.ok(!(await overlay(a).locator("[data-dock-drop-candidate]").evaluateAll((els) => els.map((el) => el.dataset.dockDropCandidate))).some((name) => name.startsWith("tab:")), "no tab targets, as the title's drag")
  assert.equal(await overlay(a).getByText("Discussion 3").count(), 1)
  assert.equal(await a.getByRole("menu").count(), 0, "dragging from the grip does not open its menu")
  await a.screenshot({ path: path.join(outputDir, "8-centre-grip-drag-in-own-window.png") })
  await a.mouse.up()
  await overlay(a).waitFor({ state: "detached" })
  await until(async () => (await pins(a)).includes("Discussion 3"), "pinned in this window")
  const pinnedSlot = (await pins(a)).indexOf("Discussion 3")
  const aOrder = await a.locator('[data-dock-group]').evaluateAll((groups) => groups.map((group) => group.querySelector("[data-dock-panel]")?.dataset.dockPanel))
  assert.equal(aOrder.indexOf(`pin:${pinnedSlot}`), aOrder.indexOf("settings") + 1, "below Settings, where it was dropped")
  await a.getByTestId("chat-body").getByText("No discussion open").waitFor()
  assert.ok(!(await pins(b)).includes("Discussion 3") && !(await pins(d)).includes("Discussion 3"), "no other window took it")
  await a.screenshot({ path: path.join(outputDir, "9-centre-pinned-in-own-window.png") })

  // That drop emptied the centre, so its grip unmounted mid-drag: the drag still ended here, and A takes panes again.
  const bPane = `pin:${(await pins(b)).indexOf("Discussion 2")}`
  const fromB = await startDrag(b, bPane)
  const historyThen = await box(groupOf(a, "history"))
  await until(() => dragEvent(a, fromB, ["dragenter", "dragover"], historyThen.x + historyThen.width / 2, historyThen.y + historyThen.height * 0.12), "A shows its targets for B's pane after the unmounted grip's drag")
  await overlay(a).waitFor()
  await endDrag(b)
  await overlay(a).waitFor({ state: "detached" })

  assert.deepEqual(errors, [])
  console.log(`dock windows story passed; screenshots in ${outputDir}`)
} finally {
  await browser?.close()
  await server.close()
}

function expect(entries) {
  return entries.find(([type]) => type.startsWith("application/x-redbamboo-dock-panel-offer-"))?.[0] ?? "missing offer type"
}
