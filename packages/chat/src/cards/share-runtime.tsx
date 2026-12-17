import { UiEnvironmentProvider } from "@redbamboo/ui"
import { createRoot } from "react-dom/client"
import { MediaLightbox } from "../components/media-lightbox"
import { CardBlock } from "./card-block"
import { CARD_BLOCK_LANGUAGE } from "./language"
import { SHARED_CARD_ATTRIBUTE, SHARED_CARD_READY_ATTRIBUTE, readSharedCard, sharedCardMediaResolver, type SharedCardData } from "./shared-card-data"

/*
 * Cards on a page that is not a chat: a public share snapshot. Each card renders with the real leaf-cards renderer,
 * hostless (the viewer can play with it, nothing is stored, Send is unavailable), opened on the state its person
 * left it in. Each card and the lightbox live in their own shadow root with the runtime stylesheet, so the page's
 * styles cannot reach the card and the card's styles cannot reach the page.
 *
 * The page provides, per card, an element carrying SHARED_CARD_ATTRIBUTE with SharedCardData as JSON, and the
 * no-JavaScript fallback as its content. Once a card's stylesheet has loaded, the element gets
 * SHARED_CARD_READY_ATTRIBUTE; the page hides its fallback on that.
 */

export { SHARED_CARD_ATTRIBUTE, SHARED_CARD_READY_ATTRIBUTE, SHARED_MEDIA_PLACEHOLDER, readSharedCard, sharedCardMediaResolver } from "./shared-card-data"
export type { SharedCardData } from "./shared-card-data"

export interface MountSharedCardsOptions {
  /** The runtime stylesheet's URL, loaded into every card's shadow root. */
  stylesheet: string
  /** Where to look for cards; the whole document by default. */
  root?: ParentNode
}

/** Mounts every shared card under `root`. Returns how many it mounted. */
export function mountSharedCards({ stylesheet, root = document }: MountSharedCardsOptions): number {
  const hosts = [...root.querySelectorAll<HTMLElement>(`[${SHARED_CARD_ATTRIBUTE}]`)]
    .map(host => ({ host, data: readSharedCard(host) }))
    .filter((entry): entry is { host: HTMLElement; data: SharedCardData } => entry.data !== null)
  if (hosts.length === 0) return 0

  // The page follows the system theme; cards follow the page (the `dark:` variant keys off a .dark ancestor).
  const light = globalThis.matchMedia?.("(prefers-color-scheme: light)")
  const frames: HTMLElement[] = []
  const applyTheme = () => { for (const frame of frames) frame.classList.toggle("dark", !light?.matches) }
  light?.addEventListener?.("change", applyTheme)

  const styledRoot = (host: HTMLElement) => {
    const shadow = host.attachShadow({ mode: "open" })
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = stylesheet
    const frame = document.createElement("div")
    frame.setAttribute("data-slot", "leaf-share-card-frame")
    shadow.append(link, frame)
    frames.push(frame)
    applyTheme()
    return { frame, link }
  }

  // One lightbox for the page, in its own styled root above the content.
  const overlayHost = document.createElement("div")
  overlayHost.setAttribute("data-leaf-card-overlay", "")
  document.body.append(overlayHost)
  const overlay = styledRoot(overlayHost)
  createRoot(overlay.frame).render(
    <UiEnvironmentProvider document={document} portalContainer={overlay.frame}>
      <MediaLightbox />
    </UiEnvironmentProvider>,
  )

  for (const { host, data } of hosts) {
    const mount = document.createElement("div")
    mount.setAttribute("data-leaf-card-mount", "")
    mount.hidden = true
    host.append(mount)
    const { frame, link } = styledRoot(mount)
    link.addEventListener("load", () => {
      mount.hidden = false
      host.setAttribute(SHARED_CARD_READY_ATTRIBUTE, "")
    }, { once: true })
    // Without its stylesheet a card would be unreadable: keep the fallback instead.
    link.addEventListener("error", () => mount.remove(), { once: true })
    createRoot(frame).render(
      <UiEnvironmentProvider document={document} portalContainer={frame}>
        <CardBlock source={data.source} language={CARD_BLOCK_LANGUAGE} blockKey={data.blockKey} streaming={false}
          initialState={data.state ?? undefined} resolveMediaSrc={sharedCardMediaResolver(data.media)} />
      </UiEnvironmentProvider>,
    )
  }
  return hosts.length
}
