const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Mounted fixture for the model digest: the shared provider and quality picker rows inside a real
// dropdown, the Info modal's hero badge, Settings dropdowns and Usage tab model card, with and
// without the client, and the Usage tab's share of the subscription (the v4 mockup).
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

    // ── An agent the digest doesn't know: offered on its own model, with nothing invented ──
    {
      const { page, errors, close } = await open("view=provider&agents")
      await page.locator('[data-slot="fixture-trigger"]').click()
      const row = value => page.getByRole("menu").locator(`[data-slot="model-digest-row"][data-value="${value}"]`)
      await row("deep-only").waitFor()
      assert.equal(await text(row("switched-off")), "Switched off No Deep model")
      assert.equal(await row("switched-off").getAttribute("aria-disabled"), "true")
      assert.equal(await text(row("deep-only")), "Deep only Devstral – – – –")
      await shot(page.getByRole("menu"), "extension-agents")
      await row("deep-only").click()
      assert.deepEqual(await page.evaluate(() => window.__selected), ["deep-only"])
      await page.locator('[data-slot="fixture-trigger"]').click()
      assert.equal(await row("deep-only").getAttribute("aria-checked"), "true")
      assert.deepEqual(errors, [])
      check("an agent the digest doesn't know is picked on its own model; one without a model stays grey")
      await close()
    }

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
      assert.deepEqual(await cells("venice"), ["#25", "71", "$0.33 / $1.32", "–"])
      assert.equal(await text(row("venice").locator('[data-slot="model-digest-base"]')), "Base model")
      assert.equal(await menu.locator('[data-slot="model-digest-base"]').count(), 1)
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

    {
      const { page, errors, close } = await open("view=provider", { phone: true })
      await page.locator('[data-slot="fixture-trigger"]').click()
      const menu = page.getByRole("menu")
      await menu.waitFor()
      const cost = id => menu.locator(`[data-value="${id}"] [data-slot="model-digest-cost"]`)
      assert.equal(await text(cost("venice")), "$0.33 / $1.32")
      assert.equal(await text(cost("codex")), "$0.10 / $0.50")
      assert.equal(await text(cost("ollama")), "Free")
      assert.equal(await text(cost("muse-spark")), "–")
      assert.ok(await menu.locator('[data-slot="model-digest-base"]').isVisible())
      assert.ok(await cost("venice").evaluate(el => el.clientWidth >= el.scrollWidth))
      await shot(menu, "provider-phone")
      await page.goto(`${server.resolvedUrls.local[0]}?view=tier&provider=venice`)
      await page.locator('[data-slot="fixture-trigger"]').click()
      await menu.waitFor()
      assert.equal(await text(cost("fast")), "$0.165 / $0.55")
      assert.equal(await text(cost("deep")), "$0.33 / $1.32")
      assert.equal(await menu.locator('[data-slot="model-digest-base"]').count(), 2)
      assert.ok(await cost("fast").evaluate(el => el.clientWidth >= el.scrollWidth))
      await shot(menu, "tier-phone")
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

    // ── v3: the model card, now on the Info modal's Usage tab ──
    const openModal = async (page, slot = "session-info-settings") => {
      await page.locator('[data-slot="session-info-trigger"]').click()
      await page.locator(`[data-slot="${slot}"]`).waitFor()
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
      const { page, errors, close } = await open("view=modal&tab=usage", { phone })
      await openModal(page, "session-info-usage")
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
      await shot(dialog, `v3-usage-model-card-${suffix}`)
      assert.deepEqual(errors, [])
      await close()
    }

    {
      const { page, errors, close } = await open("view=modal&tab=usage&variant=base", { phone: true })
      await openModal(page, "session-info-usage")
      const badge = page.locator('[data-slot="model-digest-rank-badge"]')
      await badge.waitFor()
      assert.equal(await text(badge), "Base model #25")
      assert.match(await text(page.locator('[data-slot="model-digest-rank"]')), /Base model · DeepSeek V4.1 Flash 1017/)
      assert.equal(await text(page.locator('[data-slot="model-digest-price-headline"]')), "$0.33 / $1.32")
      await shot(page.getByRole("dialog"), "usage-base-phone")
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
      await page.locator('[data-slot="model-digest-rank-badge"]').waitFor()
      assert.equal(await page.locator('[data-slot="session-info-settings"] [data-slot="model-digest-details"]').count(), 0,
        "the model card moved to Usage")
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
      await page.locator('[data-slot="model-digest-rank-badge"]').waitFor()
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
      await page.locator('[data-slot="model-digest-rank-badge"]').waitFor()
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
      await page.locator('[data-slot="model-digest-rank-badge"]').waitFor()
      await page.getByRole("tab", { name: "Usage" }).click()
      await page.getByRole("tab", { name: "Settings" }).click()
      assert.deepEqual(await page.evaluate(() => [window.__digestLoads, window.__digestAborts]), [2, 1])
      assert.deepEqual(errors, [])
      await close()
      check("the digest loads once per open and the request is aborted on close")
    }

    // ── v4: the Usage tab, the discussion's share of the subscription ──
    const usageCard = page => page.locator('[data-slot="discussion-usage"]')
    const rows = (page, slot) => usageCard(page).locator(`[data-slot="${slot}"]`).evaluateAll(all => all.map(el => el.innerText.replace(/\s+/g, " ").trim()))
    const primary = async page => page.evaluate(() => {
      const probe = document.createElement("span")
      probe.className = "text-primary"
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    })
    const openUsage = async (query, slot = "discussion-usage-source") => {
      const opened = await open("view=usage&" + query)
      await openModal(opened.page, "session-info-usage")
      if (slot) await opened.page.locator(`[data-slot="${slot}"]`).waitFor()
      return opened
    }
    const sections = page => page.locator('[data-slot="session-info-usage"] > div').evaluateAll(all => all.map(el => el.dataset.slot))

    {
      const { page, errors, close } = await openUsage("usage=mockup")
      const card = usageCard(page)
      assert.equal(await text(card.locator("h3")), "This discussion, with its delegations")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-source"]')), "Approximation · Plan value: Wokey (opens in a new tab)")
      assert.equal(await card.locator('[data-slot="discussion-usage-source"] a').getAttribute("href"), "https://wokey.ai/claude-usage-limits")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-plan"]')), "≈ 2.3% of a Claude Ultra week")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-total"]')), "$45.95 at API prices")
      assert.deepEqual(await rows(page, "discussion-usage-current"), ["This session Opus 5.5 $21.23 1.1%"])
      assert.deepEqual(await rows(page, "discussion-usage-delegated"), ["Delegated · 4 sessions $24.72 1.3%"])
      assert.deepEqual(await rows(page, "discussion-usage-delegated-session"), [
        "Model Digest Endpoint with BenchLM Ranks Opus 5.5 $11.59 0.6%",
        "Wire model digest into Code worktree Opus 5.5 $4.87 0.2%",
        "Model digest UI component work Opus 5.5 $4.72 0.2%",
        "Wire model digest into new-discussion picker Opus 5.5 $3.54 0.2%",
      ])
      assert.equal(await card.locator('[data-slot="discussion-usage-notes"]').count(), 0)
      check("v4 Usage card: ≈ 2.3% of a Claude Ultra week, $45.95, the mockup's rows and Wokey credit")

      const link = card.locator('[data-slot="discussion-usage-delegated-session"] a').first()
      assert.equal(await link.getAttribute("href"), "#/sessions/model-digest-endpoint-with-benchlm-ranks")
      const tealColor = await teal(page)
      assert.equal(await color(link), await primary(page), "links use the primary link style")
      for (const slot of ["discussion-usage-plan", "discussion-usage-total", "discussion-usage-current", "discussion-usage-delegated"]) {
        assert.notEqual(await color(card.locator(`[data-slot="${slot}"] span`).first()), tealColor, slot + " has no teal accent")
      }
      check("v4 delegated sessions link out in the primary link colour; no teal accents")

      const plan = page.locator('[data-slot="provider-usage"]')
      assert.equal(await text(plan.locator("h3")), "Claude Ultra")
      assert.equal(await text(plan.locator('[data-slot="provider-usage-plan-summary"]')), "$200 a month · ≈ $1,974 of API use a week")
      assert.equal(await text(plan.locator("[data-provider-usage-window]")), "Weekly 95% left 5% used Resets Fri 25 Dec, 21:00")
      assert.deepEqual(await sections(page), ["discussion-usage", "provider-usage", "model-digest-details", "session-info-session-stats", "session-info-prompt-cache"])
      const statsSection = page.locator('[data-slot="session-info-session-stats"]')
      assert.equal(await text(statsSection.locator("h3")), "This session")
      assert.equal(await text(statsSection.locator("h3 + span")), "Context 18%")
      assert.ok(!(await text(statsSection)).includes("Cost"), "no cost tile")
      assert.ok(!(await text(statsSection)).includes("$"), "no dollars among the session stats")
      assert.equal(await text(page.locator('[data-slot="model-digest-details"] h3')), "Opus 5.5")
      check("v4 Usage order: share card, Claude Ultra windows with price and weekly value, model card, session stats, prompt cache")

      // The whole tab in one picture: a tall viewport and the scroll area at its natural height.
      await page.setViewportSize({ width: 1280, height: 1900 })
      await page.locator('[data-slot="session-stats-scroll"]').evaluate(el => { el.style.height = "auto" })
      await shot(page.locator('[data-slot="dialog-content"]'), "v4-a-usage-tab")
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.getByRole("tab", { name: "Overview" }).click()
      const tile = page.locator('[data-slot="session-info-tile-usage"]')
      await tile.waitFor()
      assert.ok((await text(tile)).startsWith("Usage ≈ 2.3% of a Claude Ultra week $45.95 at API prices · 4 delegations"), await text(tile))
      assert.ok((await text(tile)).endsWith("95% left · Weekly"))
      await shot(tile, "v4-b-overview-tile")
      check("v4 Overview tile: ≈ 2.3% of a Claude Ultra week, $45.95 at API prices · 4 delegations, the weekly bar")
      assert.deepEqual(errors, [])
      await close()
    }

    {
      const { page, errors, close } = await openUsage("usage=mixed")
      const card = usageCard(page)
      assert.deepEqual(await card.locator('[data-slot="discussion-usage-plan"]').evaluateAll(all => all.map(el => [el.dataset.plan, el.innerText.replace(/\s+/g, " ").trim()])),
        [["claude-max-20x", "≈ 1.1% of a Claude Ultra week"], ["chatgpt-pro", "≈ 0.6% of a ChatGPT Pro week"]])
      assert.equal(await text(card.locator('[data-slot="discussion-usage-api-key"]')), "$0.84 paid on API keys")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-total"]')), "$28.07 at API prices")
      assert.deepEqual(await rows(page, "discussion-usage-delegated"), ["Delegated · 2 sessions $6.84"], "different plans don't add up to one percent")
      assert.deepEqual(await rows(page, "discussion-usage-delegated-session"), [
        "Port the digest client to Codex GPT-6.2 Sol $6.00 0.6%",
        "Translate the release notes DeepSeek V4.1 Flash, uncensored $0.84",
      ])
      assert.equal(await card.locator('[data-slot="discussion-usage-delegated-session"] a').count(), 1, "no link without an href")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-notes"]')), "Includes estimated costs. No cost yet for 1 session.")
      await page.locator('[data-slot="session-stats-scroll"]').evaluate(el => el.scrollTop = 0)
      await shot(card, "v4-c-mixed-plans")
      await page.getByRole("tab", { name: "Overview" }).click()
      assert.ok((await text(page.locator('[data-slot="session-info-tile-usage"]'))).startsWith(
        "Usage ≈ 1.1% of a Claude Ultra week ≈ 0.6% of a ChatGPT Pro week · $28.07 at API prices · 2 delegations"))
      await shot(page.locator('[data-slot="session-info-tile-usage"]'), "v4-c-mixed-overview-tile")
      assert.deepEqual(errors, [])
      await close()
      check("v4 mixed plans: a line per plan, API-key spend in dollars, estimates and unavailable noted quietly")
    }

    {
      const { page, errors, close } = await openUsage("usage=own")
      const card = usageCard(page)
      assert.equal(await text(card.locator("h3")), "This session")
      assert.equal(await text(card.locator('[data-slot="discussion-usage-plan"]')), "≈ 1.1% of a Claude Ultra week")
      assert.deepEqual(await rows(page, "discussion-usage-current"), ["This session Opus 5.5 $21.23 1.1%"])
      assert.equal(await card.locator('[data-slot="discussion-usage-delegated"]').count(), 0)
      assert.equal(await text(page.locator('[data-slot="session-info-session-stats"] h3')), "Activity")
      await page.getByRole("tab", { name: "Overview" }).click()
      assert.ok((await text(page.locator('[data-slot="session-info-tile-usage"]'))).startsWith("Usage ≈ 1.1% of a Claude Ultra week $21.23 at API prices 95% left"))
      assert.deepEqual(errors, [])
      await close()
      check("v4 without discussionUsage (Code): This session alone, from the session's own stats")
    }

    {
      for (const mode of ["none", "fail"]) {
        const { page, errors, close } = await openUsage("usage=mockup&digest=" + mode, "discussion-usage")
        if (mode === "fail") await page.waitForFunction(() => window.__digestLoads === 1)
        const card = usageCard(page)
        assert.equal(await card.getAttribute("data-plans"), "0")
        assert.equal(await card.locator('[data-slot="discussion-usage-source"], [data-slot="discussion-usage-plan"], [data-slot="discussion-usage-percent"]').count(), 0)
        assert.equal(await text(card.locator('[data-slot="discussion-usage-total"]')), "$45.95 at API prices")
        assert.deepEqual(await rows(page, "discussion-usage-current"), ["This session claude-opus-5-5 $21.23"])
        assert.deepEqual(await rows(page, "discussion-usage-delegated"), ["Delegated · 4 sessions $24.72"])
        assert.equal(await text(page.locator('[data-slot="provider-usage"] h3')), "Subscription usage")
        assert.equal(await page.locator('[data-slot="model-digest-details"]').count(), 0)
        await page.getByRole("tab", { name: "Overview" }).click()
        assert.ok((await text(page.locator('[data-slot="session-info-tile-usage"]'))).startsWith("Usage $45.95 at API prices · 4 delegations"))
        assert.deepEqual(errors, [])
        await close()
      }
      check("v4 without a digest client, or when it fails: dollars only, no shares, no source note")
    }

    {
      const { page, errors, close } = await openUsage("usage=loading", "discussion-usage-loading")
      assert.equal(await text(page.locator('[data-slot="discussion-usage-loading"]')), "Loading delegated sessions")
      await page.getByRole("tab", { name: "Overview" }).click()
      assert.ok((await text(page.locator('[data-slot="session-info-tile-usage"]'))).startsWith("Usage $21.23 · 7h 40m 95% left"))
      await close()
      const failed = await openUsage("usage=failed", "discussion-usage-notes")
      assert.equal(await text(failed.page.locator('[data-slot="discussion-usage-notes"]')), "Delegated sessions couldn’t be loaded.")
      assert.deepEqual(await rows(failed.page, "discussion-usage-current"), ["This session Opus 5.5 $21.23 1.1%"])
      assert.deepEqual([...errors, ...failed.errors], [])
      await failed.close()
      check("v4 loading keeps the Overview's current value; a failure keeps this session and says so")
    }

    {
      const { page, errors, close } = await openUsage("usage=legacy", "fixture-legacy-cost")
      assert.equal(await usageCard(page).count(), 0)
      await page.getByRole("tab", { name: "Overview" }).click()
      assert.ok((await text(page.locator('[data-slot="session-info-tile-usage"]'))).startsWith("Usage $21.23 · 7h 40m + $24.72 delegated"))
      assert.deepEqual(errors, [])
      await close()
      check("v4 deprecated usageCost and overviewUsageCost still render while discussionUsage is omitted")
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
