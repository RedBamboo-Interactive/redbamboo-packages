const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The Map card in a real browser with a saving host. OpenStreetMap tiles are answered locally (numbered SVGs), so the
// test never reaches OSM, and every tile request is recorded: only tiles in view, only from tile.openstreetmap.org.
// Framing, drag, buttons, double-click, keys and pinch move the map; picking saves and restores; phones and streaming
// hold; a map whose tiles fail still shows its places.

const TILE_HOST = "tile.openstreetmap.org"
const tileSvg = (z, x, y) => `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="hsl(${(x * 47 + y * 89) % 360} 30% 70%)" stroke="#fff"/><text x="128" y="134" font-size="22" text-anchor="middle" fill="#222">${z}/${x}/${y}</text></svg>`

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-card-map-"))
  const shots = path.join(scratch, "card-map")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "card-map-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = [], errors = [], checks = []
  let tiles = []
  const step = name => checks.push(name)
  try {
    async function open(query, { viewport = { width: 900, height: 1100 }, failTiles = false } = {}) {
      const page = await browser.newPage({ viewport, locale: "en-GB" })
      page.on("pageerror", error => errors.push(String(error)))
      await page.route("**/*", route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.host === TILE_HOST) {
          tiles.push({ path: url.pathname, referer: request.headers().referer ?? "" })
          if (failTiles) return route.fulfill({ status: 503, body: "" })
          const [, z, x, y] = url.pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/) ?? []
          return z ? route.fulfill({ contentType: "image/svg+xml", body: tileSvg(z, x, y) }) : route.abort()
        }
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.locator('[data-slot="leaf-card-map"]').nth(2).waitFor()
      await page.waitForTimeout(600)
      return page
    }
    const maps = page => page.locator('[data-slot="leaf-card-map"]')
    const frame = (page, i) => maps(page).nth(i).locator('[data-slot="leaf-card-map-frame"]')
    const pins = (page, i) => frame(page, i).locator('[data-slot="leaf-card-map-pin"]').evaluateAll(ps => ps.map(p => {
      const r = p.getBoundingClientRect()
      return { n: p.textContent, title: p.title, x: r.x + r.width / 2, y: r.y + r.height / 2, active: p.dataset.active === "true" }
    }))
    const zoomOf = async (page, i) => Number(await frame(page, i).getAttribute("data-zoom"))
    // A zoom from pointermove renders a frame later than one from a click, so wait for it rather than sample it.
    const zoomBecomes = (page, i, z, what) => frame(page, i).evaluate((el, z) => new Promise((ok, fail) => {
      const t0 = performance.now()
      const tick = () => (el.dataset.zoom === String(z) ? ok() : performance.now() - t0 > 2000 ? fail(new Error(`zoom ${el.dataset.zoom}`)) : requestAnimationFrame(tick))
      tick()
    }), z).catch(e => assert.fail(`${what}: ${e.message}`))
    const savedWith = (page, key, value) => page.waitForFunction(([k, v]) => JSON.stringify(window.__cards.saves.at(-1)?.state?.[k]) === JSON.stringify(v), [key, value], { timeout: 5000 })
    // Pins outside the frame are not drawn, so compare by title, and only the ones still in view.
    const byTitle = (now, then, check) => {
      const seen = now.filter(p => then.some(q => q.title === p.title))
      assert.ok(seen.length >= 1, "at least one place stays in view")
      seen.forEach(p => check(p, then.find(q => q.title === p.title)))
    }
    const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} vs ${b}`)

    let page = await open("theme=light")

    step("framing: every place of the lake map sits inside its frame, numbered in order, with OSM credited")
    const box0 = await frame(page, 0).boundingBox()
    const lake = await pins(page, 0)
    assert.deepEqual(lake.map(p => `${p.n} ${p.title}`), ["1 Lausanne", "2 Genève", "3 Vevey"])
    for (const p of lake) assert.ok(p.x > box0.x + 30 && p.x < box0.x + box0.width - 30 && p.y > box0.y + 30 && p.y < box0.y + box0.height - 30, `${p.title} framed`)
    const credit = await maps(page).nth(0).locator('[data-slot="leaf-card-map-attribution"]').boundingBox()
    assert.ok(credit.width > 40 && credit.x + credit.width <= box0.x + box0.width + 0.5 && credit.y + credit.height <= box0.y + box0.height + 0.5, "the OSM credit is visible on the map")
    assert.equal(await zoomOf(page, 1), 11, "a zoom the places fit at is kept")
    assert.equal(await zoomOf(page, 2), 15, "one place opens at street level")

    step("tiles: only from OpenStreetMap, only what is in view, with the page as Referer")
    await page.waitForTimeout(300)
    const firstTiles = tiles.length
    assert.ok(firstTiles >= 6 && firstTiles <= 3 * 9, `tile requests for three maps: ${firstTiles}`)
    assert.ok(tiles.every(t => t.referer.startsWith(origin.replace(/\/$/, ""))), "a normal Referer goes with every tile, as the OSM policy asks")
    assert.equal(await page.locator("img[referrerpolicy]").count(), 0, "no tile overrides the Referer")
    const shown = await frame(page, 0).locator("img").evaluateAll(is => is.filter(i => i.complete && i.naturalWidth > 0).length)
    assert.ok(shown >= 4, `tiles painted: ${shown}`)

    step("dragging pans: places follow the pointer and new tiles load; Show every place brings the frame back")
    const start = { x: box0.x + box0.width / 2 + 40, y: box0.y + box0.height / 2 + 50 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    for (let i = 1; i <= 6; i++) await page.mouse.move(start.x - 30 * i, start.y - 10 * i)
    await page.mouse.up()
    const dragged = await pins(page, 0)
    dragged.forEach((p, i) => { near(p.x, lake[i].x - 180, 1.5, `${p.title} x after drag`); near(p.y, lake[i].y - 60, 1.5, `${p.title} y after drag`) })
    await page.waitForTimeout(300)
    assert.ok(tiles.length > firstTiles, "panning loads the tiles that came into view")
    await page.getByRole("button", { name: "Show every place" }).click()
    ;(await pins(page, 0)).forEach((p, i) => { near(p.x, lake[i].x, 1, "x back"); near(p.y, lake[i].y, 1, "y back") })
    assert.equal(await maps(page).nth(0).getByRole("button", { name: "Show every place" }).count(), 0, "the button leaves once the map is framed again")

    step("zoom buttons step one level, about the centre")
    const z0 = await zoomOf(page, 0)
    const cx = box0.x + box0.width / 2, cy = box0.y + box0.height / 2
    await maps(page).nth(0).getByRole("button", { name: "Zoom in" }).click()
    assert.equal(await zoomOf(page, 0), z0 + 1)
    byTitle(await pins(page, 0), lake, (p, q) => { near(p.x - cx, (q.x - cx) * 2, 2, `${p.title} spreads x`); near(p.y - cy, (q.y - cy) * 2, 2, `${p.title} spreads y`) })
    await maps(page).nth(0).getByRole("button", { name: "Zoom out" }).click()
    assert.equal(await zoomOf(page, 0), z0)

    step("double-click zooms in about the pointer, shift-double-click zooms out")
    const at = { x: cx + 60, y: cy - 30 }
    const before = await pins(page, 0)
    await page.mouse.dblclick(at.x, at.y)
    assert.equal(await zoomOf(page, 0), z0 + 1)
    byTitle(await pins(page, 0), before, (p, q) => near(p.x - at.x, (q.x - at.x) * 2, 2, `${p.title} about the pointer`))
    await page.keyboard.down("Shift")
    await page.mouse.dblclick(at.x, at.y)
    await page.keyboard.up("Shift")
    assert.equal(await zoomOf(page, 0), z0)

    step("keys: arrows pan, plus and minus zoom, 0 frames every place again")
    await frame(page, 0).focus()
    const k0 = await pins(page, 0)
    await page.keyboard.press("ArrowRight")
    byTitle(await pins(page, 0), k0, (p, q) => near(p.x, q.x - 96, 1.5, "ArrowRight shows the east"))
    await page.keyboard.press("ArrowUp")
    byTitle(await pins(page, 0), k0, (p, q) => near(p.y, q.y + 96, 1.5, "ArrowUp shows the north"))
    await page.keyboard.press("+")
    assert.equal(await zoomOf(page, 0), z0 + 1)
    await page.keyboard.press("-")
    assert.equal(await zoomOf(page, 0), z0)
    await page.keyboard.press("0")
    byTitle(await pins(page, 0), lake, (p, q) => near(p.x, q.x, 1, "0 frames again"))
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-slot")), "leaf-card-map-frame", "focus stays on the map")

    step("pinch: fingers spreading to twice their distance zoom in one step, pinching back zooms out")
    await frame(page, 0).evaluate((el, [x, y]) => {
      const fire = (type, id, px) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: px, clientY: y, bubbles: true, isPrimary: id === 1 }))
      fire("pointerdown", 1, x - 20); fire("pointerdown", 2, x + 20)
      for (let d = 20; d <= 40; d += 4) { fire("pointermove", 1, x - d); fire("pointermove", 2, x + d) }
      fire("pointerup", 1, x - 40); fire("pointerup", 2, x + 40)
    }, [cx, cy])
    await zoomBecomes(page, 0, z0 + 1, "spreading zooms in")
    await frame(page, 0).evaluate((el, [x, y]) => {
      const fire = (type, id, px) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: px, clientY: y, bubbles: true, isPrimary: id === 1 }))
      fire("pointerdown", 1, x - 40); fire("pointerdown", 2, x + 40)
      for (let d = 40; d >= 20; d -= 4) { fire("pointermove", 1, x - d); fire("pointermove", 2, x + d) }
      fire("pointerup", 1, x - 20); fire("pointerup", 2, x + 20)
    }, [cx, cy])
    await zoomBecomes(page, 0, z0, "pinching zooms out")

    step("an unnamed map shows a place from its list: centred and highlighted, nothing saved")
    await maps(page).nth(0).getByRole("button", { name: "Show Genève on the map" }).click()
    const geneva = (await pins(page, 0)).find(p => p.title === "Genève")
    near(geneva.x, cx, 1, "Genève centred x"); near(geneva.y, cy, 1, "Genève centred y")
    assert.equal(geneva.active, true)
    assert.equal(await maps(page).nth(0).getByRole("button", { name: "Show Genève on the map" }).getAttribute("aria-pressed"), "true")
    assert.equal(await page.evaluate(() => window.__cards.saves.length), 0, "showing a place saves nothing")

    step("each place opens in Google Maps in a new tab, coordinates only")
    const link = maps(page).nth(0).getByRole("link", { name: "Open Vevey in Google Maps" })
    assert.equal(await link.getAttribute("href"), "https://www.google.com/maps/search/?api=1&query=46.4628,6.8419")
    assert.equal(await link.getAttribute("target"), "_blank")
    assert.match(await link.getAttribute("rel"), /noopener/)
    const cta = await link.evaluate(a => { const c = getComputedStyle(a); const r = a.getBoundingClientRect(); return { line: c.textDecorationLine, border: c.borderTopWidth, color: c.color, fg: getComputedStyle(document.body).color, h: r.height, w: r.width } })
    assert.equal(cta.line, "none", "the Google Maps call to action is a button, not an underlined link")
    assert.ok(parseFloat(cta.border) >= 1 && cta.h >= 28 && cta.w >= 100, `button shape: ${JSON.stringify(cta)}`)
    assert.equal(cta.color, cta.fg, "the button text is the foreground colour, not the message link teal")

    step("a named map: picking from the list or a pin saves the title and highlights its pin")
    const picker = maps(page).nth(1)
    assert.deepEqual(await picker.getByRole("radio").evaluateAll(rs => rs.map(r => r.getAttribute("aria-checked"))), ["false", "false"])
    await picker.getByRole("radio", { name: /Vevey/ }).click()
    await savedWith(page, "$spot", "Vevey")
    assert.deepEqual((await pins(page, 1)).map(p => p.active), [false, true])
    const box1 = await frame(page, 1).boundingBox()
    const vevey = (await pins(page, 1)).find(p => p.title === "Vevey")
    near(vevey.x, box1.x + box1.width / 2, 1, "picking centres the place")
    await picker.getByRole("button", { name: "Back to the place" }).count().then(n => assert.equal(n, 0, "a single-step label is only for one place"))
    await picker.getByRole("button", { name: "Show every place" }).click()
    const lausannePin = (await pins(page, 1)).find(p => p.title === "Lausanne")
    await page.mouse.click(lausannePin.x, lausannePin.y)
    await savedWith(page, "$spot", "Lausanne")
    assert.equal(await picker.getByRole("radio", { name: /Lausanne/ }).getAttribute("aria-checked"), "true")
    await page.screenshot({ path: path.join(shots, "map-light.png"), fullPage: true })
    const saved = await page.evaluate(() => window.__cards.saves.at(-1).state)
    await page.close()

    step("the pick comes back on reload, in dark mode")
    page = await open(`theme=dark&restore=${encodeURIComponent(JSON.stringify(saved))}`)
    assert.equal(await maps(page).nth(1).getByRole("radio", { name: /Lausanne/ }).getAttribute("aria-checked"), "true")
    assert.deepEqual((await pins(page, 1)).map(p => p.active), [true, false])
    await page.screenshot({ path: path.join(shots, "map-dark.png"), fullPage: true })
    await page.close()

    step("cozy on a phone: maps fit, nothing overflows, controls stay reachable, a map below the fold loads when scrolled to")
    tiles = []
    page = await open("theme=dark&cozy=1", { viewport: { width: 360, height: 560 } })
    assert.equal(tiles.filter(t => t.path.startsWith("/15/")).length, 0, "the map below the fold has fetched nothing yet")
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`)
    const phone = await frame(page, 0).boundingBox()
    for (const p of await pins(page, 0)) assert.ok(p.x > phone.x && p.x < phone.x + phone.width, `${p.title} framed on a phone`)
    assert.ok(await zoomOf(page, 1) < 11, "on a phone the same zoom steps back so both places stay in view")
    for (const p of await pins(page, 1)) { const b = await frame(page, 1).boundingBox(); assert.ok(p.x > b.x + 8 && p.x < b.x + b.width - 8, `${p.title} in view on a phone`) }
    const zoomIn = await maps(page).nth(0).getByRole("button", { name: "Zoom in" }).boundingBox()
    assert.ok(zoomIn.width >= 32 && zoomIn.x + zoomIn.width <= phone.x + phone.width, "zoom stays on the map")
    for (let i = 0; i < 3; i++) {
      await frame(page, i).scrollIntoViewIfNeeded()
      await page.waitForFunction(i => {
        const imgs = [...document.querySelectorAll('[data-slot="leaf-card-map-frame"]')[i].querySelectorAll("img")]
        return imgs.length >= 2 && imgs.every(img => img.complete && img.naturalWidth > 0)
      }, i, { timeout: 5000 })
    }
    assert.ok(tiles.some(t => t.path.startsWith("/15/")), "scrolling to it loads its tiles")
    await page.screenshot({ path: path.join(shots, "map-cozy-narrow.png"), fullPage: true })
    await page.close()

    step("tiles that fail leave a plain map with every place still on it")
    page = await open("theme=light", { failTiles: true })
    await page.waitForTimeout(400)
    const hidden = await frame(page, 0).locator("img").evaluateAll(is => is.every(i => i.style.visibility === "hidden"))
    assert.equal(hidden, true, "broken tiles are hidden, not shown as broken images")
    assert.equal((await pins(page, 0)).length, 3)
    await page.close()

    step("streaming: every prefix renders without an error")
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
    page.on("pageerror", error => errors.push(String(error)))
    await page.route("**/*", route => {
      const url = new URL(route.request().url())
      if (url.host === TILE_HOST) return route.fulfill({ contentType: "image/svg+xml", body: tileSvg(0, 0, 0) })
      return url.origin !== new URL(origin).origin ? (foreign.push(url.href), route.abort()) : route.continue()
    })
    await page.goto(`${origin}?stream=1`)
    await page.waitForFunction(() => typeof window.__set === "function")
    const full = await page.evaluate(() => window.__full)
    for (let cut = 1; cut < full.length; cut += 13) {
      await page.evaluate(([text]) => window.__set(text, true), [full.slice(0, cut)])
      await page.waitForTimeout(8)
    }
    await page.evaluate(([text]) => window.__set(text, false), [full])
    await maps(page).nth(2).waitFor()
    await page.close()

    step("no page errors and nothing but OSM tiles left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`card map: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
