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
      for (const value of ["antigravity", "codex"]) {
        assert.notEqual(await color(row(value).locator('[data-slot="model-digest-rank"]')), tealColor)
        assert.notEqual(await color(row(value).locator('[data-slot="model-digest-plan"]')), tealColor)
      }
      check("no row is singled out: only the selected row takes a colour")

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
      assert.equal(await text(menu.locator('[data-slot="model-digest-footer"] > span').first()), "Approximations. Per million tokens, in / out.")
      await menu.locator('[data-value="deep"]').hover()
      await shot(menu, "v2-b-quality-menu")
      check("tier rows: plan label header, <$0.01, exact footer, no highlight")
      assert.deepEqual(errors, [])
      await close()
    }

    // ── v3: the Info modal's Settings tab ──
    const openModal = async page => {
      await page.locator('[data-slot="session-info-trigger"]').click()
      await page.locator('[data-slot="session-info-settings"]').waitFor()
    }
    const settingsHtml = page => page.locator('[data-slot="session-info-settings"]').evaluate(el => el.outerHTML)
    const heroHtml = page => page.locator('[data-slot="session-info-hero"]').evaluate(el => el.outerHTML)
    const openSetting = async (page, name) => {
      await page.locator(`[data-slot="session-info-${name}"] button`).first().click()
      const menu = page.getByRole("menu")
      await menu.waitFor()
      return menu
    }
    const closeMenu = async (page, menu) => {
      await page.keyboard.press("Escape")
      await menu.waitFor({ state: "hidden" })
    }

    for (const phone of [false, true]) {
      const { page, errors, close } = await open("view=modal", { phone })
      await openModal(page)
      const details = page.locator('[data-slot="model-digest-details"]')
      await details.waitFor()
      assert.equal(await text(page.locator('[data-slot="model-digest-rank-badge"]')), "#8")
      assert.ok((await text(page.locator('[data-slot="session-info-chips"]'))).startsWith("Claude Code · Opus 5.5 #8"))
      assert.equal(await text(details.locator("h3")), "Opus 5.5")
      assert.equal(await text(details.locator("h3 + span")), "Approximations · Sources: BenchLM.ai (opens in a new tab) · Wokey (opens in a new tab)")
      const card = details.locator('[data-slot="model-digest-card"]')
      assert.equal(await card.count(), 1)
      assert.equal(await details.locator('[data-slot="model-digest-rank-tile"], [data-slot="model-digest-price-tile"]').count(), 0, "one card, not two tiles")
      const rank = card.locator('[data-slot="model-digest-rank"]')
      const categories = card.locator('[data-slot="model-digest-categories"]')
      const price = card.locator('[data-slot="model-digest-price"]')
      assert.equal(await text(rank), "#8 of 224 Score 82 · likely 78–86")
      assert.equal(await card.locator('[data-slot="model-digest-score-line"]').evaluate(el => getComputedStyle(el).whiteSpace), "nowrap")
      assert.deepEqual(await categories.locator('[data-slot="model-digest-category"]').evaluateAll(all => all.map(el => el.innerText.replace(/\s+/g, " ").trim())),
        ["Coding 88 #6", "Agentic 87 #7", "Reasoning 81 #9"])
      assert.equal(await text(price.locator('[data-slot="model-digest-price-label"]')), "Claude Ultra · per M, in / out")
      assert.equal(await text(price.locator('[data-slot="model-digest-price-headline"]')), "$0.09 / $0.47")
      assert.equal(await text(price.locator('[data-slot="model-digest-api-price"]')), "API key $4 / $20")
      assert.equal(await price.evaluate(el => getComputedStyle(el).textAlign), "right")
      assert.equal(await page.locator('[data-slot="model-digest-other-providers"], [data-slot="model-digest-switch"], [data-slot="model-digest-other-row"]').count(), 0,
        "no other-providers section")
      check(`${phone ? "phone" : "desktop"}: one card with rank, categories and price; no other providers`)

      const [rankBox, categoriesBox, priceBox] = await Promise.all([rank.boundingBox(), categories.boundingBox(), price.boundingBox()])
      if (phone) {
        // Rank and price share the first row; the categories run full width under both.
        assert.ok(priceBox.x > rankBox.x + rankBox.width && Math.abs(priceBox.y - rankBox.y) < 12, "rank and price side by side")
        assert.ok(categoriesBox.y >= Math.max(rankBox.y + rankBox.height, priceBox.y + priceBox.height), "categories below")
        assert.ok(categoriesBox.x <= rankBox.x + 0.5 && categoriesBox.x + categoriesBox.width >= priceBox.x + priceBox.width - 0.5, "categories span the card")
      } else {
        assert.ok(rankBox.x < categoriesBox.x && categoriesBox.x + categoriesBox.width <= priceBox.x, "three columns in order")
        assert.deepEqual(await card.evaluate(el => {
          const columns = getComputedStyle(el).gridTemplateColumns.split(" ")
          return [columns.length, columns[0], columns[2]]
        }), [3, "144px", "184px"])
        assert.deepEqual(await categories.evaluate(el => [getComputedStyle(el).borderLeftWidth, getComputedStyle(el).borderRightWidth]), ["1px", "1px"])
      }
      const fits = await page.evaluate(() => {
        const dialog = document.querySelector('[data-slot="dialog-content"]').getBoundingClientRect()
        return [...document.querySelectorAll('[data-slot^="model-digest"] *')].every(item => {
          const box = item.getBoundingClientRect()
          return box.width === 0 || (box.left >= dialog.left - 0.5 && box.right <= dialog.right + 0.5)
        }) && document.documentElement.scrollWidth <= window.innerWidth
      })
      assert.ok(fits, "nothing sticks out of the dialog")
      const dialogWidth = await page.locator('[data-slot="dialog-content"]').evaluate(el => el.getBoundingClientRect().width)
      if (!phone) assert.ok(Math.abs(dialogWidth - 760) <= 2, "dialog width " + dialogWidth) // subpixel layout lands within a pixel or so
      check(`${phone ? "phone" : "desktop"}: card layout ${phone ? "stacks the categories under rank and price" : "is three columns, 760 px dialog"}`)

      const dialog = page.locator('[data-slot="dialog-content"]')
      const suffix = phone ? "phone" : "desktop"
      await details.evaluate(el => el.scrollIntoView({ block: "end" }))
      await shot(dialog, `v3-settings-card-${suffix}`)
      assert.deepEqual(errors, [])
      await close()
    }

    // ── Card variants: no plan, local, no benchmark, estimated ──
    {
      const { page, errors, close } = await open("view=card")
      const card = page.locator('[data-slot="model-digest-card"]')
      const variant = async name => {
        await page.goto(`${server.resolvedUrls.local[0]}?view=card&variant=${name}`)
        await card.waitFor()
        const part = slot => card.locator(`[data-slot="model-digest-${slot}"]`)
        return {
          label: await part("price-label").count() ? await text(part("price-label")) : null,
          headline: await part("price-headline").count() ? await text(part("price-headline")) : null,
          api: await part("api-price").count() ? await text(part("api-price")) : null,
          ranked: await part("rank").count() + await part("categories").count(),
          score: await part("score-line").count() ? await text(part("score-line")) : null,
        }
      }
      assert.deepEqual(await variant("noplan"), { label: "API key · per M, in / out", headline: "$4 / $20", api: null, ranked: 2, score: "Score 82 · likely 78–86" })
      assert.deepEqual(await variant("local"), { label: "Runs locally", headline: "Free", api: null, ranked: 2, score: "Score 82 · likely 78–86" })
      assert.deepEqual(await variant("nobench"), { label: "Claude Ultra · per M, in / out", headline: "$0.09 / $0.47", api: "API key $4 / $20", ranked: 0, score: null })
      assert.equal(await card.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length), 1, "the price column alone")
      assert.equal((await variant("estimated")).score, "Score 82 · likely 78–86 · estimated")
      assert.deepEqual(errors, [])
      await close()
      check("card: API key headline without a plan, Free when local, price alone without a benchmark, estimated noted")
    }

    // ── Settings' Provider dropdown: the digest menu for the session's tier ──
    {
      const { page, errors, close } = await open("view=modal")
      await openModal(page)
      await page.locator('[data-slot="model-digest-details"]').waitFor()
      const menu = await openSetting(page, "provider")
      const digestMenu = menu.locator('[data-slot="model-digest-menu"][data-mode="provider"]')
      assert.equal(await digestMenu.count(), 1)
      assert.equal(await text(digestMenu.locator('[data-slot="model-digest-header"]')), "Deep on Model Rank Score API key On your plan")
      assert.equal(await digestMenu.locator('[data-slot="model-digest-row"]').count(), 7)
      assert.equal(await menu.locator('[data-slot="model-digest-row"][data-value="claude-code"]').getAttribute("aria-checked"), "true")
      assert.equal(await text(menu.locator('[data-slot="model-digest-row"][data-value="codex"]')), "Codex GPT-6.2 Sol #6 86 $2 / $10 $0.10 / $0.50")
      const width = await page.locator('[data-slot="dropdown-menu-content"]').evaluate(el => el.getBoundingClientRect().width)
      assert.ok(Math.abs(width - 600) <= 1, "menu width " + width)
      await menu.locator('[data-slot="model-digest-row"][data-value="antigravity"]').hover()
      await page.screenshot({ path: path.join(shots, "v3-settings-provider-menu.png"), animations: "disabled" })
      await menu.locator('[data-slot="model-digest-row"][data-value="codex"]').click()
      await menu.waitFor({ state: "hidden" })
      await page.waitForFunction(() => typeof window.__finishInferenceChange === "function")
      assert.deepEqual(await page.evaluate(() => window.__inferenceChanges), [{ provider: "codex" }])
      await page.evaluate(() => window.__finishInferenceChange())
      await page.getByRole("status").filter({ hasText: "Codex queued" }).waitFor()
      assert.deepEqual(errors, [])
      await close()
      check("Settings' Provider dropdown is the digest menu; choosing Codex goes through the inference settings client")
    }

    // ── Settings' Quality dropdown: the tier menu for the session's provider ──
    {
      const { page, errors, close } = await open("view=modal")
      await openModal(page)
      await page.locator('[data-slot="model-digest-details"]').waitFor()
      const menu = await openSetting(page, "quality")
      const digestMenu = menu.locator('[data-slot="model-digest-menu"][data-mode="tier"]')
      assert.equal(await digestMenu.count(), 1)
      assert.equal(await text(digestMenu.locator('[data-slot="model-digest-header"]')), "On Claude Code Rank Score API key On Claude Ultra")
      assert.deepEqual(await digestMenu.locator('[data-slot="model-digest-row"]').evaluateAll(all => all.map(el => el.dataset.value)),
        ["fast", "standard", "deep", "research"])
      assert.equal(await menu.locator('[data-slot="model-digest-row"][data-value="deep"]').getAttribute("aria-checked"), "true")
      await menu.locator('[data-slot="model-digest-row"][data-value="research"]').hover()
      await page.screenshot({ path: path.join(shots, "v3-settings-quality-menu.png"), animations: "disabled" })
      await menu.locator('[data-slot="model-digest-row"][data-value="research"]').click()
      await menu.waitFor({ state: "hidden" })
      assert.deepEqual(await page.evaluate(() => window.__configChanges), [{ qualityTier: "research" }])
      assert.deepEqual(errors, [])
      await close()
      check("Settings' Quality dropdown is the tier menu; choosing a tier calls onConfigChange({ qualityTier })")
    }

    // ── A menu whose fixed side the digest doesn't cover keeps its plain list ──
    {
      const { page, errors, close } = await open("view=modal&tier=max")
      await openModal(page)
      await page.locator('[data-slot="model-digest-details"]').waitFor()
      const providers = await openSetting(page, "provider")
      assert.equal(await providers.locator('[data-slot="model-digest-menu"]').count(), 0)
      assert.equal(await providers.getByRole("menuitemradio").count(), 7)
      await closeMenu(page, providers)
      const tiers = await openSetting(page, "quality")
      assert.equal(await tiers.locator('[data-slot="model-digest-menu"][data-mode="tier"]').count(), 1)
      await closeMenu(page, tiers)
      assert.deepEqual(errors, [])
      await close()
      check("the Provider menu falls back to the plain list when the digest has nothing for the session's tier")
    }

    // ── Without a client, or when it fails: today's Settings tab and dropdowns, unchanged ──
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
        for (const name of ["provider", "quality"]) {
          const menu = await openSetting(page, name)
          assert.equal(await menu.locator('[data-slot^="model-digest"]').count(), 0)
          assert.ok(await menu.getByRole("menuitemradio").count() > 0)
          html[mode][name] = await page.locator('[data-slot="dropdown-menu-content"]').evaluate(el => el.outerHTML)
          await closeMenu(page, menu)
        }
        assert.deepEqual(errors, [])
        await close()
      }
      for (const part of ["settings", "hero", "provider", "quality"]) assert.equal(html.fail[part], html.none[part], part)
      assert.ok(!html.none.hero.includes("#8"))
      check("no client and a failed load render the same Settings tab, hero and dropdowns, with nothing of the digest")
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

    for (const name of checks) console.log("ok - " + name)
    console.log("screenshots: " + shots)
  } finally {
    await browser?.close()
    await server.close()
  }
}

// Phosphor's bold glyph rules and font from PHOSPHOR_BOLD_DIR: either the package's bold folder
// (style.css) or a built app's assets folder (hashed CSS bundles and Phosphor-Bold-*.woff2).
function phosphorCss(dir) {
  if (!dir) return null
  const files = fs.readdirSync(dir)
  const font = files.find(name => /^Phosphor-Bold.*\.woff2$/.test(name))
  const sheets = files.includes("style.css") ? ["style.css"] : files.filter(name => name.endsWith(".css"))
  const rules = [...new Set(sheets.flatMap(name =>
    fs.readFileSync(path.join(dir, name), "utf8").match(/[^{}]*\.ph-bold[^{}]*\{[^{}]*\}/g) ?? []).map(rule => rule.trim()))]
  if (!font || !rules.length) throw new Error("No Phosphor bold font or rules in " + dir)
  const data = fs.readFileSync(path.join(dir, font)).toString("base64")
  return `@font-face{font-family:"Phosphor-Bold";src:url(data:font/woff2;base64,${data}) format("woff2");font-display:block}\n` + rules.join("\n")
}

main().catch(error => { console.error(error); process.exit(1) })
