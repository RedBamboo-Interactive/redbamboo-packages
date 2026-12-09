const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The chat's image viewer in a real browser: an image opened from a gallery moves through that gallery (buttons,
// arrow keys, a phone swipe) and never into the next one; a lone image has nothing to move to. Opening moves focus
// into the viewer and keeps Tab there; Escape, the close button and the backdrop return focus to the thumbnail of
// the image last shown.

function svg(n) {
  const hue = (n * 67) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="hsl(${hue} 55% 45%)"/><text x="160" y="115" font-size="40" text-anchor="middle" fill="white">${n}</text></svg>`
}

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-lightbox-"))
  const shots = path.join(scratch, "lightbox")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "lightbox-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = [], errors = [], checks = []
  const step = name => checks.push(name)
  try {
    async function open(query, options = { viewport: { width: 1000, height: 900 } }) {
      const page = await browser.newPage(options)
      page.on("pageerror", error => errors.push(String(error)))
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith("/img/")) return route.fulfill({ contentType: "image/svg+xml", body: svg(Number(url.pathname.match(/\d+/)[0])) })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.waitForFunction(() => [...document.querySelectorAll('[data-slot="chat-image-embed"] img')].length === 7
        && [...document.querySelectorAll('[data-slot="chat-image-embed"] img')].every(i => i.complete && i.naturalWidth > 0))
      return page
    }
    const tile = (page, alt) => page.locator(`[data-slot="chat-image-embed"]:has(img[alt="${alt}"])`)
    const viewer = page => page.locator('[data-slot="chat-media-lightbox"]')
    // The alt of the image on show, once it is actually painted.
    const shown = async page => {
      const img = viewer(page).locator("img")
      await img.evaluate(i => i.complete && i.naturalWidth > 0 ? null : new Promise(ok => i.addEventListener("load", ok, { once: true })))
      return img.getAttribute("alt")
    }
    const caption = page => viewer(page).locator('[data-slot="chat-media-lightbox-caption"]').innerText()
    const focus = page => page.evaluate(() => {
      const a = document.activeElement
      if (!a) return "none"
      if (a.closest('[data-slot="chat-media-lightbox"]')) return `viewer:${a.getAttribute("data-slot") === "chat-media-lightbox" ? "chat-media-lightbox" : a.getAttribute("aria-label")}`
      return `page:${a.querySelector?.("img")?.alt ?? a.tagName}`
    })
    const closed = async page => { await viewer(page).waitFor({ state: "detached", timeout: 3000 }) }

    let page = await open("")

    step("opening from a gallery: the clicked image, its place in the gallery, focus inside the viewer")
    await tile(page, "Pixel").click()
    await viewer(page).waitFor()
    assert.equal(await shown(page), "Pixel")
    assert.equal(await viewer(page).getAttribute("aria-label"), "Pixel")
    assert.equal(await caption(page), "2 / 4 · Pixel")
    assert.equal(await focus(page), "viewer:chat-media-lightbox", "focus moves into the viewer")
    assert.equal(await viewer(page).locator("[aria-live]").innerText(), "Image 2 of 4: Pixel")

    step("buttons and arrow keys move through the same gallery, in order, and stop at its ends")
    await viewer(page).getByRole("button", { name: "Next image" }).click()
    assert.equal(await shown(page), "Storybook")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Chunky")
    assert.equal(await viewer(page).getByRole("button", { name: "Next image" }).isDisabled(), true, "no next after the last")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Chunky", "the next gallery is never reached")
    await page.keyboard.press("ArrowLeft")
    await page.keyboard.press("ArrowLeft")
    await viewer(page).getByRole("button", { name: "Previous image" }).click()
    assert.equal(await shown(page), "Painterly")
    assert.equal(await viewer(page).getByRole("button", { name: "Previous image" }).isDisabled(), true, "no previous before the first")
    assert.equal(await caption(page), "1 / 4 · Painterly")
    const painted = await viewer(page).locator("img").evaluate(i => { const r = i.getBoundingClientRect(); return { w: r.width, h: r.height, op: getComputedStyle(i).opacity, vis: getComputedStyle(i).visibility, nat: i.naturalWidth } })
    assert.ok(painted.w > 100 && painted.h > 60 && painted.nat > 0, `the image is on screen: ${JSON.stringify(painted)}`)
    await page.screenshot({ path: path.join(shots, "viewer-wide.png") })

    step("Tab stays inside the viewer")
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab")
      assert.match(await focus(page), /^viewer:/, `Tab ${i + 1} stays in the viewer`)
    }
    await page.keyboard.press("Shift+Tab")
    assert.match(await focus(page), /^viewer:/)

    step("Escape closes and returns focus to the thumbnail of the image last shown")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Storybook")
    await page.keyboard.press("Escape")
    await closed(page)
    assert.equal(await focus(page), "page:Storybook")

    step("from the keyboard: Enter opens the focused thumbnail; the close button returns focus too")
    await tile(page, "Chunky").focus()
    await page.keyboard.press("Enter")
    await viewer(page).waitFor()
    assert.equal(await caption(page), "4 / 4 · Chunky")
    await page.keyboard.press("ArrowLeft")
    await viewer(page).getByRole("button", { name: "Close" }).click()
    await closed(page)
    assert.equal(await focus(page), "page:Storybook")

    step("the second gallery is its own set; a click on the backdrop closes")
    await tile(page, "The hollow").click()
    await viewer(page).waitFor()
    assert.equal(await caption(page), "2 / 2 · The hollow")
    await page.keyboard.press("ArrowLeft")
    assert.equal(await shown(page), "The grove")
    await page.keyboard.press("ArrowLeft")
    assert.equal(await shown(page), "The grove", "the first gallery is never reached")
    await page.mouse.click(8, 8)
    await closed(page)
    assert.equal(await focus(page), "page:The grove")

    step("a lone image: no previous, next or count, arrows do nothing, focus and Escape as for any image")
    await tile(page, "Keeper").click()
    await viewer(page).waitFor()
    assert.equal(await viewer(page).getByRole("button", { name: /Previous image|Next image/ }).count(), 0)
    assert.equal(await caption(page), "Keeper")
    assert.equal(await viewer(page).locator("[aria-live]").count(), 0)
    assert.equal(await focus(page), "viewer:chat-media-lightbox")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Keeper")
    await page.keyboard.press("Escape")
    await closed(page)
    assert.equal(await focus(page), "page:Keeper")
    await page.close()

    step("Leaf image menu is clickable above the enlarged image and owns Escape until it closes")
    page = await open("context-menu")
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    const image = viewer(page).locator("img")
    const menu = page.locator('[data-slot="leaf-context-menu"]')
    await tile(page, "Pixel").click({ button: "right" })
    const copyAddress = menu.locator('[data-menu-item="image-copy-url"]')
    await copyAddress.hover()
    await page.mouse.move(8, 8, { steps: 8 })
    assert.equal(await menu.isVisible(), true, "the thumbnail menu stays open after pointer exit")
    await page.mouse.click(8, 8)
    await menu.waitFor({ state: "detached" })

    await tile(page, "Pixel").click()
    await image.click({ button: "right" })
    await copyAddress.hover()
    await page.mouse.move(8, 8, { steps: 8 })
    assert.equal(await menu.isVisible(), true, "the enlarged image menu stays open after pointer exit")
    await copyAddress.hover()
    assert.equal(await copyAddress.evaluate(item => {
      const box = item.getBoundingClientRect()
      return item.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    }), true, "the menu item receives pointer input above the viewer")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Pixel", "menu arrows do not move the gallery")
    await page.screenshot({ path: path.join(shots, "viewer-context-menu.png") })
    await page.keyboard.press("Escape")
    await menu.waitFor({ state: "detached" })
    assert.match(await focus(page), /^viewer:/, "closing the menu returns focus to the viewer")

    await image.click({ button: "right" })
    await copyAddress.click()
    await menu.waitFor({ state: "detached" })
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), new URL("/img/2.svg", origin).href)
    assert.equal(await shown(page), "Pixel")
    await page.keyboard.press("ArrowRight")
    assert.equal(await shown(page), "Storybook", "viewer arrows work again after the menu closes")
    await page.keyboard.press("Escape")
    await closed(page)
    assert.equal(await focus(page), "page:Storybook")
    await page.close()

    step("on a phone: a sideways swipe moves, a vertical drag does not, controls are big enough and on screen")
    page = await open("theme=light", { viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
    await tile(page, "Pixel").tap()
    await viewer(page).waitFor()
    const swipe = (dx, dy) => viewer(page).locator("img").evaluate((img, [dx, dy]) => {
      const box = img.getBoundingClientRect()
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      const fire = (type, px, py) => img.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", clientX: px, clientY: py, bubbles: true, isPrimary: true }))
      fire("pointerdown", x, y)
      for (let i = 1; i <= 5; i++) fire("pointermove", x + (dx * i) / 5, y + (dy * i) / 5)
      fire("pointerup", x + dx, y + dy)
    }, [dx, dy])
    await swipe(-120, 10)
    assert.equal(await shown(page), "Storybook", "swiping left shows the next image")
    await swipe(120, -8)
    assert.equal(await shown(page), "Pixel", "swiping right shows the previous image")
    await swipe(30, 0)
    assert.equal(await shown(page), "Pixel", "a short drag is not a swipe")
    await swipe(-60, 140)
    assert.equal(await shown(page), "Pixel", "a mostly vertical drag is not a swipe")
    for (const name of ["Previous image", "Next image", "Close"]) {
      const box = await viewer(page).getByRole("button", { name }).boundingBox()
      assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, `${name} is a 44px target on screen: ${JSON.stringify(box)}`)
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`)
    await page.screenshot({ path: path.join(shots, "viewer-phone.png") })
    await viewer(page).getByRole("button", { name: "Close" }).tap()
    await closed(page)
    await page.close()

    step("no page errors and no request left the fixture")
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    console.log(`lightbox: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
