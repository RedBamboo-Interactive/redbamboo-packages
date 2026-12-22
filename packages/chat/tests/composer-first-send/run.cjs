const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// The first message of an empty chat leaves the composer empty, and a draft that was not sent survives a remount.
async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-first-send-"))
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  const server = await createServer({ configFile: false, root: __dirname, plugins: [tailwind()],
    cacheDir: path.join(scratch, "first-send-vite-cache"),
    resolve: { alias: {
      react: path.join(packageRoot, "node_modules/react"), "react-dom": path.join(packageRoot, "node_modules/react-dom"),
    } },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch] } },
  })
  let browser
  let failed = 0
  try {
    await server.listen()
    browser = await chromium.launch({ headless: true })
    const scenario = async (name, query, run) => {
      const context = await browser.newContext()
      const page = await context.newPage()
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      try {
        await page.goto(server.resolvedUrls.local[0] + query)
        await run(page, page.locator('[data-slot="composer"] textarea'), page.locator('[data-slot="composer-attachments"]').getByText("a.pdf"))
        assert.deepEqual(errors, [])
        console.log("PASS", name)
      } catch (error) {
        failed++
        console.log("FAIL", name, "-", error.message.split("\n")[0])
      }
      await context.close()
    }
    const stored = page => page.evaluate(() => localStorage.getItem("fixture-drafts:discussion-1"))
    const attach = (page, file) => page.locator('[data-slot="composer"] input[type="file"]:not([accept])')
      .setInputFiles({ name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") }).then(() => file.waitFor())

    for (const [where, query] of [["without a header", ""], ["with a header", "?header=1"]]) {
      for (const withFile of [false, true]) {
        await scenario(`first message ${where}${withFile ? ", with a file" : ""}`, query, async (page, box, file) => {
          await box.fill("Read this")
          if (withFile) await attach(page, file)
          // The draft is stored by now, as it is when somebody reads what they wrote before sending it.
          await page.waitForFunction(() => localStorage.getItem("fixture-drafts:discussion-1")?.includes("Read this"))
          await box.press("Enter")
          await page.waitForFunction(() => window.sent.length === 1)
          await page.locator('[data-slot="chat-panel"]').getByText("Read this").first().waitFor()
          await page.waitForTimeout(700)
          assert.equal(await box.inputValue(), "", "the composer still holds the sent text")
          assert.equal(await file.count(), 0, "the composer still holds the sent file")
          assert.equal(await stored(page), null, "the sent text is still stored as a draft")
          assert.equal(await page.evaluate(() => window.sent.length), 1)
        })
      }
    }
    await scenario("a draft that was not sent survives a remount", "", async (page, box) => {
      await box.fill("Not finished")
      await page.evaluate(() => window.show(false))
      await box.waitFor({ state: "detached" })
      await page.evaluate(() => window.show(true))
      await page.waitForFunction(() => document.querySelector('[data-slot="composer"] textarea')?.value === "Not finished")
    })
  } finally {
    await browser?.close()
    await server.close()
  }
  if (failed) process.exitCode = 1
}

main().catch(error => { console.error(error); process.exit(1) })
