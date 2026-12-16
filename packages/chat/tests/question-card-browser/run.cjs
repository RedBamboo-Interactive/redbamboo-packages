const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The native question card inside a real ChatMessage: single, multiple, Other, free text, image options, option
// previews, Dismiss (only for a parked question with a requestId), unsafe image previews, and the theme matrix.
// Everything is served locally; any request to another origin fails the run.

function svg(n) {
  const hue = (n * 67) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="hsl(${hue} 55% 45%)"/><circle cx="120" cy="96" r="44" fill="hsl(${hue} 70% 80%)"/></svg>`
}

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-question-browser-"))
  const shots = path.join(scratch, "question-card-browser")
  fs.mkdirSync(shots, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "question-browser-vite-cache"),
    server: { port: 0, strictPort: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const foreign = []
  const checks = []
  const step = name => checks.push(name)
  try {
    async function open(query, viewport = { width: 900, height: 900 }) {
      const page = await browser.newPage({ viewport })
      page.on("pageerror", error => { throw error })
      await page.route("**/*", route => {
        const url = new URL(route.request().url())
        if (url.pathname.startsWith("/img/")) return route.fulfill({ contentType: "image/svg+xml", body: svg(Number(url.pathname.match(/\d+/)[0])) })
        if (url.origin !== new URL(origin).origin) { foreign.push(url.href); return route.abort() }
        return route.continue()
      })
      await page.goto(`${origin}?${query}`)
      await page.locator('[data-slot="question-card"]').click()
      await page.locator("[data-question-dialog]").waitFor()
      return page
    }
    const dialog = page => page.locator("[data-question-dialog]")
    const answers = page => page.evaluate(() => window.__answers)
    const send = page => dialog(page).getByRole("button", { name: /Send answer/ })

    // Single choice: one label, sent positionally.
    let page = await open("case=single")
    step("single choice sends the picked label")
    assert.equal(await send(page).isDisabled(), true, "nothing picked, nothing to send")
    await dialog(page).getByRole("radio", { name: /PostgreSQL/ }).click()
    await send(page).click()
    assert.deepEqual((await answers(page))[0].payload, { answers: ["PostgreSQL"] })
    await page.close()

    // Multiple choice with Other: one comma-joined value, Other text inside it.
    page = await open("case=multi")
    step("multiple choice with Other joins into one value")
    await dialog(page).getByRole("checkbox", { name: /Unit/ }).click()
    await dialog(page).getByRole("checkbox", { name: /Release gate/ }).click()
    await dialog(page).getByRole("checkbox", { name: /Other/ }).click()
    await dialog(page).getByRole("textbox").fill("Lint")
    await send(page).click()
    assert.deepEqual((await answers(page))[0].payload, { answers: ["Unit, Release gate, Lint"] })
    await page.close()

    // Free text.
    page = await open("case=free")
    step("a question without options takes free text")
    await dialog(page).getByRole("textbox", { name: "Your answer" }).fill("Cards follow-ups")
    await send(page).click()
    assert.deepEqual((await answers(page))[0].payload, { response: "Cards follow-ups" })
    await page.close()

    // Image options: tiles with the shared component, the picked label is the answer.
    page = await open("case=images", { width: 390, height: 800 })
    step("image previews make the question an image choice")
    await dialog(page).locator('[data-slot="question-image-options"]').waitFor()
    assert.equal(await dialog(page).locator('[data-slot="image-option"] img').count(), 3)
    step("expand opens the lightbox over the dialog without picking")
    await dialog(page).getByRole("button", { name: "View Cobalt full size" }).click()
    const box = page.locator('[data-slot="chat-media-lightbox"]')
    await box.waitFor()
    assert.match(await box.innerText(), /2 \/ 3/)
    await box.getByRole("button", { name: "Next image" }).click()
    assert.equal(await box.locator("img").first().getAttribute("alt"), await dialog(page).locator('[data-slot="image-option"]').nth(2).getAttribute("aria-label"))
    await page.screenshot({ path: path.join(shots, "images-lightbox-over-dialog.png") })
    await page.keyboard.press("Escape")
    await box.waitFor({ state: "detached" })
    await dialog(page).waitFor()
    assert.equal(await dialog(page).locator('[data-slot="image-option"][aria-checked="true"]').count(), 0, "viewing picked nothing")
    await dialog(page).getByRole("radio", { name: "Cobalt" }).click()
    assert.equal(await dialog(page).getByRole("radio", { name: "Cobalt" }).getAttribute("aria-checked"), "true")
    await page.waitForTimeout(400) // the tile's ring animates in
    assert.match(await dialog(page).getByRole("radio", { name: "Cobalt" }).evaluate(el => getComputedStyle(el).boxShadow), / 0px 0px 0px 2px/,
      "the picked tile carries the 2px primary ring")
    await page.screenshot({ path: path.join(shots, "images-dark.png") })
    await send(page).click()
    assert.deepEqual((await answers(page))[0].payload, { answers: ["Cobalt"] })
    await page.close()

    // A long question keeps the dialog capped and scrolls inside it.
    page = await open("case=long")
    step("a long question scrolls inside a capped dialog")
    const fit = await dialog(page).evaluate(el => {
      const body = [...el.querySelectorAll("*")].find(n => n.scrollHeight > n.clientHeight + 20 && getComputedStyle(n).overflowY !== "visible")
      const before = body?.scrollTop
      if (body) body.scrollTop = 200
      return { height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width, view: innerHeight, display: getComputedStyle(el).display,
        scrolls: !!body, moved: body ? body.scrollTop > before : false }
    })
    assert.ok(fit.height <= fit.view * 0.8 + 1, `dialog ${fit.height}px within 80vh of ${fit.view}px`)
    assert.ok(fit.width <= 576 + 1, `dialog width ${fit.width}px capped`)
    assert.equal(fit.display, "flex")
    assert.ok(fit.scrolls && fit.moved, "the body scrolls inside the dialog")
    await page.close()

    // One unsafe source keeps every option a plain row; nothing unsafe reaches the DOM.
    page = await open("case=unsafe")
    step("an unsafe image preview keeps rows and never reaches the DOM")
    assert.equal(await dialog(page).locator('[data-slot="question-image-options"]').count(), 0)
    assert.equal(await page.locator('img[src^="javascript:"]').count(), 0)
    await page.close()

    // Text previews: the pointed or picked option's preview, as preformatted text.
    page = await open("case=preview")
    step("an option's preview shows for the option pointed at or picked")
    assert.match(await dialog(page).locator('[data-slot="question-preview"]').innerText(), /Preview · Sidebar[\s\S]*\| nav/)
    await dialog(page).getByRole("radio", { name: /Tabs/ }).click()
    assert.match(await dialog(page).locator('[data-slot="question-preview"]').innerText(), /Preview · Tabs[\s\S]*\| tab \| tab/)
    await page.screenshot({ path: path.join(shots, "preview-dark.png") })
    await page.close()

    // Dismiss: offered for a parked question, sends a decline with its reason.
    page = await open("case=single")
    step("Dismiss declines a parked question")
    await dialog(page).getByRole("button", { name: "Dismiss" }).click()
    const declined = (await answers(page))[0]
    assert.equal(declined.payload.decline, true)
    assert.match(declined.payload.reason, /dismissed the question/)
    assert.equal(declined.payload.answers, undefined)
    await page.close()

    page = await open("case=single&inferred=1")
    step("an inferred question (no requestId) offers no Dismiss")
    assert.equal(await dialog(page).getByRole("button", { name: "Dismiss" }).count(), 0)
    await page.close()

    // Standalone (no assistant row): the same card, with image tiles and Dismiss, answering with the live requestId.
    page = await open("case=images&standalone=1")
    step("a standalone question card offers image tiles and Dismiss")
    assert.equal(await dialog(page).locator('[data-slot="image-option"] img').count(), 3)
    await dialog(page).getByRole("button", { name: "Dismiss" }).click()
    const standalone = (await answers(page))[0]
    assert.equal(standalone.payload.decline, true)
    assert.equal(standalone.payload.requestId, "req-1")
    await page.close()

    page = await open("case=images&standalone=1&inferred=1")
    step("a standalone inferred question offers no Dismiss")
    assert.equal(await dialog(page).getByRole("button", { name: "Dismiss" }).count(), 0)
    await page.close()

    // Settled and reopened (reload, another device): the delivered answer is shown, and nothing can be sent.
    page = await open("case=images&settled=inline")
    step("a settled image question reopens with its answer picked")
    await dialog(page).getByRole("radio", { name: "Cobalt" }).and(page.locator('[aria-checked="true"]')).waitFor()
    assert.equal(await dialog(page).locator('[data-slot="image-option"][aria-checked="true"]').count(), 1)
    assert.equal(await dialog(page).getByRole("button", { name: /Send answer/ }).count(), 0, "a settled card sends nothing")
    await dialog(page).getByRole("radio", { name: "Plum" }).click({ force: true })
    assert.equal(await dialog(page).getByRole("radio", { name: "Plum" }).getAttribute("aria-checked"), "false", "it cannot be changed")
    await page.waitForTimeout(400) // the dialog fades in
    step("a settled (unpickable) card still opens the viewer")
    await dialog(page).getByRole("button", { name: /^View .* full size$/ }).first().click()
    await page.locator('[data-slot="chat-media-lightbox"]').waitFor()
    await page.keyboard.press("Escape")
    await page.screenshot({ path: path.join(shots, "settled-images-dark.png") })
    await page.close()

    page = await open("case=multi&settled=payload")
    step("a settled multiple choice from history loads its answer once, with Other text")
    await dialog(page).locator('[role="checkbox"][aria-checked="true"]').nth(2).waitFor()
    const ticked = await dialog(page).locator('[role="checkbox"][aria-checked="true"]').allInnerTexts()
    assert.ok(ticked.some(t => /Unit/.test(t)) && ticked.some(t => /Release gate/.test(t)) && ticked.some(t => /Other[\s\S]*Lint/.test(t)), ticked.join(" | "))
    assert.deepEqual(await page.evaluate(() => window.__payloadReads), [7], "the payload is read once, on opening")
    assert.deepEqual(await answers(page), [], "nothing was answered")
    await page.close()

    // Theme matrix on the image question.
    const surfaces = {}
    for (const [name, query] of [
      ["light", "theme=light"], ["dark-high-contrast", "theme=dark&contrast=high"], ["cozy-dark", "theme=dark&cozy=1"], ["cozy-light", "theme=light&cozy=1"],
    ]) {
      const themed = await open(`case=images&${query}`)
      surfaces[name] = await dialog(themed).evaluate(el => getComputedStyle(el).backgroundColor)
      await themed.screenshot({ path: path.join(shots, `images-${name}.png`) })
      await themed.close()
    }
    step("the dialog follows the theme tokens")
    assert.notEqual(surfaces.light, surfaces["dark-high-contrast"])

    step("no request left the fixture")
    assert.deepEqual(foreign, [])
    console.log(`question card browser: ${checks.length} checks passed; screenshots in ${shots}`)
  } finally {
    await browser.close()
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
