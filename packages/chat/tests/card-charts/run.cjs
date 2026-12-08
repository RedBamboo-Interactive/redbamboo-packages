const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Card charts in a real browser: Recharts loads only for a card that holds a chart, colours follow the theme's own
// steps, legends appear from two series, columns keep their width cap and stacked gap, tooltips list every series
// by pointer and keyboard, every chart opens its data table, narrow widths hold, and streaming never breaks.

const SLOT = '[data-slot="leaf-card-chart-slot"]'
const KINDS = ["line", "column", "column", "pie", "pie", "line"]

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-card-charts-"))
  const shots = path.join(scratch, "card-charts")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "card-charts-vite-cache"),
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
      const page = await browser.newPage({ viewport })
      const requests = []
      page.on("pageerror", error => errors.push(String(error)))
      page.on("request", request => requests.push(request.url()))
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      page.requests = requests
      return page
    }
    const slots = page => page.locator(SLOT)
    const ready = async page => {
      await page.waitForFunction(n => {
        const s = [...document.querySelectorAll('[data-slot="leaf-card-chart-slot"]')]
        return s.length === n && s.every(el => el.querySelector("svg.recharts-surface") && !el.querySelector('[data-slot="leaf-card-chart-loading"]'))
      }, KINDS.length, { timeout: 30000 })
      await page.waitForTimeout(1600) // entrance animations settle
    }
    // The lazy boundary this library owns. (In dev, @redbamboo/ui's barrel pulls Recharts in for its own charts;
    // production tree-shakes that, and the publish step checks the built chunks.)
    const loadsCharts = page => page.requests.some(u => /\/cards\/charts\.tsx/.test(u))

    let page = await open("nochart=1")
    await page.locator('[data-slot="leaf-card-metric"]').waitFor()
    await page.waitForTimeout(800)
    step("a card without a chart never loads the chart module, and its sparkline is drawn inline")
    assert.equal(loadsCharts(page), false, page.requests.filter(u => /charts\.tsx/.test(u)).join("\n"))
    assert.equal(await page.locator('[data-slot="leaf-card-sparkline"] path').count(), 1)
    const dot = await page.locator('[data-slot="leaf-card-sparkline"] span').boundingBox()
    assert.ok(Math.abs(dot.width - dot.height) < 0.5, `the end dot stays round: ${dot.width}x${dot.height}`)
    await page.close()

    page = await open("theme=dark")
    await ready(page)
    step("a card with charts loads the chart module and draws every chart in order")
    assert.ok(loadsCharts(page))
    assert.deepEqual(await slots(page).evaluateAll(els => els.map(e => e.dataset.kind)), KINDS)

    step("dark mode draws the series in their own dark steps, in fixed order")
    const darkStrokes = await slots(page).nth(0).locator(".recharts-line-curve").evaluateAll(els => els.map(e => getComputedStyle(e).stroke))
    assert.deepEqual(darkStrokes, ["rgb(190, 150, 62)", "rgb(124, 77, 255)"])

    step("a legend appears from two series and is left out for one; text never wears a series colour")
    assert.equal(await slots(page).nth(0).locator('[data-slot="leaf-card-chart-legend"] li').count(), 2)
    assert.equal(await slots(page).nth(5).locator('[data-slot="leaf-card-chart-legend"]').count(), 0)
    const legendInk = await slots(page).nth(0).locator('[data-slot="leaf-card-chart-legend"] li span.text-foreground').first().evaluate(e => getComputedStyle(e).color)
    assert.equal(legendInk, await page.evaluate(() => getComputedStyle(document.body).color))

    step("columns are at most 24px wide with a rounded data end; stacked segments keep a 2px gap")
    const widths = await slots(page).nth(1).locator('[data-slot="leaf-card-column"]').evaluateAll(els => els.map(e => e.getBBox().width))
    assert.equal(widths.length, 8)
    assert.ok(widths.every(w => w > 4 && w <= 24.01), JSON.stringify(widths))
    const gaps = await slots(page).nth(2).locator('[data-slot="leaf-card-column"]').evaluateAll(els => {
      const boxes = els.map(e => e.getBBox())
      const byX = new Map()
      for (const b of boxes) { const k = Math.round(b.x); byX.set(k, [...(byX.get(k) || []), b]) }
      const out = []
      for (const col of byX.values()) {
        col.sort((a, b) => a.y - b.y)
        for (let i = 1; i < col.length; i++) out.push(col[i].y - (col[i - 1].y + col[i - 1].height))
      }
      return out
    })
    assert.equal(gaps.length, 6)
    assert.ok(gaps.every(g => Math.abs(g - 2) < 0.6), JSON.stringify(gaps))

    step("the donut shows each part's share, and past six parts the smallest fold into Other")
    const pieLegend = await slots(page).nth(3).locator('[data-slot="leaf-card-chart-legend"] li').allInnerTexts()
    assert.deepEqual(pieLegend.map(t => t.replace(/\s+/g, " ").trim()), ["Cards 52%", "S8 33%", "Nightly 15%"])
    assert.match(await slots(page).nth(3).innerText(), /27 h\s*total/)
    const many = await slots(page).nth(4).locator('[data-slot="leaf-card-chart-legend"] li').allInnerTexts()
    assert.equal(many.length, 6)
    assert.match(many[5], /^Other/)
    assert.equal(await slots(page).nth(4).locator(".recharts-pie-sector").count(), 6)

    step("hovering a line chart shows one tooltip listing every series with its unit")
    const plot = await slots(page).nth(0).locator("svg.recharts-surface").boundingBox()
    await page.mouse.move(plot.x + plot.width * 0.62, plot.y + plot.height * 0.5)
    const tip = slots(page).nth(0).locator('[data-slot="leaf-card-chart-tooltip"]')
    await tip.waitFor()
    const tipText = (await tip.innerText()).replace(/\s+/g, " ")
    assert.match(tipText, /^Fri 30 h Nova 11 h Code$/)
    await page.screenshot({ path: path.join(shots, "charts-dark-hover.png"), fullPage: true })
    await page.mouse.move(0, 0)

    step("keyboard reaches the tooltip too")
    await slots(page).nth(1).locator(".recharts-wrapper svg, .recharts-wrapper").first().evaluate(el => {
      const target = el.closest(".recharts-wrapper").querySelector("[tabindex]") || el
      target.focus()
    })
    await page.keyboard.press("ArrowRight")
    await slots(page).nth(1).locator('[data-slot="leaf-card-chart-tooltip"]').waitFor({ timeout: 5000 })
    assert.match((await slots(page).nth(1).locator('[data-slot="leaf-card-chart-tooltip"]').innerText()).replace(/\s+/g, " "), /Q\d .*k Plan .*k Real/)

    step("every chart opens its data table: values without hovering")
    const lineSlot = slots(page).nth(0)
    await lineSlot.getByRole("button", { name: "Show data" }).click()
    const table = lineSlot.locator('[data-slot="leaf-card-chart-table"]')
    await table.waitFor()
    assert.deepEqual(await table.locator("th").allInnerTexts(), ["", "Nova", "Code"])
    assert.equal(await table.locator("tbody tr").count(), 7)
    assert.deepEqual(await table.locator("tbody tr").first().locator("td").allInnerTexts(), ["Mon", "12 h", "8 h"])
    assert.equal(await lineSlot.getByRole("button", { name: "Hide data" }).getAttribute("aria-expanded"), "true")
    await lineSlot.getByRole("button", { name: "Hide data" }).click()
    await table.waitFor({ state: "detached" })

    step("lists inside a card ignore the message's Markdown list indent")
    const lists = await page.locator('[data-slot="leaf-card"] :is(ol, ul)').evaluateAll(els => els.map(e => {
      const cs = getComputedStyle(e)
      const li = e.querySelector("li")
      return { slot: e.dataset.slot ?? e.parentElement?.dataset.slot ?? e.tagName, inMarkdown: !!e.closest(".markdown-body"), pad: cs.paddingLeft, marker: cs.listStyleType, liMargin: li ? getComputedStyle(li).marginTop : "0px" }
    }))
    assert.ok(lists.length >= 4 && lists.every(l => l.inMarkdown), JSON.stringify(lists))
    assert.deepEqual(lists.filter(l => l.pad !== "0px" || l.marker !== "none" || l.liMargin !== "0px"), [])

    step("progress and steps render their state")
    assert.equal(await page.locator('[data-slot="leaf-card-progress"] [role="meter"]').getAttribute("aria-valuenow"), "2")
    assert.deepEqual(await page.locator('[data-slot="leaf-card-steps"] li').evaluateAll(els => els.map(e => e.dataset.state)), ["done", "done", "current", "todo"])
    await page.screenshot({ path: path.join(shots, "charts-dark.png"), fullPage: true })
    await page.close()

    page = await open("theme=light")
    await ready(page)
    step("light mode uses the light steps")
    const lightStrokes = await slots(page).nth(0).locator(".recharts-line-curve").evaluateAll(els => els.map(e => getComputedStyle(e).stroke))
    assert.deepEqual(lightStrokes, ["rgb(212, 170, 79)", "rgb(124, 77, 255)"])
    await page.screenshot({ path: path.join(shots, "charts-light.png"), fullPage: true })
    await page.close()

    page = await open("theme=light", { width: 360, height: 900 })
    await ready(page)
    step("on a narrow screen every chart fits without horizontal overflow")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`)
    const slotOverflow = await slots(page).evaluateAll(els => els.map(e => e.scrollWidth - e.clientWidth))
    assert.ok(slotOverflow.every(o => o <= 0), JSON.stringify(slotOverflow))
    const clipped = await slots(page).evaluateAll(els => els.flatMap(el => {
      const svg = el.querySelector("svg.recharts-surface")
      const ticks = [...el.querySelectorAll(".recharts-xAxis .recharts-cartesian-axis-tick-value")]
      if (!svg || !ticks.length) return []
      const edge = svg.getBoundingClientRect().right
      const right = ticks.at(-1).getBoundingClientRect().right
      // Recharts nudges an edge label flush to the SVG edge, where the column clips its glyph overhang: keep 2px.
      return right > edge - 2 ? [`${el.dataset.kind}: ${right} > ${edge} - 2`] : []
    }))
    assert.deepEqual(clipped, [], "the last axis label keeps clear of the chart edge")
    await page.screenshot({ path: path.join(shots, "charts-narrow-light.png"), fullPage: true })
    await page.close()

    page = await open("stream=1")
    step("streaming: every prefix renders without an error and the end state has every chart")
    const full = await page.evaluate(() => window.__full)
    for (let cut = 1; cut < full.length; cut += 23) {
      await page.evaluate(([text]) => window.__set(text, true), [full.slice(0, cut)])
      await page.waitForTimeout(10)
    }
    await page.evaluate(([text]) => window.__set(text, false), [full])
    await ready(page)
    await page.close()

    step("no page errors and no request left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`card charts: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
