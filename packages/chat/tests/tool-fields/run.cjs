const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

const limit = 32 * 1024
const large = Buffer.from("x".repeat(limit - 1) + "🌿" + "y".repeat(160 * 1024))
const values = new Map([
  [1, large], [2, "Error from demo"], [4, "Recorded result-specific arguments"],
  [6, "Retry succeeded"], [8, "Current bytes"], [11, JSON.stringify({ file_path: "child.txt", offset: 2 })],
  [13, "Unpaired output"], [14, "Exact late output"], [30, "Durable arguments"], [65, "36 of 41 producers complete"], [66, JSON.stringify({ commandId: "monitor" })],
])

async function main() {
  assert.ok(process.env.REDLEAF_SCRATCH_DIR, "REDLEAF_SCRATCH_DIR is required")
  const scratch = path.resolve(process.env.REDLEAF_SCRATCH_DIR, "chat-tool-fields")
  fs.mkdirSync(scratch, { recursive: true })
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", {
    paths: [path.resolve(__dirname, "../../../ui")],
  })))).default
  const requests = []
  const attachmentPath = "/fields/1/arguments?download=true"
  const attachment = {
    name: "tool-field-attachment",
    configureServer(server) {
      // Chromium's native download can bypass page.route. Serve it before Vite's SPA fallback.
      server.middlewares.use((request, response, next) => {
        if (request.method !== "GET" || request.url !== attachmentPath) return next()
        requests.push({ id: 1, range: request.headers.range, download: true })
        response.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": 'attachment; filename="arguments.txt"',
          "Content-Length": large.length,
          "X-Content-Type-Options": "nosniff",
        })
        response.end(large)
      })
    },
  }
  const server = await createServer({
    configFile: false, root: __dirname, plugins: [attachment, tailwind()], logLevel: "error",
    cacheDir: path.join(scratch, "vite-cache"),
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(__dirname, "../../../..")] } },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  let browser
  try {
    await server.listen()
    const origin = new URL(server.resolvedUrls.local[0]).origin
    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const page = await context.newPage()
    const errors = []
    const foreign = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route("**/*", async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) { foreign.push(url.origin); return route.abort() }
      if (!url.pathname.startsWith("/fields/") || url.searchParams.has("download")) return route.continue()
      const id = Number(url.pathname.split("/")[2])
      const range = route.request().headers().range
      requests.push({ id, range, download: false })
      if (id === 5) return // held until the browser cancels
      const body = Buffer.from(values.get(id) ?? "fixture")
      if (id === 6 && requests.filter(request => request.id === 6).length === 1) {
        return route.fulfill({ status: 200, body })
      }
      const match = /^bytes=(\d+)-(\d+)$/.exec(range)
      assert.ok(match, `expected a closed range, received ${range}`)
      const start = Number(match[1])
      const end = Math.min(Number(match[2]) + 1, body.length)
      return route.fulfill({
        status: 206, body: body.subarray(start, end),
        headers: { "content-range": `bytes ${start}-${end - 1}/${body.length}` },
      })
    })

    await page.goto(origin)
    const marker = name => page.getByRole("button", { name, exact: true })
    const dialog = page.getByRole("dialog")
    const preview = dialog.locator('[data-slot="tool-field-preview"]')
    const close = async () => {
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "detached" })
    }
    const readIds = () => page.evaluate(() => window.fixture.reads)
    const open = async name => {
      await marker(name).click()
      await dialog.getByRole("heading", { name, exact: true }).waitFor()
    }

    await marker("FilePair").waitFor()
    await marker("Write").last().scrollIntoViewIfNeeded()
    assert.equal(await marker("Write").count(), 205)
    assert.equal(await page.getByText("Final reply exactly once.", { exact: true }).count(), 1)
    await marker("FilePair").hover()
    await marker("FilePair").focus()
    assert.match(await marker("FilePair").getAttribute("title"), /demo.txt.*Failed/)
    assert.deepEqual(await readIds(), [])
    assert.deepEqual(await page.evaluate(() => window.fixture.downloads), [])
    assert.deepEqual(requests, [])

    await page.keyboard.press("Enter")
    await preview.waitFor()
    assert.equal((await preview.textContent()).length, limit - 1)
    assert.deepEqual(requests, [{ id: 1, range: "bytes=0-32767", download: false }])
    await dialog.getByRole("button", { name: "Next bytes" }).click()
    await dialog.getByText(/^Bytes 32769–65536/).waitFor()
    assert.match(await preview.textContent(), /^🌿y+/u)
    assert.ok(Buffer.byteLength(await preview.textContent()) <= limit + 3)
    assert.equal(requests[1].range, "bytes=32768-65535")
    assert.equal(requests.length, 2)
    const downloadPromise = page.waitForEvent("download")
    await dialog.getByRole("link", { name: "Download arguments" }).click()
    const download = await downloadPromise
    assert.equal(download.url(), origin + attachmentPath)
    assert.equal(download.suggestedFilename(), "arguments.txt")
    assert.deepEqual(requests.at(-1), { id: 1, range: undefined, download: true })
    assert.deepEqual(fs.readFileSync(await download.path()), large, "download delivers the full recorded bytes")
    await dialog.getByRole("button", { name: "Result", exact: true }).click()
    await dialog.getByText("Error from demo", { exact: true }).waitFor()
    assert.equal(requests.at(-1).id, 2)
    await dialog.getByRole("button", { name: "Result arguments" }).click()
    await dialog.getByText("Recorded result-specific arguments").waitFor()
    assert.equal(requests.at(-1).id, 4)
    assert.equal(await marker("Result").and(page.locator("[data-part-index]")).count(), 0)
    await page.keyboard.press("ArrowRight")
    await dialog.getByRole("heading", { name: "Pending", exact: true }).waitFor()
    await page.keyboard.press("ArrowLeft")
    await dialog.getByRole("heading", { name: "FilePair", exact: true }).waitFor()
    await close()
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-tool-use-id") === "file")
    await open("FilePair")
    await dialog.getByRole("button", { name: "Open", exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.fixture.openedFiles), [{ path: "demo.txt", line: 4 }])

    const readsBeforeStates = (await readIds()).length
    for (const [name, status] of [
      ["Expired", "Tool detail has expired."], ["Empty", "This field is empty."],
      ["Unknown", "Tool detail is unavailable."], ["Name only", "No content"],
    ]) {
      await open(name)
      await dialog.getByText(status, { exact: true }).waitFor()
      await close()
    }
    await open("Pending")
    await dialog.getByText("Tool detail is pending.").waitFor()
    assert.equal((await readIds()).length, readsBeforeStates)
    await page.evaluate(() => window.fixture.ready())
    await dialog.getByText("Durable arguments").waitFor()
    assert.equal(requests.at(-1).id, 30)
    await close()

    await open("Late result")
    await dialog.getByText("No content", { exact: true }).waitFor()
    const beforeArrival = (await readIds()).length
    await page.evaluate(() => window.fixture.arrive())
    await dialog.getByRole("heading", { name: "Late result", exact: true }).waitFor()
    await dialog.getByText("Exact late output", { exact: true }).waitFor()
    assert.deepEqual((await readIds()).slice(beforeArrival), [14])
    await close()
    assert.equal(await marker("Result").and(page.locator("[data-part-index]")).count(), 0)

    await open("Retryable")
    await dialog.getByText("Could not load tool detail.").waitFor()
    await dialog.getByRole("button", { name: "Retry" }).click()
    await dialog.getByText("Retry succeeded").waitFor()
    await close()

    await open("Stale")
    await dialog.getByText("Loading tool detail…").waitFor()
    await page.evaluate(() => window.fixture.replace())
    await dialog.getByText("Current bytes").waitFor()
    await page.evaluate(() => window.fixture.deliverLate())
    assert.ok((await page.evaluate(() => window.fixture.aborts)).includes(7))
    assert.equal(await dialog.getByText("Stale bytes").count(), 0)
    await close()

    await page.evaluate(() => window.fixture.resetLate())
    await open("Stale")
    await dialog.getByText("Loading tool detail…").waitFor()
    const beforeClose = (await page.evaluate(() => window.fixture.aborts)).length
    await close()
    await page.evaluate(() => window.fixture.deliverLate())
    assert.equal((await page.evaluate(() => window.fixture.aborts)).length, beforeClose + 1)

    const waiting = page.waitForRequest(request => request.url().includes("/fields/5/"))
    await open("Cancel")
    await waiting
    await dialog.getByRole("button", { name: "Next activity" }).click()
    await dialog.getByRole("heading", { name: "Agent", exact: true }).waitFor()
    await page.waitForFunction(() => window.fixture.aborts.includes(5))
    await dialog.getByRole("group", { name: "Background activity" }).getByRole("button", { name: "Read" }).click()
    await dialog.getByRole("navigation", { name: "Background activity path" }).waitFor()
    await dialog.getByText("child.txt", { exact: true }).waitFor()
    await close()
    await open("Orphan")
    await dialog.getByText("Unpaired output").waitFor()
    await close()

    const terminalInput = marker("Terminal input")
    assert.match(await terminalInput.locator(".activity-marker-visual").getAttribute("style"), /--color-accent-gold/)
    assert.equal(await marker("TerminalPoll").count(), 0)
    const terminalReads = (await readIds()).length
    await open("Bash")
    await dialog.getByText("57 polls · 9 output updates", { exact: true }).waitFor()
    await dialog.getByText("Process completed normally.", { exact: true }).waitFor()
    assert.equal((await readIds()).length, terminalReads)
    await dialog.getByRole("button", { name: "Output at poll 6", exact: true }).click()
    await dialog.getByText("36 of 41 producers complete", { exact: true }).waitFor()
    assert.deepEqual((await readIds()).slice(terminalReads), [65])
    await close()
    await open("Terminal input")
    await dialog.getByRole("button", { name: "Open terminal command" }).click()
    await dialog.getByRole("heading", { name: "Bash", exact: true }).waitFor()
    assert.deepEqual((await readIds()).slice(terminalReads), [65, 66])
    await close()

    await page.evaluate(() => window.fixture.setMonitorLoaded(false))
    await open("Terminal input")
    await dialog.getByRole("button", { name: "Open terminal command" }).click()
    await dialog.getByRole("status").getByText("The command is outside the loaded history.").waitFor()
    await close()
    await page.evaluate(() => window.fixture.setMonitorLoaded(true))

    for (const scope of ["discussion-a/epoch-2", "discussion-b/epoch-2"]) {
      await page.evaluate(() => window.fixture.resetLate())
      await open("Stale")
      await dialog.getByText("Loading tool detail…").waitFor()
      const before = (await readIds()).length
      const aborts = (await page.evaluate(() => window.fixture.aborts)).length
      await page.evaluate(scope => window.fixture.setScope(scope), scope)
      await dialog.waitFor({ state: "detached" })
      await page.evaluate(() => window.fixture.deliverLate())
      assert.equal((await readIds()).length, before)
      assert.equal((await page.evaluate(() => window.fixture.aborts)).length, aborts + 1)
    }

    await page.setViewportSize({ width: 390, height: 760 })
    await open("Bash")
    await dialog.getByText("57 polls · 9 output updates", { exact: true }).waitFor()
    const bounds = await dialog.boundingBox()
    assert.ok(bounds && bounds.width <= 390)
    await close()
    await open("FilePair")
    await preview.waitFor()
    await dialog.getByRole("button", { name: "Result", exact: true }).click()
    await dialog.getByText("Error from demo", { exact: true }).waitFor()
    await page.screenshot({ path: path.join(scratch, "mobile-preview.png") })
    assert.deepEqual(errors, [])
    assert.deepEqual(foreign, [])
    assert.ok(requests.filter(request => !request.download).every(({ range }) => {
      const [start, end] = range.slice(6).split("-").map(Number)
      return end - start + 1 <= limit
    }))
    console.log(`205 compact calls, ${requests.length} explicit field requests including one download, zero eager or foreign requests`)
  } finally {
    await browser?.close()
    await server.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
