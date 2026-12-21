// "Pop out as overlay" in a real browser, on the overlay story.
//
// Chromium exposes Document Picture-in-Picture on a secure origin (127.0.0.1),
// headless included, and Playwright sees its window as a page: the story wraps the
// browser's own `requestWindow` only to record each request. `?pip=none` removes
// the API. The cross-window check also runs on `?pip=fake`, a same-origin popup
// that, unlike the browser, never closes another tab's window, so only the dock's
// own hand-back can.
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { createServer } from "vite"

const fixtureDir = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.join(process.env.REDLEAF_SCRATCH_DIR || process.env.TEMP, "ui-dock-overlay")
await mkdir(outputDir, { recursive: true })

const server = await createServer({
  root: fixtureDir,
  configFile: path.join(fixtureDir, "vite.config.ts"),
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
})

const POP_OUT = "Pop out as overlay"
const state = async (page) => JSON.parse(await page.getByTestId("dock-state").textContent())
const panelState = async (page, id) => (await state(page)).panels.find(([panelId]) => panelId === id)
const mounts = (page) => page.evaluate(() => ({ ...window.__mounts }))
const events = (page) => page.evaluate(() => window.__overlayEvents.map((entry) => [...entry]))
const requests = (page) => page.evaluate(() => window.__pipRequests.length)

/** Where a panel's host sits in this document: its group, zone and index among the group's tabs, or null. */
const placement = (page, id) => page.evaluate((id) => {
  const host = document.querySelector(`[data-dock-panel="${id}"]`)
  const group = host?.closest("[data-dock-group]")
  if (!group) return null
  const tabs = [...group.querySelectorAll("[data-dock-tab]")].map((tab) => tab.dataset.dockTab)
  return { group: group.dataset.dockGroup, zone: group.dataset.dockGroupZone, tab: tabs.indexOf(id), visible: host.style.visibility !== "hidden" }
}, id)

/** Live MutationObservers of this document watching its `<head>` or `<html>` (what the overlay keeps in sync). */
const documentObservers = (page) => page.evaluate(() => [...window.__observers.values()]
  .filter((targets) => targets.some((target) => target === document.head || target === document.documentElement)).length)

async function until(check, message, timeout = 5_000) {
  const end = Date.now() + timeout
  for (;;) {
    if (await check()) return
    if (Date.now() > end) throw new Error(`Timed out: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

async function openGripMenu(page, id) {
  await page.locator(`[data-dock-menu="${id}"]`).click()
  await page.getByRole("menu").waitFor()
}

async function menuItems(page) {
  return (await page.getByRole("menuitem").allTextContents()).map((text) => text.trim())
}

async function closeMenu(page) {
  await page.keyboard.press("Escape")
  await page.getByRole("menu").waitFor({ state: "detached" })
}

/** Pops a panel out from its grip menu with a real click; resolves with the overlay window's page. */
async function popOut(page, id) {
  await openGripMenu(page, id)
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("menuitem", { name: POP_OUT }).click(),
  ])
  await popup.locator('[data-slot="dock-overlay"]').waitFor()
  return popup
}

let browser
const errors = []
const watch = (page) => {
  page.on("pageerror", (error) => errors.push(`${page.url()}: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("404")) errors.push(`${page.url()}: ${message.text()}`)
  })
}

try {
  await server.listen()
  const baseUrl = server.resolvedUrls?.local[0]
  assert.ok(baseUrl, "Vite did not expose a local story URL")
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--window-size=1440,900"],
  })
  const desktop = { viewport: { width: 1440, height: 900 } }

  // --- absent where unsupported ------------------------------------------------
  {
    const context = await browser.newContext(desktop)
    context.on("page", watch)
    const page = await context.newPage()
    await page.goto(`${baseUrl}?pip=none`, { waitUntil: "networkidle" })
    await openGripMenu(page, "voice")
    const items = await menuItems(page)
    assert.ok(items.includes("Open in new window"), "the menu is the panel's")
    assert.ok(!items.includes(POP_OUT), "no Document Picture-in-Picture: no item")
    await closeMenu(page)
    assert.equal((await panelState(page, "voice"))[3], false)
    await page.locator('[data-dock-transfer-grip="centre-chat"]').click()
    await page.getByRole("menu").waitFor()
    assert.deepEqual(await menuItems(page), ["Open in new window"], "nor on the centre's transfer grip")
    await closeMenu(page)

    // In a frame: the overlay needs a top-level window, even where the API exists.
    await page.setContent(`<iframe src="${baseUrl}" style="width:1440px;height:880px;border:0"></iframe>`)
    const frame = page.frameLocator("iframe")
    await frame.getByTestId("dock-state").waitFor()
    await frame.locator('[data-dock-menu="voice"]').click()
    await frame.getByRole("menu").waitFor()
    assert.ok(!(await frame.getByRole("menuitem").allTextContents()).map((text) => text.trim()).includes(POP_OUT), "framed: no item")
    await context.close()

    // A phone or tablet (coarse pointer, mobile user agent): no item.
    const mobile = await browser.newContext({
      ...desktop, isMobile: true, hasTouch: true,
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
    })
    mobile.on("page", watch)
    const phone = await mobile.newPage()
    await phone.goto(baseUrl, { waitUntil: "networkidle" })
    assert.equal((await panelState(phone, "voice"))[3], false, "mobile: not offered")
    await openGripMenu(phone, "voice")
    assert.ok(!(await menuItems(phone)).includes(POP_OUT), "mobile: no item")
    await mobile.close()
  }

  // No viewport emulation: Playwright would emulate it on the overlay window too, hiding its real size.
  const context = await browser.newContext({ viewport: null })
  context.on("page", watch)
  const page = await context.newPage()
  await page.goto(baseUrl, { waitUntil: "networkidle" })
  assert.equal(await page.evaluate(() => typeof window.documentPictureInPicture?.requestWindow), "function", "the browser's own Document Picture-in-Picture")
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: "networkidle" })

  // --- the menu item, and the request inside the click ------------------------------
  await openGripMenu(page, "notes")
  assert.ok(!(await menuItems(page)).includes(POP_OUT), "a panel that opted out has no item")
  await closeMenu(page)

  await openGripMenu(page, "voice")
  const items = await menuItems(page)
  assert.equal(items.indexOf(POP_OUT), items.indexOf("Open in new window") + 1, "beside Open in new window")
  // A synchronous click from script (the real click that opened the menu is the activation the browser
  // asks for): no microtask can run between the click and the read below, so a request counted here
  // was made inside the click's own dispatch, before anything was awaited.
  const [syncPopup, sync] = await Promise.all([
    context.waitForEvent("page"),
    page.evaluate(() => {
      const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) => element.textContent?.includes("Pop out as overlay"))
      const before = window.__pipRequests.length
      item.click()
      return { requested: window.__pipRequests.length - before, event: window.__pipRequests.at(-1)?.event ?? null }
    }),
  ])
  assert.deepEqual(sync, { requested: 1, event: "click" }, "requestWindow ran synchronously inside the click handler")
  await syncPopup.locator('[data-slot="dock-overlay"]').waitFor()
  await Promise.all([syncPopup.waitForEvent("close"), syncPopup.locator('[data-dock-action="dock-back"]').click()])
  await until(async () => (await state(page)).overlay === null, "docked back after the synchronous check")
  await page.evaluate(() => { window.__overlayEvents.length = 0 })

  // --- a stateful panel keeps everything across pop out, dock back and close ------------------
  for (let index = 0; index < 3; index++) await page.getByTestId("counter").click()
  await page.getByTestId("voice-draft").fill("still typing")
  await page.getByTestId("voice-scroll").evaluate((element) => { element.scrollTop = 600 })
  const baseline = await mounts(page)
  assert.deepEqual(baseline, { story: 1, voice: 1, console: 1, history: 1, notes: 1, centre: 1 })
  const observersBefore = await documentObservers(page)
  const home = await placement(page, "voice")
  assert.equal(home.zone, "right")

  const requestsBefore = await requests(page)
  const popup = await popOut(page, "voice")
  const request = await page.evaluate(() => window.__pipRequests.at(-1))
  assert.equal(request.event, "click", "a real click: requested in its dispatch")
  assert.equal(request.activation, true, "with the user's activation")
  assert.ok(request.width >= 280 && request.height >= 240, "sized from the panel")
  assert.equal(await requests(page), requestsBefore + 1)

  assert.equal(await popup.getByTestId("counter").textContent(), "3", "state kept")
  assert.equal(await popup.getByTestId("voice-draft").inputValue(), "still typing")
  // Kept, up to what the overlay's (taller) viewport still allows.
  const scroll = await popup.getByTestId("voice-scroll").evaluate((element) => ({ top: element.scrollTop, max: element.scrollHeight - element.clientHeight }))
  assert.ok(scroll.max > 0 && scroll.top === Math.min(600, scroll.max), `scroll kept: ${JSON.stringify(scroll)}`)
  assert.equal(await popup.getByTestId("voice-panel").getAttribute("data-in-overlay"), "true", "useIsInDockOverlay")
  assert.equal(await popup.getByTestId("voice-mode").textContent(), "compact")
  assert.deepEqual(await mounts(page), baseline, "nothing remounted")
  assert.equal(await page.getByTestId("voice-panel").count(), 0, "the content left the main window")
  assert.equal(await placement(page, "voice"), null, "its slot behaves as moved")
  assert.deepEqual((await state(page)).overlay, "voice")
  assert.equal((await panelState(page, "voice"))[1], "right", "its placement is kept")

  // The overlay header: the panel's own header taken over, and Dock back.
  const header = popup.locator("[data-dock-overlay-header]")
  assert.match(await header.textContent(), /Leaf Voice/)
  assert.equal(await header.getByTestId("voice-header-action").count(), 1)
  assert.equal(await popup.locator('[data-slot="panel-header"]:visible').count(), 0, "one header row")

  // Theme and plugin scope.
  const look = await popup.evaluate(() => {
    const root = document.querySelector('[data-slot="dock-overlay-root"]')
    const portal = document.querySelector('[data-slot="dock-overlay-portal"]')
    return {
      html: { dark: document.documentElement.classList.contains("dark"), theme: document.documentElement.dataset.theme },
      root: { css: root.dataset.pluginCss, contrast: root.dataset.contrast, dark: root.classList.contains("dark") },
      portal: { css: portal.dataset.pluginCss, contrast: portal.dataset.contrast },
      sheets: document.styleSheets.length,
      scoped: getComputedStyle(document.querySelector('[data-testid="counter"]')).outlineColor,
      background: getComputedStyle(document.querySelector('[data-slot="dock-overlay"]')).backgroundColor,
    }
  })
  assert.deepEqual(look.html, { dark: true, theme: "flat" })
  assert.deepEqual(look.root, { css: "story-plugin", contrast: "high", dark: true })
  assert.deepEqual(look.portal, { css: "story-plugin", contrast: "high" })
  assert.ok(look.sheets > 0, "the opener's stylesheets are copied")
  assert.equal(look.scoped, "rgb(0, 160, 140)", "the plugin's scoped CSS applies in the overlay")
  assert.notEqual(look.background, "rgba(0, 0, 0, 0)", "the panel surface is painted")
  await page.evaluate(() => { document.documentElement.dataset.theme = "cozy" })
  await until(() => popup.evaluate(() => document.documentElement.dataset.theme === "cozy"), "theme mirrored live")
  await page.evaluate(() => { document.documentElement.dataset.theme = "flat" })
  assert.ok(await documentObservers(page) > observersBefore, "the overlay watches the opener's head and html")
  await popup.screenshot({ path: path.join(outputDir, "01-overlay.png") })

  // It works there: clicks, a menu, a toast, all in the overlay's document.
  await popup.getByTestId("counter").click()
  assert.equal(await popup.getByTestId("counter").textContent(), "4")
  await popup.getByTestId("voice-menu").click()
  await popup.getByRole("menu").waitFor()
  assert.equal(await popup.locator('[data-slot="dock-overlay-portal"] [role="menu"]').count(), 1, "the menu portals into the overlay")
  assert.equal(await page.getByRole("menu").count(), 0, "not into the main window")
  await popup.getByRole("menuitem", { name: "Mute" }).click()
  assert.equal(await popup.getByTestId("voice-choice").textContent(), "muted")
  await popup.getByTestId("voice-toast").click()
  await popup.locator('[data-slot="toaster"]', { hasText: "Voice toast" }).waitFor()
  assert.equal(await page.locator('[data-slot="toaster"]').count(), 0, "the toast shows in the overlay")
  await popup.screenshot({ path: path.join(outputDir, "02-overlay-toast.png") })

  // Dock back.
  await Promise.all([popup.waitForEvent("close"), popup.locator('[data-dock-action="dock-back"]').click()])
  await page.getByTestId("voice-panel").waitFor()
  assert.deepEqual(await placement(page, "voice"), home, "back in its group, at its place")
  assert.equal(await page.getByTestId("counter").textContent(), "4")
  assert.equal(await page.getByTestId("voice-choice").textContent(), "muted")
  assert.equal(await page.getByTestId("voice-draft").inputValue(), "still typing")
  assert.equal(await page.getByTestId("voice-panel").getAttribute("data-in-overlay"), "false")
  assert.deepEqual(await mounts(page), baseline, "nothing remounted on the way back")
  assert.equal(await documentObservers(page), observersBefore, "the overlay's observers are disconnected")
  assert.deepEqual(await events(page), [["opened", "voice", true], ["closed", "docked", "voice"]])
  await page.getByTestId("voice-menu").click()
  await page.getByRole("menu").waitFor()
  assert.equal(await page.locator('[data-plugin-css="story-plugin"] [role="menu"]').count(), 1, "its menus open in the main window again, in its scope")
  await closeMenu(page)
  await page.screenshot({ path: path.join(outputDir, "03-docked-back.png") })

  // --- a second pop-out replaces the first, in the same window --------------------------
  const countBefore = await requests(page)
  const first = await popOut(page, "voice")
  const voiceSize = await first.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  let extraWindows = 0
  const countWindows = () => { extraWindows++ }
  context.on("page", countWindows)
  await openGripMenu(page, "console")
  await page.getByRole("menuitem", { name: POP_OUT }).click()
  await first.getByTestId("console-panel").waitFor()
  assert.equal(await first.getByTestId("voice-panel").count(), 0, "the first panel left the overlay")
  assert.equal(first.isClosed(), false, "the same window, never closed and reopened")
  assert.equal(extraWindows, 0, "no second window")
  assert.equal(await requests(page), countBefore + 1, "one window requested for both")
  await page.getByTestId("voice-panel").waitFor()
  assert.deepEqual(await placement(page, "voice"), home, "the first returned to its exact place")
  assert.equal((await state(page)).overlay, "console")
  assert.deepEqual(await mounts(page), baseline)
  assert.deepEqual((await events(page)).slice(2), [["opened", "voice", true]], "one dock: the window stays its own")
  context.off("page", countWindows)
  // Console asks for 460 x 520 (its `overlaySize`): inside the menu item's click the browser takes a resize.
  assert.deepEqual((await page.evaluate(() => window.__pipResizes.at(-1)))?.result, "ok", "resizeTo allowed inside the click")
  await until(() => first.evaluate(() => innerWidth === 460 && innerHeight === 520), "the open window took Console's size")

  // --- closing the overlay window is Dock back; its pagehide cleans up -----------------------
  const layoutKey = "story:overlay:overlay:v2"
  const saved = await page.evaluate((key) => localStorage.getItem(key), layoutKey)
  assert.ok(saved && !/overlay/i.test(saved), "the saved layout has no overlay state")
  await Promise.all([first.waitForEvent("close"), page.evaluate(() => window.__pip.close())])
  await page.getByTestId("console-panel").waitFor()
  assert.equal((await state(page)).overlay, null, "the snapshot is clear")
  assert.equal((await placement(page, "console")).zone, "right")
  assert.equal(await documentObservers(page), observersBefore, "observers disconnected")
  assert.deepEqual((await events(page)).at(-1), ["closed", "closed", "console"])
  assert.deepEqual(await mounts(page), baseline)
  const savedSize = (id) => page.evaluate((id) => JSON.parse(localStorage.getItem(`story:overlay:overlay:overlay-size:${id}`) ?? "null"), id)
  const size = await savedSize("voice")
  assert.deepEqual(size, voiceSize, "Voice kept the size it was left at")
  assert.deepEqual(await savedSize("console"), { width: 460, height: 520 }, "Console keeps its own")
  assert.equal(await page.evaluate(() => localStorage.getItem("story:overlay:overlay:overlay-size")), null, "no layout-wide size any more")

  // --- an overlay never survives a reload ---------------------------------------------------
  const kept = await popOut(page, "voice")
  await Promise.all([kept.waitForEvent("close"), page.reload({ waitUntil: "networkidle" })])
  assert.equal((await state(page)).overlay, null)
  assert.equal((await placement(page, "voice"))?.zone, "right", "home after a reload")
  assert.equal(await page.evaluate(() => window.__pipRequests.length), 0)
  const sized = await popOut(page, "voice")
  const hint = await page.evaluate(() => window.__pipRequests.at(-1))
  assert.deepEqual({ width: hint.width, height: hint.height }, size, "the panel's saved size is its next request's hint")
  await Promise.all([sized.waitForEvent("close"), sized.locator('[data-dock-action="dock-back"]').click()])
  const consoleWindow = await popOut(page, "console")
  const consoleHint = await page.evaluate(() => window.__pipRequests.at(-1))
  assert.deepEqual({ width: consoleHint.width, height: consoleHint.height }, { width: 460, height: 520 }, "and Console's its own")
  await Promise.all([consoleWindow.waitForEvent("close"), consoleWindow.locator('[data-dock-action="dock-back"]').click()])

  // --- the Leaf context menu: right-click on the header and the tab ---------------------------
  {
    const leaf = await context.newPage()
    await leaf.goto(`${baseUrl}?leafmenu=1`, { waitUntil: "networkidle" })
    await leaf.locator('[data-dock-group]:has([data-dock-panel="voice"]) [data-slot="dock-group-header"]').click({ button: "right", position: { x: 120, y: 20 } })
    await leaf.getByRole("menu").waitFor()
    // The right button's press is the user activation the browser asks for, as a left click's is.
    const leafItems = await menuItems(leaf)
    assert.equal(leafItems.indexOf(POP_OUT), leafItems.indexOf("Open in new window") + 1, "the right-click menu has it too")
    const [leafPopup, leafSync] = await Promise.all([
      context.waitForEvent("page"),
      leaf.evaluate(() => {
        const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) => element.textContent?.includes("Pop out as overlay"))
        const before = window.__pipRequests.length
        item.click()
        return window.__pipRequests.length - before
      }),
    ])
    assert.equal(leafSync, 1, "requested inside the context menu item's click")
    await leafPopup.getByTestId("voice-panel").waitFor()
    // The overlay window has its own Leaf context menu, for the panel's own targets.
    await leafPopup.getByTestId("counter").click()
    await leafPopup.getByTestId("counter").click({ button: "right" })
    await leafPopup.getByRole("menuitem", { name: "Reset counter" }).click()
    assert.equal(await leafPopup.getByTestId("counter").textContent(), "0")
    assert.equal(await leaf.getByRole("menu").count(), 0, "nothing opened in the main window")
    await Promise.all([leafPopup.waitForEvent("close"), leafPopup.locator('[data-dock-action="dock-back"]').click()])
    // The grip menu in Leaf mode renders the same descriptors.
    await openGripMenu(leaf, "voice")
    assert.ok((await menuItems(leaf)).includes(POP_OUT))
    await closeMenu(leaf)
    await leaf.close()
  }

  // --- two windows of the app: the slot is one, the hand-back is clean -------------------------
  // With the browser's own API the browser may close the holder's window before the claim
  // arrives ("closed"); with the stand-in only the claim can end it ("taken").
  for (const mode of ["native", "fake"]) {
    const url = mode === "fake" ? `${baseUrl}?pip=fake` : baseUrl
    const holder = await context.newPage()
    const other = await context.newPage()
    await holder.goto(url, { waitUntil: "networkidle" })
    await other.goto(url, { waitUntil: "networkidle" })
    const holderBaseline = await mounts(holder)
    const holderHome = await placement(holder, "voice")
    const holderObservers = await documentObservers(holder)
    const held = await popOut(holder, "voice")
    await until(async () => (await state(other)).elsewhere === true, `${mode}: the other window sees the overlay taken`)
    assert.equal((await state(holder)).elsewhere, false)

    const taken = await popOut(other, "console")
    if (!held.isClosed()) await held.waitForEvent("close")
    await holder.getByTestId("voice-panel").waitFor()
    assert.equal((await state(holder)).overlay, null, `${mode}: the holder's panel is home`)
    assert.deepEqual(await placement(holder, "voice"), holderHome)
    const ended = await events(holder)
    assert.equal(ended.length, 2, `${mode}: handed back once`)
    assert.deepEqual(ended[0], ["opened", "voice", true])
    if (mode === "fake") assert.deepEqual(ended[1], ["closed", "taken", "voice"], "the claim did the hand-back")
    else assert.ok(["taken", "closed"].includes(ended[1][1]) && ended[1][2] === "voice", JSON.stringify(ended[1]))
    await until(async () => (await state(holder)).elsewhere === true, `${mode}: the holder now sees the other window holding it`)
    assert.equal((await state(other)).overlay, "console")
    assert.equal(await documentObservers(holder), holderObservers, `${mode}: the holder's observers are disconnected`)
    assert.deepEqual(await mounts(holder), holderBaseline)

    await Promise.all([taken.waitForEvent("close"), taken.locator('[data-dock-action="dock-back"]').click()])
    await until(async () => (await state(holder)).elsewhere === false, `${mode}: released everywhere`)
    await holder.close()
    await other.close()
  }

  // --- a transfer grip: the centre becomes a pane and lands in the overlay, one click ----------
  {
    const grip = await context.newPage()
    await grip.goto(baseUrl, { waitUntil: "networkidle" })
    assert.equal(await grip.getByTestId("chat-centre-id").textContent(), "d1")
    await grip.locator('[data-dock-transfer-grip="centre-chat"]').click()
    await grip.getByRole("menu").waitFor()
    assert.deepEqual(await menuItems(grip), ["Open in new window", POP_OUT], "offered beside Open in new window")
    const before = await requests(grip)
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      grip.getByRole("menuitem", { name: POP_OUT }).click(),
    ])
    await popup.getByTestId("chat-pane").waitFor()
    const request = await grip.evaluate(() => window.__pipRequests.at(-1))
    assert.equal(request.event, "click", "requested inside the item's click")
    assert.equal(request.activation, true)
    assert.equal(await requests(grip), before + 1, "one window for one click")
    assert.deepEqual({ width: request.width, height: request.height }, { width: 420, height: 600 },
      "the pane did not exist at the request: the default size (its hint is asked for once it registers)")
    assert.equal(await popup.getByTestId("chat-pane-id").textContent(), "d1", "the receiver's pane holds the discussion")
    assert.equal(await popup.getByTestId("chat-pane").getAttribute("data-in-overlay"), "true")
    assert.match(await popup.locator("[data-dock-overlay-header]").textContent(), /Chat d1/)
    await grip.getByTestId("centre-empty").waitFor()
    assert.equal(await grip.getByTestId("chat-centre").count(), 0, "onMoved emptied the centre")
    assert.equal((await state(grip)).overlay, "pane:chat")
    assert.equal(await placement(grip, "pane:chat"), null, "not in the frame while it is out")
    assert.deepEqual(await events(grip), [["opened", "pane:chat", true]])
    const paneSize = await popup.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    const paneResize = await grip.evaluate(() => window.__pipResizes.at(-1) ?? null)
    console.log(`transfer grip overlay: requested 420x600, pane hint 380x520, resize ${JSON.stringify(paneResize)}, window ${paneSize.width}x${paneSize.height}`)
    await popup.getByTestId("chat-pane-send").click()
    await popup.screenshot({ path: path.join(outputDir, "04-transfer-grip-overlay.png") })
    await Promise.all([popup.waitForEvent("close"), popup.locator('[data-dock-action="dock-back"]').click()])
    await grip.getByTestId("chat-pane").waitFor()
    assert.ok((await placement(grip, "pane:chat"))?.visible, "Dock back leaves it a pane in the frame")
    assert.equal(await grip.getByTestId("chat-pane-send").textContent(), "1", "its state came back with it")
    assert.equal((await mounts(grip)).pane, 1, "mounted once: the overlay never remounted it")
    assert.deepEqual((await events(grip)).at(-1), ["closed", "docked", "pane:chat"])
    await grip.screenshot({ path: path.join(outputDir, "05-transfer-grip-docked.png") })
    await grip.close()
  }

  // --- a locked layout pops out and docks back, its layout untouched -----------------------
  {
    const locked = await context.newPage()
    await locked.goto(baseUrl, { waitUntil: "networkidle" })
    await locked.getByTestId("lock").click()
    await until(async () => (await state(locked)).locked === true, "locked")
    const layoutKey = "story:overlay:overlay:v2"
    const lockedLayout = await locked.evaluate((key) => localStorage.getItem(key), layoutKey)
    const lockedHome = await placement(locked, "voice")
    await openGripMenu(locked, "voice")
    assert.ok((await menuItems(locked)).includes(POP_OUT), "the locked grip menu has the item")
    assert.notEqual(await locked.getByRole("menuitem", { name: POP_OUT }).getAttribute("aria-disabled"), "true", "enabled")
    assert.equal(await locked.getByRole("menuitem", { name: "Move to left" }).getAttribute("aria-disabled"), "true", "the moves stay locked")
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      locked.getByRole("menuitem", { name: POP_OUT }).click(),
    ])
    await popup.getByTestId("voice-panel").waitFor()
    assert.equal((await state(locked)).overlay, "voice")
    assert.equal((await state(locked)).locked, true)
    // The centre grip adds a pane, which the lock is there to prevent: shown, disabled.
    await locked.locator('[data-dock-transfer-grip="centre-chat"]').click()
    await locked.getByRole("menu").waitFor()
    assert.equal(await locked.getByRole("menuitem", { name: POP_OUT }).getAttribute("aria-disabled"), "true")
    await closeMenu(locked)
    await Promise.all([popup.waitForEvent("close"), popup.locator('[data-dock-action="dock-back"]').click()])
    await locked.getByTestId("voice-panel").waitFor()
    assert.deepEqual(await placement(locked, "voice"), lockedHome, "home, at its place")
    assert.equal(await locked.evaluate((key) => localStorage.getItem(key), layoutKey), lockedLayout, "the saved layout never changed")
    assert.equal((await state(locked)).locked, true)
    assert.deepEqual((await events(locked)).at(-1), ["closed", "docked", "voice"])
    await locked.getByTestId("lock").click()
    await until(async () => (await state(locked)).locked === false, "unlocked again")
    await locked.close()
  }

  assert.deepEqual(errors, [], "no page errors")
  console.log("dock overlay: all checks passed")
} finally {
  await browser?.close()
  await server.close()
}
