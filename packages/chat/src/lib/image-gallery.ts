import { isVideoSrc } from "./media-kind.ts"

// A run of image-only paragraphs (one image per line, or one per paragraph) reads as one set: the message shows it
// as a single gallery instead of a column of small thumbnails. A lone image, a video, and an image sharing its
// paragraph with text keep their usual rendering.

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

export const IMAGE_GALLERY_SLOT = "chat-image-gallery"

const isBlank = (node: HastNode) => node.type === "text" && !(node.value ?? "").trim()
const isImage = (node: HastNode) =>
  node.type === "element" && node.tagName === "img" && !isVideoSrc(String(node.properties?.src ?? ""))

/** The images of a paragraph made of images only (blank text and line breaks between them), else null. */
function paragraphImages(node: HastNode): HastNode[] | null {
  if (node.type !== "element" || node.tagName !== "p") return null
  const images: HastNode[] = []
  for (const child of node.children ?? []) {
    if (isImage(child)) images.push(child)
    else if (!isBlank(child) && !(child.type === "element" && child.tagName === "br")) return null
  }
  return images.length ? images : null
}

function group(parent: HastNode): void {
  const children = parent.children
  if (!children) return
  const out: HastNode[] = []
  for (let i = 0; i < children.length;) {
    const first = paragraphImages(children[i]!)
    if (!first) { group(children[i]!); out.push(children[i++]!); continue }
    // Extend the run over further image-only paragraphs, skipping the blank text between them.
    const images = [...first]
    let end = i + 1
    let next = end
    while (next < children.length) {
      if (isBlank(children[next]!)) { next++; continue }
      const more = paragraphImages(children[next]!)
      if (!more) break
      images.push(...more)
      end = next = next + 1
    }
    if (images.length > 1) out.push({ type: "element", tagName: "div", properties: { dataSlot: IMAGE_GALLERY_SLOT }, children: images })
    else out.push(...children.slice(i, end))
    i = end
  }
  parent.children = out
}

/** Rehype plugin: groups uninterrupted runs of image-only paragraphs into one gallery element. */
export function rehypeImageGallery() {
  return (tree: HastNode) => group(tree)
}
