import assert from "node:assert/strict"
import test from "node:test"
import { IMAGE_GALLERY_SLOT, rehypeImageGallery } from "./image-gallery.ts"

type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] }
const img = (src: string, alt = src) => ({ type: "element", tagName: "img", properties: { src, alt }, children: [] })
const text = (value: string) => ({ type: "text", value })
const br = { type: "element", tagName: "br", properties: {}, children: [] }
const p = (...children: Node[]) => ({ type: "element", tagName: "p", properties: {}, children })
const run = (...children: Node[]) => { const tree = { type: "root", children }; rehypeImageGallery()(tree); return tree.children }
const shape = (nodes: Node[]) => nodes.filter(n => n.type !== "text" || n.value?.trim()).map(n =>
  n.properties?.dataSlot === IMAGE_GALLERY_SLOT ? `gallery(${n.children!.map(c => c.properties!.src).join(",")})`
    : n.tagName === "p" ? `p(${n.children!.map(c => c.tagName === "img" ? c.properties!.src : c.tagName ?? "text").join(",")})` : n.tagName!)

test("image-only paragraphs in a row become one gallery, in order, alt kept", () => {
  const out = run(p(img("a.png", "First")), text("\n"), p(img("b.png")), text("\n"), p(img("c.png")))
  assert.deepEqual(shape(out), ["gallery(a.png,b.png,c.png)"])
  assert.equal(out[0]!.children![0]!.properties!.alt, "First")
})

test("several images on consecutive lines of one paragraph make a gallery too", () => {
  assert.deepEqual(shape(run(p(img("a.png"), text("\n"), img("b.png"), br, img("c.png")))), ["gallery(a.png,b.png,c.png)"])
})

test("text between images splits the run; a single image stays itself", () => {
  const out = run(p(img("a.png")), p(img("b.png")), p(text("Then the storm level:")), p(img("c.png")))
  assert.deepEqual(shape(out), ["gallery(a.png,b.png)", "p(text)", "p(c.png)"])
})

test("an image sharing its paragraph with text, and videos, keep their usual rendering", () => {
  assert.deepEqual(shape(run(p(img("a.png"), text(" the plum one")), p(img("b.png")))), ["p(a.png,text)", "p(b.png)"])
  assert.deepEqual(shape(run(p(img("clip.mp4")), p(img("b.png")))), ["p(clip.mp4)", "p(b.png)"])
})

test("runs inside other elements are grouped too", () => {
  const li = { type: "element", tagName: "li", properties: {}, children: [p(img("a.png")), p(img("b.png"))] }
  const out = run({ type: "element", tagName: "ul", properties: {}, children: [li] })
  assert.deepEqual(shape(out[0]!.children![0]!.children!), ["gallery(a.png,b.png)"])
})
