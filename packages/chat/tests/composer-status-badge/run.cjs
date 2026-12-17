const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Mounted ChatPanel fixture for the composer's top-right status badge: where it sits (mirroring the
// voice button), its tone, the textarea's right padding only while it shows, the strips it replaced
// no longer rendering above the composer, and the popover it opens. PHOSPHOR_ROOT optionally points
// at an @phosphor-icons/web package so screenshots show the shell's icons.
const BADGE = '[data-slot="session-status-badge"]'

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-status-badge-"))
  const shots = path.join(scratch, "composer-status-badge")
  fs.mkdirSync(shots, { recursive: true })
  const phosphorRoot = process.env.PHOSPHOR_ROOT && fs.realpathSync(process.env.PHOSPHOR_ROOT)
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()],
    cacheDir: path.join(scratch, "status-badge-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch, ...(phosphorRoot ? [phosphorRoot] : [])] } },
  })
  let browser
  const checks = []
  const check = name => checks.push(name)
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 })

    const open = async scenario => {
      const page = await context.newPage()
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      await page.goto(`${origin}?case=${scenario}`)
      if (phosphorRoot) {
        for (const weight of ["regular", "bold"]) {
          await page.addStyleTag({ url: `${origin}@fs/${path.join(phosphorRoot, "src", weight, "style.css").replace(/\\/g, "/")}` })
        }
        await page.evaluate(() => document.fonts.ready)
      }
      await page.locator('[data-slot="composer"] textarea').waitFor()
      // The composer box scales slightly while focused; measure it at rest.
      await page.evaluate(() => document.activeElement?.blur())
      await settle(page)
      return { page, errors }
    }
    const settle = page => page.waitForFunction(() => {
      const box = document.querySelector('[data-slot="composer"] textarea')?.parentElement
      const scale = box && getComputedStyle(box).scale
      return scale === "none" || scale === "1"
    })
    const textareaBox = page => page.locator('[data-slot="composer"] textarea').evaluate(element => {
      const style = getComputedStyle(element)
      return { paddingRight: style.paddingRight, paddingLeft: style.paddingLeft, minHeight: style.minHeight, marginBottom: style.marginBottom, height: element.getBoundingClientRect().height }
    })
    const composerShot = (page, name) => page.locator('[data-slot="composer"]').screenshot({ path: path.join(shots, `${name}.png`) })
    const strips = page => page.locator('[data-slot="maintenance-notice"], [data-slot="offline-session-notice"], [data-slot="provider-authentication-recovery"]').count()

    // ── Healthy: no badge, no padding change ─────────────────────────────────
    {
      const { page, errors } = await open("healthy")
      assert.equal(await page.locator(BADGE).count(), 0, "a healthy session shows no badge")
      assert.deepEqual(await textareaBox(page), { paddingRight: "12px", paddingLeft: "12px", minHeight: "104px", marginBottom: "0px", height: 104 })
      assert.deepEqual(errors, [])
      await page.close()
      check("healthy: no badge, textarea unchanged (12px right padding, 6.5rem)")
    }

    // ── Muted: position, tone, padding ───────────────────────────────────────
    {
      const { page, errors } = await open("muted")
      const badge = page.locator(BADGE)
      await badge.waitFor()
      assert.equal(await badge.getAttribute("data-tone"), "muted")
      assert.equal(await badge.getAttribute("data-signal"), "context-full")
      assert.equal(await badge.getAttribute("aria-label"), "Status: Context 85% full")
      assert.equal(await badge.getAttribute("title"), "Context 85% full")
      assert.equal((await badge.innerText()).trim(), "", "icon only: no text label, no +N chip")

      // Same column and size as the voice button, mirrored top/bottom inside the composer box.
      const shell = await page.locator('[data-slot="composer"] textarea').evaluate(element => element.parentElement.getBoundingClientRect().toJSON())
      const b = await badge.boundingBox()
      const mic = await page.getByTitle("Hold to talk").boundingBox()
      assert.deepEqual([b.width, b.height], [28, 28])
      assert.deepEqual([b.x, b.width], [mic.x, mic.width], "the badge sits in the voice button's column")
      assert.equal(Math.round(shell.right - (b.x + b.width)), 8, "right-2")
      assert.equal(Math.round(b.y - shell.top), 6, "top-1.5")
      assert.equal(Math.round(shell.bottom - (mic.y + mic.height)), 6, "the voice button is bottom-1.5: the badge mirrors it")

      const box = await textareaBox(page)
      assert.deepEqual(box, { paddingRight: "40px", paddingLeft: "12px", minHeight: "104px", marginBottom: "0px", height: 104 },
        "the textarea reserves the right edge and keeps its normal height without the old bottom reservation")
      // Typed text wraps before the badge column.
      await page.locator('[data-slot="composer"] textarea').fill("word ".repeat(400))
      const contentRight = await page.locator('[data-slot="composer"] textarea').evaluate(element => {
        const rect = element.getBoundingClientRect()
        return rect.right - parseFloat(getComputedStyle(element).paddingRight)
      })
      assert(contentRight <= b.x, "text never runs under the badge")
      await page.locator('[data-slot="composer"] textarea').fill("")
      await page.evaluate(() => document.activeElement?.blur())
      await settle(page)
      await composerShot(page, "01-muted")
      assert.deepEqual(errors, [])
      await page.close()
      check("muted: icon-only 28px badge at top-right in the voice button's column; textarea 40px right padding, 6.5rem, no bottom margin")
    }

    // ── Amber: the offline strip is gone, the badge carries it ───────────────
    {
      const { page, errors } = await open("amber")
      const badge = page.locator(BADGE)
      await badge.waitFor()
      assert.equal(await badge.getAttribute("data-tone"), "amber")
      assert.equal(await badge.getAttribute("data-signal"), "offline-node")
      assert.equal(await badge.getAttribute("title"), "Titine is offline")
      assert.equal(await strips(page), 0, "no offline strip above the composer")
      assert.equal(await page.locator('[data-slot="session-status-announcement"]').innerText(), "Titine is offline", "still announced to screen readers")
      await composerShot(page, "02-amber")
      assert.deepEqual(errors, [])
      await page.close()
      check("amber: offline node in the badge, strip not rendered, live announcement kept")
    }

    // ── Red: provider sign-in ────────────────────────────────────────────────
    {
      const { page, errors } = await open("red")
      const badge = page.locator(BADGE)
      await badge.waitFor()
      assert.equal(await badge.getAttribute("data-tone"), "red")
      assert.equal(await badge.getAttribute("data-signal"), "provider-authentication")
      assert.equal(await strips(page), 0)
      await composerShot(page, "03-red")
      await badge.click()
      const link = page.locator('[data-slot="session-health-popover"] [data-slot="session-health-link"]')
      await link.waitFor()
      assert.equal(await link.getAttribute("href"), "/setup?provider=codex-default&intent=reconnect")
      assert.equal(await link.getAttribute("target"), "_blank")
      assert.match(await link.innerText(), /^Reconnect/)
      assert.deepEqual(errors, [])
      await page.close()
      check("red: provider recovery badge, its Reconnect link in the popover")
    }

    // ── Text never runs under the badge: overflowing, unbroken, scrolled, narrow ──
    {
      const { page, errors } = await open("red")
      const textarea = page.locator('[data-slot="composer"] textarea')
      const texts = {
        lines: Array.from({ length: 40 }, (_, i) => `line ${i} ` + "lorem ipsum dolor sit amet ".repeat(3)).join("\n"),
        unbroken: "x".repeat(600),
        url: "https://example.com/" + "a1b2c3d4".repeat(60),
      }
      for (const width of [1100, 390]) {
        await page.setViewportSize({ width, height: 900 })
        for (const [name, text] of Object.entries(texts)) {
          await textarea.fill(text)
          for (const position of ["top", "bottom"]) {
            const m = await textarea.evaluate((element, position) => {
              element.scrollTop = position === "top" ? 0 : element.scrollHeight
              const rect = element.getBoundingClientRect()
              const badge = document.querySelector('[data-slot="session-status-badge"]').getBoundingClientRect()
              // The content box's right edge, after any scrollbar and the right padding.
              const contentRight = rect.left + element.clientLeft + element.clientWidth - parseFloat(getComputedStyle(element).paddingRight)
              return { contentRight, badgeLeft: badge.left, horizontal: element.scrollWidth > element.clientWidth }
            }, position)
            assert(m.contentRight <= m.badgeLeft, `${width}px ${name} ${position}: text reaches ${m.contentRight}, badge starts at ${m.badgeLeft}`)
            assert(!m.horizontal, `${width}px ${name}: no horizontal scroll`)
          }
        }
      }
      await page.setViewportSize({ width: 1100, height: 900 })
      assert.deepEqual(errors, [])
      await page.close()
      check("no overlap: 40 lines, an unbroken word and a long URL, scrolled top and bottom, at 1100px and 390px")
    }

    // ── Many: worst tone wins, popover lists them all ────────────────────────
    {
      const { page, errors } = await open("many")
      const badge = page.locator(BADGE)
      await badge.waitFor()
      assert.equal(await badge.getAttribute("data-tone"), "red")
      assert.equal(await badge.getAttribute("aria-label"), "Status: The provider needs to be reconnected after the latest turn., and 5 more signals")
      assert.equal(await strips(page), 0, "neither the maintenance nor the offline strip renders")
      await badge.click()
      const popover = page.locator('[data-slot="session-health-popover"]')
      await popover.waitFor()
      assert.equal(await popover.getByText("Status", { exact: true }).count(), 1, "the popover heading is Status")
      const rows = await popover.locator('[data-slot="session-health-row"]').evaluateAll(elements =>
        elements.map(element => `${element.dataset.signal}:${element.dataset.tone}`))
      assert.deepEqual(rows, [
        "provider-authentication:red",
        "offline-node:amber",
        "cache-cold:amber",
        "maintenance:muted",
        "compacted:muted",
        "context-full:muted",
      ])
      const p = await popover.boundingBox()
      const b = await badge.boundingBox()
      assert(p.y + p.height <= b.y, "the popover opens above the badge")
      assert(Math.abs((p.x + p.width) - (b.x + b.width)) <= 1, "and is aligned to its end")
      await page.screenshot({ path: path.join(shots, "04-popover-open.png") })
      await page.keyboard.press("Escape")
      await popover.waitFor({ state: "detached" })
      assert.deepEqual(errors, [])
      await page.close()
      check("many: red badge, popover above and end-aligned, Status heading, six rows red > amber > muted")
    }

    // ── No session stats: maintenance alone still shows ──────────────────────
    {
      const { page, errors } = await open("maintenance-only")
      const badge = page.locator(BADGE)
      await badge.waitFor()
      assert.deepEqual([await badge.getAttribute("data-tone"), await badge.getAttribute("title")], ["amber", "Restarting for an update"])
      assert.equal(await strips(page), 0, "no maintenance strip above the composer")
      assert.equal((await textareaBox(page)).paddingRight, "40px")
      assert.deepEqual(errors, [])
      await page.close()
      check("maintenance without sessionHealth: amber badge, strip not rendered")
    }
    await context.close()
  } finally {
    await browser?.close()
    await server.close()
  }
  fs.writeFileSync(path.join(shots, "results.json"), JSON.stringify(checks, null, 2))
  console.log(`${checks.length} composer status badge checks passed; screenshots in ${shots}`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
