import { useEffect, useRef, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useUiEnvironment } from "@redbamboo/ui"

/*
 * The chat's media lightbox: one viewer per page, opened from message embeds and from cards. It depends on React and
 * the UI environment only, so a surface that shows cards without the rest of the chat (a public share) can mount it.
 */
// Module-level lightbox state shared across all StreamingText/MarkdownRenderer instances. An image opened from a
// gallery carries the whole gallery, in the order it shows, so the viewer can move through it.
export interface LightboxItem { src: string; alt: string }
/** `tiles` are the gallery's thumbnails, parallel to `items`: closing returns focus to the one now shown. */
export type LightboxState = { type: "image" | "video"; items: LightboxItem[]; index: number; opener: HTMLElement | null; tiles?: HTMLElement[] }
let lightboxState: LightboxState | null = null
const listeners = new Set<() => void>()
/** Opens (or, with null, closes) the viewer on exactly this state. */
export function setLightbox(s: LightboxState | null) { lightboxState = s; listeners.forEach(fn => fn()) }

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
