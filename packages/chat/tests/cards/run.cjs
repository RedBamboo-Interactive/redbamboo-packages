const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { pathToFileURL } = require("node:url")

// leaf-cards@1 contract and rendering, server-side through the real MarkdownRenderer.
globalThis.window = { location: { origin: "http://127.0.0.1" } }
globalThis.document = { body: {} }

const GOLDEN = require("./fixtures.cjs")
const GOLDEN_CHARTS = require("./fixtures-charts.cjs")
const GOLDEN_INPUTS = require("./fixtures-inputs.cjs")
const GOLDEN_MAP = require("./fixtures-map.cjs")
const GOLDEN_CHECKLIST = require("./fixtures-checklist.cjs")
const COMPONENTS = ["Card", "Stack", "Text", "Tag", "Metric", "Divider", "Table", "BarChart", "LineChart", "ColumnChart", "PieChart", "Progress", "Steps", "Button", "Buttons",
  "Choice", "MultiChoice", "TextField", "Slider", "Toggle", "ColorField", "ImageChoice", "Rank", "DateField", "Calendar",
  "Checklist", "Image", "Gallery", "ImageCompare", "Map"]
const STYLE_PROP = /^(class|className|style|css|color|colour|background|bg|width|height|size|font|fontSize|px|tw)$/i

async function main() {
  const packageRoot = path.resolve(__dirname, "../..")
  const scratch = process.env.REDLEAF_SCRATCH_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "chat-cards-"))
  const { createServer } = await import(pathToFileURL(require.resolve("vite")))
  const server = await createServer({ configFile: false, root: __dirname, logLevel: "error",
    cacheDir: path.join(scratch, "cards-vite-cache"),
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    server: { middlewareMode: true, hmr: false, fs: { allow: [path.resolve(packageRoot, "../..")] } },
    ssr: { noExternal: [/^@redbamboo\//] },
    resolve: { dedupe: ["react", "react-dom"] },
  })
  let checks = 0
  const ok = (fn) => { fn(); checks++ }
  try {
    const m = await server.ssrLoadModule(path.join(__dirname, "cases.tsx"))

    // Contract: the component set, no styling handles, golden programs parse clean.
    ok(() => assert.deepEqual(Object.keys(m.leafCards.components).sort(), [...COMPONENTS].sort(), "leaf-cards@1 component set"))
    ok(() => assert.equal(m.leafCards.root, "Card"))
    for (const [name, { shape }] of Object.entries(m.componentSchemas()))
      for (const prop of Object.keys(shape))
        ok(() => assert.doesNotMatch(prop, STYLE_PROP, `${name}.${prop} would let an Agent style a card`))
    const golden = m.parse(GOLDEN)
    ok(() => assert.deepEqual(golden.meta.errors, [], "golden programs parse with no errors"))
    ok(() => assert.deepEqual(golden.meta.unresolved, [], "golden programs resolve every name"))
    ok(() => assert.ok(golden.root, "golden programs have a root"))
    const charts = m.parse(GOLDEN_CHARTS)
    ok(() => assert.deepEqual(charts.meta.errors, [], "chart golden programs parse with no errors"))
    ok(() => assert.deepEqual(charts.meta.unresolved, [], "chart golden programs resolve every name"))
    ok(() => assert.equal(charts.root?.props?.children?.length, 9, "every chart golden statement is reachable from its root"))
    const inputs = m.parse(GOLDEN_INPUTS)
    ok(() => assert.deepEqual(inputs.meta.errors, [], "input golden programs parse with no errors"))
    ok(() => assert.deepEqual(inputs.meta.unresolved, [], "input golden programs resolve every name"))
    ok(() => assert.equal(inputs.root?.props?.children?.length, 9, "every input golden statement is reachable from its root"))
    const maps = m.parse(GOLDEN_MAP)
    ok(() => assert.deepEqual(maps.meta.errors, [], "map golden programs parse with no errors"))
    ok(() => assert.deepEqual(maps.meta.unresolved, [], "map golden programs resolve every name"))
    ok(() => assert.equal(maps.root?.props?.children?.length, 3, "every map golden statement is reachable from its root"))

    const checklists = m.parse(GOLDEN_CHECKLIST)
    ok(() => assert.deepEqual(checklists.meta.errors, [], "checklist golden programs parse with no errors"))
    ok(() => assert.deepEqual(checklists.meta.unresolved, [], "checklist golden programs resolve every name"))
    ok(() => assert.equal(checklists.root?.props?.children?.length, 2, "every checklist golden statement is reachable from its root"))

    // Prompt: every component signature, no tool calls.
    const contract = m.leafCardsAuthoringContract()
    for (const name of COMPONENTS) ok(() => assert.ok(contract.split(/\r?\n/).some(l => l.startsWith(name + "(")), `${name} is in the authoring contract`))
    ok(() => assert.doesNotMatch(contract, /\bQuery\(/, "no Query in the contract"))

    // The checked-in contract (what Skills embed) is exactly what the library generates.
    const generatedPath = path.join(packageRoot, "src/cards/authoring-contract.generated.md")
    const generated = `<!-- Generated from leaf-cards@1 by leafCardsAuthoringContract(). Do not edit: run \`pnpm test:cards -- --write\`. -->\n\n${contract}\n`
    if (process.argv.includes("--write")) fs.writeFileSync(generatedPath, generated)
    ok(() => assert.equal(fs.readFileSync(generatedPath, "utf8").replace(/\r\n/g, "\n"), generated,
      "authoring-contract.generated.md is stale: run `pnpm test:cards -- --write`"))

    // Before the runtime loads, a card is a quiet placeholder; then it renders through the markdown path.
    const card0 = '```openui-lang\nroot = Card("Early", [])\n```\n'
    ok(() => assert.match(m.render(card0), /data-slot="leaf-card-loading"/, "the runtime is not loaded until a card needs it"))
    await m.preloadCards()

    // Rendering through the markdown path.
    const card = 'Pick one.\n\n```openui-lang\nroot = Card("Tomorrow\'s look", [pick, send])\n$look = "Plum"\npick = Choice("look", ["Plum", "Cobalt"], $look)\nsend = Button("Send", @ToAssistant("Go with this"), "default")\n```\n'
    const bare = m.render(card)
    ok(() => assert.match(bare, /data-slot="chat-host-block" data-language="openui-lang"/, "cards are built in, no host needed"))
    ok(() => assert.match(bare, /data-slot="leaf-card"/))
    ok(() => assert.match(bare, /Tomorrow&#x27;s look/))
    // Declared and restored $state are applied by OpenUI in an effect, so they are checked in the browser test.
    ok(() => assert.match(bare, /<button[^>]* disabled=""[^>]*>Send</, "Send is disabled without a host"))
    ok(() => assert.doesNotMatch(bare, /leaf-card-status/, "no status mark without a host"))
    ok(() => assert.match(bare, /Pick one\./, "surrounding prose still renders"))

    const host = m.fakeHost({ $look: "Cobalt" })
    const hosted = m.render(card, { host, messageKey: "6f1c2a9e-1111-4c4c-9d9d-123456789abc" })
    ok(() => assert.doesNotMatch(hosted, /leaf-card-status|Saved as you go/, "an unsent card carries no status mark or footer"))
    ok(() => assert.doesNotMatch(hosted, /<button[^>]* disabled=""[^>]*>Send</, "Send is live with a host and a stable message"))

    const fallbackId = m.render(card, { host, messageKey: undefined })
    ok(() => assert.doesNotMatch(fallbackId, /sees your choices/, "no stable message key, no storage"))

    const streaming = m.render(card, { host, messageKey: "6f1c2a9e-1111-4c4c-9d9d-123456789abc", streaming: true })
    ok(() => assert.doesNotMatch(streaming, /sees your choices/, "a streaming card stores nothing"))

    const typed = m.render(card, { host, messageKey: "6f1c2a9e-1111-4c4c-9d9d-123456789abc", userText: true })
    ok(() => assert.doesNotMatch(typed, /leaf-card/, "user-typed text never becomes a card"))

    const unsafe = m.render('```openui-lang\nroot = Card("x", [Image("javascript:alert(1)"), Image("/api/assets/ok.png")])\n```\n')
    ok(() => assert.doesNotMatch(unsafe, /javascript:/, "unsafe media never reaches the DOM"))
    ok(() => assert.match(unsafe, /src="\/api\/assets\/ok.png"/))

    // Charts and figures: Recharts stays out of the server render (a sized placeholder), the rest renders inline.
    const figures = m.render("```openui-lang\n" + GOLDEN_CHARTS + "\n```\n")
    ok(() => assert.equal((figures.match(/data-slot="leaf-card-chart-loading"/g) || []).length, 5, "each chart holds a placeholder until Recharts loads"))
    ok(() => assert.match(figures, /role="meter"[^>]*aria-valuenow="40"/, "Progress is a meter with its value"))
    ok(() => assert.match(figures, />3 \/ 5</, "Progress with a max shows value / max"))
    ok(() => assert.match(figures, /data-state="done"[\s\S]*aria-current="step"[\s\S]*data-state="todo"/, "Steps mark done, current and to-do in order"))
    ok(() => assert.match(figures, /data-slot="leaf-card-sparkline"/, "a Metric with a trend draws a sparkline"))
    ok(() => assert.match(figures, /--leaf-series-1:#D4AA4F/, "chart slots carry the series colours"))

    // Inputs render on the server too: no media without a safe URL, a ranking in its bound order, real dates only.
    const inputsHtml = m.render("```openui-lang\n" + GOLDEN_INPUTS + "\n```\n")
    ok(() => assert.match(inputsHtml, /data-slot="leaf-card-compare"[\s\S]*src="\/api\/assets\/a.png"[\s\S]*src="\/api\/assets\/b.png"/, "ImageCompare shows both images"))
    ok(() => assert.match(inputsHtml, /aria-label="Wipe between Draft and Final"/, "the wipe is a labelled range"))
    ok(() => assert.match(inputsHtml, /data-slot="leaf-card-rank"/))
    ok(() => assert.match(inputsHtml, /type="date"[^>]*min="2026-12-01"/, "DateField is a date input with its bounds"))
    ok(() => assert.match(inputsHtml, /type="datetime-local"/, "DateField with time is a date-time input"))
    ok(() => assert.match(inputsHtml, /data-slot="leaf-card-calendar-month"[^>]*>December 2026</, "Calendar opens on its month"))
    ok(() => assert.equal((inputsHtml.match(/role="gridcell"/g) || []).length, 35, "December 2026 is five Monday-first weeks"))
    ok(() => assert.match(inputsHtml, /data-date="2026-12-24"[^>]*aria-label="[^"]*1 event"/, "event days say how many events they hold"))
    ok(() => assert.match(inputsHtml, /data-slot="leaf-card-bars" role="radiogroup"/, "a named BarChart is pickable"))
    const unsafeCompare = m.render('```openui-lang\nroot = Card("x", [ImageCompare("javascript:alert(1)", "/api/assets/b.png")])\n```\n')
    ok(() => assert.doesNotMatch(unsafeCompare, /javascript:/, "unsafe compare media never reaches the DOM"))

    // Maps render on the server as OpenStreetMap tiles with attribution, numbered pins and a Google Maps link per place.
    const mapHtml = m.render("```openui-lang\n" + GOLDEN_MAP + "\n```\n")
    ok(() => assert.equal((mapHtml.match(/data-slot="leaf-card-map"/g) || []).length, 3, "three maps"))
    ok(() => assert.doesNotMatch(mapHtml, /leaf-card-map-tile|openstreetmap\.org\/\d/, "no tile is requested before the map is on screen"))
    ok(() => assert.equal((mapHtml.match(/href="https:\/\/www\.openstreetmap\.org\/copyright"/g) || []).length, 3, "every map credits OpenStreetMap"))
    ok(() => assert.match(mapHtml, /href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=46\.4628,6\.8419"[^>]*aria-label="Open Vevey in Google Maps"/, "each place opens in Google Maps"))
    ok(() => assert.equal((mapHtml.match(/data-slot="leaf-card-map-link"/g) || []).length, 6))
    ok(() => assert.match(mapHtml, /aria-label="Map of 3 places"/))
    ok(() => assert.match(mapHtml, /aria-label="Map of Lausanne"[^>]*data-zoom="15"/, "one place opens at street level"))
    ok(() => assert.match(mapHtml, /data-zoom="11"/, "a zoom the places fit at is kept"))
    ok(() => assert.match(mapHtml, /role="radiogroup" aria-label="Places"/, "a named map is pickable"))
    // Checklist: native checkboxes, a separate isolated link per row, safe links only, duplicate ids skipped.
    const fence = body => "```openui-lang\n" + body + "\n```\n"
    const listHtml = m.render(fence(GOLDEN_CHECKLIST))
    ok(() => assert.equal((listHtml.match(/data-slot="leaf-card-checklist"/g) || []).length, 2, "two checklists"))
    ok(() => assert.equal((listHtml.match(/type="checkbox"/g) || []).length, 4, "one checkbox per row, the repeated id skipped"))
    ok(() => assert.match(listHtml, /role="heading" aria-level="3"[^>]*>Cleaning supplies<\/div>/, "the name is the group heading"))
    ok(() => assert.match(listHtml, /role="group" aria-labelledby=/, "the group is named by its heading"))
    ok(() => assert.match(listHtml, /<span aria-hidden="true">0\/2<\/span><span class="sr-only">0 of 2 ticked<\/span>/, "the count is visible and spoken"))
    ok(() => assert.equal((listHtml.match(/data-slot="leaf-card-checklist-link"/g) || []).length, 1, "only the http(s) link renders"))
    ok(() => assert.match(listHtml, /<a href="https:\/\/www\.coop\.ch\/de\/p\/6818979" target="_blank" rel="noopener noreferrer"[^>]*aria-label="Open Microfibre cloths at coop\.ch \(opens in a new tab\)"/, "the link isolates the new tab and names its row and destination"))
    ok(() => assert.doesNotMatch(listHtml, /javascript:/, "an unsafe link never reaches the DOM"))
    ok(() => assert.match(listHtml, /<img src="\/api\/assets\/cloths.png" alt=""/, "the photo is decorative beside its label"))
    ok(() => assert.match(listHtml, /size-\[44px\] shrink-0[^"]*object-contain/, "the photo is a contained 44px thumbnail"))
    ok(() => assert.doesNotMatch(listHtml, /<label[^>]*>(?:(?!<\/label>)[\s\S])*<a /, "ticking and opening never share a control"))
    ok(() => assert.doesNotMatch(m.render(fence('root = Card("x", [Checklist("Empty", [{label: 3}, "text"])])')), /leaf-card-checklist"/, "no valid rows, no checklist"))

    const plain = m.render('```openui-lang\nroot = Card("x", [Map([[46.5, 6.6], [95, 1]], ["Ok", "Off the planet"])])\n```\n')
    ok(() => assert.doesNotMatch(plain, /Off the planet/, "a coordinate that is not on Earth is dropped"))
    ok(() => assert.doesNotMatch(plain, /role="radiogroup"/, "an unnamed map is not pickable"))

    console.log(`cards: ${checks} checks passed`)
  } finally {
    await server.close()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
