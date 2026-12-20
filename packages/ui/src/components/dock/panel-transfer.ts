// Moves a dock panel between windows of the same origin (two windows of one
// app). Import-free for node tests.
//
// Native drag data carries only an opaque address `{ source, token, id }`: the
// window id, a per-transfer random token and the panel id. Everything else (the
// title and icon for the hover indicator, the owner's payload) travels on this
// origin's BroadcastChannel. The handshake is request -> grant -> accepted: the
// receiving window asks, the source grants once (to that window only, with the
// payload), the receiver docks the panel and confirms, and only then does the
// source remove its panel. A refusal, a timeout or a cancelled drag moves nothing.
//
// "Open in new window" uses the same handshake without a drag: the source makes
// a window offer and opens a window carrying its token, and that window claims
// it once the panel's owner is ready to render it.

export const DOCK_PANEL_MIME = "application/x-redbamboo-dock-panel-v1"
/** Plus the token: lets a window correlate a protected native drag with its channel announcement. */
const OFFER_TYPE = "application/x-redbamboo-dock-panel-offer-"
export const DOCK_PANEL_CHANNEL = "redbamboo:dock:panel-transfer:v1"
/** The query parameter a window opened for a panel finds its claim in. */
export const DOCK_TRANSFER_PARAM = "dockTransfer"

/** A drag offer outlives its drag this long, for a drop whose request arrives after dragend. */
export const DOCK_DRAG_TIMEOUT = 5_000
/** A window offer waits this long for the new window to claim it. */
export const DOCK_WINDOW_TIMEOUT = 30_000
/** After a grant the source waits this long for `accepted`, and forgets the offer after. */
export const DOCK_GRANT_TIMEOUT = 25_000
/** A receiver accepts a grant only this soon after it arrived: always inside the source's wait. */
export const DOCK_ACCEPT_LIMIT = 20_000
/**
 * A native drag never lasts longer: past it the source counts the drag as over
 * even if its dragend never came (its element left the document mid-drag), so
 * the window takes incoming panels again.
 */
export const DOCK_DRAG_LIMIT = 60_000
/** Offers kept at once (granted ones waiting for their window, window offers not claimed yet). */
const MAX_OFFERS = 16

const MAX_ID = 128
const MAX_TOKEN = 80
const MAX_TITLE = 256
const MAX_ICON = 128
/** The serialized payload's cap, in UTF-16 units: an id or two, never content. */
export const DOCK_PAYLOAD_LIMIT = 8_192

/** How an incoming panel looks while hovered: the same facts a registered panel's drag shows. */
export interface DockTransferPanel {
  id: string
  title: string
  icon?: string
  /** False: no tab targets for it. */
  tabs?: false
}

export interface DockTransferGrant {
  panel: DockTransferPanel
  /** The owner's JSON payload, parsed; undefined when it sent none. */
  payload: unknown
}

export interface DockTransferHooks {
  /**
   * Read once, when the offer is made (drag start, Open in new window): the
   * owner's JSON payload for the receiving window. What the source shows later
   * does not change what moves.
   */
  payload?: () => unknown
  /** The receiving window docked the panel: remove it here. Bind it to what was offered, not to the latest. */
  onMoved: () => void
}

/** Answers a grant: true once the panel is docked (or will render in this commit). */
export type DockTransferAccept = (grant: DockTransferGrant) => boolean | Promise<boolean>

type Channel = Pick<BroadcastChannel, "postMessage" | "addEventListener" | "removeEventListener">
type Timer = ReturnType<typeof setTimeout>
type Address = { source: string; token: string; id: string }

interface Offer {
  kind: "drag" | "window"
  address: Address
  panel: DockTransferPanel
  /** The payload as it was when the offer was made, serialized. */
  payload?: string
  onMoved: () => void
  /** The one window it was granted to. */
  target?: string
  expiry?: Timer
}

interface Pending {
  /** What the request named: the full address after a drop, the token alone for a claim. */
  token: string
  source?: string
  id?: string
  accept: DockTransferAccept
  expiry?: Timer
}

/** A timer that never keeps a process alive on its own (node tests); a plain timer in browsers. */
export function backgroundTimer(run: () => void, after: number): Timer {
  const timer = setTimeout(run, after)
  ;(timer as { unref?: () => void }).unref?.()
  return timer
}

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max
}

function addressOf(value: unknown): Address | null {
  if (!value || typeof value !== "object") return null
  const { source, token, id } = value as Partial<Address>
  if (!text(source, MAX_TOKEN) || !text(token, MAX_TOKEN) || !text(id, MAX_ID)) return null
  return { source, token, id }
}

function panelOf(id: string, value: Record<string, unknown>): DockTransferPanel | null {
  const { title, icon, tabs } = value
  if (typeof title !== "string" || title.length > MAX_TITLE) return null
  if (icon !== undefined && !text(icon, MAX_ICON)) return null
  return { id, title, ...(icon ? { icon } : {}), ...(tabs === false ? { tabs: false as const } : {}) }
}

function describe(panel: DockTransferPanel) {
  return {
    title: panel.title.slice(0, MAX_TITLE),
    ...(panel.icon && panel.icon.length <= MAX_ICON ? { icon: panel.icon } : {}),
    ...(panel.tabs === false ? { tabs: false as const } : {}),
  }
}

const same = (a: Address, b: Address) => a.source === b.source && a.token === b.token && a.id === b.id

/** A claim token as a window receives it in its URL: opaque, short, URL-safe. */
export function isDockTransferToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(value)
}

export class DockPanelTransfer {
  /**
   * Every live offer, by token. A drag offer lives while its drag does and a
   * little after; a window offer until its window claims it; a granted offer
   * until its window confirms. A newer offer never ends an older one.
   */
  private offers = new Map<string, Offer>()
  /** The offer of the native drag under way here, if any. */
  private dragOffer: Offer | null = null
  private dragging = false
  private dragLimit: Timer | undefined
  /** Panels other windows are dragging, by token: what their hover indicator shows here. */
  private announced = new Map<string, Address & { panel: DockTransferPanel }>()
  private pending: Pending | null = null
  private withdrawListeners = new Set<(token: string) => void>()

  private readonly channel: Channel
  readonly windowId: string
  private readonly newToken: () => string

  constructor(channel: Channel, windowId: string, newToken: () => string) {
    this.channel = channel
    this.windowId = windowId
    this.newToken = newToken
    channel.addEventListener("message", this.receive)
  }

  // --- source -------------------------------------------------------------

  /** Starts a native drag offer. Writes only the opaque address into the drag data. */
  startDrag(data: DataTransfer, panel: DockTransferPanel, hooks: DockTransferHooks): boolean {
    if (this.dragging) this.endDrag()
    const offer = this.makeOffer("drag", panel, hooks)
    if (!offer) return false
    const { address } = offer
    // Nothing the browser put there by default (an image's address) travels with the panel.
    data.clearData?.()
    data.setData(DOCK_PANEL_MIME, JSON.stringify(address))
    // Drag data is unreadable until the drop; its type list is not. This type
    // names the token, so another window can find the announcement below.
    data.setData(OFFER_TYPE + address.token, "")
    data.effectAllowed = "move"
    this.dragOffer = offer
    this.dragging = true
    clearTimeout(this.dragLimit)
    this.dragLimit = backgroundTimer(() => this.endDrag(), DOCK_DRAG_LIMIT)
    this.post({ kind: "announce", ...address, ...describe(panel) })
    return true
  }

  /** The drag ended here (dropped, cancelled, or released over another window). */
  endDrag(): void {
    clearTimeout(this.dragLimit)
    if (!this.dragging) return
    this.dragging = false
    const offer = this.dragOffer
    this.dragOffer = null
    if (!offer || !this.offers.has(offer.address.token)) return
    this.post({ kind: "withdrawn", ...offer.address })
    // A drop in another window sends its request around now; give it time.
    if (!offer.target) this.expire(offer, DOCK_DRAG_TIMEOUT)
  }

  /** True while this window is dragging a panel of its own. */
  isDragging(): boolean {
    return this.dragging
  }

  /** Offers a panel to a window about to open. Returns the token that window claims with. */
  offerWindow(panel: DockTransferPanel, hooks: DockTransferHooks): string | null {
    if (this.dragging) this.endDrag()
    const offer = this.makeOffer("window", panel, hooks)
    if (!offer) return null
    this.expire(offer, DOCK_WINDOW_TIMEOUT)
    return offer.address.token
  }

  /** Forgets an offer that will never be claimed (the window did not open). Granted offers stay. */
  withdraw(token: string): void {
    const offer = this.offers.get(token)
    if (!offer || offer.target) return
    if (offer === this.dragOffer) {
      this.post({ kind: "withdrawn", ...offer.address })
      this.dragOffer = null
      this.dragging = false
      clearTimeout(this.dragLimit)
    }
    this.forget(offer)
  }

  /** Makes an offer, its payload read now. Null when it cannot travel (bad id, payload over the cap). */
  private makeOffer(kind: Offer["kind"], panel: DockTransferPanel, hooks: DockTransferHooks): Offer | null {
    if (!text(panel.id, MAX_ID)) return null
    let payload: string | undefined
    try {
      const value = hooks.payload?.()
      payload = value === undefined ? undefined : JSON.stringify(value)
    } catch {
      return null
    }
    if (payload !== undefined && payload.length > DOCK_PAYLOAD_LIMIT) return null
    // Bounded: the oldest offer that no window has been granted goes first.
    if (this.offers.size >= MAX_OFFERS) {
      const oldest = [...this.offers.values()].find((entry) => !entry.target && entry !== this.dragOffer)
      if (!oldest) return null
      this.forget(oldest)
    }
    const offer: Offer = { kind, address: { source: this.windowId, token: this.newToken(), id: panel.id }, panel, payload, onMoved: hooks.onMoved }
    if (!isDockTransferToken(offer.address.token) || this.offers.has(offer.address.token)) return null
    this.offers.set(offer.address.token, offer)
    return offer
  }

  private expire(offer: Offer, after: number) {
    clearTimeout(offer.expiry)
    offer.expiry = backgroundTimer(() => this.forget(offer), after)
  }

  private forget(offer: Offer) {
    clearTimeout(offer.expiry)
    if (this.offers.get(offer.address.token) === offer) this.offers.delete(offer.address.token)
  }

  // --- receiver -----------------------------------------------------------

  /** The panel another window is dragging over this one, once its announcement arrived; null otherwise. */
  incoming(data: Pick<DataTransfer, "types">): (DockTransferPanel & { token: string }) | null {
    if (this.dragging) return null
    const types = Array.from(data.types)
    if (!types.includes(DOCK_PANEL_MIME)) return null
    for (const type of types) {
      if (!type.startsWith(OFFER_TYPE)) continue
      const announced = this.announced.get(type.slice(OFFER_TYPE.length))
      if (announced) return { ...announced.panel, token: announced.token }
    }
    return null
  }

  /** Called when another window withdraws the drag it announced (its drag ended). */
  onWithdraw(listener: (token: string) => void): () => void {
    this.withdrawListeners.add(listener)
    return () => { this.withdrawListeners.delete(listener) }
  }

  /** A drop here: asks the source for the panel. `accept` runs when the grant arrives. */
  drop(data: Pick<DataTransfer, "types" | "getData">, accept: DockTransferAccept): boolean {
    if (this.dragging || !Array.from(data.types).includes(DOCK_PANEL_MIME)) return false
    const raw = data.getData(DOCK_PANEL_MIME)
    if (!raw || raw.length > 600) return false
    let address: Address | null
    try { address = addressOf(JSON.parse(raw)) } catch { return false }
    if (!address || address.source === this.windowId) return false
    this.await({ ...address, accept }, DOCK_DRAG_TIMEOUT)
    this.post({ kind: "request", ...address, target: this.windowId })
    return true
  }

  /** This window was opened for a panel: claims the offer behind `token`. */
  claim(token: string, accept: DockTransferAccept): boolean {
    if (!isDockTransferToken(token)) return false
    this.await({ token, accept }, DOCK_WINDOW_TIMEOUT)
    this.post({ kind: "claim", token, target: this.windowId })
    return true
  }

  private await(pending: Pending, after: number) {
    if (this.pending) clearTimeout(this.pending.expiry)
    this.pending = pending
    pending.expiry = backgroundTimer(() => {
      if (this.pending === pending) this.pending = null
    }, after)
  }

  dispose(): void {
    if (this.dragOffer && this.dragging) this.post({ kind: "withdrawn", ...this.dragOffer.address })
    this.dragging = false
    this.dragOffer = null
    clearTimeout(this.dragLimit)
    for (const offer of [...this.offers.values()]) this.forget(offer)
    if (this.pending) clearTimeout(this.pending.expiry)
    this.pending = null
    this.announced.clear()
    this.withdrawListeners.clear()
    this.channel.removeEventListener("message", this.receive)
  }

  // --- channel ------------------------------------------------------------

  private post(packet: Record<string, unknown>) {
    try { this.channel.postMessage(packet) } catch { /* a closed channel moves nothing */ }
  }

  private readonly receive = (event: MessageEvent<unknown>): void => {
    const packet = event.data
    if (!packet || typeof packet !== "object") return
    const data = packet as Record<string, unknown>
    const kind = data.kind
    if (kind === "claim") return this.onClaim(data)
    const address = addressOf(packet)
    if (!address) return
    if (kind === "announce") {
      if (address.source === this.windowId) return
      const panel = panelOf(address.id, data)
      if (!panel) return
      // One drag at a time per window; a newer announcement from it replaces the older.
      for (const [token, entry] of this.announced) if (entry.source === address.source) this.announced.delete(token)
      if (this.announced.size >= 8) this.announced.delete(this.announced.keys().next().value!)
      this.announced.set(address.token, { ...address, panel })
      return
    }
    if (kind === "withdrawn") {
      const entry = this.announced.get(address.token)
      if (entry && same(entry, address)) {
        this.announced.delete(address.token)
        for (const listener of [...this.withdrawListeners]) listener(address.token)
      }
      return
    }
    const target = data.target
    if (!text(target, MAX_TOKEN) || target === address.source) return
    if (kind === "request") this.onRequest(address, target)
    else if (kind === "grant") this.onGrant(address, target, data)
    else if (kind === "accepted") this.onAccepted(address, target)
  }

  private onClaim(data: Record<string, unknown>) {
    const { token, target } = data
    if (!isDockTransferToken(token) || !text(target, MAX_TOKEN) || target === this.windowId) return
    const offer = this.offers.get(token)
    // Only a window offer is claimed by its token alone; a drag offer needs the drop's full address.
    if (offer?.kind === "window") this.grant(offer, target)
  }

  private onRequest(address: Address, target: string) {
    if (address.source !== this.windowId) return
    const offer = this.offers.get(address.token)
    if (offer?.kind === "drag" && same(offer.address, address)) this.grant(offer, target)
  }

  /** Grants an offer to one window, once: the payload as it was when offered. */
  private grant(offer: Offer, target: string) {
    if (offer.target) return
    offer.target = target
    this.expire(offer, DOCK_GRANT_TIMEOUT)
    const { payload } = offer
    this.post({ kind: "grant", ...offer.address, target, ...describe(offer.panel), ...(payload !== undefined ? { payload } : {}) })
  }

  private onGrant(address: Address, target: string, data: Record<string, unknown>) {
    const pending = this.pending
    if (target !== this.windowId || !pending || address.source === this.windowId) return
    if (pending.token !== address.token) return
    if ((pending.source && pending.source !== address.source) || (pending.id && pending.id !== address.id)) return
    const panel = panelOf(address.id, data)
    if (!panel) return
    let payload: unknown
    if (data.payload !== undefined) {
      if (typeof data.payload !== "string" || data.payload.length > DOCK_PAYLOAD_LIMIT) return
      try { payload = JSON.parse(data.payload) } catch { return }
    }
    this.pending = null
    clearTimeout(pending.expiry)
    const confirm = (ok: boolean) => { if (ok) this.post({ kind: "accepted", ...address, target }) }
    let answer: boolean | Promise<boolean>
    try { answer = pending.accept({ panel, payload }) } catch { return }
    if (typeof answer === "boolean") confirm(answer)
    else answer.then(confirm, () => {})
  }

  private onAccepted(address: Address, target: string) {
    if (address.source !== this.windowId) return
    const offer = this.offers.get(address.token)
    if (!offer || !same(offer.address, address) || offer.target !== target) return
    this.forget(offer)
    // The panel is gone from here: its drag is over, whether or not its element still gets dragend.
    if (offer === this.dragOffer) {
      this.dragOffer = null
      this.dragging = false
      clearTimeout(this.dragLimit)
    }
    try { offer.onMoved() } catch { /* the owner's failure moves nothing back */ }
  }
}

/** Adds a claim token to a same-origin path, for the window a panel moves to. */
export function withDockTransferClaim(path: string, token: string, base: string): string {
  const url = new URL(path, base)
  url.searchParams.set(DOCK_TRANSFER_PARAM, token)
  return url.pathname + url.search + url.hash
}

type TransferWindow = Pick<Window, "location" | "history"> & {
  BroadcastChannel?: typeof BroadcastChannel
  crypto?: Pick<Crypto, "randomUUID">
  sessionStorage?: Pick<Storage, "getItem" | "setItem">
}

const windowTransfers = new WeakMap<object, DockPanelTransfer | null>()
/** The claim each window's address carried, read once (the address no longer has it). */
const addressClaims = new WeakMap<object, string | null>()
/** Claims spent in each window, for when its session storage is unavailable. */
const spentInWindow = new WeakMap<object, Set<string>>()
const SPENT_KEY = "redbamboo:dock:spent-claims"
const MAX_SPENT = 32

/** This window's transfer, shared by every dock in it; null where the browser lacks a channel. */
export function windowPanelTransfer(view: TransferWindow | null | undefined): DockPanelTransfer | null {
  if (!view) return null
  if (windowTransfers.has(view)) return windowTransfers.get(view) ?? null
  let transfer: DockPanelTransfer | null = null
  const Channel = view.BroadcastChannel
  const random = view.crypto?.randomUUID?.bind(view.crypto)
  if (typeof Channel === "function" && typeof random === "function") {
    try {
      transfer = new DockPanelTransfer(new Channel(DOCK_PANEL_CHANNEL), random(), random)
    } catch {
      transfer = null
    }
  }
  windowTransfers.set(view, transfer)
  return transfer
}

function spentClaims(view: TransferWindow): string[] {
  try {
    const stored = JSON.parse(view.sessionStorage?.getItem(SPENT_KEY) ?? "[]") as unknown
    return Array.isArray(stored) ? stored.filter(isDockTransferToken) : []
  } catch {
    return []
  }
}

function isSpent(view: TransferWindow, token: string): boolean {
  return spentInWindow.get(view)?.has(token) === true || spentClaims(view).includes(token)
}

/**
 * The claim this window was opened with, until a dock here has sent it
 * (`spendDockTransferClaim`). The address is read once and the token taken out
 * of it; a host that routes should call this before its router reads the
 * address, so the token never reaches its history or remembered paths. Every
 * read gets the same token until it is spent, and nothing after: a remounted
 * dock, a reload or a restored address in this tab never claims again.
 */
export function takeDockTransferClaim(view: TransferWindow | null | undefined): string | null {
  if (!view) return null
  let claim = addressClaims.get(view)
  if (claim === undefined) {
    claim = null
    addressClaims.set(view, null)
    let url: URL | null = null
    try { url = new URL(view.location.href) } catch { url = null }
    const token = url?.searchParams.get(DOCK_TRANSFER_PARAM) ?? null
    if (url && token !== null) {
      url.searchParams.delete(DOCK_TRANSFER_PARAM)
      try { view.history.replaceState(view.history.state, "", url) } catch { /* spent claims stay spent anyway */ }
      claim = isDockTransferToken(token) ? token : null
      addressClaims.set(view, claim)
    }
  }
  return claim !== null && !isSpent(view, claim) ? claim : null
}

/** A dock here sent the claim: it is never claimed again in this tab, reloads included. */
export function spendDockTransferClaim(view: TransferWindow | null | undefined, token: string): void {
  if (!view || !isDockTransferToken(token)) return
  let spent = spentInWindow.get(view)
  if (!spent) spentInWindow.set(view, spent = new Set())
  spent.add(token)
  try {
    const stored = spentClaims(view).filter((entry) => entry !== token)
    view.sessionStorage?.setItem(SPENT_KEY, JSON.stringify([...stored, token].slice(-MAX_SPENT)))
  } catch {
    // Storage unavailable: spent for this page's life.
  }
}
