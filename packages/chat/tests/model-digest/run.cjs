const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Mounted fixture for the model digest: the shared provider and quality picker rows inside a real
// dropdown, and the Info modal's hero badge and Settings sections, with and without the client.
// Screenshots go to <scratch>/chat-model-digest. PHOSPHOR_BOLD_DIR, when set to a folder holding
// Phosphor's bold style.css and font, inlines the icon font so the screenshots show the icons.
async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-model-digest-"))
  const shots = path.join(scratch, "chat-model-digest")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()],
    cacheDir: path.join(scratch, "model-digest-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch] } },
  })
  const iconCss = phosphorCss(process.env.PHOSPHOR_BOLD_DIR)
  let browser
  const checks = []
  const check = name => checks.push(name)
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })

    const open = async (query, { phone = false } = {}) => {
      const context = await browser.newContext({
        viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        deviceScaleFactor: 2, isMobile: phone, hasTouch: phone,
        timezoneId: "Europe/Zurich", locale: "en-GB",
      })
      const page = await context.newPage()
      // The contract sample's moment: the week resets tonight at 21:00 Zurich time.
      await page.clock.setFixedTime(new Date("2026-12-18T14:55:00Z"))
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()) })
      await page.goto(`${origin}?${query}`)
      if (iconCss) await page.addStyleTag({ content: iconCss })
      return { page, errors, close: () => context.close() }
    }
    const shot = (locator, name) => locator.screenshot({ path: path.join(shots, `${name}.png`), animations: "disabled" })
    const text = locator => locator.evaluate(el => el.innerText.replace(/\s+/g, " ").trim())
    const color = locator => locator.evaluate(el => getComputedStyle(el).color)
    const teal = async page => page.evaluate(() => {
      const probe = document.createElement("span")
      probe.className = "text-accent-teal"
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    })

    // ── v2-a: the provider menu, Deep on every provider ──
    {
      const { page, errors, close } = await open("view=provider")
      await page.locator('[data-slot="fixture-trigger"]').click()
      const menu = page.getByRole("menu")
      await menu.waitFor()
      const rows = menu.locator('[data-slot="model-digest-row"]')
      assert.equal(await rows.count(), 7)
      assert.equal(await text(menu.locator('[data-slot="model-digest-header"]')), "Deep on Model Rank Score API key On your plan")
      const row = value => menu.locator(`[data-slot="model-digest-row"][data-value="${value}"]`)
      const cells = async value => Promise.all(["rank", "score", "api", "plan"].map(slot =>
        row(value).locator(`[data-slot="model-digest-${slot}"]`).count().then(n => n ? text(row(value).locator(`[data-slot="model-digest-${slot}"]`)) : null)))
      assert.deepEqual(await cells("claude-code"), ["#8", "82", "$4 / $20", "$0.09 / $0.47"])
      assert.deepEqual(await cells("antigravity"), ["#3", "93", "$3 / $15", "$0.06 / $0.31"])
      assert.deepEqual(await cells("codex"), ["#6", "86", "$2 / $10", "$0.10 / $0.50"])
      assert.deepEqual(await cells("venice"), ["–", "–", "$0.50 / $2.00", "–"])
      assert.deepEqual(await cells("muse-spark"), ["–", "–", "–", "–"])
      assert.deepEqual(await cells("ollama"), ["–", "–", "Free", "Free"])
      assert.deepEqual(await cells("opencode"), [null, null, null, null])
      assert.equal(await text(row("ollama").locator("span").nth(1)), "Qwen 3.8 27B · local")
      assert.equal(await text(row("opencode")), "OpenCode No Deep model")
      check("provider rows: values, unmapped dashes, local Free, a provider without the tier")

      const tealColor = await teal(page)
      assert.equal(await color(row("antigravity").locator('[data-slot="model-digest-rank"]')), tealColor)
      assert.equal(await color(row("antigravity").locator('[data-slot="model-digest-plan"]')), tealColor)
      for (const value of ["claude-code", "codex"]) {
        assert.notEqual(await color(row(value).locator('[data-slot="model-digest-rank"]')), tealColor)
        assert.notEqual(await color(row(value).locator('[data-slot="model-digest-plan"]')), tealColor)
      }
      assert.equal(await menu.locator("[data-best-rank]").count(), 1)
      assert.equal(await menu.locator("[data-lowest-plan]").count(), 1)
      check("best rank and lowest plan price are teal, once each")

      assert.equal(await row("claude-code").getAttribute("aria-checked"), "true")
      assert.equal(await row("opencode").getAttribute("aria-disabled"), "true")
      const footer = menu.locator('[data-slot="model-digest-footer"]')
      assert.equal(await text(footer.locator("span").first()), "Approximations. Per million tokens, in / out; plan price assumes a full week used.")
      const links = footer.getByRole("link")
      assert.deepEqual(await links.evaluateAll(all => all.map(link => [link.textContent.replace(/\(.*\)/, "").trim(), link.href, link.target, link.rel])), [
        ["BenchLM.ai", "https://benchlm.ai/", "_blank", "noopener noreferrer"],
        ["Wokey", "https://wokey.ai/claude-usage-limits", "_blank", "noopener noreferrer"],
      ])
      assert.ok(!(await text(menu)).includes("*"), "no asterisks")
      check("footer text is exact and both sources are new-tab links")

      // Hover Antigravity as the mockup does, then capture.
      await row("antigravity").hover()
      await shot(menu, "v2-a-provider-menu")

      // Keyboard: arrows move between rows, Enter selects.
      await row("claude-code").focus()
      await page.keyboard.press("ArrowDown")
      assert.ok(await row("antigravity").evaluate(el => el === document.activeElement))
      // Base UI keeps a disabled item focusable so it can be read out; Enter on it does nothing.
      await page.keyboard.press("End")
      assert.ok(await row("opencode").evaluate(el => el === document.activeElement))
      await page.keyboard.press("Enter")
      assert.ok(await menu.isVisible())
      assert.deepEqual(await page.evaluate(() => window.__selected), [])
      await page.keyboard.press("Home")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      await menu.waitFor({ state: "hidden" })
      assert.deepEqual(await page.evaluate(() => window.__selected), ["codex"])
      check("rows are keyboard-selectable menu items")
      assert.deepEqual(errors, [])
      await close()
    }

    // ── v2-b: the quality menu, every tier on Claude Code ──
    {
      const { page, errors, close } = await open("view=tier")
      await page.locator('[data-slot="fixture-trigger"]').click()
      const menu = page.getByRole("menu")
      await menu.waitFor()
      assert.equal(await text(menu.locator('[data-slot="model-digest-header"]')), "On Claude Code Rank Score API key On Claude Ultra")
      const rows = await menu.locator('[data-slot="model-digest-row"]').evaluateAll(all => all.map(row => row.innerText.replace(/\s+/g, " ").trim()))
      assert.deepEqual(rows, [
        "Fast Haiku 5.5 #47 63 $0.10 / $0.50 <$0.01 / $0.01",
        "Standard Sonnet 5.5 #15 77 $2 / $10 $0.05 / $0.23",
        "Deep Opus 5.5 #8 82 $4 / $20 $0.09 / $0.47",
        "Research Fable 5.2 #2 93 $8 / $40 $0.19 / $0.94",
      ])
      assert.equal(await menu.locator('[data-value="deep"]').getAttribute("aria-checked"), "true")
      assert.equal(await menu.locator("[data-best-rank], [data-lowest-plan]").count(), 0, "the tier menu highlights nothing, as in the mockup")
      assert.equal(await text(menu.locator('[data-slot="model-digest-footer"] > span').first()), "Approximations. Per million tokens, in / out.")
      await menu.locator('[data-value="deep"]').hover()
      await shot(menu, "v2-b-quality-menu")
      check("tier rows: plan label header, <$0.01, exact footer, no highlight")
      assert.deepEqual(errors, [])
      await close()
    }

    // ── v2-c: the Info modal's Settings tab ──
    const openModal = async page => {
      await page.locator('[data-slot="session-info-trigger"]').click()
      await page.locator('[data-slot="session-info-settings"]').waitFor()
    }
    const settingsHtml = page => page.locator('[data-slot="session-info-settings"]').evaluate(el => el.outerHTML)
    const heroHtml = page => page.locator('[data-slot="session-info-hero"]').evaluate(el => el.outerHTML)

    for (const phone of [false, true]) {
      const { page, errors, close } = await open("view=modal", { phone })
      await openModal(page)
      const details = page.locator('[data-slot="model-digest-details"]')
      await details.waitFor()
      assert.equal(await text(page.locator('[data-slot="model-digest-rank-badge"]')), "#8")
      assert.ok((await text(page.locator('[data-slot="session-info-chips"]'))).startsWith("Claude Code · Opus 5.5 #8"))
      assert.equal(await text(details.locator("h3")), "Opus 5.5")
      assert.equal(await text(details.locator("h3 + span")), "Approximations · Sources: BenchLM.ai (opens in a new tab) · Wokey (opens in a new tab)")
      const rankTile = details.locator('[data-slot="model-digest-rank-tile"]')
      assert.equal(await text(rankTile.locator('[data-slot="model-digest-score-line"]')), "Score 82 · likely 78–86")
      assert.ok((await text(rankTile)).includes("#8 of 224"))
      assert.deepEqual(await rankTile.locator('[data-slot="model-digest-category"]').evaluateAll(all => all.map(el => el.innerText.replace(/\s+/g, " ").trim())),
        ["Coding 88 #6", "Agentic 87 #7", "Reasoning 81 #9"])
      const priceTile = details.locator('[data-slot="model-digest-price-tile"]')
      assert.equal(await text(priceTile.locator('[data-slot="model-digest-api-price"]')), "API key $4.00 / $20.00")
      assert.equal(await text(priceTile.locator('[data-slot="model-digest-plan-price"]')), "Claude Ultra, full week $0.09 / $0.47")
      assert.equal(await text(priceTile.locator('[data-slot="model-digest-pace-price"]')), "At your pace $0.14 / $0.69")
      assert.equal(await text(priceTile.locator('[data-slot="model-digest-pace"]')), "66% of this week used Resets tonight 21:00")
      check(`${phone ? "phone" : "desktop"}: hero badge, rank tile, price tile`)

      const others = page.locator('[data-slot="model-digest-other-providers"]')
      assert.equal(await text(others.locator("h3")), "Deep on your other providers")
      assert.deepEqual(await others.locator('[data-slot="model-digest-other-row"]').evaluateAll(all => all.map(el => el.dataset.value)),
        ["antigravity", "codex", "venice", "muse-spark", "ollama"])
      const tealColor = await teal(page)
      const other = value => others.locator(`[data-slot="model-digest-other-row"][data-value="${value}"]`)
      assert.equal(await color(other("antigravity").locator('[data-slot="model-digest-rank"]')), tealColor)
      assert.equal(await color(other("antigravity").locator('[data-slot="model-digest-plan"]')), tealColor)
      assert.equal(await text(other("ollama").locator('[data-slot="model-digest-plan"]')), "Free")
      assert.equal(await others.locator('[data-slot="model-digest-switch"]').count(), 5)
      check(`${phone ? "phone" : "desktop"}: other providers with teal best rank and plan, Switch on each`)

      // Layout: tiles side by side on desktop and stacked on a phone; the phone table drops Score.
      const [rankBox, priceBox] = await Promise.all([rankTile.boundingBox(), priceTile.boundingBox()])
      if (phone) assert.ok(Math.abs(rankBox.x - priceBox.x) < 1 && priceBox.y > rankBox.y, "tiles stack")
      else assert.ok(Math.abs(rankBox.y - priceBox.y) < 1 && priceBox.x > rankBox.x, "tiles side by side")
      assert.equal(await other("codex").locator('[data-slot="model-digest-score"]').isVisible(), !phone)
      const fits = await page.evaluate(() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]').getBoundingClientRect()
        return [...document.querySelectorAll('[data-slot^="model-digest"] *')].every(item => {
          const box = item.getBoundingClientRect()
          return box.width === 0 || (box.left >= dialog.left - 0.5 && box.right <= dialog.right + 0.5)
        }) && document.documentElement.scrollWidth <= window.innerWidth
      })
      assert.ok(fits, "nothing sticks out of the dialog")
      const dialogWidth = await page.locator('[data-slot="dialog-content"]').evaluate(el => el.getBoundingClientRect().width)
      if (!phone) assert.ok(Math.abs(dialogWidth - 760) <= 1, "dialog width " + dialogWidth)
      check(`${phone ? "phone" : "desktop"}: layout fits, ${phone ? "tiles stack and Score drops" : "760 px wide"}`)

      // Screenshots: the real fixed-height modal scrolled to the digest, and the whole tab unclipped.
      const dialog = page.locator('[data-slot="dialog-content"]')
      const suffix = phone ? "phone" : "desktop"
      await shot(dialog, `v2-c-session-info-${suffix}-top`)
      await details.evaluate(el => el.scrollIntoView({ block: "start" }))
      await shot(dialog, `v2-c-session-info-${suffix}-scrolled`)
      await page.locator('[data-slot="session-stats-scroll"]').evaluate(el => { el.style.height = "auto"; el.style.overflow = "visible" })
      await page.setViewportSize({ width: phone ? 390 : 1280, height: 1500 })
      await shot(dialog, `v2-c-session-info-${suffix}-full`)
      await page.locator('[data-slot="session-stats-scroll"]').evaluate(el => { el.style.height = ""; el.style.overflow = "" })

      // Switch goes through the inference settings client; while it saves, the buttons wait and
      // only the existing queued line appears.
      if (!phone) {
        await other("codex").locator('[data-slot="model-digest-switch"]').click()
        assert.equal(await other("antigravity").locator('[data-slot="model-digest-switch"]').isDisabled(), true)
        await page.getByRole("status").filter({ hasText: "Codex queued" }).waitFor()
        assert.deepEqual(await page.evaluate(() => window.__inferenceChanges), [{ provider: "codex" }])
        await page.waitForFunction(() => !document.querySelector('[data-slot="model-digest-switch"]:disabled'))
        check("Switch selects the provider through the inference settings client")
      }
      assert.deepEqual(errors, [])
      await close()
    }

    // ── Without a client, or when it fails: today's modal, unchanged ──
    {
      const html = {}
      for (const mode of ["none", "fail"]) {
        const { page, errors, close } = await open("view=modal&digest=" + mode)
        await openModal(page)
        await page.locator('[data-slot="session-info-provider"]').waitFor()
        await page.locator('[data-slot="session-info-model"] button').filter({ hasText: "Claude Opus 5.5" }).waitFor()
        if (mode === "fail") await page.waitForFunction(() => window.__digestLoads === 1)
        await page.waitForTimeout(50)
        assert.equal(await page.locator('[data-slot^="model-digest"]').count(), 0)
        html[mode] = { settings: await settingsHtml(page), hero: await heroHtml(page) }
        assert.deepEqual(errors, [])
        await close()
      }
      assert.equal(html.fail.settings, html.none.settings)
      assert.equal(html.fail.hero, html.none.hero)
      assert.ok(!html.none.hero.includes("#8"))
      check("no client and a failed load render the same Settings tab and hero, with nothing of the digest")
    }

    // ── Loaded once per open, aborted on close ──
    {
      const { page, errors, close } = await open("view=modal&digest=slow")
      await openModal(page)
      await page.keyboard.press("Escape")
      await page.locator('[data-slot="session-info-settings"]').waitFor({ state: "detached" })
      assert.deepEqual(await page.evaluate(() => [window.__digestLoads, window.__digestAborts]), [1, 1])
      await openModal(page)
      await page.locator('[data-slot="model-digest-details"]').waitFor()
      await page.getByRole("tab", { name: "Usage" }).click()
      await page.getByRole("tab", { name: "Settings" }).click()
      assert.deepEqual(await page.evaluate(() => [window.__digestLoads, window.__digestAborts]), [2, 1])
      assert.deepEqual(errors, [])
      await close()
      check("the digest loads once per open and the request is aborted on close")
    }

    // ── Without an inference settings client there is nothing to switch with ──
    {
      const { page, errors, close } = await open("view=modal&inference=none")
      await openModal(page)
      await page.locator('[data-slot="model-digest-other-providers"]').waitFor()
      assert.equal(await page.locator('[data-slot="model-digest-switch"]').count(), 0)
      assert.deepEqual(errors, [])
      await close()
      check("Switch is hidden without an inference settings client")
    }

    for (const name of checks) console.log("ok - " + name)
    console.log("screenshots: " + shots)
  } finally {
    await browser?.close()
    await server.close()
  }
}

function phosphorCss(dir) {
  if (!dir) return null
  const css = fs.readFileSync(path.join(dir, "style.css"), "utf8")
  const font = fs.readFileSync(path.join(dir, "Phosphor-Bold.woff2")).toString("base64")
  return css.replace(/src:[^;]+;/, `src: url(data:font/woff2;base64,${font}) format("woff2");`)
}

main().catch(error => { console.error(error); process.exit(1) })
