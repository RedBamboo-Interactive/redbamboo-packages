// "Pop out as overlay": a dock panel moves into the browser's one always-on-top
// Document Picture-in-Picture window, its live content and all. Import-free for
// node tests.
//
// The browser allows a single PiP window across every tab and window, and a new
// request closes the existing one. So the overlay is one slot per JS window,
// shared by every dock in it (`windowOverlaySlot`), and the windows of an origin
// tell each other on a BroadcastChannel who holds it: a window that takes it
// says so before the browser closes the holder's, and the holder hands its panel
// back itself. The PiP window's own `pagehide` is the backstop for every close.
//
// Coordination is a BroadcastChannel rather than a Web Lock because the take has
// to happen inside the click: `requestWindow()` needs the user's activation, so a
// window cannot first ask (asynchronously) whether the slot is free. Messages
// keep every window's view of the slot current without asking, and a claim
// reaches the holder in the same turn as the browser's own replacement.

export const DOCK_OVERLAY_CHANNEL = "redbamboo:dock:overlay:v1"
export const DOCK_OVERLAY_DEFAULT_SIZE = { width: 420, height: 600 } as const
/**
 * How long the overlay waits for a panel that is about to register (`popOut` of an
 * id its owner is rendering now): a few frames' worth, and a lazily loaded panel.
 */
export const DOCK_OVERLAY_ARRIVAL_LIMIT = 1_000

/**
 * Why a pop-out came to nothing: the browser refused the window ("denied"), the
 * panel never registered in time ("timeout"), or it registered but cannot go
 * there (it opted out, docking turned off: "refused").
 */
export type DockOverlayFailure = "denied" | "timeout" | "refused"

/** Why a panel left the overlay. */
export type DockOverlayCloseReason =
  /** "Dock back", or the dock's own API. */
  | "docked"
  /** The overlay window was closed (its close button, the opener unloading). */
  | "closed"
  /** Another panel of this window took the overlay; the window stays open. */
  | "replaced"
  /** Another window of the app took the overlay. */
  | "taken"
  /** The panel closed, its dock went away, or docking turned off. */
  | "released"

export type DockOverlayUnsupportedReason = "unavailable" | "iframe" | "mobile" | "coarse-pointer"

export interface DockOverlaySupport {
  supported: boolean
  reason?: DockOverlayUnsupportedReason
}

export interface DockOverlaySize {
  width: number
  height: number
}

/** The opened overlay window, ready for a panel. */
export interface DockOverlaySurface {
  window: Window
  /** Where the dock renders the overlay: its header row and the panel body. */
  root: HTMLElement
  /** Where menus, dialogs, tooltips and toasts of the overlay portal. */
  portal: HTMLElement
}

export interface DockOverlayController {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>
}

type Listening = {
  addEventListener(type: string, listener: () => void, options?: boolean | AddEventListenerOptions): void
  removeEventListener(type: string, listener: () => void, options?: boolean | EventListenerOptions): void
}

/** What the slot reads of the window it lives in. */
export type DockOverlayView = Partial<Listening> & {
  top?: unknown
  documentPictureInPicture?: DockOverlayController
  navigator?: {
    userAgent?: string
    userAgentData?: { mobile?: boolean }
    /** Where the browser reports it: the transient activation a new overlay window needs. */
    userActivation?: { isActive: boolean }
  }
  matchMedia?: (query: string) => { matches: boolean }
}

/**
 * One request for the overlay (a panel of a dock). `enter` gives it the window;
 * `leave` takes it back, synchronously, before anything else gets the window.
 */
export interface DockOverlayTenant {
  /** The dock it belongs to: a hand-over between two panels of one dock is not a close for that dock. */
  readonly owner: object
  enter(surface: DockOverlaySurface): void
  /** `next`: the tenant the window goes to now, when it stays open. */
  leave(reason: DockOverlayCloseReason, next: DockOverlayTenant | null): void
  /** The window it waited for never came (the browser refused the request). */
  failed?(): void
}

/** Turns a freshly opened overlay window into a surface; `dispose` stops what it keeps in sync. */
export type DockOverlayPrepare = (opener: DockOverlayView, overlay: Window) => { surface: DockOverlaySurface; dispose(): void }

type Channel = Pick<BroadcastChannel, "postMessage" | "addEventListener" | "removeEventListener">
type Message = {
  kind: "dock-overlay"
  type: "query" | "held" | "released" | "claim"
  from: string
  /** A claim's request time (ms since the epoch, the clock every window shares): the later request wins, as in the browser. */
  at?: number
}

const MOBILE = /Android|iPhone|iPad|iPod|Mobile/i

/**
 * Whether this window can open the overlay: a top-level desktop window whose
 * browser has Document Picture-in-Picture. Elsewhere the menu item is absent.
 */
export function dockOverlaySupport(view: DockOverlayView | null | undefined): DockOverlaySupport {
  if (!view) return { supported: false, reason: "unavailable" }
  let top = false
  try { top = view.top === view } catch { top = false }
  if (!top) return { supported: false, reason: "iframe" }
  if (!view.documentPictureInPicture || typeof view.documentPictureInPicture.requestWindow !== "function") {
    return { supported: false, reason: "unavailable" }
  }
  const navigator = view.navigator
  if (navigator?.userAgentData?.mobile === true || MOBILE.test(navigator?.userAgent ?? "")) return { supported: false, reason: "mobile" }
  try {
    if (view.matchMedia?.("(pointer: coarse)").matches) return { supported: false, reason: "coarse-pointer" }
  } catch {
    // No media queries: nothing says the pointer is coarse.
  }
  return { supported: true }
}

export class DockOverlaySlot {
  private surface: DockOverlaySurface | null = null
  private dispose: (() => void) | null = null
  private holder: DockOverlayTenant | null = null
  /** Waiting for the window being opened; null once nothing wants it any more. */
  private pending: DockOverlayTenant | null = null
  private opening = false
  /** Another window of the origin holding the overlay, by its id. */
  private heldBy: string | null = null
  /** When this window last requested the overlay window. */
  private requestedAt = 0
  private listeners = new Set<() => void>()
  private readonly onMessage = (event: Event) => this.receive((event as MessageEvent).data)
  private readonly onOpenerHide = () => this.end("closed", true)

  private readonly view: DockOverlayView
  private readonly channel: Channel | null
  readonly windowId: string
  private readonly prepare: DockOverlayPrepare

  constructor(view: DockOverlayView, channel: Channel | null, windowId: string, prepare: DockOverlayPrepare = prepareOverlayDocument) {
    this.view = view
    this.channel = channel
    this.windowId = windowId
    this.prepare = prepare
    channel?.addEventListener("message", this.onMessage)
    // A window that starts late learns who holds the overlay.
    this.post("query")
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() {
    for (const listener of [...this.listeners]) listener()
  }

  supported(): boolean {
    return dockOverlaySupport(this.view).supported
  }

  /** Another window of the app holds the overlay: taking it here hands that window's panel back. */
  elsewhere(): boolean {
    return this.heldBy !== null
  }

  /** The overlay window is open here, or being opened. */
  isOpen(): boolean {
    return this.surface !== null || this.opening
  }

  current(): DockOverlayTenant | null {
    return this.holder
  }

  /**
   * Gives the overlay to `tenant`. Call it straight from the click or key press:
   * when no window is open yet it is requested first, before anything else runs,
   * since the browser grants it only inside the user's activation; without one
   * (where the browser reports it) nothing is requested or announced. An open
   * window is reused: its tenant leaves first, then `tenant` enters, with no new
   * window. False when nothing could be requested.
   */
  take(tenant: DockOverlayTenant, size: DockOverlaySize): boolean {
    if (this.surface) {
      if (this.holder === tenant) {
        this.focus()
        return true
      }
      const previous = this.holder
      this.holder = tenant
      previous?.leave("replaced", tenant)
      if (this.holder === tenant) tenant.enter(this.surface)
      this.focus()
      this.emit()
      return true
    }
    if (this.opening) {
      this.pending = tenant
      return true
    }
    const controller = this.view.documentPictureInPicture
    if (!controller || !this.supported()) return false
    // No user activation (a timer, a socket event, an automation): the browser would refuse the
    // window, and a claim posted anyway would make another window give up its overlay for nothing.
    if (this.view.navigator?.userActivation?.isActive === false) return false
    let request: Promise<Window>
    try {
      request = controller.requestWindow({ width: size.width, height: size.height })
    } catch {
      return false
    }
    this.opening = true
    this.pending = tenant
    // The browser is about to close another window's overlay: that window hands its panel back now.
    this.requestedAt = Math.max(Date.now(), this.requestedAt + 1)
    this.post("claim", this.requestedAt)
    this.heldBy = null
    this.emit()
    Promise.resolve(request).then((opened) => this.opened(opened), () => this.failed())
    return true
  }

  /** `tenant` gives the overlay up: its window closes. A tenant still waiting for the window stops waiting. */
  vacate(tenant: DockOverlayTenant, reason: DockOverlayCloseReason) {
    if (this.pending === tenant) this.pending = null
    if (this.holder === tenant) this.end(reason, true)
  }

  focus() {
    try { this.surface?.window.focus() } catch { /* a closing window */ }
  }

  private opened(opened: Window) {
    this.opening = false
    const tenant = this.pending
    this.pending = null
    if (!tenant) {
      // Nothing wants it any more (the panel closed, another window took the overlay meanwhile).
      try { opened.close() } catch { /* already gone */ }
      this.abandoned()
      return
    }
    let prepared: ReturnType<DockOverlayPrepare>
    try {
      prepared = this.prepare(this.view, opened)
    } catch {
      try { opened.close() } catch { /* already gone */ }
      this.abandoned()
      tenant.failed?.()
      return
    }
    const onHide = () => this.end("closed", false)
    opened.addEventListener("pagehide", onHide, { once: true })
    this.view.addEventListener?.("pagehide", this.onOpenerHide)
    this.surface = prepared.surface
    this.dispose = () => {
      prepared.dispose()
      opened.removeEventListener("pagehide", onHide)
      this.view.removeEventListener?.("pagehide", this.onOpenerHide)
    }
    this.holder = tenant
    this.post("held")
    tenant.enter(prepared.surface)
    this.emit()
  }

  private failed() {
    this.opening = false
    const tenant = this.pending
    this.pending = null
    this.abandoned()
    tenant?.failed?.()
  }

  /**
   * A request that ends with no overlay held here. Its claim told the other
   * windows this one holds the overlay: they hear it does not, unless a later
   * claim (theirs) already took over.
   */
  private abandoned() {
    if (this.heldBy === null) this.post("released")
    this.emit()
  }

  /**
   * The overlay ends: its panel goes home first, while the window still exists,
   * then what kept the window in sync stops and the window closes.
   */
  private end(reason: DockOverlayCloseReason, close: boolean) {
    const surface = this.surface
    if (!surface) return
    const holder = this.holder
    this.surface = null
    this.holder = null
    holder?.leave(reason, null)
    this.dispose?.()
    this.dispose = null
    if (close) {
      try { surface.window.close() } catch { /* already gone */ }
    }
    this.post("released")
    this.emit()
  }

  private post(type: Message["type"], at?: number) {
    try {
      this.channel?.postMessage({ kind: "dock-overlay", type, from: this.windowId, ...(at === undefined ? {} : { at }) } satisfies Message)
    } catch {
      // A closed channel: this window simply stops telling the others.
    }
  }

  private receive(data: unknown) {
    if (!data || typeof data !== "object") return
    const { kind, type, from, at } = data as Partial<Message>
    if (kind !== "dock-overlay" || typeof from !== "string" || !from || from === this.windowId) return
    if (type === "query") {
      if (this.surface) this.post("held")
    } else if (type === "held") {
      if (this.heldBy !== from) {
        this.heldBy = from
        this.emit()
      }
    } else if (type === "released") {
      if (this.heldBy === from) {
        this.heldBy = null
        this.emit()
      }
    } else if (type === "claim") {
      // A claim older than this window's own request lost to it (the browser keeps the later window).
      const mine = this.surface !== null || this.opening
      const newer = typeof at === "number" && (at > this.requestedAt || (at === this.requestedAt && from > this.windowId))
      if (mine && !newer) return
      this.heldBy = from
      // The clean hand-back: the panel goes home and this window closes its own overlay,
      // whether or not the browser has closed it yet.
      if (this.opening) this.pending = null
      if (this.surface) this.end("taken", true)
      else this.emit()
    }
  }

  /** Stops listening (tests; a window's slot otherwise lives as long as the window). */
  disconnect() {
    this.channel?.removeEventListener("message", this.onMessage)
  }
}

type SlotWindow = DockOverlayView & {
  BroadcastChannel?: typeof BroadcastChannel
  crypto?: Pick<Crypto, "randomUUID">
}

const windowSlots = new WeakMap<object, DockOverlaySlot>()

/** This window's overlay slot, shared by every dock in it. */
export function windowOverlaySlot(view: SlotWindow | null | undefined): DockOverlaySlot | null {
  if (!view) return null
  let slot = windowSlots.get(view)
  if (!slot) {
    let channel: Channel | null = null
    try {
      if (typeof view.BroadcastChannel === "function") channel = new view.BroadcastChannel(DOCK_OVERLAY_CHANNEL)
    } catch {
      channel = null
    }
    const id = view.crypto?.randomUUID?.() ?? `overlay-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`
    slot = new DockOverlaySlot(view, channel, id)
    windowSlots.set(view, slot)
  }
  return slot
}

// --- size ------------------------------------------------------------------

/**
 * The size the overlay was last left at for one panel of a layout, kept as that
 * panel's next request: a tall voice panel and a wide chat keep their own.
 */
export function dockOverlaySizeKey(prefix: string | null, layoutId: string, panelId: string): string {
  return `${prefix ?? "redbamboo:dock"}:${layoutId}:overlay-size:${panelId}`
}

function dimension(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 120 && value <= 10_000
}

/** A usable overlay size (each side 120 to 10 000 pixels, rounded), else null. */
export function overlaySizeHint(size: { width?: unknown; height?: unknown } | null | undefined): DockOverlaySize | null {
  return size && dimension(size.width) && dimension(size.height)
    ? { width: Math.round(size.width), height: Math.round(size.height) }
    : null
}

/**
 * The size an overlay window is requested at for a panel: the size it was last
 * left at, else its owner's `overlaySize`, else its own size on the page, else
 * the default.
 */
export function resolveOverlaySize(
  saved: DockOverlaySize | null,
  hint: { width?: unknown; height?: unknown } | null | undefined,
  rect: { width: number; height: number } | null,
): DockOverlaySize {
  return saved ?? overlaySizeHint(hint) ?? fallbackOverlaySize(rect)
}

/**
 * Best effort: an open overlay window takes the size its new panel wants. The
 * browser decides the size of a picture-in-picture window; script can only ask.
 * Chromium (checked on 148) lets `resizeTo` resize a Document Picture-in-Picture
 * window only with the user's activation, which the call then consumes, and
 * throws `NotAllowedError` otherwise; `requestWindow` consumes the activation
 * too. So this works when an open window changes panel inside a click (no
 * request made), and usually not right after a new window opened. True when the
 * window already had the size or the browser took the request.
 */
export function resizeOverlayWindow(overlay: Pick<Window, "innerWidth" | "innerHeight" | "outerWidth" | "outerHeight" | "resizeTo">, size: DockOverlaySize): boolean {
  try {
    if (overlay.innerWidth === size.width && overlay.innerHeight === size.height) return true
    // `resizeTo` sizes the outer window; the request and the saved size are its viewport.
    const frameWidth = Math.max(0, (overlay.outerWidth || 0) - overlay.innerWidth)
    const frameHeight = Math.max(0, (overlay.outerHeight || 0) - overlay.innerHeight)
    overlay.resizeTo(size.width + frameWidth, size.height + frameHeight)
    return true
  } catch {
    return false
  }
}

export function readOverlaySize(storage: Pick<Storage, "getItem"> | null, key: string): DockOverlaySize | null {
  try {
    const raw = storage?.getItem(key)
    if (!raw) return null
    const { width, height } = JSON.parse(raw) as Partial<DockOverlaySize>
    return dimension(width) && dimension(height) ? { width: Math.round(width), height: Math.round(height) } : null
  } catch {
    return null
  }
}

export function writeOverlaySize(storage: Pick<Storage, "setItem"> | null, key: string, size: { innerWidth: number; innerHeight: number }) {
  if (!dimension(size.innerWidth) || !dimension(size.innerHeight)) return
  try {
    storage?.setItem(key, JSON.stringify({ width: Math.round(size.innerWidth), height: Math.round(size.innerHeight) }))
  } catch {
    // Storage full or blocked: the next overlay opens at its default size.
  }
}

/** A size for an overlay that has none saved: the panel's own, within sensible bounds. */
export function fallbackOverlaySize(rect: { width: number; height: number } | null): DockOverlaySize {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return { ...DOCK_OVERLAY_DEFAULT_SIZE }
  const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max))
  return { width: clamp(rect.width, 280, 720), height: clamp(rect.height, 240, 900) }
}

// --- presentation ------------------------------------------------------------

const MIRRORED_ROOT = ["class", "style", "lang", "dir"]

function isStylesheet(node: Node): node is HTMLStyleElement | HTMLLinkElement {
  if (node.nodeName === "STYLE") return true
  return node.nodeName === "LINK" && /(^|\s)stylesheet(\s|$)/i.test((node as HTMLLinkElement).rel)
}

/**
 * Makes a fresh overlay window look like its opener: the opener's stylesheets
 * (and those it adds later), its `<html>` class, style, language and data
 * attributes kept in sync, and two roots in the body, one for the overlay and
 * one for its portals.
 */
export function prepareOverlayDocument(opener: DockOverlayView, overlay: Window): { surface: DockOverlaySurface; dispose(): void } {
  const view = opener as unknown as Window & typeof globalThis
  const source = view.document
  const target = overlay.document

  const viewport = target.createElement("meta")
  viewport.name = "viewport"
  viewport.content = "width=device-width, initial-scale=1"
  target.head.appendChild(viewport)

  const copies = new Map<Node, HTMLElement>()
  const copy = (node: Node) => {
    if (!isStylesheet(node) || copies.has(node)) return
    const clone = target.importNode(node, true) as HTMLStyleElement | HTMLLinkElement
    if (node.nodeName === "LINK") (clone as HTMLLinkElement).href = (node as HTMLLinkElement).href
    target.head.appendChild(clone)
    copies.set(node, clone)
  }
  for (const node of source.head.querySelectorAll('style, link[rel~="stylesheet"]')) copy(node)
  try {
    const Sheet = (overlay as unknown as { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet
    target.adoptedStyleSheets = source.adoptedStyleSheets.map((sheet) => {
      const clone = new Sheet()
      clone.replaceSync(Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"))
      return clone
    })
  } catch {
    // No constructable stylesheets here.
  }
  // Stylesheets the opener adds, removes or rewrites later (a plugin loading, a dev server update).
  const heads = new view.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) copy(node)
      for (const node of record.removedNodes) {
        copies.get(node)?.remove()
        copies.delete(node)
      }
      const owner = record.target.nodeType === 1 ? record.target : record.target.parentNode
      const clone = owner ? copies.get(owner) : undefined
      if (owner && clone && owner.nodeName === "STYLE") clone.textContent = owner.textContent
    }
  })
  heads.observe(source.head, { childList: true, subtree: true, characterData: true })

  const html = target.documentElement
  const syncRoot = () => {
    const from = source.documentElement
    for (const name of MIRRORED_ROOT) {
      const value = from.getAttribute(name)
      if (value === null) html.removeAttribute(name)
      else html.setAttribute(name, value)
    }
    for (const { name } of Array.from(html.attributes)) {
      if (name.startsWith("data-") && !from.hasAttribute(name)) html.removeAttribute(name)
    }
    for (const { name, value } of Array.from(from.attributes)) {
      if (name.startsWith("data-")) html.setAttribute(name, value)
    }
    html.style.height = "100%"
  }
  syncRoot()
  const roots = new view.MutationObserver(syncRoot)
  roots.observe(source.documentElement, { attributes: true })

  target.body.className = source.body.className
  target.body.style.cssText = "margin:0;height:100%;overflow:hidden"
  const root = target.createElement("div")
  root.dataset.slot = "dock-overlay-root"
  root.style.cssText = "display:flex;flex-direction:column;height:100%;min-height:0;min-width:0"
  const portal = target.createElement("div")
  portal.dataset.slot = "dock-overlay-portal"
  portal.style.display = "contents"
  target.body.replaceChildren(root, portal)

  return {
    surface: { window: overlay, root, portal },
    dispose: () => {
      heads.disconnect()
      roots.disconnect()
    },
  }
}

/** Attributes an overlay root takes from the panel's CSS scope element. */
function mirroredScope(name: string) {
  return name === "class" || (name.startsWith("data-") && name !== "data-slot")
}

/**
 * Federated plugins scope their stylesheet to `[data-plugin-css="<id>"]` and
 * mirror theme state onto their portal container. The overlay's roots take the
 * same attributes from the panel's scope element, kept in sync, so the panel's
 * menus and dialogs in the overlay stay inside its plugin's scope. Returns the
 * cleanup, which also removes what it mirrored.
 */
export function mirrorOverlayScope(source: HTMLElement | null, targets: readonly HTMLElement[]): () => void {
  let mirrored = new Set<string>()
  const sync = () => {
    const next = new Set<string>()
    if (source) {
      for (const { name, value } of Array.from(source.attributes)) {
        if (!mirroredScope(name)) continue
        next.add(name)
        for (const target of targets) if (target.getAttribute(name) !== value) target.setAttribute(name, value)
      }
    }
    for (const name of mirrored) if (!next.has(name)) for (const target of targets) target.removeAttribute(name)
    mirrored = next
  }
  sync()
  const view = source?.ownerDocument.defaultView as (Window & typeof globalThis) | null | undefined
  const observer = source && view ? new view.MutationObserver(sync) : null
  observer?.observe(source!, { attributes: true })
  return () => {
    observer?.disconnect()
    for (const name of mirrored) for (const target of targets) target.removeAttribute(name)
    mirrored = new Set()
  }
}
