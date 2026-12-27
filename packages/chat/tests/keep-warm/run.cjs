const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Mounted fixture for the keep-warm figures in the session info modal: the prompt cache row and the
// line under the subscription windows, at phone and desktop width, dark and light, and unchanged when
// RedCompute sends nothing. Then the composer badge for a cache with only a guaranteed minimum (Codex).
// Screenshots go to <scratch>/chat-keep-warm. PHOSPHOR_ROOT optionally points at an
// @phosphor-icons/web package so the badge shows its icon.
async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-keep-warm-"))
  const shots = path.join(scratch, "chat-keep-warm")
  fs.mkdirSync(shots, { recursive: true })
  const phosphorRoot = process.env.PHOSPHOR_ROOT && fs.realpathSync(process.env.PHOSPHOR_ROOT)
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()],
    cacheDir: path.join(scratch, "keep-warm-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch, ...(phosphorRoot ? [phosphorRoot] : [])] } },
  })
  let browser
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })

    const load = async (query, phone = false) => {
      const context = await browser.newContext({
        viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, timezoneId: "Europe/Zurich", locale: "en-GB",
      })
      const page = await context.newPage()
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()) })
      await page.goto(`${origin}?${query}`)
      return { page, close: async () => { assert.deepEqual(errors, []); await context.close() } }
    }
    const open = async (query, phone) => {
      const opened = await load(query, phone)
      await opened.page.locator('[data-slot="session-info-trigger"]').click()
      await opened.page.locator("[data-provider-usage-window]").waitFor()
      return opened
    }
    const row = page => page.locator('[data-slot="session-info-keep-warm"]')
    const line = page => page.locator('[data-slot="provider-usage-keep-warm"]')
    const text = locator => locator.evaluate(el => el.innerText.replace(/\s+/g, " ").trim())

    const expected = {
      saved: ["Kept warm Saved about $4.20 · 3 refreshes, $0.15", "Keeping conversations warm saved about $31 in the last 7 days"],
      cost: ["Kept warm 2 refreshes, $0.10 so far", "Keeping conversations warm cost about $0.10 more than it saved in the last 7 days"],
      tokens: ["Kept warm Saved about 640K tokens · 3 refreshes", "Keeping conversations warm saved about 5.1M tokens in the last 7 days"],
    }
    for (const [mode, [rowText, lineText]] of Object.entries(expected)) {
      for (const phone of [false, true]) {
        for (const theme of ["dark", "light"]) {
          const { page, close } = await open(`keepwarm=${mode}&theme=${theme}`, phone)
          assert.equal(await text(row(page)), rowText)
          assert.equal(await text(line(page)), lineText)
          for (const item of [row(page), line(page)]) {
            assert.match(await item.getAttribute("title"), /Estimated at API prices\.$/)
            assert.ok(await item.evaluate(el => el.scrollWidth <= el.clientWidth), "fits its width")
          }
          const name = `${mode}-${phone ? "phone" : "desktop"}-${theme}`
          await page.locator('[data-slot="provider-usage"]').screenshot({ path: path.join(shots, `${name}-subscription.png`), animations: "disabled" })
          await page.locator('[data-slot="session-info-prompt-cache"]').scrollIntoViewIfNeeded()
          await page.locator('[data-slot="session-info-prompt-cache"]').screenshot({ path: path.join(shots, `${name}-cache.png`), animations: "disabled" })
          await page.locator('[data-slot="dialog-content"]').screenshot({ path: path.join(shots, `${name}.png`), animations: "disabled" })
          await close()
        }
      }
      console.log(`ok - ${mode}: row, 7-day line and tooltip, phone and desktop, dark and light`)
    }

    const html = async query => {
      const { page, close } = await open(query)
      assert.equal(await row(page).count(), 0)
      assert.equal(await line(page).count(), 0)
      const result = await page.locator('[data-slot="session-info-prompt-cache"]').evaluate(el => el.outerHTML)
      await close()
      return result
    }
    assert.equal(await html("keepwarm=none"), await html("keepwarm=absent"))
    console.log("ok - null and absent keep-warm data show nothing")

    const badge = page => page.locator('[data-slot="session-status-badge"]')
    const signals = {
      maybe: ["muted", "Prompt cache may be cold", "Idle 42m. Codex keeps the cache for at least 30 min, so your next message may rewrite about 380k tokens."],
      changed: ["amber", "Warning: Prompt cache is cold", "The model changed. Your next message rewrites about 380k tokens."],
    }
    for (const [cache, [tone, title, detail]] of Object.entries(signals)) {
      for (const phone of [false, true]) {
        for (const theme of ["dark", "light"]) {
          const { page, close } = await load(`view=health&cache=${cache}&theme=${theme}`, phone)
          if (phosphorRoot) {
            await page.addStyleTag({ url: `${origin}@fs/${path.join(phosphorRoot, "src/bold/style.css").replace(/\\/g, "/")}` })
          }
          await badge(page).click()
          const signal = page.locator('[data-slot="session-health-row"]')
          await signal.waitFor()
          assert.equal(await signal.getAttribute("data-tone"), tone)
          assert.equal(await text(signal), `${title} ${detail}`)
          await page.evaluate(() => document.fonts.ready)
          await page.screenshot({ path: path.join(shots, `health-${cache}-${phone ? "phone" : "desktop"}-${theme}.png`), animations: "disabled",
            clip: phone ? { x: 0, y: 544, width: 390, height: 300 } : { x: 780, y: 600, width: 500, height: 300 } })
          await close()
        }
      }
      console.log(`ok - health, ${cache}: ${title}, ${tone}, phone and desktop, dark and light`)
    }
    {
      const { page, close } = await load("view=health&cache=refreshed")
      await page.locator('[data-slot="fixture-composer"]').waitFor()
      assert.equal(await badge(page).count(), 0)
      await close()
      console.log("ok - health, refreshed: no badge while a refresh holds the cache")
    }
    console.log("screenshots: " + shots)
  } finally {
    await browser?.close()
    await server.close()
  }
}

main().catch(error => { console.error(error); process.exit(1) })
