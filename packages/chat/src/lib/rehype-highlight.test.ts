import assert from "node:assert/strict"
import test from "node:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import Markdown from "react-markdown"
import upstream from "rehype-highlight"
import remarkGfm from "remark-gfm"
import { rehypeHighlight } from "./rehype-highlight.ts"

const render = (content: string, plugin: typeof upstream | typeof rehypeHighlight) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], rehypePlugins: [plugin] }, content))

const samples: Record<string, string> = {
  typescript: "```ts\nconst a: number = 1 // note\nexport function f(x: string) { return `${x}!` }\n```",
  "language- prefix": "```language-json\n{\"a\": [1, true, null]}\n```",
  "lang- class through html": "<pre><code class=\"lang-python\">def f(x):\n    return x * 2\n</code></pre>",
  csharp: "```csharp\npublic class A { public int B => 1; }\n```",
  "unknown language stays plain": "```nova-report\ndone ad7278d0: shipped\n```",
  "no language is not detected": "```\nconst a = 1\n```",
  "no-highlight": "<pre><code class=\"no-highlight\">const a = 1</code></pre>",
  "inline code": "Use `const a = 1` and `#fff` here.",
  "two blocks and prose": "Before\n\n```bash\nls -la | grep x\n```\n\nBetween\n\n```css\na { color: #fff; }\n```\n\nAfter",
  "empty block": "```ts\n```",
}

for (const [name, markdown] of Object.entries(samples)) {
  test(`highlights ${name} exactly as rehype-highlight does`, () => {
    assert.equal(render(markdown, rehypeHighlight), render(markdown, upstream))
  })
}

test("a highlighted block carries the hljs and language classes that host blocks and swatches read", () => {
  const html = render(samples.typescript, rehypeHighlight)
  assert.match(html, /<code class="hljs language-ts">/)
  assert.match(html, /hljs-keyword/)
})

test("one instance serves every attach, repeatedly", () => {
  const first = render(samples.typescript, rehypeHighlight)
  for (let i = 0; i < 5; i++) assert.equal(render(samples.typescript, rehypeHighlight), first)
})
