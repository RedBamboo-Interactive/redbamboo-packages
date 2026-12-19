// Syntax highlighting for fenced code, with the output of `rehype-highlight` called with no options.
//
// rehype-highlight calls `createLowlight(common)` inside its plugin attacher, and react-markdown
// attaches its plugins again on every render, so every render re-registered the grammars and
// highlight.js compiled each one again (the largest single cost of a streamed delta). Here the
// lowlight instance is built once per page; compiled grammars are kept by it. The classes are the
// ones rehype-highlight writes (`hljs`, `language-*`, `hljs-*`) because host-blocks.ts and
// color-swatch.ts read them.

import { toText } from "hast-util-to-text"
import { common, createLowlight } from "lowlight"
import { visit } from "unist-util-visit"

const lowlight = createLowlight(common)

interface HastElement {
  type: "element"
  tagName: string
  properties: { className?: unknown } & Record<string, unknown>
  children: unknown[]
}

/** The language named by a `language-*` / `lang-*` class, or `false` for an explicit no-highlight. */
function languageOf(node: HastElement): string | false | undefined {
  const list = node.properties.className
  if (!Array.isArray(list)) return undefined
  let name: string | undefined
  for (const entry of list) {
    const value = String(entry)
    if (value === "no-highlight" || value === "nohighlight") return false
    if (!name && value.startsWith("lang-")) name = value.slice(5)
    if (!name && value.startsWith("language-")) name = value.slice(9)
  }
  return name
}

export function rehypeHighlight() {
  return (tree: Parameters<typeof visit>[0]) => {
    visit(tree, "element", (node: HastElement, _index, parent: HastElement | undefined) => {
      if (node.tagName !== "code" || !parent || parent.type !== "element" || parent.tagName !== "pre") return
      const lang = languageOf(node)
      if (!lang) return
      if (!Array.isArray(node.properties.className)) node.properties.className = []
      const classes = node.properties.className as unknown[]
      if (!classes.includes("hljs")) classes.unshift("hljs")
      let result
      try {
        result = lowlight.highlight(lang, toText(node as never, { whitespace: "pre" }))
      } catch (error) {
        // A language outside `common` stays plain, as rehype-highlight leaves it.
        if (/Unknown language/.test((error as Error).message)) return
        throw error
      }
      if (result.children.length > 0) node.children = result.children as unknown[]
    })
  }
}
