const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// Runs of image-only Markdown paragraphs render as one gallery of the usual thumbnails: order and alt text kept,
// a lone image and text untouched, keyboard opening into the existing lightbox, narrow widths, and streaming.

function svg(n) {
  const hue = (n * 67) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="hsl(${hue} 55% 45%)"/><circle cx="160" cy="100" r="50" fill="hsl(${hue} 70% 80%)"/></svg>`
}

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-gallery-"))
  const shots = path.join(scratch, "image-gallery")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "gallery-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = [], errors = [], checks = []
  const step = name => checks.push(name)
  try {
    async function open(query, viewport = { width: 900, height: 900 }) {
      const page = await browser.newPage({ viewport })
      page.on("pageerror", error => errors.push(String(error)))
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith("/img/")) return route.fulfill({ contentType: "image/svg+xml", body: svg(Number(url.pathname.match(/\d+/)[0])) })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      return page
    }
    const gallery = page => page.locator('[data-slot="chat-image-gallery"]')
    // The message renders in steps; measure once the gallery holds its four loaded tiles and stops moving.
    const settled = async page => {
      await page.waitForFunction(() => {
        const imgs = [...document.querySelectorAll('[data-slot="chat-image-gallery"] img')]
        return imgs.length === 4 && imgs.every(i => i.complete && i.naturalWidth > 0)
      })
      let last = ""
      for (let i = 0; i < 20; i++) {
        const now = await gallery(page).evaluate(el => [...el.children].map(c => { const r = c.getBoundingClientRect(); return `${r.left|0},${r.top|0},${r.width|0}` }).join(";"))
        if (now === last) return
        last = now
        await page.waitForTimeout(100)
      }
    }
    const layout = async page => {
      await settled(page)
      return gallery(page).evaluate(el => {
        const tiles = [...el.querySelectorAll(':scope > [data-slot="chat-image-embed"]')].map(t => t.getBoundingClientRect())
        // Columns actually used: the tiles that share the first tile's row.
        return { count: tiles.length, columns: tiles.filter(t => Math.abs(t.top - tiles[0].top) < 1).length,
          width: tiles[0].width, height: tiles[0].height, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }
      })
    }

    let page = await open("")
    await settled(page)
    step("a run of image-only paragraphs is one gallery, in order, alt text kept")
    assert.equal(await gallery(page).count(), 1)
    assert.deepEqual(await gallery(page).locator('[data-slot="chat-image-embed"] img').evaluateAll(imgs => imgs.map(i => i.alt)),
      ["Painterly knight", "Pixel knight", "Storybook knight", "Chunky pixel knight"])
    step("the text after it and the lone image stay as they were")
    assert.match(await page.locator('[data-fixture="panel"]').innerText(), /And the level it lives in:/)
    const lone = page.locator('[data-slot="chat-image-embed"]').filter({ has: page.locator('img[alt="The hollow"]') })
    assert.equal(await lone.evaluate(el => el.closest('[data-slot="chat-image-gallery"]')), null)
    assert.ok(Math.abs((await lone.boundingBox()).width - 80) <= 1, "a lone image keeps its 80px thumbnail")
    step("tiles are square, larger than a thumbnail, side by side")
    const wide = await layout(page)
    assert.equal(wide.count, 4)
    assert.ok(wide.width > 100 && Math.abs(wide.width - wide.height) <= 1, JSON.stringify(wide))
    assert.equal(wide.columns, 4)
    await page.screenshot({ path: path.join(shots, "gallery-dark.png") })

    step("a tile opens the existing lightbox from the keyboard, Escape closes it")
    await gallery(page).locator('[data-slot="chat-image-embed"]').nth(1).focus()
    await page.keyboard.press("Enter")
    const dialog = page.locator('[aria-label="Pixel knight"]')
    await dialog.locator("img").waitFor()
    assert.equal(await dialog.locator("img").getAttribute("src"), "/img/2.svg")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached" })
    await page.close()

    page = await open("theme=light", { width: 360, height: 800 })
    await gallery(page).waitFor()
    step("on a narrow screen the gallery wraps to two columns without overflowing")
    const narrow = await layout(page)
    assert.equal(narrow.columns, 2, JSON.stringify(narrow))
    assert.ok(narrow.overflow <= 0, `horizontal overflow ${narrow.overflow}px`)
    await page.screenshot({ path: path.join(shots, "gallery-narrow-light.png"), fullPage: true })
    await page.close()

    page = await open("stream=1")
    step("streaming: every prefix renders, a half-written image never joins a gallery, the end state is the gallery")
    const full = await page.evaluate(() => window.__full)
    for (let cut = 1; cut < full.length; cut += 9) {
      await page.evaluate(([text]) => window.__set(text, true), [full.slice(0, cut)])
      await page.waitForTimeout(15)
      const tiles = await page.locator('[data-slot="chat-image-gallery"] [data-slot="chat-image-embed"]').count()
      assert.ok(tiles <= 4, `cut ${cut}: ${tiles} tiles`)
      assert.ok(await gallery(page).count() <= 1)
    }
    await page.evaluate(([text]) => window.__set(text, false), [full])
    await page.locator('[data-slot="chat-image-gallery"] [data-slot="chat-image-embed"]').nth(3).waitFor()
    assert.equal(await page.locator('[data-slot="chat-image-gallery"] [data-slot="chat-image-embed"]').count(), 4)
    await page.close()

    step("no page errors and no request left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`image gallery: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
