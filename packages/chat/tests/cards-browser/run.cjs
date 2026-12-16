const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// A card inside a real ChatMessage, with an in-memory CardHost: state, restore, remote updates, Send, links,
// no-host behaviour, no remote code, and the theme matrix (dark, light, contrast, cozy). Everything is served
// locally; any request to another origin fails the run.

function svg(n) {
  const hue = (n * 67) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="hsl(${hue} 55% 45%)"/><circle cx="120" cy="96" r="44" fill="hsl(${hue} 70% 80%)"/></svg>`
}

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-cards-browser-"))
  const shots = path.join(scratch, "cards-browser")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "cards-browser-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = []
  const checks = []
  const ok = (name, fn) => { fn(); checks.push(name) }
  // Names an asynchronous check whose awaited assertions follow; a failing assertion throws before the next step.
  const step = name => checks.push(name)
  try {
    const open = async (query, viewport = { width: 900, height: 1100 }) => {
      const page = await browser.newPage({ viewport })
      page.on("pageerror", error => { throw error })
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith("/img/")) return route.fulfill({ contentType: "image/svg+xml", body: svg(Number(url.pathname.match(/\d+/)[0])) })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.locator('[data-slot="leaf-card"]').waitFor()
      await page.waitForTimeout(150)
      return page
    }
    const radio = (page, name) => page.getByRole("radio", { name, exact: true })
    const cards = page => page.evaluate(() => window.__cards)

    // State: declared defaults, own saves without remount, Send, links.
    const page = await open("theme=dark")
    step("declared $look shows")
    assert.equal(await radio(page, "Plum").getAttribute("aria-checked"), "true", "declared $look is selected")
    assert.equal(await page.locator('[data-slot="leaf-card-status"]').count(), 0, "an unsent card has no status mark")
    step("the card takes the full width of the message column")
    const widths = await page.locator('[data-slot="leaf-card"]').evaluate(card => {
      const panel = card.closest('[data-fixture="panel"]')
      const style = getComputedStyle(panel)
      return { card: card.getBoundingClientRect().width, column: panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) }
    })
    assert.ok(widths.column > 0 && Math.abs(widths.card - widths.column) <= 1, `card ${widths.card}px vs column ${widths.column}px`)
    const viewed = await cards(page)
    ok("viewing a card saves nothing", () => assert.deepEqual(viewed.saves, []))
    await page.screenshot({ path: path.join(shots, "dark.png"), fullPage: true })
    await radio(page, "Cobalt").click()
    await page.getByRole("button", { name: "#c74b7a" }).click()
    await page.waitForTimeout(400)
    let state = await cards(page)
    const lastSave = state.saves.at(-1)
    ok("changes are saved without Send", () => assert.deepEqual({ look: lastSave.state.$look, accent: lastSave.state.$accent }, { look: "Cobalt", accent: "#c74b7a" }))
    ok("a card saves under its message key", () => assert.equal(lastSave.key.messageKey, "6f1c2a9e-1111-4c4c-9d9d-123456789abc"))
    step("a card's own save does not reset it")
    assert.equal(await radio(page, "Cobalt").getAttribute("aria-checked"), "true", "own save does not remount")
    assert.match(await page.locator('[data-slot="leaf-card"]').innerText(), /dressing me in Cobalt with a #c74b7a accent/)
    await page.getByRole("button", { name: "Inspiration" }).click()
    await page.getByRole("button", { name: "Send, render it" }).click()
    await page.waitForTimeout(200)
    state = await cards(page)
    ok("Send delivers message, values and context", () => {
      assert.equal(state.sends.length, 1)
      assert.equal(state.sends[0].message, "Render tomorrow's outfit with this.")
      assert.equal(state.sends[0].title, "Tomorrow's look")
      assert.equal(state.sends[0].values.look, "Cobalt")
      assert.equal(state.sends[0].values.accent, "#c74b7a")
      assert.deepEqual(state.sends[0].context, { source: "test" })
    })
    ok("links go through the host", () => assert.deepEqual(state.opened, ["https://example.com/looks"]))
    assert.match(await page.locator('[data-slot="leaf-card-status"]').innerText(), /^Sent \d/)
    assert.match(await page.locator('[data-slot="leaf-card-status"]').getAttribute("title"), /Sent to Nova at .*Later changes still reach Nova/)
    await page.locator('[data-slot="leaf-card"]').screenshot({ path: path.join(shots, "dark-sent.png") })
    step("a remote revision re-mounts with its state")
    await page.evaluate(() => window.__remote({ $look: "Graphite", $accent: "#5b8bc4", $energy: 2 }))
    await page.waitForTimeout(250)
    assert.equal(await radio(page, "Graphite").getAttribute("aria-checked"), "true", "remote state shows")
    await page.screenshot({ path: path.join(shots, "dark-after-remote.png"), fullPage: true })
    await page.close()

    // Restore on load.
    const restored = await open(`theme=dark&restore=${encodeURIComponent(JSON.stringify({ $look: "Cherry", $accent: "#4a9d5b", $energy: 9 }))}`)
    step("stored state restores over declared defaults")
    assert.equal(await radio(restored, "Cherry").getAttribute("aria-checked"), "true")
    assert.match(await restored.locator('[data-slot="leaf-card"]').innerText(), /dressing me in Cherry with a #4a9d5b accent/)
    step("a restored card's own edit does not re-mount it")
    await restored.locator('[data-slot="leaf-card"]').evaluate(el => { el.dataset.probe = "kept" })
    await radio(restored, "Plum").click()
    await restored.waitForTimeout(400)
    assert.equal((await cards(restored)).saves.at(-1)?.state.$look, "Plum", "the edit is saved")
    assert.equal(await restored.locator('[data-slot="leaf-card"]').getAttribute("data-probe"), "kept", "same DOM: no re-mount")
    await restored.close()

    // No host: renders, works locally, cannot send, stores nothing.
    const bare = await open("theme=dark&host=0")
    await radio(bare, "Cobalt").click()
    step("without a host the card still works locally")
    assert.equal(await radio(bare, "Cobalt").getAttribute("aria-checked"), "true")
    assert.equal(await bare.getByRole("button", { name: "Send, render it" }).isDisabled(), true, "Send is disabled without a host")
    assert.equal(await bare.locator('[data-slot="leaf-card-status"]').count(), 0)
    await bare.close()

    // Frameless: no panel, still full width, title kept.
    const inline = await open("theme=dark&card=inline")
    step("a frameless card sits in the message with no panel")
    const frame = await inline.locator('[data-slot="leaf-card"]').evaluate(el => {
      const style = getComputedStyle(el), panel = el.closest('[data-fixture="panel"]'), p = getComputedStyle(panel)
      return { frame: el.dataset.frame, padY: [style.paddingTop, style.paddingBottom], bg: style.backgroundColor, border: style.borderTopWidth, shadow: style.boxShadow,
        width: el.getBoundingClientRect().width, column: panel.clientWidth - parseFloat(p.paddingLeft) - parseFloat(p.paddingRight) }
    })
    assert.equal(frame.frame, "none")
    assert.equal(frame.bg, "rgba(0, 0, 0, 0)", "no background")
    assert.equal(frame.border, "0px", "no border")
    assert.equal(frame.shadow, "none", "no ring")
    assert.deepEqual(frame.padY, ["12px", "12px"], "room above and below")
    assert.ok(Math.abs(frame.width - frame.column) <= 1, `full width: ${frame.width} vs ${frame.column}`)
    assert.match(await inline.locator('[data-slot="leaf-card"]').innerText(), /Where the week went[\s\S]*Cards/)
    await inline.screenshot({ path: path.join(shots, "inline-dark.png"), fullPage: true })
    await inline.close()

    // Images open the shared lightbox: option tiles as a gallery of every option, Image alone, Gallery as a gallery.
    const pics = await open("theme=dark&card=pictures", { width: 390, height: 900 })
    const box = pics.locator('[data-slot="chat-media-lightbox"]')
    step("an expand control sits on each image option, apart from the select button")
    const expand = name => pics.getByRole("button", { name: `View ${name} full size`, exact: true })
    assert.equal(await pics.locator('[data-slot="image-option-expand"]').count(), 3)
    assert.equal(await pics.locator('[data-slot="image-option"] [data-slot="image-option-expand"]').count(), 0, "not nested in the select button")
    const hit = await expand("Cobalt").boundingBox()
    assert.ok(hit.width >= 32 && hit.height >= 32, `hit target ${hit.width}x${hit.height}`)
    await pics.locator('[data-slot="leaf-card"]').screenshot({ path: path.join(shots, "image-choice-390.png") })
    step("expand opens the lightbox on that option with all options, and picks nothing")
    await expand("Cobalt").click()
    await box.waitFor()
    assert.match(await box.innerText(), /2 \/ 3/)
    assert.equal(await box.locator("img").first().getAttribute("alt"), "Cobalt")
    await pics.screenshot({ path: path.join(shots, "image-choice-lightbox-390.png") })
    await pics.keyboard.press("ArrowRight")
    assert.equal(await box.locator("img").first().getAttribute("alt"), "Graphite")
    await pics.keyboard.press("Escape")
    await box.waitFor({ state: "detached" })
    assert.equal(await expand("Graphite").evaluate(el => el === document.activeElement), true, "focus returns to the tile now shown")
    assert.equal(await radio(pics, "Plum").getAttribute("aria-checked"), "true", "the value is unchanged")
    assert.equal(await radio(pics, "Graphite").getAttribute("aria-checked"), "false")
    step("tapping the thumbnail still selects")
    await radio(pics, "Graphite").click()
    assert.equal(await radio(pics, "Graphite").getAttribute("aria-checked"), "true")
    step("Image opens the lightbox alone")
    await pics.getByRole("button", { name: "View The studio full size" }).click()
    await box.waitFor()
    assert.equal(await box.locator("img").first().getAttribute("alt"), "The studio")
    assert.doesNotMatch(await box.innerText(), /\d \/ \d/)
    await pics.keyboard.press("Escape")
    step("Gallery opens as a navigable gallery")
    await pics.getByRole("button", { name: "View Six full size" }).click()
    await box.waitFor()
    assert.match(await box.innerText(), /2 \/ 2/)
    await pics.close()

    // Theme matrix: the card follows the design tokens.
    const surfaces = {}
    for (const [name, query] of [
      ["light", "theme=light"], ["dark-high-contrast", "theme=dark&contrast=high"], ["light-low-contrast", "theme=light&contrast=low"],
      ["cozy-dark", "theme=dark&cozy=1"], ["cozy-light", "theme=light&cozy=1"],
    ]) {
      const themed = await open(query)
      surfaces[name] = await themed.locator('[data-slot="leaf-card"]').evaluate(el => getComputedStyle(el).backgroundColor)
      await themed.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true })
      await themed.close()
    }
    const darkPage = await open("theme=dark")
    surfaces.dark = await darkPage.locator('[data-slot="leaf-card"]').evaluate(el => getComputedStyle(el).backgroundColor)
    await darkPage.close()
    ok("the card surface follows the theme tokens", () => assert.notEqual(surfaces.dark, surfaces.light))

    ok("no request left the fixture (no devtools CDN, no remote media)", () => assert.deepEqual(foreign, []))
    console.log(`cards browser: ${checks.length} checks passed; surfaces ${JSON.stringify(surfaces)}; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
