const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Interactive card components in a real browser with a saving host: the image wipe by pointer and keyboard, ranking
// by buttons, keys and drag, dates, the calendar's grid, keyboard and months, and picking from charts. Every choice
// is saved like any card state and restored on reload; cozy and narrow layouts hold; streaming never breaks.

const svg = (hue, word) => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="hsl(${hue} 55% 45%)"/><text x="150" y="160" font-size="40" text-anchor="middle" fill="white">${word}</text></svg>`

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-card-inputs-"))
  const shots = path.join(scratch, "card-inputs")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "card-inputs-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
    optimizeDeps: { include: ["recharts"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = [], errors = [], checks = []
  const step = name => checks.push(name)
  try {
    async function open(query, viewport = { width: 900, height: 1000 }) {
      const page = await browser.newPage({ viewport, locale: "en-GB", timezoneId: "Pacific/Kiritimati" })
      page.on("pageerror", error => errors.push(String(error)))
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.pathname === "/img/before.svg") return route.fulfill({ contentType: "image/svg+xml", body: svg(20, "Draft") })
        if (url.pathname === "/img/after.svg") return route.fulfill({ contentType: "image/svg+xml", body: svg(150, "Final") })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.locator('[data-slot="leaf-card-calendar"]').waitFor()
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="leaf-card-chart-slot"] svg.recharts-surface').length === 2, null, { timeout: 30000 })
      await page.waitForTimeout(1200)
      return page
    }
    const lastSaved = page => page.evaluate(() => window.__cards.saves.at(-1)?.state ?? {})
    const savedWith = (page, key, value) => page.waitForFunction(([k, v]) => JSON.stringify(window.__cards.saves.at(-1)?.state?.[k]) === JSON.stringify(v), [key, value], { timeout: 5000 })
    const clipOf = page => page.locator('[data-slot="leaf-card-compare"] img').nth(1).evaluate(e => e.style.clipPath)

    let page = await open("theme=dark")

    step("the wipe starts halfway, follows the arrow keys and a pointer drag, and keeps its labels")
    assert.equal(await clipOf(page), "inset(0px 0px 0px 50%)")
    const wipe = page.getByRole("slider", { name: "Wipe between Draft and Final" })
    await wipe.focus()
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight")
    assert.equal(await clipOf(page), "inset(0px 0px 0px 55%)")
    const cbox = await page.locator('[data-slot="leaf-card-compare"]').boundingBox()
    await page.mouse.click(cbox.x + cbox.width * 0.2, cbox.y + cbox.height / 2)
    const after = Number((await clipOf(page)).match(/([\d.]+)%/)[1])
    assert.ok(Math.abs(after - 20) <= 2, `clip after click ${after}`)
    assert.deepEqual(await page.locator('[data-slot="leaf-card-compare"] img').evaluateAll(e => e.map(i => i.alt)), ["Draft", "Final"])
    const hug = await page.locator('[data-slot="leaf-card-compare"]').evaluate(f => [f.getBoundingClientRect().width, f.querySelector("img").getBoundingClientRect().width, f.querySelector("img").getBoundingClientRect().height])
    assert.ok(Math.abs(hug[0] - hug[1]) <= 1 && hug[2] > 100, `the frame hugs the image: ${hug}`)

    step("ranking: arrow buttons move a row and the new order is saved")
    const order = () => page.locator('[data-slot="leaf-card-rank"] li span.flex-1').allInnerTexts()
    await page.getByRole("button", { name: "Move Calendar up" }).click()
    await savedWith(page, "$rank", ["Calendar", "Charts", "Maps", "Audio"])
    assert.deepEqual(await order(), ["Calendar", "Charts", "Maps", "Audio"])
    assert.equal(await page.getByRole("button", { name: "Move Calendar up" }).isDisabled(), true, "the first row cannot move up")

    step("ranking: arrow keys on a handle move the row and keep focus on it")
    await page.getByRole("button", { name: /^Reorder Maps/ }).focus()
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("ArrowUp")
    await savedWith(page, "$rank", ["Maps", "Calendar", "Charts", "Audio"])
    assert.match(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""), /^Reorder Maps, 1 of 4/)
    assert.match(await page.locator('[data-slot="leaf-card-rank"] [aria-live]').innerText(), /Maps, now 1 of 4/)

    step("ranking: dragging a handle drops the row where the pointer lets go")
    const audio = await page.getByRole("button", { name: /^Reorder Audio/ }).boundingBox()
    const top = await page.locator('[data-slot="leaf-card-rank"] li').first().boundingBox()
    await page.mouse.move(audio.x + audio.width / 2, audio.y + audio.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(audio.x + audio.width / 2, audio.y + (top.y + 4 - audio.y) * (i / 8))
    await page.mouse.up()
    await savedWith(page, "$rank", ["Audio", "Maps", "Calendar", "Charts"])

    step("a date is saved as written")
    await page.getByLabel("Ship by").fill("2026-12-24")
    await savedWith(page, "$due", "2026-12-24")

    step("the calendar lays out December 2026 Monday first, marks event days, and picks a day")
    const cal = page.locator('[data-slot="leaf-card-calendar"]')
    assert.equal(await cal.locator('[data-slot="leaf-card-calendar-month"]').innerText(), "December 2026")
    assert.equal(await cal.locator('[role="columnheader"]').first().getAttribute("aria-label"), "Monday")
    assert.equal(await cal.locator("button[data-date]").count(), 35)
    assert.equal(await cal.locator('button[data-date="2026-12-24"] span span').count(), 2, "two dots for two events")
    assert.match(await cal.locator('[data-slot="leaf-card-calendar-events"]').innerText(), /Cards[\s\S]*Lunch[\s\S]*Dinner/, "the month's events, in date and time order")
    await cal.locator('button[data-date="2026-12-24"]').click()
    await savedWith(page, "$day", "2026-12-24")
    assert.equal(await cal.locator('button[data-date="2026-12-24"]').getAttribute("aria-pressed"), "true")
    assert.deepEqual((await cal.locator('[data-slot="leaf-card-calendar-events"] li').allInnerTexts()).map(t => t.replace(/\s+/g, " ")), ["12:00 Lunch", "18:00 Dinner"])

    step("the calendar's keyboard: one tab stop, arrows by day and week, PageDown by month")
    assert.equal(await cal.locator('button[data-date][tabindex="0"]').count(), 1)
    await cal.locator('button[data-date="2026-12-24"]').focus()
    await page.keyboard.press("ArrowRight")
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.date), "2026-12-25")
    await page.keyboard.press("ArrowDown")
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.date), "2027-01-01")
    assert.equal(await cal.locator('[data-slot="leaf-card-calendar-month"]').innerText(), "January 2027", "moving past the month turns the page")
    await page.keyboard.press("PageUp")
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.date), "2026-12-01")
    await cal.getByRole("button", { name: "Next month" }).click()
    assert.equal(await cal.locator('[data-slot="leaf-card-calendar-month"]').innerText(), "January 2027")
    await cal.getByRole("button", { name: "Previous month" }).click()

    step("lists inside a card ignore the message's Markdown list indent")
    const lists = await page.locator('[data-slot="leaf-card"] :is(ol, ul)').evaluateAll(els => els.map(e => {
      const cs = getComputedStyle(e)
      const li = e.querySelector("li")
      return { slot: e.dataset.slot ?? e.parentElement?.dataset.slot ?? e.tagName, inMarkdown: !!e.closest(".markdown-body"), pad: cs.paddingLeft, marker: cs.listStyleType, liMargin: li ? getComputedStyle(li).marginTop : "0px" }
    }))
    assert.ok(lists.length >= 3 && lists.every(l => l.inMarkdown), JSON.stringify(lists))
    assert.deepEqual(lists.filter(l => l.pad !== "0px" || l.marker !== "none" || l.liMargin !== "0px"), [])

    step("picking a column saves its label, dims the rest and shows it in the pick row")
    const cols = page.locator('[data-slot="leaf-card-chart-slot"][data-kind="column"]')
    const q3 = cols.locator('[data-slot="leaf-card-column"]').nth(2)
    await q3.scrollIntoViewIfNeeded()
    const q3box = await q3.boundingBox()
    await page.mouse.click(q3box.x + q3box.width / 2, q3box.y + q3box.height / 2)
    await savedWith(page, "$q", "Q3")
    assert.equal(await cols.getByRole("radio", { name: "Q3" }).getAttribute("aria-checked"), "true")
    const opacities = await cols.locator('[data-slot="leaf-card-column"]').evaluateAll(els => els.map(e => e.getAttribute("fill-opacity")))
    assert.deepEqual(opacities, ["0.35", "0.35", "1", "0.35", "0.35", "0.35", "1", "0.35"])
    await cols.getByRole("radio", { name: "Q1" }).press("Enter")
    await savedWith(page, "$q", "Q1")

    step("picking a slice; Other is not a choice")
    const pie = page.locator('[data-slot="leaf-card-chart-slot"][data-kind="pie"]')
    assert.deepEqual(await pie.getByRole("radio").allInnerTexts(), ["b", "d", "e", "f", "g"])
    await pie.locator(".recharts-pie-sector").nth(1).click()
    await savedWith(page, "$slice", "d")

    step("picking a bar row")
    await page.locator('[data-slot="leaf-card-bars"]').getByRole("radio", { name: /Code/ }).click()
    await savedWith(page, "$bar", "Code")
    await page.screenshot({ path: path.join(shots, "inputs-dark.png"), fullPage: true })
    const saved = await lastSaved(page)
    await page.close()

    step("everything comes back on reload from the saved state")
    page = await open(`theme=light&restore=${encodeURIComponent(JSON.stringify(saved))}`)
    assert.deepEqual(await page.locator('[data-slot="leaf-card-rank"] li span.flex-1').allInnerTexts(), ["Audio", "Maps", "Calendar", "Charts"])
    assert.equal(await page.getByLabel("Ship by").inputValue(), "2026-12-24")
    assert.equal(await page.locator('[data-slot="leaf-card-calendar"] button[data-date="2026-12-24"]').getAttribute("aria-pressed"), "true")
    assert.equal(await page.locator('[data-kind="column"]').getByRole("radio", { name: "Q1" }).getAttribute("aria-checked"), "true")
    assert.equal(await page.locator('[data-kind="pie"]').getByRole("radio", { name: "d" }).getAttribute("aria-checked"), "true")
    await page.screenshot({ path: path.join(shots, "inputs-light-restored.png"), fullPage: true })
    await page.close()

    step("cozy on a phone: nothing overflows and the calendar keeps whole weeks")
    page = await open("theme=dark&cozy=1", { width: 360, height: 900 })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`)
    const rowWidths = await page.locator('[data-slot="leaf-card-calendar"] [role="row"]').evaluateAll(rows => rows.map(r => r.children.length))
    assert.ok(rowWidths.every(n => n === 7))
    const cell = await page.locator('[data-slot="leaf-card-calendar"] button[data-date]').first().boundingBox()
    assert.ok(cell.width >= 32 && cell.height >= 40, `tap target ${cell.width}x${cell.height}`)
    const track = await page.locator('[data-slot="leaf-card-bars"] button').first().evaluate(b => [b.getBoundingClientRect().width, b.children[1].getBoundingClientRect().width])
    assert.ok(track[1] >= track[0] * 0.4, `bar tracks keep room on a phone: ${track}`)
    await page.screenshot({ path: path.join(shots, "inputs-cozy-narrow.png"), fullPage: true })
    await page.close()

    step("streaming: every prefix renders without an error")
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
    page.on("pageerror", error => errors.push(String(error)))
    await page.route("**/*", route => (new URL(route.request().url()).origin !== new URL(origin).origin ? (foreign.push(route.request().url()), route.abort()) : route.continue()))
    await page.goto(`${origin}?stream=1`)
    await page.waitForFunction(() => typeof window.__set === "function")
    const full = await page.evaluate(() => window.__full)
    for (let cut = 1; cut < full.length; cut += 19) {
      await page.evaluate(([text]) => window.__set(text, true), [full.slice(0, cut)])
      await page.waitForTimeout(8)
    }
    await page.evaluate(([text]) => window.__set(text, false), [full])
    await page.locator('[data-slot="leaf-card-calendar"]').waitFor()
    await page.close()

    step("no page errors and no request left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`card inputs: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
