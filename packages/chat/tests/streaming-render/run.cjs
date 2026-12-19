const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { pathToFileURL } = require("node:url")
const { chromium } = require(require.resolve("playwright", { paths: [path.resolve(__dirname, "../../../testing")] }))

// One streamed text delta must re-render one message. Mounts the real ChatPanel on 400-turn transcripts
// (the live one fed through TranscriptAccumulator, three more static panels beside it), pushes ~25 deltas a
// second and counts ChatMessage renders per delta through a counter injected into chat-message.tsx at
// transform time (no production hook), plus script time per delta and lowlight instances created.
// STREAMING_REPORT_ONLY=1 prints the numbers without asserting (baseline measurement).
const reportOnly = !!process.env.STREAMING_REPORT_ONLY
const DELTAS = Number(process.env.STREAMING_DELTAS ?? 75)

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-streaming-render-"))
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const tailwind = (await import(pathToFileURL(require.resolve("@tailwindcss/vite", { paths: [path.resolve(packageRoot, "../ui")] })))).default
  // Every import of lowlight goes through a shim that counts createLowlight calls.
  const lowlightShim = path.join(__dirname, "lowlight-counter.js")
  const shimLowlight = {
    name: "count-lowlight-instances",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "lowlight" || !importer || importer === lowlightShim || importer.split(path.sep).join("/") === lowlightShim.split(path.sep).join("/")) return null
      return lowlightShim
    },
  }
  const counter = {
    name: "count-chat-message-renders",
    enforce: "pre",
    transform(code, id) {
      if (!id.split(path.sep).join("/").endsWith("/src/components/chat-message.tsx")) return null
      const anchor = "}: ChatMessageProps) {"
      assert(code.includes(anchor), "ChatMessage signature moved: update the render counter")
      return code.replace(anchor, anchor + " { const r = (window as any).__renders as Map<string, number> | undefined; if (r) r.set(block.id, (r.get(block.id) ?? 0) + 1); (window as any).__propDiff?.(block.id, arguments[0]) }")
    },
  }
  const server = await createServer({ configFile: false, root: __dirname, plugins: [shimLowlight, counter, tailwind()],
    cacheDir: path.join(scratch, "streaming-render-vite-cache"), logLevel: "error",
    resolve: {
      dedupe: ["react", "react-dom"],
    },
    optimizeDeps: { include: ["lowlight"], exclude: ["rehype-highlight"] },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [path.resolve(packageRoot, "../.."), scratch] } },
  })
  let browser
  const summaries = {}
  try {
    await server.listen()
    const origin = server.resolvedUrls.local[0]
    browser = await chromium.launch({ headless: true })
    for (const siblings of ["isolated", "rerender"]) {
      const page = await browser.newPage({ viewport: { width: 1800, height: 900 } })
      const errors = []
      page.on("pageerror", error => errors.push(error.message))
      await page.addInitScript(() => {
        window.__renders = new Map()
        // Which props changed identity between two renders of the same message (the memo breakers).
        const previous = new Map()
        window.__changedProps = {}
        // Intl.DateTimeFormat constructions: formatting a date builds one unless the caller keeps it.
        window.__dateFormatters = 0
        const NativeDateTimeFormat = Intl.DateTimeFormat
        Intl.DateTimeFormat = new Proxy(NativeDateTimeFormat, { construct(target, args) { window.__dateFormatters++; return Reflect.construct(target, args) }, apply(target, self, args) { window.__dateFormatters++; return Reflect.apply(target, self, args) } })
        window.__propDiff = (id, props) => {
          const before = previous.get(id)
          previous.set(id, props)
          if (!before) return
          for (const key of Object.keys(props)) {
            if (!Object.is(before[key], props[key])) window.__changedProps[key] = (window.__changedProps[key] ?? 0) + 1
          }
        }
      })
      await page.goto(`${origin}?siblings=${siblings}`)
      await page.waitForFunction(() => window.__ready)
      await page.locator('[data-slot="chat-panel"]').first().waitFor()
      // Warm up one delta so mount-time work is not billed to the first measured one.
      await page.evaluate(() => window.__streamRun(3, 40))
      await page.evaluate(() => { window.__renders.clear(); window.__changedProps = {}; window.__dateFormatters = 0 })
      const perDelta = await page.evaluate(n => window.__streamRun(n, 40), DELTAS)
      const changedProps = await page.evaluate(() => window.__changedProps)
      const dateFormatters = await page.evaluate(() => window.__dateFormatters)
      const created = await page.evaluate(() => window.__lowlightCreated ?? 0)
      const ms = perDelta.map(d => d.ms)
      const summary = {
        deltas: perDelta.length,
        scriptMsPerDelta: { p50: +percentile(ms, 0.5).toFixed(1), p95: +percentile(ms, 0.95).toFixed(1), mean: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1) },
        rendersPerDelta: {
          streamingMessage: +(perDelta.reduce((a, d) => a + d.liveStreaming, 0) / perDelta.length).toFixed(2),
          otherLiveMessages: +(perDelta.reduce((a, d) => a + d.liveOther, 0) / perDelta.length).toFixed(2),
          otherPanels: +(perDelta.reduce((a, d) => a + d.others, 0) / perDelta.length).toFixed(2),
          maxOtherLive: Math.max(...perDelta.map(d => d.liveOther)),
          maxOtherPanels: Math.max(...perDelta.map(d => d.others)),
        },
        lowlightInstancesCreated: created,
        dateFormattersPerDelta: +(dateFormatters / perDelta.length).toFixed(2),
        propsThatChangedBetweenRenders: changedProps,
      }
      summaries[siblings] = summary
      assert.deepEqual(errors, [], "no page errors")
      await page.close()
    }
    console.log(JSON.stringify(summaries, null, 2))
    if (reportOnly) return
    for (const [siblings, s] of Object.entries(summaries)) {
      assert.equal(s.rendersPerDelta.maxOtherLive, 0, `${siblings}: a delta re-rendered an unchanged message of the live panel`)
      assert.equal(s.rendersPerDelta.maxOtherPanels, 0, `${siblings}: a delta re-rendered a message of another panel`)
      assert(s.rendersPerDelta.streamingMessage <= 2, `${siblings}: the streaming message renders about once per delta`)
      assert(s.lowlightInstancesCreated <= 1, `${siblings}: highlight grammars are built once per page, got ${s.lowlightInstancesCreated}`)
    }
    console.log("streaming-render: OK")
  } finally {
    await browser?.close()
    await server.close()
  }
}

main().catch(error => { console.error(error); process.exit(1) })
