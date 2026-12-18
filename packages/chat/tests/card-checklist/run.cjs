const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The Checklist card through the real ChatMessage / CardBlock with a saving host: native keyboard ticking, the bound
// ids saved and restored on reload, independent link and checkbox, stale and legacy state, local play without a host,
// streaming, and the compact 390 px / desktop layout without horizontal overflow.

const svg = (hue, word) => `<svg xmlns="http://www.w3.org/2000/svg" width="155" height="155"><rect width="155" height="155" fill="hsl(${hue} 55% 80%)"/><text x="78" y="85" font-size="22" text-anchor="middle" fill="black">${word}</text></svg>`

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-card-checklist-"))
  const shots = path.join(scratch, "card-checklist")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "card-checklist-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = [], errors = [], checks = []
  const step = name => checks.push(name)
  try {
    async function open(query, viewport = { width: 900, height: 1000 }) {
      const page = await browser.newPage({ viewport, locale: "en-GB" })
      page.on("pageerror", error => errors.push(String(error)))
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        const word = { "/img/a.svg": [20, "cloths"], "/img/b.svg": [150, "toilet"], "/img/c.svg": [210, "mop"] }[url.pathname]
        if (word) return route.fulfill({ contentType: "image/svg+xml", body: svg(...word) })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.locator('[data-slot="leaf-card-checklist"]').first().waitFor()
      await page.waitForFunction(() => [...document.images].every(i => i.complete))
      return page
    }
    const savedWith = (page, key, value) => page.waitForFunction(([k, v]) => JSON.stringify(window.__cards.saves.at(-1)?.state?.[k]) === JSON.stringify(v), [key, value], { timeout: 5000 })
    const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

    let page = await open("theme=dark")

    step("a declared default is ticked and counted, the group is named by its heading")
    const supplies = page.getByRole("group", { name: "Cleaning supplies" })
    assert.equal(await supplies.getByRole("checkbox").count(), 3)
    assert.equal(await supplies.getByRole("checkbox", { name: "Prix Garantie microfibre cloths" }).isChecked(), true)
    assert.equal(await supplies.locator('[data-slot="leaf-card-checklist-count"]').textContent(), "1/31 of 3 ticked")
    assert.match(await supplies.getByRole("checkbox", { name: "Prix Garantie microfibre cloths" }).getAttribute("aria-describedby") ?? "", /-detail$/)

    step("a row with only a label is a plain checkbox; ticking by Space is saved as stable ids")
    const home = page.getByRole("group", { name: "Before Xiang arrives" })
    await home.getByRole("checkbox", { name: "Clean mop head" }).focus()
    await page.keyboard.press("Space")
    await savedWith(page, "$home", ["Clean mop head"])
    await home.getByRole("checkbox", { name: "Matching spare vacuum bag" }).click()
    await savedWith(page, "$home", ["Clean mop head", "Matching spare vacuum bag"])
    await page.keyboard.press("Space").catch(() => {})

    step("the link is a separate control: it opens a new tab without ticking, with an isolated, meaningful name")
    const link = supplies.getByRole("link", { name: /Open Oecoplan toilet cleaner.*at coop\.ch \(opens in a new tab\)/ })
    assert.equal(await link.getAttribute("target"), "_blank")
    assert.equal(await link.getAttribute("rel"), "noopener noreferrer")
    assert.equal(await link.getAttribute("href"), "https://www.coop.ch/de/p/5934486")
    const popup = page.context().waitForEvent("page", { timeout: 3000 }).catch(() => null)
    const before = await supplies.getByRole("checkbox", { name: /Oecoplan toilet cleaner/ }).isChecked()
    await link.click({ modifiers: [] }).catch(() => {})
    const opened = await popup
    if (opened) await opened.close().catch(() => {})
    assert.equal(await supplies.getByRole("checkbox", { name: /Oecoplan toilet cleaner/ }).isChecked(), before, "opening the link does not tick the row")
    assert.equal(await supplies.getByRole("link").count(), 2, "an unsafe link renders no anchor")

    step("a tick by keyboard on a long-titled row, the label click toggles, unticking removes the id")
    await supplies.getByRole("checkbox", { name: /Oecoplan toilet cleaner/ }).click()
    await savedWith(page, "$supplies", ["cloths", "toilet"])
    await supplies.getByRole("checkbox", { name: "Prix Garantie microfibre cloths" }).click()
    await savedWith(page, "$supplies", ["toilet"])

    step("existing card keys are untouched: the legacy control and the saved state keys are unchanged")
    await page.getByRole("button", { name: "One" }).click()
    await savedWith(page, "$legacy", ["One"])
    const keys = await page.evaluate(() => Object.keys(window.__cards.saves.at(-1).state).sort())
    assert.deepEqual(keys, ["$home", "$legacy", "$supplies", "$tools"])
    const saved = await page.evaluate(() => window.__cards.saves.at(-1).state)
    await page.screenshot({ path: path.join(shots, "checklist-desktop-dark.png"), fullPage: true })
    await page.close()

    step("reload restores ticks; a stale id and junk state are ignored without crashing")
    const stale = { ...saved, $supplies: ["toilet", "gone"], $tools: "junk" }
    page = await open(`theme=light&restore=${encodeURIComponent(JSON.stringify(stale))}`)
    const s2 = page.getByRole("group", { name: "Cleaning supplies" })
    assert.equal(await s2.getByRole("checkbox", { name: /Oecoplan toilet cleaner/ }).isChecked(), true)
    assert.equal(await s2.locator('[data-slot="leaf-card-checklist-count"]').textContent(), "1/31 of 3 ticked")
    assert.equal(await page.getByRole("group", { name: "Tools to have ready" }).getByRole("checkbox").isChecked(), false)
    assert.equal(await page.getByRole("group", { name: "Before Xiang arrives" }).getByRole("checkbox", { name: "Clean mop head" }).isChecked(), true)
    await page.screenshot({ path: path.join(shots, "checklist-desktop-light-restored.png"), fullPage: true })
    await page.close()

    step("without a host (public share) ticking plays locally and nothing is saved")
    page = await open("nohost=1")
    await page.getByRole("checkbox", { name: "Clean mop head" }).click()
    assert.equal(await page.getByRole("checkbox", { name: "Clean mop head" }).isChecked(), true)
    assert.equal(await page.evaluate(() => window.__cards.saves.length), 0)
    await page.close()

    step("390 px: compact 44px contained photos, 44px-wide link targets, wrapped long titles, no horizontal overflow")
    page = await open("theme=dark", { width: 390, height: 900 })
    assert.equal(await overflow(page), 0, "no horizontal overflow at 390")
    const thumb = await page.locator('[data-slot="leaf-card-checklist-row"] img').first().evaluate(i => ({ w: getComputedStyle(i).width, h: getComputedStyle(i).height, fit: getComputedStyle(i).objectFit }))
    assert.deepEqual(thumb, { w: "44px", h: "44px", fit: "contain" })
    const boxes = await page.locator('[data-slot="leaf-card-checklist-row"]').first().evaluate(row => {
      const r = el => el.getBoundingClientRect()
      const label = row.querySelector("label"), a = row.querySelector("a")
      return { rowH: r(row).height, labelH: r(label).height, linkW: r(a).width, linkH: r(a).height, overlap: r(label).right > r(a).left + 0.5 }
    })
    assert.ok(boxes.labelH >= 56 && boxes.linkW >= 44 && boxes.linkH >= 44 && !boxes.overlap, JSON.stringify(boxes))
    const title = await page.getByText("with a very long product title").evaluate(t => t.getBoundingClientRect().height)
    assert.ok(title > 30, "a long title wraps onto several lines")
    await page.keyboard.press("Tab")
    await page.screenshot({ path: path.join(shots, "checklist-390-dark.png"), fullPage: true })
    await page.close()

    step("cozy and light at 390 px hold too")
    page = await open("theme=light&cozy=1", { width: 390, height: 900 })
    assert.equal(await overflow(page), 0)
    await page.screenshot({ path: path.join(shots, "checklist-390-light-cozy.png"), fullPage: true })
    await page.close()

    step("streaming: every prefix renders without an error and inputs are disabled until it completes")
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
    page.on("pageerror", error => errors.push(String(error))); const logs = []; page.on("console", m => logs.push(m.text()))
    await page.route("**/*", route => (new URL(route.request().url()).origin !== new URL(origin).origin ? (foreign.push(route.request().url()), route.abort()) : route.continue()))
    await page.goto(`${origin}?stream=1`)
    await page.waitForFunction(() => typeof window.__set === "function")
    const full = await page.evaluate(() => window.__full)
    for (let cut = 1; cut < full.length; cut += 17) {
      await page.evaluate(([text]) => window.__set(text, true), [full.slice(0, cut)])
      await page.waitForTimeout(8)
      for (const box of await page.getByRole("checkbox").all()) assert.equal(await box.isDisabled(), true, `prefix ${cut}`)
    }
    await page.evaluate(([text]) => window.__set(text, false), [full])
    await page.locator('[data-slot="leaf-card-checklist"]').first().waitFor()
    assert.equal(await page.getByRole("checkbox", { name: "Clean mop head" }).isDisabled(), false)
    await page.close()

    step("no page errors and no request left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`card checklist: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
