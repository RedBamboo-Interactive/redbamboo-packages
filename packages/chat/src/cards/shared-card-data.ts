/** What a share page embeds per card, and how the runtime reads it. Pure: no React, no DOM beyond an attribute. */

export const SHARED_CARD_ATTRIBUTE = "data-leaf-card"
export const SHARED_CARD_READY_ATTRIBUTE = "data-leaf-card-ready"

/** One card as a share page embeds it. */
export interface SharedCardData {
  /** The block's source exactly as shared, without the fences. */
  source: string
  /** `hostBlockKey(source)`. */
  blockKey: string
  /** Renderer state (`$name` keys) the card opens on; absent or null opens on the card's own defaults. */
  state?: Record<string, unknown> | null
  /** Media the share copied: a source path as written in the card, to the image's data: URI. */
  media?: Record<string, string>
}

const SHARED_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/
const PRIVATE_HOST = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[(?:::1?|f[cd][0-9a-f:]*|fe80:[0-9a-f:]*)\])$/i

/** A neutral frame for an image the share could not copy. */
export const SHARED_MEDIA_PLACEHOLDER = "data:image/svg+xml," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><rect width='24' height='24' fill='#8a8c94' fill-opacity='.18'/>"
  + "<path d='M7 16l3.2-4 2.3 2.8 1.7-2 2.8 3.2z' fill='#8a8c94' fill-opacity='.55'/><circle cx='9' cy='9' r='1.4' fill='#8a8c94' fill-opacity='.55'/></svg>")

/**
 * How a shared card resolves its media. Copies the share made win. A path is the app's own, private on a public
 * page, and so is a loopback or private-network host: both show the placeholder rather than asking the viewer's
 * browser for them. Public http(s) images load as written.
 */
export function sharedCardMediaResolver(media: Record<string, string> | undefined): (src: string) => string {
  return src => {
    const copy = media && Object.prototype.hasOwnProperty.call(media, src) ? media[src] : undefined
    if (typeof copy === "string" && SHARED_IMAGE.test(copy)) return copy
    if (src.startsWith("/")) return SHARED_MEDIA_PLACEHOLDER
    try {
      const url = new URL(src)
      if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || PRIVATE_HOST.test(url.hostname))
        return SHARED_MEDIA_PLACEHOLDER
      return url.toString()
    } catch {
      return SHARED_MEDIA_PLACEHOLDER
    }
  }
}

/** Reads one mount point's data, or null when it is not a usable card. */
export function readSharedCard(element: Pick<Element, "getAttribute">): SharedCardData | null {
  try {
    const data = JSON.parse(element.getAttribute(SHARED_CARD_ATTRIBUTE) ?? "") as Partial<SharedCardData> | null
    if (!data || typeof data.source !== "string" || typeof data.blockKey !== "string") return null
    const state = data.state && typeof data.state === "object" && !Array.isArray(data.state) ? data.state : null
    const media = data.media && typeof data.media === "object" && !Array.isArray(data.media) ? data.media : undefined
    return { source: data.source, blockKey: data.blockKey, state, media }
  } catch {
    return null
  }
}
