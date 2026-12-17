const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Mounted shared-Chat fixture for previous/next navigation in activity-square
// details. PHOSPHOR_ROOT optionally points at an @phosphor-icons/web package so
// screenshots show the icons the Leaf shell normally provides.
async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-part-nav-"))
  const shots = path.join(scratch, "part-navigation")
  fs.mkdirSync(shots, { recursive: true })
  const phosphorRoot = process.env.PHOSPHOR_ROOT && fs.realpathSync(process.env.PHOSPHOR_ROOT)
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()],
    cacheDir: path.join(scratch, "part-nav-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch, ...(phosphorRoot ? [phosphorRoot] : [])] } },
  })
  let browser
  const results = []
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 })
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      await page.goto(origin)
      if (phosphorRoot) {
        for (const weight of ["regular", "bold"]) {
          await page.addStyleTag({ url: `${origin}@fs/${path.join(phosphorRoot, "src", weight, "style.css").replace(/\\/g, "/")}` })
        }
        await page.evaluate(() => document.fonts.ready)
      }
      const dialog = page.locator('[data-slot="dialog-content"]')
      const counter = dialog.getByRole("group", { name: "Activity navigation" })
      const settle = async () => {
        await page.evaluate(() => Promise.all(document.getAnimations()
          .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
          .map(a => a.finished.catch(() => {}))))
      }
      const expectAt = async (title, position) => {
        await dialog.getByRole("heading", { name: title, exact: true }).waitFor()
        await counter.getByText(`${position} / 6`, { exact: true }).waitFor()
      }
      const shot = async name => {
        await settle()
        await page.screenshot({ path: path.join(shots, `${name}-${width}.png`) })
      }
      const navTop = async () => (await counter.boundingBox()).y

      await page.getByRole("button", { name: "Read", exact: true }).click()
      await expectAt("Read", 2)
      await shot("01-read")
      const readHeight = (await dialog.boundingBox()).height
      const readTop = await navTop()

      // A shorter result must not shrink the dialog out from under the arrows.
      await dialog.getByRole("button", { name: "Next activity" }).click()
      await expectAt("Grep", 3)
      await settle()
      assert((await dialog.boundingBox()).height >= readHeight - 1, "stepping holds the dialog height")
      assert(Math.abs((await navTop()) - readTop) <= 1, "arrows stay under the pointer")
      await shot("02-grep-held")

      await page.keyboard.press("ArrowRight")
      await expectAt("Glob", 4)
      // Edit sits after commentary text, in the next frieze of the same turn.
      await page.keyboard.press("ArrowRight")
      await expectAt("Edit", 5)
      await shot("03-edit-after-commentary")

      // Reach the end by pointer: focus then sits on Next as it goes inert.
      await dialog.getByRole("button", { name: "Next activity" }).click()
      await expectAt("Bash", 6)
      assert.equal(await dialog.getByRole("button", { name: "Next activity" }).getAttribute("aria-disabled"), "true", "no wrap at the end")
      assert(await dialog.evaluate(node => node.contains(document.activeElement)), "focus stays in the dialog at the end")
      await page.keyboard.press("ArrowRight")
      await expectAt("Bash", 6)
      await shot("04-last")

      await page.keyboard.press("ArrowLeft")
      await expectAt("Edit", 5)

      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })
      await page.getByRole("button", { name: "Thinking", exact: true }).click()
      await expectAt("Thinking", 1)
      assert.equal(await dialog.getByRole("button", { name: "Previous activity" }).getAttribute("aria-disabled"), "true", "no wrap at the start")
      await settle()
      assert((await dialog.boundingBox()).height < readHeight, "reopening releases the held height")
      await shot("05-first-reopened")
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })

      for (const mode of ["", "&minimal"]) {
        await page.goto(`${origin}?provider-switch${mode}`)
        const providerSwitch = page.getByRole("button", { name: "Provider switched: Claude Code → Codex" })
        await providerSwitch.waitFor()
        assert.equal(await page.locator('[data-slot="provider-switch-marker"]').count(), 1)
        assert.equal(await page.locator('[data-slot="message-provider"]').count(), 0)
        assert.equal(await providerSwitch.evaluate(square => square.firstElementChild.style.backgroundColor), "var(--color-text-disabled)")
        await providerSwitch.click()
        await dialog.getByRole("heading", { name: "Provider switched", exact: true }).waitFor()
        await dialog.getByText("Claude Code → Codex", { exact: true }).waitFor()
        await page.keyboard.press("Escape")
        await dialog.waitFor({ state: "detached" })
      }

      // ── Job twins (89efca37): stops in the same sequence, in their visual place ──
      // Row markers with jobs off, to prove a twin changes nothing else in any row.
      const friezeMarkers = () => page.$$eval('[data-message-uid^="activity:"] .flex.flex-wrap', friezes => friezes.map(frieze =>
        [...frieze.children].filter(node => node.getAttribute("data-slot") !== "job-twin").map(node => node.outerHTML).join("")))
      await page.goto(`${origin}?jobs&off`)
      await page.locator('[data-message-uid^="activity:"]').first().waitFor()
      await settle()
      const markersOff = await friezeMarkers()
      const heightsOff = await page.$$eval('[data-message-uid]', nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)))
      assert.equal(await page.locator('[data-slot="job-twin"]').count(), 0, "jobs off: no twin")
      await page.goto(`${origin}?jobs`)
      await page.locator('[data-slot="job-twin"]').first().waitFor()
      await settle()
      assert.deepEqual(await friezeMarkers(), markersOff, "squares, origin dot, inline label and approval ring are unchanged beside twins")
      assert.deepEqual(await page.$$eval('[data-message-uid]', nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height))), heightsOff,
        "twins change no row's height")
      assert.equal(await page.locator('[data-awaiting-approval]').count(), 1, "the approval ring is still on its square")
      const twinRow = await page.$$eval('[data-slot="job-twin"]', nodes => nodes.map(node => {
        const frieze = node.parentElement
        const kids = [...frieze.children]
        return { at: kids.indexOf(node), of: kids.length, squaresBefore: kids.slice(0, kids.indexOf(node)).filter(kid => kid.hasAttribute("data-part-index")).length,
          size: [node.offsetWidth, node.offsetHeight] }
      }))
      assert.deepEqual(twinRow, [{ at: 2, of: 4, squaresBefore: 2, size: [10, 10] }, { at: 3, of: 4, squaresBefore: 2, size: [10, 10] }],
        `twins trail Edit and Bash in the turn's last frieze: ${JSON.stringify(twinRow)}`)
      const at = async (position, title, { job = false } = {}) => {
        await counter.getByText(`${position} / 11`, { exact: true }).waitFor()
        if (job) await page.locator(`[role="dialog"][data-slot="job-summary"]`).getByRole("heading", { name: title, exact: true }).waitFor()
        else await dialog.getByRole("heading", { name: title, exact: true }).waitFor()
      }
      const anyDialog = page.locator('[role="dialog"]')
      const jobCounter = anyDialog.getByRole("group", { name: "Activity navigation" })
      // Open a square in the first row; the twins live in the second.
      await page.getByRole("button", { name: "Read", exact: true }).first().click()
      await counter.getByText("2 / 11", { exact: true }).waitFor()
      await anyDialog.evaluate(node => { node.__navMark = true })
      for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight")
      await counter.getByText("6 / 11", { exact: true }).waitFor()
      const squareHeight = (await anyDialog.boundingBox()).height
      // Relative to the dialog: it stays centred and may ratchet taller while stepping, as between squares.
      const arrowsAt = async () => {
        const box = await jobCounter.boundingBox()
        const frame = await anyDialog.boundingBox()
        return { fromRight: frame.x + frame.width - (box.x + box.width), fromTop: box.y - frame.y }
      }
      const samePlace = (actual, expected, message) => assert.ok(
        Math.abs(actual.fromRight - expected.fromRight) <= 1 && Math.abs(actual.fromTop - expected.fromTop) <= 1,
        `${message}: ${JSON.stringify({ actual, expected })}`)
      await settle()
      const squareArrows = await arrowsAt()
      await page.keyboard.press("ArrowRight")
      await jobCounter.getByText("7 / 11", { exact: true }).waitFor()
      await settle()
      samePlace(await arrowsAt(), squareArrows, "the arrows and counter stay where the squares' dialog has them")
      await anyDialog.getByRole("heading", { name: "Launch covers", exact: true }).waitFor()
      assert.equal(await anyDialog.getAttribute("data-slot"), "job-summary", "stepping onto a twin shows the job's summary")
      assert.ok(await anyDialog.evaluate(node => node.__navMark === true), "in the same dialog: it was not closed or remounted")
      assert.ok((await anyDialog.locator("[data-job-summary-status]").innerText()).includes("62% done"), "the summary's own content")
      assert.ok(await anyDialog.locator("[data-job-stop]").isVisible(), "Stop, from a dialog opened on another row's square")
      await settle()
      assert.ok((await anyDialog.boundingBox()).height >= squareHeight - 1, "stepping onto a twin holds the dialog height")
      await shot("06-twin-covers")
      // Arrow keys belong to an open menu, not to stepping. (This job has no Compute link, so its ⋯ is absent here.)
      await page.keyboard.press("ArrowRight")
      await jobCounter.getByText("8 / 11", { exact: true }).waitFor()
      await anyDialog.getByRole("heading", { name: "Mossbound theme", exact: true }).waitFor()
      await settle()
      samePlace(await arrowsAt(), squareArrows, "from one twin to the next, the arrows stay put")
      assert.ok((await anyDialog.locator("[data-job-summary-status]").innerText()).includes("Waiting to start"))
      // Past the twins: back onto squares, the next row's event first.
      await jobCounter.getByRole("button", { name: "Next activity" }).click()
      await jobCounter.getByText("9 / 11", { exact: true }).waitFor()
      assert.notEqual(await anyDialog.getAttribute("data-slot"), "job-summary", "stepping off a twin returns to squares")
      assert.ok(await anyDialog.evaluate(node => node.__navMark === true), "still the same dialog")
      await page.keyboard.press("ArrowRight")
      await page.keyboard.press("ArrowRight")
      await counter.getByText("11 / 11", { exact: true }).waitFor()
      await dialog.getByRole("heading", { name: "Bash", exact: true }).waitFor()
      // Back from the next row onto the twins.
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft")
      await jobCounter.getByText("8 / 11", { exact: true }).waitFor()
      await jobCounter.getByRole("button", { name: "Previous activity" }).click()
      await jobCounter.getByText("7 / 11", { exact: true }).waitFor()
      await page.keyboard.press("ArrowLeft")
      await counter.getByText("6 / 11", { exact: true }).waitFor()
      await dialog.getByRole("heading", { name: "Bash", exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await anyDialog.waitFor({ state: "detached" })
      // A twin opens its summary at its own place in the sequence.
      await page.locator('[data-slot="job-twin"][data-job-id="theme"]').click()
      await jobCounter.getByText("8 / 11", { exact: true }).waitFor()
      await shot("07-twin-theme-direct")
      await page.keyboard.press("Escape")
      await anyDialog.waitFor({ state: "detached" })
      // The inline label and the squares beside twins keep their own click targets.
      await page.locator('[data-slot="event-inline-label"]').click()
      await counter.getByText("9 / 11", { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await anyDialog.waitFor({ state: "detached" })
      // Right-click on a twin: no square's details, no error (no Leaf menu here; the leaf-menu fixture covers that).
      await page.locator('[data-slot="job-twin"][data-job-id="covers"]').click({ button: "right", force: true })
      await page.waitForTimeout(150)
      assert.equal(await anyDialog.count(), 0, "a right-click on a twin opens nothing")
      await page.keyboard.press("Escape")

      await page.goto(`${origin}?notes`)
      const noteHeader = dialog.locator('[data-slot="agent-note-dialog-header"]')
      const noteTitle = noteHeader.getByRole("heading")
      const discussion = noteTitle.getByRole("link")
      await page.getByRole("button", { name: /^Note from Nova in/ }).click()
      for (const [direction, index] of [["from", 1], ["to", 2]]) {
        await counter.getByText(`${index} / 2`, { exact: true }).waitFor()
        assert.match(await noteTitle.innerText(), new RegExp(`^Note ${direction} Nova in`))
        assert.equal(await discussion.getAttribute("title"), await discussion.innerText())
        const layout = await discussion.evaluate(link => ({
          width: link.clientWidth, scrollWidth: link.scrollWidth, overflow: getComputedStyle(link).textOverflow,
        }))
        assert.ok(layout.width > 50 && layout.scrollWidth > layout.width && layout.overflow === "ellipsis", "long title is visibly truncated")
        await settle()
        const [heading, pager, close] = await Promise.all([
          noteTitle.boundingBox(), counter.boundingBox(), dialog.getByRole("button", { name: "Close", exact: true }).boundingBox(),
        ])
        assert.ok(heading.height <= 21 && heading.y + heading.height < pager.y, "one title line above the pager")
        assert.ok(heading.x + heading.width < close.x, "title leaves room for Close")
        if (index === 1) await counter.getByRole("button", { name: "Next activity" }).click()
      }
      await page.keyboard.press("ArrowLeft")
      await counter.getByText("1 / 2", { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })

      const exchangeViewportHeight = width > 1000 ? 1440 : 600
      await page.setViewportSize({ width, height: exchangeViewportHeight })
      await page.goto(`${origin}?exchanges`)
      await page.getByRole("button", { name: "Read", exact: true }).click()
      await dialog.getByRole("heading", { name: "Read", exact: true }).waitFor()
      await settle()
      const maxExchangeHeight = Math.min(exchangeViewportHeight * 0.7, 640)
      assert.ok((await dialog.boundingBox()).height > maxExchangeHeight, "the previous dialog is taller than an exchange")
      for (const title of ["Discussion exchange", "Delegation exchange"]) {
        await page.keyboard.press("ArrowRight")
        const exchange = page.getByRole("dialog", { name: title, exact: true })
        const heading = exchange.getByRole("heading", { name: title, exact: true })
        await heading.waitFor()
        await settle()
        const panel = await exchange.boundingBox()
        assert.ok(panel.height <= maxExchangeHeight + 1, "an exchange caps both natural and carried-forward height")
        assert.ok(panel.y > 0 && panel.y + panel.height < exchangeViewportHeight, "an exchange leaves room above and below")
        const headingTop = (await heading.boundingBox()).y
        const history = exchange.getByRole("region", { name: "Exchange history" })
        assert.ok(await history.evaluate(node => {
          node.scrollTop = node.scrollHeight
          return node.clientHeight > 0 && node.scrollTop > 0
        }), "the history scrolls inside the dialog")
        assert.equal((await heading.boundingBox()).y, headingTop, "scrolling keeps the exchange header in view")
      }
      await page.keyboard.press("Escape")
      await page.getByRole("dialog").waitFor({ state: "detached" })
      await page.setViewportSize({ width, height })

      const disclosure = page.locator('[data-slot="frieze-disclosure"]')
      const square = page.locator("[data-part-index]")
      const buttonSnapshot = () => square.evaluateAll(nodes => nodes.map(node => node.outerHTML))
      await page.goto(`${origin}?density=default`)
      await square.first().waitFor()
      const defaultMarkers = await buttonSnapshot()
      await page.goto(`${origin}?density=detailed`)
      await square.first().waitFor()
      assert.deepEqual(await buttonSnapshot(), defaultMarkers, "default and explicit Detailed draw identical markers")
      assert.equal(await disclosure.count(), 0)

      const thinking = page.getByRole("button", { name: "Thinking", exact: true })
      const backgroundColor = marker => marker.evaluate(node => getComputedStyle(node.querySelector(".activity-marker-visual") ?? node).backgroundColor)
      const thinkingColor = await backgroundColor(thinking)

      // Entrance motion and hover compose. The 10 px hit target and its neighbours stay put.
      const toolMarker = square.nth(1)
      const paint = toolMarker.locator(".activity-marker-visual")
      const neighbour = square.nth(0)
      await settle()
      const targetBefore = await toolMarker.boundingBox()
      const neighbourBefore = await neighbour.boundingBox()
      await toolMarker.hover()
      await settle()
      assert.ok(Math.abs((await paint.boundingBox()).width - 16) < 0.1, "hover lifts the settled tool to 160%")
      assert.deepEqual(await toolMarker.boundingBox(), targetBefore)
      assert.deepEqual(await neighbour.boundingBox(), neighbourBefore)
      await neighbour.hover()
      await settle()
      assert.ok(Math.abs((await paint.boundingBox()).width - 10) < 0.1, "moving to the next target restores the square")
      await page.emulateMedia({ reducedMotion: "reduce" })
      await toolMarker.hover()
      assert.equal(await paint.evaluate(node => getComputedStyle(node).transform), "none")
      assert.equal(await paint.evaluate(node => getComputedStyle(node).filter), "brightness(1.24)")
      await page.emulateMedia({ reducedMotion: "no-preference" })
      const standaloneEvent = page.locator('[data-message-uid="legacy"]').getByRole("button", { name: "Automation" })
      const standaloneColor = await backgroundColor(standaloneEvent)

      await page.goto(`${origin}?density=quiet`)
      await square.first().waitFor()
      const quietMarkers = await buttonSnapshot()
      assert.equal(quietMarkers.length, defaultMarkers.length, "Quiet draws the same markers")
      const quietGap = await square.first().evaluate(node => getComputedStyle(node.parentElement).gap)
      assert.equal(quietGap, "2.5px")
      assert.equal(await square.first().evaluate(node => node.offsetWidth), 8)
      assert.match(await thinking.locator(".activity-marker-visual").getAttribute("style"), /--color-text-disabled/)
      const muted = await backgroundColor(thinking)
      assert.notEqual(muted, thinkingColor)
      await thinking.hover()
      await page.waitForFunction(({ name, color }) => [...document.querySelectorAll("button")].some(
        node => node.getAttribute("aria-label") === name && getComputedStyle(node.firstElementChild).backgroundColor === color,
      ), { name: "Thinking", color: thinkingColor })
      await standaloneEvent.hover()
      await settle()
      assert.equal(await backgroundColor(thinking), muted, "leaving the step restores Quiet paint")
      assert.equal(await backgroundColor(standaloneEvent), standaloneColor, "standalone events restore their colour")
      const queuedJob = page.locator('[data-job-id="theme"]')
      const jobColor = marker => marker.evaluate(node => getComputedStyle(node).getPropertyValue("--job-twin-c"))
      assert.match(await jobColor(queuedJob), /color-mix/)
      await queuedJob.hover()
      assert.match(await jobColor(queuedJob), /236 72 153/, "a queued job restores its magenta outline")
      await page.mouse.move(0, 0)
      await page.keyboard.press("Tab")
      await thinking.focus()
      await settle()
      assert.equal(await backgroundColor(thinking), thinkingColor, "keyboard focus restores the same colour")
      await thinking.blur()
      const failedRead = page.getByRole("button", { name: "Read", exact: true }).first()
      assert.match(await failedRead.locator(".activity-marker-visual").getAttribute("style"), /--color-accent-red/)
      const activeJob = page.locator('[data-job-id="covers"]')
      assert.match(await activeJob.getAttribute("style"), /236 72 153/)
      assert.match(await activeJob.evaluate(node => getComputedStyle(node).animationName), /job-twin/)
      assert.match(await page.locator("[data-awaiting-approval] .activity-marker-visual").getAttribute("class"), /ring-amber-400/)
      const rightAfterReply = page.locator('[data-message-uid^="activity:ambient:"] [data-part-index]')
      assert.match(await rightAfterReply.getAttribute("class"), /rounded-full/)
      assert.match(await rightAfterReply.locator(".activity-marker-visual").getAttribute("style"), /--color-text-disabled/)
      await failedRead.click()
      await counter.getByText("2 / 11", { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })

      await page.goto(`${origin}?density=minimal`)
      await disclosure.first().waitFor()
      const collapsed = await disclosure.allTextContents()
      assert.deepEqual(collapsed, ["3 steps· 1 failed", "Working · 4 steps", "3 steps", "1 event", "1 event"])
      assert.equal(await page.locator('[data-message-uid^="activity:hidden:"]').count(), 0)
      assert.equal(await square.count(), 1, "only the pending approval's square stays visible")
      const approval = page.locator("[data-awaiting-approval]")
      await approval.click()
      await counter.getByText("10 / 11", { exact: true }).waitFor()
      await counter.getByRole("button", { name: "Previous activity" }).click()
      await counter.getByText("9 / 11", { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })

      const summary = disclosure.filter({ hasText: "3 steps·" })
      await summary.click()
      assert.equal(await summary.getAttribute("aria-expanded"), "true")
      assert.deepEqual((await buttonSnapshot()).slice(0, 3), defaultMarkers.slice(0, 3),
        "Minimal expands to the Detailed rendering")
      await summary.click()
      assert.equal(await summary.getAttribute("aria-expanded"), "false")
      assert.equal(await square.count(), 1)

      const standalone = page.locator('[data-message-uid="legacy"]')
      await standalone.locator('[data-slot="frieze-disclosure"]').click()
      await standalone.getByRole("button", { name: "Automation" }).click()
      await dialog.getByRole("heading", { name: "Automation" }).waitFor()
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })

      await page.goto(`${origin}?density=detailed&job-markers`)
      const completedJob = page.locator('[data-job-id="published"]')
      const failedJob = page.locator('[data-job-id="failed-render"]')
      await completedJob.waitFor()
      await failedJob.waitFor()
      await page.goto(`${origin}?density=detailed&job-markers&hide-jobs`)
      await failedJob.waitFor()
      await activeJob.waitFor()
      assert.equal(await completedJob.count(), 0, "timeline preference removes ordinary completed job squares")
      assert.deepEqual(await buttonSnapshot(), defaultMarkers, "filtering jobs leaves the tool markers alone")

      await page.goto(`${origin}?density=minimal&job-markers`)
      const working = disclosure.filter({ hasText: "Working" }).first()
      await working.waitFor()
      const shownCount = Number((await working.textContent()).match(/(\d+) steps/)[1])
      await page.goto(`${origin}?density=minimal&job-markers&hide-jobs`)
      await working.waitFor()
      assert.match(await working.textContent(), new RegExp(`\\b${shownCount - 1} steps`), "Minimal counts only the remaining jobs")
      assert.match(await working.textContent(), /1 failed/)
      await working.click()
      await failedJob.waitFor()
      assert.equal(await completedJob.count(), 0, "expanded Minimal still respects Timeline markers")
      await failedJob.click()
      await anyDialog.getByRole("group", { name: "Activity navigation" }).getByText("8 / 12", { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await anyDialog.waitFor({ state: "detached" })

      await page.goto(`${origin}?density=pulse`)
      const pulse = page.locator("button[data-pulse-state]")
      await pulse.first().waitFor()
      const donePulse = pulse.filter({ has: page.locator(".frieze-pulse-squares") }).and(
        page.getByRole("button", { name: "Show 3 steps, 1 failed", exact: true }),
      )
      assert.equal(await donePulse.getAttribute("aria-expanded"), "false")
      const dots = donePulse.locator(".frieze-pulse-squares > span")
      assert.equal(await dots.count(), 3)
      assert.equal(await donePulse.textContent(), "")
      assert.match(await dots.nth(1).getAttribute("style"), /--color-accent-red/)
      assert.equal(await page.getByRole("button", { name: "Nova is working", exact: true }).textContent(), "")
      assert.equal(await page.getByRole("button", { name: "Needs you", exact: true }).textContent(), "Needs you")
      assert.equal(await page.locator('[data-message-uid^="activity:hidden:"]').count(), 0)
      assert.equal(await page.locator("[data-awaiting-approval]").count(), 1)
      await donePulse.focus()
      await page.keyboard.press("Enter")
      assert.equal(await donePulse.getAttribute("aria-expanded"), "true")
      assert.deepEqual((await buttonSnapshot()).slice(0, 3), defaultMarkers.slice(0, 3))
      await donePulse.click()
      assert.equal(await donePulse.getAttribute("aria-expanded"), "false")
      assert.equal(await square.count(), 1)
      await page.emulateMedia({ reducedMotion: "reduce" })
      const workingDot = page.locator('[data-pulse-state="working"] .frieze-pulse-squares > span').first()
      assert.equal(await workingDot.evaluate(dot => getComputedStyle(dot).animationName), "frieze-pulse-opacity")
      await page.emulateMedia({ reducedMotion: "no-preference" })

      for (const phase of ["waiting", "text", "split"]) {
        await page.goto(`${origin}?live-pulse=${phase}`)
        const working = page.locator('[data-pulse-state="working"]')
        await working.first().waitFor()
        assert.equal(await working.count(), 1, `one foreground Pulse while ${phase}`)
        if (phase === "split") {
          const settled = page.locator('[data-pulse-state="done"]').first()
          await settled.click()
          assert.equal(await settled.getAttribute("aria-expanded"), "true")
          assert.equal(await working.count(), 1, "opening prior steps does not create another working Pulse")
        }
      }

      assert.deepEqual(errors, [], `browser exceptions at ${width}px`)
      results.push({ width, passed: true })
      await page.close()
    }
  } finally {
    await browser?.close()
    await server.close()
  }
  fs.writeFileSync(path.join(shots, "results.json"), JSON.stringify(results, null, 2))
  console.log(`${results.length} part navigation viewports passed; screenshots in ${shots}`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
