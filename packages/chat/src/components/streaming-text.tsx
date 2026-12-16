import { memo, useState, useRef, useEffect, useMemo, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import {
  buttonVariants,
  copyTextToClipboard,
  EntityCard,
  Icon,
  useContextMenuEnabled,
  useContextTarget,
  useEntityCardPresentation,
  useEntityInteraction,
  useUiEnvironment,
} from "@redbamboo/ui"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import rehypeHighlight from "rehype-highlight"
import {
  parseEntityEmbedParagraph,
  resolveEntityEmbedCardView,
  type EntityEmbedReference,
} from "../lib/entity-embed"
import { isImageUrl } from "../lib/event-image"
import { canonicalizeLeafLinkHref, isExternalWebLink, isInternalLeafLink } from "../lib/external-web-link"
import { resolveChatMediaSrc } from "../lib/media-url"
import { parseLocalFileLink } from "../lib/local-file-link"
import { isVideoSrc } from "../lib/media-kind"
import { useVideoPoster } from "../lib/use-video-poster"
import { isUnsafeLinkHref, remarkUserText } from "../lib/user-markdown"
import { rehypeColorSwatches } from "../lib/color-swatch"
import { rehypeOrderedListMarkers } from "../lib/ordered-list-markers"
import { IMAGE_GALLERY_SLOT, rehypeImageGallery } from "../lib/image-gallery"
import { codeBlockActionEntries, codeBlockSource, type HastLike } from "../lib/chat-actions"
import { fencedBlockLanguage, hostBlockKey, type HastElementLike } from "../lib/host-blocks"
import { HostBlockScope, useChatBlockRenderers, useHostBlockScope, type ChatBlockRenderers } from "./host-blocks"
import { BUILTIN_BLOCK_RENDERERS } from "../cards/builtin"

type FileLinkResolver = (
  filePath: string,
  opts?: { line?: number; column?: number },
) => (() => void) | undefined

const AUTHORED_LINK_CLASS_NAME = "inline-flex max-w-full items-center gap-1 rounded-md border border-overlay-10 bg-overlay-4 px-1.5 py-0.5 font-sans text-[0.85em] text-muted-foreground no-underline align-baseline transition-colors hover:border-overlay-30 hover:bg-overlay-6"

// Module-level lightbox state shared across all StreamingText/MarkdownRenderer instances. An image opened from a
// gallery carries the whole gallery, in the order it shows, so the viewer can move through it.
interface LightboxItem { src: string; alt: string }
/** `tiles` are the gallery's thumbnails, parallel to `items`: closing returns focus to the one now shown. */
type LightboxState = { type: "image" | "video"; items: LightboxItem[]; index: number; opener: HTMLElement | null; tiles?: HTMLElement[] }
let lightboxState: LightboxState | null = null
const listeners = new Set<() => void>()
function setLightbox(s: LightboxState | null) { lightboxState = s; listeners.forEach(fn => fn()) }

const activeElement = () => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null))

/** Opens the chat's media lightbox, the one an embed opens on click. */
export function openMediaLightbox(src: string, type: "image" | "video", alt = "") {
  setLightbox({ type, items: [{ src, alt }], index: 0, opener: activeElement() })
}
/** Opens the lightbox on `items[index]` with the whole gallery to move through; `tiles` (parallel to `items`) get focus back on close. */
export function openMediaGallery(items: LightboxItem[], index: number, opener: HTMLElement | null, tiles?: HTMLElement[]) {
  if (items.length) setLightbox({ type: "image", items, index: Math.min(Math.max(0, index), items.length - 1), opener, tiles })
}
function subscribeLightbox(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }
function getLightbox() { return lightboxState }

/** Closes the lightbox and gives focus back to the thumbnail of the image last shown, else to what opened it. */
function closeLightbox() {
  const s = lightboxState
  setLightbox(null)
  const target = [s?.tiles?.[s.index], s?.opener].find(el => el?.isConnected)
  target?.focus({ preventScroll: true })
}

function stepLightbox(delta: number) {
  const s = lightboxState
  if (!s) return
  const index = Math.min(s.items.length - 1, Math.max(0, s.index + delta))
  if (index !== s.index) setLightbox({ ...s, index })
}

/** The images of the gallery a tile belongs to, in the order they show; a tile outside a gallery is alone. */
function galleryOf(tile: HTMLElement): { items: LightboxItem[]; index: number; tiles: HTMLElement[] } {
  const gallery = tile.closest(`[data-slot="${IMAGE_GALLERY_SLOT}"]`)
  const tiles = gallery ? [...gallery.querySelectorAll<HTMLElement>('[data-slot="chat-image-embed"]')] : [tile]
  const usable = tiles.filter(t => t.dataset.contextMediaSrc)
  const index = usable.indexOf(tile)
  if (index < 0) return { items: [{ src: tile.dataset.contextMediaSrc ?? "", alt: tile.querySelector("img")?.alt ?? "" }], index: 0, tiles: [tile] }
  return { items: usable.map(t => ({ src: t.dataset.contextMediaSrc!, alt: t.querySelector("img")?.alt ?? "" })), index, tiles: usable }
}

/** How far a finger must travel sideways, more than up or down, before a swipe changes the image. */
const SWIPE_DISTANCE = 48
const LIGHTBOX_CONTROL = "flex size-11 items-center justify-center rounded-full bg-black/45 text-white shadow-md ring-1 ring-white/15 transition-colors hover:bg-black/65 outline-none focus-visible:ring-2 focus-visible:ring-white disabled:pointer-events-none disabled:opacity-0"

function Chevron({ d }: { d: string }) {
  return <svg viewBox="0 0 16 16" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
}

export function MediaLightbox() {
  const state = useSyncExternalStore(subscribeLightbox, getLightbox)
  const environment = useUiEnvironment()
  const dialog = useRef<HTMLDivElement>(null)
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null)
  const open = state !== null

  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      // The menu and its submenus handle keys while they own focus inside the viewer.
      const target = e.target as HTMLElement | null
      if (e.defaultPrevented || (target && dialog.current?.contains(target)
        && target.closest?.('[role="menu"]'))) return
      if (e.key === "Escape") { e.preventDefault(); closeLightbox(); return }
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if ((lightboxState?.items.length ?? 0) < 2 || target?.closest?.("video")) return
        e.preventDefault()
        stepLightbox(e.key === "ArrowRight" ? 1 : -1)
        return
      }
      // A modal keeps Tab inside it.
      if (e.key === "Tab" && dialog.current) {
        const focusable = [...dialog.current.querySelectorAll<HTMLElement>("button:not([disabled]), video[controls], [href]")]
        if (!focusable.length) { e.preventDefault(); dialog.current.focus(); return }
        const at = focusable.indexOf(environment.document.activeElement as HTMLElement)
        const next = e.shiftKey ? (at <= 0 ? focusable.length - 1 : at - 1) : (at < 0 || at === focusable.length - 1 ? 0 : at + 1)
        e.preventDefault()
        focusable[next]!.focus()
      }
    }
    environment.document.addEventListener("keydown", handler)
    return () => environment.document.removeEventListener("keydown", handler)
  }, [environment.document, open])

  // Opening moves focus into the viewer, so keyboard and screen reader users are where the image is.
  useEffect(() => {
    if (open) dialog.current?.focus({ preventScroll: true })
  }, [open])

  // The images on either side load ahead, so moving to them shows a picture rather than an empty frame.
  const before = state?.type === "image" ? state.items[state.index - 1]?.src : undefined
  const after = state?.type === "image" ? state.items[state.index + 1]?.src : undefined
  useEffect(() => {
    for (const src of [before, after]) {
      if (!src) continue
      const img = new Image()
      img.decoding = "async"
      img.src = src
    }
  }, [before, after])

  if (!state) return null
  const item = state.items[state.index] ?? state.items[0]!
  const many = state.items.length > 1
  const position = many ? `${state.index + 1} / ${state.items.length}` : ""

  return createPortal(
    <div
      ref={dialog}
      tabIndex={-1}
      data-slot="chat-media-lightbox"
      data-context-menu-portal=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm outline-none animate-in fade-in duration-300"
      onClick={(e) => { if (e.target === e.currentTarget) closeLightbox() }}
      role="dialog"
      aria-modal="true"
      aria-label={item.alt || (state.type === "video" ? "Video player" : "Image preview")}
    >
      <div
        className="max-w-4xl max-h-[90vh] overflow-auto animate-in fade-in zoom-in-98 duration-200"
        style={many ? { touchAction: "pan-y pinch-zoom" } : undefined}
        onClick={e => e.stopPropagation()}
        onPointerDown={e => { if (many && e.pointerType !== "mouse") swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId } }}
        onPointerUp={e => {
          const start = swipe.current
          swipe.current = null
          if (!start || start.id !== e.pointerId) return
          const dx = e.clientX - start.x, dy = e.clientY - start.y
          if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) stepLightbox(dx < 0 ? 1 : -1)
        }}
        onPointerCancel={() => { swipe.current = null }}
      >
        {state.type === "video" ? (
          <video src={item.src} controls autoPlay className="max-w-full max-h-[85vh] rounded-xl" />
        ) : (
          <img src={item.src} alt={item.alt} draggable={false} className="max-w-full max-h-[85vh] rounded-xl object-contain select-none" />
        )}
        {(item.alt || position) && (
          <p className="text-sm text-text-muted text-center px-4 py-2" data-slot="chat-media-lightbox-caption">
            {position && <span className="tabular-nums">{position}</span>}
            {position && item.alt && <span aria-hidden="true"> · </span>}
            {item.alt}
          </p>
        )}
      </div>
      {many && (
        <>
          <span className="sr-only" aria-live="polite">{`Image ${state.index + 1} of ${state.items.length}${item.alt ? `: ${item.alt}` : ""}`}</span>
          <button type="button" aria-label="Previous image" disabled={state.index === 0} onClick={() => stepLightbox(-1)}
            className={`${LIGHTBOX_CONTROL} absolute left-3 top-1/2 -translate-y-1/2 sm:left-6`}>
            <Chevron d="M10 3.5 5.5 8l4.5 4.5" />
          </button>
          <button type="button" aria-label="Next image" disabled={state.index === state.items.length - 1} onClick={() => stepLightbox(1)}
            className={`${LIGHTBOX_CONTROL} absolute right-3 top-1/2 -translate-y-1/2 sm:right-6`}>
            <Chevron d="M6 3.5 10.5 8 6 12.5" />
          </button>
        </>
      )}
      <button type="button" aria-label="Close" onClick={closeLightbox} className={`${LIGHTBOX_CONTROL} absolute right-3 top-3 sm:right-6 sm:top-6`}>
        <Chevron d="M4 4l8 8M12 4l-8 8" />
      </button>
    </div>,
    environment.portalContainer,
  )
}

export function ImageThumbnail({ src, alt, resolve }: { src?: string; alt?: string; resolve?: (s: string) => string | undefined }) {
  const resolved = resolveChatMediaSrc(src, resolve)

  return (
    <button
      onClick={e => setLightbox({ type: "image", ...galleryOf(e.currentTarget), opener: e.currentTarget })}
      data-slot="chat-image-embed"
      data-context-media={resolved ? "image" : undefined}
      data-context-media-src={resolved || undefined}
      className="inline-block size-20 rounded-xl overflow-hidden border border-overlay-10 hover:border-overlay-30 transition-colors cursor-pointer my-1 align-top"
    >
      <img src={resolved} alt={alt || ""} loading="lazy" className="block size-full object-cover" />
    </button>
  )
}

function MarkdownLink({
  href,
  children,
  resolve,
  resolveFileLink,
  currentOrigin,
  leafMenu,
  ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  resolve?: (s: string) => string | undefined
  resolveFileLink?: FileLinkResolver
  currentOrigin: string
  /** The Leaf context menu is on: a local file link declares its path (Copy path, "Open in Code"). */
  leafMenu?: boolean
}) {
  if (isImageUrl(href)) {
    const alt = typeof children === "string" ? children : ""
    return <ImageThumbnail src={href} alt={alt} resolve={resolve} />
  }

  href = canonicalizeLeafLinkHref(href)
  const localFile = parseLocalFileLink(href)
  if (localFile) {
    const action = resolveFileLink?.(localFile.filePath, {
      line: localFile.line,
      column: localFile.column,
    })
    const fallbackLabel = localFile.filePath.replace(/\\/g, "/").split("/").pop() ?? localFile.filePath
    const location = localFile.line
      ? `, line ${localFile.line}${localFile.column ? `, column ${localFile.column}` : ""}`
      : ""
    const className = `${AUTHORED_LINK_CLASS_NAME} disabled:cursor-default disabled:opacity-60`
    const declared = leafMenu
      ? { "data-context-file": localFile.filePath, "data-context-file-line": localFile.line ? String(localFile.line) : undefined }
      : {}
    const content = (
      <>
        <Icon name="ph-bold ph-file" aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{children || fallbackLabel}</span>
        {localFile.line && <span className="shrink-0 text-text-muted">:{localFile.line}</span>}
      </>
    )
    return action ? (
      <button
        type="button"
        data-slot="local-file-link"
        {...declared}
        className={className}
        title={`Open ${localFile.filePath}${location}`}
        aria-label={`Open ${localFile.filePath}${location}`}
        onClick={action}
      >
        {content}
      </button>
    ) : (
      <span data-slot="local-file-link" {...declared} className={className} title={localFile.filePath}>{content}</span>
    )
  }

  if (isInternalLeafLink(href, currentOrigin)) {
    return (
      <a
        {...props}
        data-slot="internal-leaf-link"
        href={href}
        className={`${AUTHORED_LINK_CLASS_NAME} ${props.className ?? ""}`}
        style={{ ...props.style, textDecoration: "none" }}
      >
        <Icon name="ph-bold ph-leaf" aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{children || href}</span>
      </a>
    )
  }

  if (isExternalWebLink(href)) {
    return (
      <a
        {...props}
        data-slot="external-web-link"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={`${AUTHORED_LINK_CLASS_NAME} ${props.className ?? ""}`}
        style={{ ...props.style, textDecoration: "none" }}
        title={props.title ?? `Open ${href} in a new tab`}
      >
        <Icon name="ph-bold ph-globe" aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{children || href}</span>
      </a>
    )
  }

  if (isUnsafeLinkHref(href)) return <span>{children}</span>

  return <a {...props} href={href}>{children}</a>
}

/**
 * A fenced block with a Copy button, shown while the Leaf context menu is on.
 * The button sits inside the `pre` so the Markdown's block structure and
 * spacing stay exactly as rendered without it; Copy takes the block's source
 * from its syntax tree, never from the highlighted DOM.
 */
function CodeBlock({ node, children, style, className, ...props }: React.HTMLAttributes<HTMLPreElement> & { node?: HastLike }) {
  const environment = useUiEnvironment()
  const ref = useRef<HTMLPreElement>(null)
  const nodeRef = useRef(node)
  nodeRef.current = node
  const [copied, setCopied] = useState(false)
  const resetRef = useRef(0)
  useEffect(() => () => environment.window.clearTimeout(resetRef.current), [environment.window])

  const copy = () => {
    void copyTextToClipboard(codeBlockSource(nodeRef.current), environment.document).then((ok) => {
      if (!ok) return
      setCopied(true)
      environment.window.clearTimeout(resetRef.current)
      resetRef.current = environment.window.setTimeout(() => setCopied(false), 1500)
    })
  }
  useContextTarget(ref, () => codeBlockActionEntries(copy))

  return (
    <pre ref={ref} {...props} data-slot="chat-code-block" className={`group/code ${className ?? ""}`} style={{ ...style, position: "relative" }}>
      <button
        type="button"
        onClick={copy}
        data-slot="chat-code-copy"
        aria-label={copied ? "Copied" : "Copy code"}
        title={copied ? "Copied" : "Copy code"}
        className="flex size-6 items-center justify-center rounded-md border border-overlay-10 font-sans text-xs text-text-muted shadow-sm transition-opacity duration-150 hover:text-contrast focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/code:opacity-100"
        // Opaque, in the block's own colour, so long lines never show through it.
        style={{ position: "absolute", top: "0.375rem", right: "0.375rem", zIndex: 1, background: "var(--code-bg)" }}
      >
        <i aria-hidden="true" className={copied ? "ph-bold ph-check" : "ph-bold ph-copy"} />
      </button>
      {children}
    </pre>
  )
}

const VideoThumbnail = memo(function VideoThumbnail({ src, alt, resolve }: { src?: string; alt?: string; resolve?: (s: string) => string | undefined }) {
  const resolved = resolveChatMediaSrc(src, resolve)
  const poster = useVideoPoster(resolved)

  return (
    <button
      onClick={e => setLightbox({ type: "video", items: [{ src: resolved || "", alt: alt || "" }], index: 0, opener: e.currentTarget })}
      data-context-media={resolved ? "video" : undefined}
      data-context-media-src={resolved || undefined}
      className="inline-block rounded-lg overflow-hidden border border-overlay-10 hover:border-overlay-30 transition-colors cursor-pointer my-1 relative"
    >
      {poster ? (
        <img src={poster} alt={alt || ""} className="w-20 h-20 object-cover" />
      ) : (
        <div className="w-20 h-20 bg-overlay-6" />
      )}
      <div className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="white" className="drop-shadow-md">
          <path d="M4 2.5v11l9-5.5z" />
        </svg>
      </div>
    </button>
  )
}, (prev, next) => prev.src === next.src && prev.alt === next.alt)

function EntityMarkdownCard({ reference }: { reference: EntityEmbedReference }) {
  const requestedEntity = {
    id: reference.id,
    typeSlug: reference.typeSlug,
    name: reference.name,
  }
  const presentation = useEntityCardPresentation(requestedEntity)
  const view = resolveEntityEmbedCardView(reference, presentation)

  return (
    <div
      data-slot="entity-embed"
      data-entity-presentation={presentation ? "resolved" : "fallback"}
      className="my-2 w-full font-sans"
    >
      <EntityCard
        entity={view.entity}
        visual={view.visual}
        subtitle={view.subtitle}
        size="md"
        variant="outlined"
        width="half"
        action={{
          kind: "inspect",
          href: reference.href,
          ariaLabel: `Inspect ${reference.name}`,
        }}
        actions={(
          <a
            data-slot="entity-card-open"
            href={reference.href}
            className={buttonVariants({
              variant: "ghost",
              size: "icon-xs",
              className: "text-text-muted",
            })}
            aria-label={`Open ${view.entity.name} in Database`}
            title={`Open ${view.entity.name} in Database`}
          >
            <Icon name="ph-bold ph-arrow-square-out" aria-hidden="true" className="size-4" />
          </a>
        )}
      />
    </div>
  )
}

/**
 * A fenced block a host renders itself. Its source comes from the syntax tree, as Code Copy's does, so the
 * transcript, copy and export keep the authored lines.
 */
function HostBlock({ node, renderers, resolveMediaSrc }: {
  node: HastElementLike | undefined
  renderers: ChatBlockRenderers
  resolveMediaSrc?: (src: string) => string | undefined
}) {
  const scope = useHostBlockScope()
  const language = fencedBlockLanguage(node)
  const Block = language ? renderers[language] : undefined
  if (!language || !Block) return null
  const source = codeBlockSource(node)
  return (
    <div data-slot="chat-host-block" data-language={language} className="my-2 w-full font-sans">
      <Block source={source} language={language} messageKey={scope.messageKey} blockKey={hostBlockKey(source)}
        streaming={scope.streaming} resolveMediaSrc={resolveMediaSrc} />
    </div>
  )
}

function hasHostBlock(node: HastElementLike | undefined, renderers: ChatBlockRenderers): boolean {
  const language = fencedBlockLanguage(node)
  return !!language && Object.prototype.hasOwnProperty.call(renderers, language)
}

const IMAGE_GALLERY_CLASS = "my-2 grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2"
  + " [&>[data-slot=chat-image-embed]]:my-0 [&>[data-slot=chat-image-embed]]:aspect-square"
  + " [&>[data-slot=chat-image-embed]]:h-auto [&>[data-slot=chat-image-embed]]:w-full"

function useMarkdownComponents(
  resolveImageSrc: ((src: string) => string | undefined) | undefined,
  resolveFileLink: FileLinkResolver | undefined,
  currentOrigin: string,
  /** Authored text only: a user-typed message never turns into a host's widget. */
  hostBlocks = true,
) {
  const entityEmbedsEnabled = useEntityInteraction() !== null
  const leafMenu = useContextMenuEnabled()
  const registered = useChatBlockRenderers()
  // Built-in blocks (Cards) render for every host; a host's own registration for the same language wins.
  const renderers = useMemo<ChatBlockRenderers | null>(
    () => hostBlocks ? { ...BUILTIN_BLOCK_RENDERERS, ...(registered ?? {}) } : null,
    [hostBlocks, registered])
  const resolveRef = useRef(resolveImageSrc)
  resolveRef.current = resolveImageSrc

  return useMemo(() => ({
    img: ({ src, alt }: React.ImgHTMLAttributes<HTMLImageElement>) => {
      const s = src?.toString()
      if (isVideoSrc(s)) return <VideoThumbnail src={s} alt={alt?.toString()} resolve={resolveRef.current} />
      return <ImageThumbnail src={s} alt={alt?.toString()} resolve={resolveRef.current} />
    },
    a: ({ href, children, node: _node, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { node?: unknown }) => (
      <MarkdownLink href={href} resolve={resolveRef.current} resolveFileLink={resolveFileLink} currentOrigin={currentOrigin} leafMenu={leafMenu} {...props}>{children}</MarkdownLink>
    ),
    // A run of image-only paragraphs: the same thumbnails, laid out as one responsive gallery.
    div: ({ node: _node, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { node?: unknown; "data-slot"?: string }) =>
      props["data-slot"] === IMAGE_GALLERY_SLOT
        ? <div {...props} className={IMAGE_GALLERY_CLASS}>{children}</div>
        : <div {...props}>{children}</div>,
    p: ({ node, children, ...props }: React.HTMLAttributes<HTMLParagraphElement> & { node?: unknown }) => {
      const reference = entityEmbedsEnabled
        ? parseEntityEmbedParagraph(node, currentOrigin)
        : null
      return reference
        ? <EntityMarkdownCard reference={reference} />
        : <p {...props}>{children}</p>
    },
    // Fenced blocks render as before unless the Leaf context menu is on, or a host renders their language.
    ...(leafMenu || renderers ? {
      pre: ({ node, children, ...props }: React.HTMLAttributes<HTMLPreElement> & { node?: unknown }) => {
        const hast = node as HastElementLike | undefined
        if (renderers && hasHostBlock(hast, renderers)) return <HostBlock node={hast} renderers={renderers} resolveMediaSrc={resolveRef.current} />
        return leafMenu
          ? <CodeBlock node={hast} {...props}>{children}</CodeBlock>
          : <pre {...props}>{children}</pre>
      },
    } : {}),
  }), [currentOrigin, entityEmbedsEnabled, leafMenu, renderers, resolveFileLink])
}

const CHARS_PER_FRAME = 3
const MESSAGE_REHYPE_PLUGINS = [rehypeHighlight, rehypeColorSwatches, rehypeOrderedListMarkers, rehypeImageGallery]

export function StreamingText({
  content,
  isLive,
  resolveImageSrc,
  resolveFileLink,
}: {
  content: string
  isLive: boolean
  resolveImageSrc?: (src: string) => string | undefined
  resolveFileLink?: FileLinkResolver
}) {
  const environment = useUiEnvironment()
  const revealedRef = useRef(isLive ? 0 : content.length)
  const targetRef = useRef(content.length)
  const rafRef = useRef<number>(0)
  const [revealed, setRevealed] = useState(revealedRef.current)

  targetRef.current = content.length

  useEffect(() => {
    if (!isLive) {
      revealedRef.current = content.length
      setRevealed(content.length)
      return
    }
    const tick = () => {
      if (revealedRef.current < targetRef.current) {
        revealedRef.current = Math.min(revealedRef.current + CHARS_PER_FRAME, targetRef.current)
        setRevealed(revealedRef.current)
      }
      rafRef.current = environment.window.requestAnimationFrame(tick)
    }
    rafRef.current = environment.window.requestAnimationFrame(tick)
    return () => environment.window.cancelAnimationFrame(rafRef.current)
  }, [environment.window, isLive, content.length])

  const mdComponents = useMarkdownComponents(resolveImageSrc, resolveFileLink, environment.window.location.origin)

  return (
    <HostBlockScope streaming={isLive}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={MESSAGE_REHYPE_PLUGINS}
        components={mdComponents}
        urlTransform={(u: string) => u}
      >
        {content.slice(0, revealed)}
      </Markdown>
    </HostBlockScope>
  )
}

const AUTHORED_REMARK_PLUGINS = [remarkGfm]
const USER_TEXT_REMARK_PLUGINS = [remarkGfm, remarkUserText]

export function MarkdownRenderer({
  content,
  userText,
  resolveImageSrc,
  resolveFileLink,
}: {
  content: string
  /** Typed by a person: keep their line breaks and show raw HTML literally. */
  userText?: boolean
  resolveImageSrc?: (src: string) => string | undefined
  resolveFileLink?: FileLinkResolver
}) {
  const environment = useUiEnvironment()
  const mdComponents = useMarkdownComponents(resolveImageSrc, resolveFileLink, environment.window.location.origin, !userText)

  return (
    <Markdown
      remarkPlugins={userText ? USER_TEXT_REMARK_PLUGINS : AUTHORED_REMARK_PLUGINS}
      rehypePlugins={MESSAGE_REHYPE_PLUGINS}
      components={mdComponents}
      urlTransform={(u: string) => u}
    >
      {content}
    </Markdown>
  )
}
