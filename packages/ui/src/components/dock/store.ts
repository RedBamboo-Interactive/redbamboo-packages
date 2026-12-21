import { findDockDropCandidate, type DockDropCandidate as DropCandidate, type DockRect } from "./drop-target"
import {
  activatePanel,
  canMoveToOwnLane,
  dockStorageKey,
  emptyLayout,
  ensurePanel,
  findPanel,
  moveToOwnLane,
  removePanel,
  moveToZone,
  movePanel,
  parseLayout,
  serializeLayout,
  sanitizeLayout,
  setCollapsed,
  setFloatPlacement,
  setGroupSizes,
  setLaneSizes,
  visibleLayout,
  DOCK_ZONES,
  DOCK_LAYOUT_VERSION,
  LEGACY_DOCK_LAYOUT_VERSION,
  type DockAffinity,
  type DockFloatRect,
  type DockFold,
  type DockLayout,
  type DockTarget,
  type DockZone,
  type VisibleDockLane,
  type VisibleDockLayout,
} from "./layout"
import { isPanelFloating, type DockFloatOptions, floatingGroupId } from "./float-layout"
import { captureScroll, resyncScrollListeners, restoreScroll, type ScrollRecord } from "./scroll-memory"
import { DOCK_ACCEPT_LIMIT, DOCK_DRAG_LIMIT, DOCK_WINDOW_TIMEOUT, backgroundTimer, type DockPanelTransfer, type DockTransferGrant, type DockTransferHooks, type DockTransferPanel } from "./panel-transfer"
import {
  DOCK_OVERLAY_ARRIVAL_LIMIT,
  dockOverlaySizeKey,
  mirrorOverlayScope,
  readOverlaySize,
  resizeOverlayWindow,
  resolveOverlaySize,
  writeOverlaySize,
  type DockOverlayCloseReason,
  type DockOverlayFailure,
  type DockOverlaySize,
  type DockOverlaySlot,
  type DockOverlaySurface,
  type DockOverlayTenant,
} from "./overlay"

/** A zone thickness: pixels, or a share of the dock frame such as "26.3%". */
export type DockSize = number | `${number}%`

/** What a docked panel paints behind its header row and body, as one surface. */
export type DockSurface = "elevated" | "none"

export interface DockPanelMeta {
  title: string
  icon?: string
  defaultZone: DockZone
  order?: number
  minSize?: number
  maxSize?: number
  defaultSize?: DockSize
  surface: DockSurface
  affinity: DockAffinity
  collapsible: boolean
  closable: boolean
  floating?: DockFloatOptions
  /** False: the panel is never dropped into a tab group (no tab targets while it is dragged). */
  tabs?: false
  /** The panel can move to another window of the app (its owner gave `transfer`). */
  travels?: true
  /** False: never "Pop out as overlay" (its owner opted out). */
  overlay?: false
  /** The overlay window's size the first time this panel pops out (a saved size wins). */
  overlaySize?: DockOverlaySize
}

/** What a panel that can move to another window gives the dock. */
export interface DockPanelTravel {
  /** Small JSON the receiving window's receiver gets with the panel id (a record id, never content). */
  payload?: unknown
  /** Runs once the other window docked the panel. Default: the panel's `onClose`. */
  onMoved?: () => void
}

/**
 * Takes panels another window of the app moves here. Register one in every
 * window the owning app runs in (`useDockPanelReceiver`).
 */
export interface DockPanelReceiver {
  /**
   * Whether this window takes the panel, asked while it hovers and again at the
   * drop: the id it would render it as (true: the same id), or null to refuse.
   */
  match(panelId: string): string | boolean | null | undefined
  /**
   * Render a `DockPanel` with `localId` now (state set in this call is enough).
   * The dock has already recorded where a drop put it. False refuses: the
   * source keeps its panel.
   */
  accept(panelId: string, payload: unknown, localId: string): boolean
  /**
   * Optional. This window was opened for the panel ("Open in new window"): show
   * it as the window's own main content (a page's centre) instead of a dock
   * panel. True once it does. False, or no `claim`, docks it through `match` and
   * `accept` in its default place. Asked again as the receiver changes, until
   * the claim times out; drops never ask it.
   */
  claim?(panelId: string, payload: unknown): boolean
}

/** A drag that starts outside the dock (a list row) for a panel that is not registered yet. */
export interface DockDragSourceMeta {
  title: string
  icon?: string
  /** False: no tab targets, as for a registered panel with `tabs: false`. */
  tabs?: false
}

export interface DockSnapshot {
  enabled: boolean
  layoutId: string
  layout: DockLayout
  visible: VisibleDockLayout
  /** Registered panels, in registration order. */
  panels: ReadonlyMap<string, DockPanelMeta>
  floating: readonly string[]
  /** Panels whose content renders its own primary `PanelHeader`. */
  headers: ReadonlySet<string>
  /** The primary header's own classes, which the group header row takes on. */
  headerClasses: ReadonlyMap<string, string>
  /** Bumped when a whole layout is (re)loaded, so zones re-apply stored sizes. */
  generation: number
  /** The panel shown in the overlay window, out of the layout until it docks back. Never saved. */
  overlayPanelId: string | null
  /** Another window of the app holds the overlay: popping a panel out here hands that one back. */
  overlayElsewhere: boolean
}

/** What a dock host learns of its overlay window. */
export interface DockOverlayHooks {
  /** The overlay window is this dock's now (opened, or handed over from another dock of this window). */
  opened?: (window: Window, panelId: string) => void
  /** This dock no longer has the overlay window. */
  closed?: (reason: DockOverlayCloseReason, panelId: string) => void
  /** A pop-out came to nothing after it was requested (see `DockOverlayFailure`). */
  failed?: (reason: DockOverlayFailure, panelId: string) => void
}

interface OverlayState {
  panelId: string
  tenant: DockOverlayTenant
  surface: DockOverlaySurface
  stop: () => void
}

/** A pop-out of a panel that is not registered yet: the overlay holds its window for it until it is. */
interface OverlayArrival {
  panelId: string
  tenant: DockOverlayTenant
  /** The window, once it is open; empty until the panel registers. */
  surface: DockOverlaySurface | null
  /** The size the window was requested at for this pop-out; null when an open window was reused. */
  sized: DockOverlaySize | null
  timer: ReturnType<typeof setTimeout>
}

type DockDropCandidate = DropCandidate<DockTarget>

export interface DockDragState {
  panelId: string
  title: string
  icon?: string
  floating: boolean
  /** The panel is not registered: the drag came from an external source and the drop records its placement. */
  external: boolean
  x: number
  y: number
  candidates: DockDropCandidate[]
  active: DockDropCandidate | null
  /** A native (HTML5) drag: of this window's own panel, or of another window's panel hovering here. */
  native?: "local" | "incoming"
  /** The incoming drag's transfer token. */
  token?: string
  /** The pointer left the window: no indicator until it comes back. */
  hidden?: boolean
}

export interface DockConfig {
  layoutId: string
  storagePrefix: string | null
  enabled: boolean
}

interface Registration {
  token: object
  meta: DockPanelMeta
  onClose?: () => void
  travel?: DockPanelTravel
  /** The element carrying the panel's CSS scope (a federated plugin's portal container), if any. */
  scope?: HTMLElement | null
}

interface HeaderRegistration {
  token: object
  /** The header's in-place container inside the panel. */
  element: HTMLElement
  /** Stable element holding the header's content; the dock re-parents it into the group header row. */
  contentHost: HTMLElement
  className: string
}

const ZONE_EDGE = 44
const GROUP_EDGE_RATIO = 0.28
/** Width of a group's inner/outer "new column" strip: a share of the group, capped. */
const LANE_EDGE_RATIO = 0.2
const LANE_EDGE_MAX = 56
const FALLBACK_ZONE_SIZE: Record<DockZone, number> = { left: 320, right: 360, bottom: 260 }

/** A host no group shows: never painted, never hit, never focusable. Its group restores it on attach. */
function hideHost(host: HTMLElement) {
  host.style.visibility = "hidden"
  host.inert = true
  host.setAttribute("aria-hidden", "true")
}

export class DockStore {
  readonly ownerDocument: Document
  private listeners = new Set<() => void>()
  private dragListeners = new Set<() => void>()
  private registrations = new Map<string, Registration>()
  private hosts = new Map<string, HTMLDivElement>()
  private headerRegistrations = new Map<string, HeaderRegistration[]>()
  private layout: DockLayout = emptyLayout()
  private config: DockConfig
  private generation = 0
  /** Storage key the in-memory layout came from; null until docking is first enabled. */
  private loadedKey: string | null = null
  private snapshot: DockSnapshot
  private drag: DockDragState | null = null
  private frame: HTMLElement | null = null
  /** The frame's hidden parking element, where hosts wait while no group shows them. */
  private parking: HTMLElement | null = null
  private pendingScroll: ScrollRecord[] | null = null
  private pendingFocus: HTMLElement | null = null
  /** Side zones the frame currently renders as one stacked column (render-time only). */
  private fold: DockFold = { left: false, right: false }
  private transfer: DockPanelTransfer | null = null
  private stopWithdrawals: (() => void) | null = null
  private opener: ((token: string) => boolean | void) | null = null
  private receivers = new Set<DockPanelReceiver>()
  /** Grants waiting for a receiver to match (a window opened for a panel, its owner still loading). */
  private waiting = new Set<() => void>()
  /** The incoming drag no receiver here takes: not asked again on every dragover. */
  private refused: string | null = null
  /** The claim this window was opened with, from the first render until it is docked, refused or timed out. */
  /** The source being dragged natively in its own window (`startSourceDrag`), for a drop here. */
  private sourceHere: { panel: DockTransferPanel; payload?: () => unknown } | null = null
  private claimToken: string | null = null
  private claimSent = false
  private claimPending = false
  private claimTimer: ReturnType<typeof setTimeout> | undefined
  private overlaySlot: DockOverlaySlot | null = null
  private stopOverlaySlot: (() => void) | null = null
  private overlay: OverlayState | null = null
  /** Scroll offsets inside the panel leaving for the overlay, put back once it is there. */
  private overlayScroll: ScrollRecord[] | null = null
  private overlayHooks: DockOverlayHooks = {}
  /** The overlay window the host was last told about (`opened`), until it is told `closed`. */
  private hookWindow: Window | null = null
  private arrival: OverlayArrival | null = null
  /** Something moved into a panel that is about to register here: its source learns once it has. */
  private arrivals = new Map<string, { moved: () => void; timer: ReturnType<typeof setTimeout> }>()
  /** How long a pop-out waits for its panel to register (`DOCK_OVERLAY_ARRIVAL_LIMIT`; tests shorten it). */
  arrivalLimit = DOCK_OVERLAY_ARRIVAL_LIMIT

  constructor(ownerDocument: Document, config: DockConfig) {
    this.ownerDocument = ownerDocument
    this.config = config
    // Below the desktop breakpoints the dock is inert: nothing is read until it is enabled.
    if (config.enabled) this.load()
    this.snapshot = this.buildSnapshot()
  }

  // --- subscription ------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = () => this.snapshot

  isEnabled = () => this.config.enabled

  subscribeDrag = (listener: () => void) => {
    this.dragListeners.add(listener)
    return () => { this.dragListeners.delete(listener) }
  }

  getDrag = () => this.drag

  private emit() {
    this.snapshot = this.buildSnapshot()
    for (const listener of [...this.listeners]) listener()
  }

  private emitDrag() {
    for (const listener of [...this.dragListeners]) listener()
  }

  private buildSnapshot(): DockSnapshot {
    const panels = new Map<string, DockPanelMeta>()
    for (const [id, registration] of this.registrations) panels.set(id, registration.meta)
    const headers = new Set<string>()
    const headerClasses = new Map<string, string>()
    for (const [id, list] of this.headerRegistrations) {
      const token = this.primaryHeaderToken(id)
      if (!token) continue
      headers.add(id)
      const primary = list.find((entry) => entry.token === token)
      if (primary) headerClasses.set(id, primary.className)
    }
    const overlayPanelId = this.overlay?.panelId ?? null
    const floating = [...panels.keys()].filter((id) => this.isFloating(id) && !this.layout.collapsed.includes(id) && id !== overlayPanelId)
    const floated = new Set(floating)
    return {
      enabled: this.config.enabled,
      layoutId: this.config.layoutId,
      layout: this.layout,
      // The overlay's panel keeps its placement in the layout; only the frame stops showing it.
      visible: visibleLayout(this.layout, (id) => this.registrations.has(id) && !floated.has(id) && id !== overlayPanelId),
      panels,
      floating,
      headers,
      headerClasses,
      generation: this.generation,
      overlayPanelId,
      overlayElsewhere: this.overlaySlot?.elsewhere() ?? false,
    }
  }

  // --- configuration and persistence -------------------------------------

  configure(next: DockConfig) {
    const previous = this.config
    if (previous.layoutId === next.layoutId && previous.storagePrefix === next.storagePrefix
      && previous.enabled === next.enabled) return
    this.cancelDrag()
    if (!next.enabled && this.overlay) this.overlaySlot?.vacate(this.overlay.tenant, "released")
    if (!next.enabled && this.arrival) this.failArrival(this.arrival.tenant, "refused")
    this.config = next
    if (next.enabled) {
      if (this.loadedKey !== this.layoutKeyId()) {
        this.captureMoveState()
        this.load()
      } else {
        this.layout = this.withRegisteredPanels(this.layout)
      }
    }
    this.emit()
    this.checkWaiting()
  }

  private storageKey(): string | null {
    const { storagePrefix, layoutId } = this.config
    return storagePrefix && layoutId ? dockStorageKey(storagePrefix, layoutId) : null
  }

  private storage(): Storage | null {
    try {
      return this.ownerDocument.defaultView?.localStorage ?? null
    } catch {
      return null
    }
  }

  private layoutKeyId(): string {
    return this.storageKey() ?? `memory:${this.config.layoutId}`
  }

  /** The previous format's key; read once to migrate a layout saved before lanes existed. */
  private legacyStorageKey(): string | null {
    const { storagePrefix, layoutId } = this.config
    return storagePrefix && layoutId ? dockStorageKey(storagePrefix, layoutId, LEGACY_DOCK_LAYOUT_VERSION) : null
  }

  /** Replaces the in-memory layout with the stored one for the current layout id. */
  private load() {
    const key = this.storageKey()
    let layout = emptyLayout()
    let migrated = false
    if (key) {
      try {
        const storage = this.storage()
        const stored = storage?.getItem(key) ?? null
        if (stored !== null) {
          layout = parseLayout(stored)
        } else {
          // Never reset a saved layout: a v1 layout becomes v2 (its key is left for older builds).
          const legacyKey = this.legacyStorageKey()
          const legacy = legacyKey ? storage?.getItem(legacyKey) ?? null : null
          if (legacy !== null) {
            layout = parseLayout(legacy)
            migrated = true
          }
        }
      } catch {
        layout = emptyLayout()
      }
    }
    this.layout = this.withRegisteredPanels(layout)
    this.loadedKey = this.layoutKeyId()
    this.generation += 1
    if (migrated) this.persist()
  }

  private persist() {
    const key = this.storageKey()
    if (!key) return
    try {
      this.storage()?.setItem(key, serializeLayout(this.layout))
    } catch {
      // Storage full or blocked: the layout still applies for this session.
    }
  }

  private withRegisteredPanels(layout: DockLayout): DockLayout {
    let next = layout
    for (const [id, registration] of this.registrations) {
      next = this.ensure(next, id, registration.meta)
    }
    return next
  }

  private ensure(layout: DockLayout, id: string, meta: DockPanelMeta): DockLayout {
    return ensurePanel(
      layout,
      id,
      // Only pixel sizes are stored; a share of the frame stays proportional until resized.
      { zone: meta.defaultZone, order: meta.order, size: typeof meta.defaultSize === "number" ? meta.defaultSize : undefined, affinity: meta.affinity },
      (panelId) => this.registrations.get(panelId)?.meta.order,
    )
  }

  // --- registration -------------------------------------------------------

  hostElement(id: string): HTMLDivElement {
    let host = this.hosts.get(id)
    if (!host) {
      host = this.ownerDocument.createElement("div")
      host.dataset.dockPanel = id
      host.id = `dock-panel-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`
      host.style.cssText = "position:absolute;inset:0;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden"
      this.hosts.set(id, host)
    }
    return host
  }

  /** Claims a panel id. Returns false when another live owner already holds it. */
  claim(id: string, token: object, meta: DockPanelMeta, onClose?: () => void, travel?: DockPanelTravel): boolean {
    const existing = this.registrations.get(id)
    if (existing && existing.token !== token) return false
    this.registrations.set(id, { token, meta, onClose, travel })
    if (this.config.enabled) {
      // A panel appearing can move others: lanes shift outward, a side may fold.
      this.captureMoveState()
      const next = this.ensure(this.layout, id, meta)
      if (next !== this.layout) {
        this.layout = next
        this.persist()
      }
    }
    this.emit()
    this.arrived(id)
    return true
  }

  release(id: string, token: object) {
    const existing = this.registrations.get(id)
    if (!existing || existing.token !== token) return
    if (this.overlay?.panelId === id) this.overlaySlot?.vacate(this.overlay.tenant, "released")
    this.registrations.delete(id)
    if (this.drag?.panelId === id) this.cancelDrag()
    if (this.config.enabled) this.captureMoveState()
    this.stow(id)
    this.emit()
  }

  /**
   * Takes a released panel's host out of its group body at once. Its content is
   * unmounting, and an empty host left there (absolute, inset 0) would cover the
   * panels beneath it and take their clicks. The host itself is kept: a reopen
   * renders into it again and its group re-attaches it.
   */
  private stow(id: string) {
    const host = this.hosts.get(id)
    if (!host) return
    hideHost(host)
    if (this.parking?.isConnected) {
      if (host.parentElement !== this.parking) this.parking.appendChild(host)
    } else {
      host.remove()
    }
  }

  update(id: string, token: object, meta: DockPanelMeta, onClose?: () => void, travel?: DockPanelTravel) {
    const existing = this.registrations.get(id)
    if (!existing || existing.token !== token) return
    existing.onClose = onClose
    existing.travel = travel
    if (sameMeta(existing.meta, meta)) return
    existing.meta = meta
    this.emit()
  }

  close(id: string) {
    this.registrations.get(id)?.onClose?.()
  }

  /** The element whose CSS scope the panel's content carries (`useDockPanel` sets it). */
  setScope(id: string, token: object, scope: HTMLElement | null) {
    const existing = this.registrations.get(id)
    if (!existing || existing.token !== token || existing.scope === scope) return
    existing.scope = scope
    const overlay = this.overlay
    if (overlay?.panelId === id) {
      overlay.stop()
      overlay.stop = this.overlayBindings(id, overlay.surface)
    }
  }

  // --- headers ------------------------------------------------------------

  registerHeader(panelId: string, token: object, element: HTMLElement, contentHost: HTMLElement, className: string) {
    const list = this.headerRegistrations.get(panelId) ?? []
    if (list.some((entry) => entry.token === token)) return
    const before = this.primaryHeaderToken(panelId)
    this.headerRegistrations.set(panelId, [...list, { token, element, contentHost, className }])
    if (this.primaryHeaderToken(panelId) !== before) this.emit()
  }

  setHeaderClass(panelId: string, token: object, className: string) {
    const entry = this.headerRegistrations.get(panelId)?.find((candidate) => candidate.token === token)
    if (!entry || entry.className === className) return
    entry.className = className
    if (this.primaryHeaderToken(panelId) === token) this.emit()
  }

  unregisterHeader(panelId: string, token: object) {
    const list = this.headerRegistrations.get(panelId)
    if (!list) return
    const before = this.primaryHeaderToken(panelId)
    const next = list.filter((entry) => entry.token !== token)
    if (next.length) this.headerRegistrations.set(panelId, next)
    else this.headerRegistrations.delete(panelId)
    if (this.primaryHeaderToken(panelId) !== before) this.emit()
  }

  /** The first registered header that actually sits inside the panel (not in a dialog portal). */
  private primaryHeaderToken(panelId: string): object | null {
    const host = this.hosts.get(panelId)
    const list = this.headerRegistrations.get(panelId)
    if (!host || !list) return null
    return list.find((entry) => host.contains(entry.element))?.token ?? null
  }

  isPrimaryHeader(panelId: string, token: object): boolean {
    return this.primaryHeaderToken(panelId) === token
  }

  /** Content host of the panel's primary header, which the group header row displays. */
  headerHost(panelId: string): HTMLElement | null {
    const token = this.primaryHeaderToken(panelId)
    return this.headerRegistrations.get(panelId)?.find((entry) => entry.token === token)?.contentHost ?? null
  }

  /** How the group header row shows this panel: its whole header alone, or only its actions beside tabs. */
  headerMode(panelId: string): "single" | "tab" | null {
    if (this.snapshot.floating.includes(panelId) || this.snapshot.overlayPanelId === panelId) return "single"
    for (const zone of DOCK_ZONES) {
      for (const lane of this.snapshot.visible.zones[zone]) {
        const group = lane.groups.find((candidate) => candidate.panels.includes(panelId))
        if (group) return group.panels.length > 1 ? "tab" : "single"
      }
    }
    return null
  }

  // --- layout actions -----------------------------------------------------

  private apply(next: DockLayout, structural: boolean) {
    if (!this.config.enabled || next === this.layout) return
    if (structural) this.captureMoveState()
    this.layout = next
    this.persist()
    this.emit()
  }

  isLocked(): boolean {
    return this.layout.locked === true
  }

  setLocked(locked: boolean) {
    if (!this.config.enabled || this.isLocked() === locked) return
    this.cancelDrag()
    this.apply({ ...this.layout, locked: locked ? true : undefined }, false)
  }

  exportLayout(): string {
    return serializeLayout({ ...this.layout, locked: undefined })
  }

  restoreLayout(snapshot: string): boolean {
    if (!this.config.enabled || this.isLocked()) return false
    let raw: unknown
    try { raw = JSON.parse(snapshot) } catch { return false }
    if (!raw || typeof raw !== "object" || !("version" in raw) ||
      (raw.version !== DOCK_LAYOUT_VERSION && raw.version !== LEGACY_DOCK_LAYOUT_VERSION)) return false
    this.cancelDrag()
    this.generation += 1
    this.apply(this.withRegisteredPanels({ ...sanitizeLayout(raw), locked: undefined }), true)
    return true
  }

  isFloating(panelId: string): boolean {
    const options = this.registrations.get(panelId)?.meta.floating
    return isPanelFloating(options, this.layout.floating?.[panelId])
  }

  setFloating(panelId: string, active: boolean) {
    if (this.isLocked()) return
    if (!this.registrations.get(panelId)?.meta.floating || this.isFloating(panelId) === active) return
    const layout = active ? setCollapsed(this.layout, panelId, false) : activatePanel(this.layout, panelId)
    this.apply(setFloatPlacement(layout, panelId, { ...layout.floating?.[panelId], active }), true)
  }

  setFloatRect(panelId: string, rect: DockFloatRect) {
    if (this.isLocked()) return
    if (!this.isFloating(panelId)) return
    this.apply(setFloatPlacement(this.layout, panelId, { active: true, rect }), false)
  }

  private dockPlacement(panelId: string, layout: DockLayout): DockLayout {
    return this.isFloating(panelId)
      ? setFloatPlacement(layout, panelId, { ...layout.floating?.[panelId], active: false })
      : layout
  }

  move(panelId: string, target: DockTarget) {
    if (this.isLocked()) return
    this.apply(this.dockPlacement(panelId, movePanel(this.layout, panelId, target)), true)
  }

  moveToZone(panelId: string, zone: DockZone) {
    if (this.isLocked()) return
    this.apply(this.dockPlacement(panelId, moveToZone(this.layout, panelId, zone)), true)
  }

  /** Shown panels: registered and not collapsed. Closed panels keep a placement but take no room. */
  private isShown = (panelId: string) => this.registrations.has(panelId) && !this.isFloating(panelId)
    && !this.layout.collapsed.includes(panelId) && this.overlay?.panelId !== panelId

  canMoveToOwnLane(panelId: string): boolean {
    return !this.isLocked() && !this.isFloating(panelId) && canMoveToOwnLane(this.layout, panelId, this.isShown)
  }

  moveToOwnLane(panelId: string) {
    if (this.isLocked()) return
    this.apply(moveToOwnLane(this.layout, panelId, this.isShown), true)
  }

  activate(panelId: string) {
    this.apply(activatePanel(this.layout, panelId), false)
  }

  setCollapsed(panelId: string, collapsed: boolean) {
    if (this.isLocked()) return
    this.apply(setCollapsed(this.layout, panelId, collapsed), true)
  }

  setLaneSizes(sizes: Record<string, number>) {
    if (this.isLocked()) return
    this.apply(setLaneSizes(this.layout, sizes), false)
  }

  setGroupSizes(laneId: string, sizes: Record<string, number>) {
    if (this.isLocked()) return
    this.apply(setGroupSizes(this.layout, laneId, sizes), false)
  }

  reset() {
    if (this.isLocked()) return
    if (!this.config.enabled) return
    this.captureMoveState()
    for (const key of [this.storageKey(), this.legacyStorageKey()]) {
      if (!key) continue
      try { this.storage()?.removeItem(key) } catch { /* ignore */ }
    }
    this.layout = this.withRegisteredPanels(emptyLayout())
    this.generation += 1
    this.persist()
    this.emit()
  }

  zoneOf(panelId: string): DockZone | null {
    return findPanel(this.layout, panelId)?.zone ?? null
  }

  // --- re-parenting -------------------------------------------------------

  /**
   * Moves a panel's host element into a group body. React content inside is untouched.
   * Returns false for a panel that is not registered: a group rendered from a
   * snapshot older than its release must not pull the emptied host back in.
   */
  attach(panelId: string, container: HTMLElement): boolean {
    if (!this.registrations.has(panelId) || this.overlay?.panelId === panelId) return false
    const host = this.hostElement(panelId)
    if (host.parentElement !== container) container.appendChild(host)
    return true
  }

  /**
   * Runs after every frame commit, once groups have attached their panels. A host
   * inside a group body that the group does not show (a collapsed tab, or a panel
   * released while a stale group re-attached it) is hidden and made inert: the
   * group keeps all but its active panel that way too, so only the active panel
   * of a group can ever take a pointer event. A released host also goes to the
   * hidden parking element; a registered one stays put to keep its scroll.
   */
  park(container: HTMLElement) {
    this.parking = container
    const shownIn = new Map<string, string>()
    for (const zone of DOCK_ZONES) {
      for (const lane of this.snapshot.visible.zones[zone]) {
        for (const group of lane.groups) for (const id of group.panels) shownIn.set(id, group.id)
      }
    }
    for (const id of this.snapshot.floating) shownIn.set(id, floatingGroupId(id))
    for (const [id, host] of this.hosts) {
      // The overlay's panel lives in the overlay window until it docks back.
      if (id === this.overlay?.panelId) continue
      const body = host.parentElement?.hasAttribute("data-dock-group-body") ? host.parentElement : null
      if (body) {
        const groupId = body.closest("[data-dock-group]")?.getAttribute("data-dock-group")
        const registered = this.registrations.has(id)
        if (registered && groupId != null && shownIn.get(id) === groupId) continue
        hideHost(host)
        if (registered) continue
      } else if (!this.registrations.has(id)) {
        // Released hosts already left; one never shown stays wherever it is.
        continue
      }
      if (host.parentElement !== container) container.appendChild(host)
    }
  }

  /**
   * The frame folds or unfolds lanes at render time (window width), which
   * re-parents host elements without any layout change: it calls this first.
   */
  prepareStructuralChange() {
    this.captureMoveState()
  }

  /** Which side zones the frame renders folded; folded zones offer no new-column targets. */
  setFold(fold: DockFold) {
    this.fold = fold
  }

  /**
   * Detaching a DOM node resets the scroll offsets inside it and drops focus.
   * Record both before any change that can re-parent a host element.
   */
  private captureMoveState() {
    const records: ScrollRecord[] = this.pendingScroll ?? []
    for (const host of this.hosts.values()) {
      if (host.isConnected) captureScroll(host, records)
    }
    this.pendingScroll = records
    const active = this.ownerDocument.activeElement
    if (active instanceof HTMLElement && [...this.hosts.values()].some((host) => host !== active && host.contains(active))) {
      this.pendingFocus = active
    }
  }

  /** Runs after every frame commit, once host elements are back in place. */
  restoreMoveState() {
    const records = this.pendingScroll
    const focus = this.pendingFocus
    this.pendingScroll = null
    this.pendingFocus = null
    if (records) {
      restoreScroll(records)
      // A newly mounted lane or fold column gets its real width from the resize
      // library's own layout effect, which re-renders after this commit. Content
      // that reflows meanwhile (wrapping rows) has its offset rescaled by scroll
      // anchoring, so put the offsets back once more, still before paint.
      queueMicrotask(() => restoreScroll(records))
      for (const host of this.hosts.values()) resyncScrollListeners(host)
    }
    if (focus && focus.isConnected) {
      const active = this.ownerDocument.activeElement
      if (!active || active === this.ownerDocument.body) focus.focus({ preventScroll: true })
    }
  }

  // --- drag ---------------------------------------------------------------

  setFrame(frame: HTMLElement | null) {
    this.frame = frame
  }

  /**
   * Starts dragging a panel. A registered panel drags as itself. A panel that is
   * not registered yet can be dragged from an external `source` (a list row):
   * nothing is registered or placed until the drop, which records its placement
   * so the panel registers into it once its host renders it.
   */
  startDrag(panelId: string, x: number, y: number, source?: DockDragSourceMeta) {
    if (!this.config.enabled || this.isLocked() || this.overlay?.panelId === panelId) return false
    const meta = this.registrations.get(panelId)?.meta
    if (!meta) {
      if (!source) return false
      const candidates = this.dropCandidates(panelId, source.tabs !== false)
      this.drag = { panelId, title: source.title, icon: source.icon, floating: false, external: true, x, y, candidates, active: findDockDropCandidate(candidates, x, y) }
      this.emitDrag()
      return true
    }
    const floating = this.isFloating(panelId)
    const candidates = floating ? this.floatingDropTargets(meta.defaultSize) : this.dropCandidates(panelId, meta.tabs !== false)
    this.drag = { panelId, title: meta.title, icon: meta.icon, floating, external: false, x, y, candidates, active: findDockDropCandidate(candidates, x, y) }
    this.emitDrag()
    return true
  }

  updateDrag(x: number, y: number) {
    if (!this.drag) return
    this.drag = { ...this.drag, x, y, hidden: undefined, active: findDockDropCandidate(this.drag.candidates, x, y) }
    this.emitDrag()
  }

  drop() {
    const drag = this.drag
    this.drag = null
    this.emitDrag()
    if (!drag?.active) return false
    const { panelId, active: { target } } = drag
    if (drag.external && !this.registrations.has(panelId)) {
      this.placeExternal(panelId, target)
    } else if (drag.floating && target.kind === "zone" && target.zone === this.zoneOf(panelId)) {
      this.setFloating(panelId, false)
    } else {
      this.move(panelId, target)
    }
    return true
  }

  /**
   * Records where an external drop puts a panel that is not registered. A
   * placement it kept from an earlier life (a closed slot) is forgotten first,
   * so the drop alone decides where it goes; its recorded kind is kept.
   */
  private placeExternal(panelId: string, target: DockTarget) {
    if (this.isLocked()) return
    const affinity = this.layout.affinity[panelId]
    let base = removePanel(this.layout, panelId)
    if (affinity && base !== this.layout) base = { ...base, affinity: { ...base.affinity, [panelId]: affinity } }
    const next = movePanel(base, panelId, target)
    this.apply(next === base ? this.layout : next, true)
  }

  cancelDrag() {
    this.sourceHere = null
    if (!this.drag) return
    this.drag = null
    this.emitDrag()
  }

  // --- moving panels between windows ---------------------------------------

  /** This window's transfer (the dock host sets it); null where the browser has no channel. */
  setTransfer(transfer: DockPanelTransfer | null) {
    if (transfer === this.transfer) return
    this.stopWithdrawals?.()
    this.transfer = transfer
    // The other window's drag ended (Escape, a release elsewhere): its indicator here goes too.
    this.stopWithdrawals = transfer?.onWithdraw((token) => {
      if (this.drag?.native === "incoming" && this.drag.token === token) this.cancelDrag()
    }) ?? null
    this.emit()
  }

  /** Opens a window of the current app carrying `token`; false when it could not. Set by the dock host. */
  setWindowOpener(opener: ((token: string) => boolean | void) | null) {
    if (opener === this.opener) return
    this.opener = opener
    this.emit()
  }

  addReceiver(receiver: DockPanelReceiver): () => void {
    this.receivers.add(receiver)
    this.checkWaiting()
    return () => { this.receivers.delete(receiver) }
  }

  /** A receiver's answer may have changed (its owner's state did): a waiting grant asks again. */
  receiversChanged() {
    this.refused = null
    this.checkWaiting()
  }

  private checkWaiting() {
    for (const check of [...this.waiting]) check()
  }

  /** The panel can move to another window: its owner opted in and this window has a channel. */
  travels(panelId: string): boolean {
    return this.transfer !== null && this.config.enabled && !!this.registrations.get(panelId)?.travel
  }

  canOpenInNewWindow(panelId: string): boolean {
    return this.opener !== null && this.travels(panelId)
  }

  /** Docked travelling panels drag natively, so the drag can leave the window; floating ones move their window. */
  dragsNatively(panelId: string): boolean {
    return this.travels(panelId) && !this.isFloating(panelId)
  }

  private transferPanel(panelId: string): DockTransferPanel {
    const meta = this.registrations.get(panelId)?.meta
    return { id: panelId, title: meta?.title ?? panelId, icon: meta?.icon, ...(meta?.tabs === false ? { tabs: false as const } : {}) }
  }

  /**
   * What the panel's owner gave when the offer is made: its payload then, and its
   * own removal then. A panel that shows something else by the time the other
   * window confirms is left alone by the owner's guard, never cleared by a newer one.
   */
  private transferHooks(panelId: string): DockTransferHooks {
    const registration = this.registrations.get(panelId)
    const payload = registration?.travel?.payload
    const onMoved = registration?.travel?.onMoved ?? registration?.onClose
    return {
      payload: () => payload,
      onMoved: () => {
        if (this.registrations.get(panelId)?.token !== registration?.token) return
        onMoved?.()
      },
    }
  }

  private matchReceiver(panelId: string): { receiver: DockPanelReceiver; localId: string } | null {
    for (const receiver of this.receivers) {
      let answer: ReturnType<DockPanelReceiver["match"]>
      try { answer = receiver.match(panelId) } catch { continue }
      if (answer === true) return { receiver, localId: panelId }
      if (typeof answer === "string" && answer) return { receiver, localId: answer }
    }
    return null
  }

  /**
   * "Open in new window": offers the panel to a new window of the app and opens
   * it. The panel stays here until that window has docked it.
   */
  openInNewWindow(panelId: string): boolean {
    if (!this.travels(panelId)) return false
    return this.openWindowFor(this.transferPanel(panelId), this.transferHooks(panelId))
  }

  /** Something here can move to another window of the app: a channel, and docking on. */
  canTransfer(): boolean {
    return this.transfer !== null && this.config.enabled
  }

  /** The host can open a new window of the app for it. */
  canOpenWindows(): boolean {
    return this.canTransfer() && this.opener !== null
  }

  /**
   * Offers something that is not a dock panel here (a page's centre content) to a
   * new window, which docks it as `panel.id` through its receiver. `onMoved` runs
   * once that window has.
   */
  openSourceInNewWindow(panel: DockTransferPanel, hooks: DockTransferHooks): boolean {
    if (!this.canTransfer()) return false
    return this.openWindowFor(panel, hooks)
  }

  private openWindowFor(panel: DockTransferPanel, hooks: DockTransferHooks): boolean {
    const transfer = this.transfer
    const opener = this.opener
    if (!transfer || !opener || this.isLocked()) return false
    const token = transfer.offerWindow(panel, hooks)
    if (!token) return false
    let opened = false
    try { opened = opener(token) !== false } catch { opened = false }
    if (!opened) transfer.withdraw(token)
    return opened
  }

  /**
   * Starts a native drag of something that is not a dock panel (a page's centre
   * content). One gesture wherever it is dropped: another window of the app
   * shows its targets for `panel` and takes it through the transfer; this window
   * shows its own, for the panel its receiver would make of it, and a drop here
   * hands it to that receiver at the drop's place, as an incoming panel is.
   * Nothing is removed from the source then (`onMoved` is for another window):
   * the owner sees its receiver take it.
   */
  startSourceDrag(panel: DockTransferPanel, hooks: DockTransferHooks, data: DataTransfer, x: number, y: number): boolean {
    if (!this.transfer || !this.canTransfer() || this.isLocked() || this.drag) return false
    if (!this.transfer.startDrag(data, panel, hooks)) return false
    this.watchNativeDrag()
    const match = this.matchReceiver(panel.id)
    if (match && !this.registrations.has(match.localId) && this.startDrag(match.localId, x, y, { title: panel.title, icon: panel.icon, tabs: panel.tabs })) {
      this.sourceHere = { panel, payload: hooks.payload }
      this.drag = { ...this.drag!, native: "local" }
      this.emitDrag()
    }
    return true
  }

  /** A source dragged in its own window was dropped here: its receiver takes it where it was dropped. */
  private dropSourceHere(source: { panel: DockTransferPanel; payload?: () => unknown }): boolean {
    const target = this.drag?.active?.target ?? null
    this.drag = null
    this.emitDrag()
    if (!target) return false
    let payload: unknown
    try { payload = source.payload?.() } catch { return false }
    return this.acceptIncoming({ panel: source.panel, payload }, target)
  }

  /**
   * A native drag of this window's panel starts (`dragstart`). In this window it
   * shows the same targets and indicator as a pointer drag; another window of
   * the app shows its own while the drag is over it.
   */
  startNativeDrag(panelId: string, x: number, y: number, data: DataTransfer): boolean {
    const transfer = this.transfer
    if (!transfer || !this.dragsNatively(panelId) || this.drag) return false
    if (!this.startDrag(panelId, x, y)) return false
    if (!transfer.startDrag(data, this.transferPanel(panelId), this.transferHooks(panelId))) {
      this.cancelDrag()
      return false
    }
    this.drag = { ...this.drag!, native: "local" }
    this.emitDrag()
    this.watchNativeDrag()
    return true
  }

  /**
   * A native drag this window started ends with its dragend, which reaches the
   * dock only while its element is in the document. If that element went away
   * mid-drag and its own listener missed too, the next press here, or the drag
   * limit, ends it: a source never stays dragging, refusing every incoming panel.
   */
  private watchNativeDrag() {
    this.stopDragWatch?.()
    const view = this.ownerDocument.defaultView
    const end = () => this.nativeDragEnd()
    // No pointer event reaches the source document while a native drag is under way.
    view?.addEventListener("pointerdown", end, true)
    const limit = backgroundTimer(end, DOCK_DRAG_LIMIT)
    this.stopDragWatch = () => {
      this.stopDragWatch = null
      view?.removeEventListener("pointerdown", end, true)
      clearTimeout(limit)
    }
  }

  private stopDragWatch: (() => void) | null = null

  /**
   * A native panel drag is over this window (`dragenter`/`dragover`). Returns
   * whether a drop here would land: the caller allows the drop only then, so
   * anywhere else shows no-drop.
   */
  nativeDragOver(x: number, y: number, data: Pick<DataTransfer, "types">): boolean {
    const drag = this.drag
    if (drag?.native === "local") {
      this.updateDrag(x, y)
      return this.drag?.active != null
    }
    const transfer = this.transfer
    const incoming = transfer && this.config.enabled && !this.isLocked() ? transfer.incoming(data) : null
    if (!incoming) {
      this.cancelIncoming()
      return false
    }
    if (drag?.native === "incoming" && drag.token === incoming.token) {
      this.updateDrag(x, y)
      return this.drag?.active != null
    }
    // A pointer drag of this window's own is under way.
    if (drag && !drag.native) return false
    if (this.refused === incoming.token) return false
    const match = this.matchReceiver(incoming.id)
    if (!match) {
      this.cancelIncoming()
      this.refused = incoming.token
      return false
    }
    const candidates = this.dropCandidates(match.localId, incoming.tabs !== false)
    this.drag = {
      panelId: match.localId, title: incoming.title, icon: incoming.icon, floating: false, external: true,
      native: "incoming", token: incoming.token, x, y, candidates, active: findDockDropCandidate(candidates, x, y),
    }
    this.emitDrag()
    return this.drag.active !== null
  }

  /** The native drag left this window. */
  nativeDragLeave() {
    const drag = this.drag
    if (drag?.native === "incoming") this.cancelDrag()
    else if (drag?.native === "local" && !drag.hidden) {
      this.drag = { ...drag, hidden: true, active: null }
      this.emitDrag()
    }
  }

  /**
   * A native panel drag was released over this window (`drop`). This window's
   * own panel moves as a pointer drop does. Another window's panel is asked
   * for: the receiver docks it where it was dropped, then the source removes it.
   */
  nativeDrop(x: number, y: number, data: Pick<DataTransfer, "types" | "getData">): boolean {
    const drag = this.drag
    if (!drag?.native) return false
    this.updateDrag(x, y)
    if (drag.native === "local") {
      const source = this.sourceHere
      this.sourceHere = null
      return source ? this.dropSourceHere(source) : this.drop()
    }
    const target = this.drag?.active?.target ?? null
    this.drag = null
    this.emitDrag()
    if (!target || !this.transfer) return false
    return this.transfer.drop(data, (grant) => this.acceptIncoming(grant, target))
  }

  /** The native drag this window started is over (`dragend`): dropped, cancelled, or taken by another window. */
  nativeDragEnd() {
    this.stopDragWatch?.()
    this.transfer?.endDrag()
    this.sourceHere = null
    if (this.drag?.native === "local") this.cancelDrag()
  }

  /**
   * This window was opened for a panel: pending from its first render, so its
   * owner can hold back what it would otherwise show (`isClaimPending`).
   */
  expectClaim(token: string) {
    if (this.claimToken !== null) return
    this.claimToken = token
    this.setClaimPending(true)
  }

  /** A window opened for something moving here, still waiting for it. */
  isClaimPending = () => this.claimPending

  private setClaimPending(pending: boolean) {
    if (this.claimPending === pending) return
    this.claimPending = pending
    if (!pending) clearTimeout(this.claimTimer)
    this.emit()
  }

  /** Claims what this window was opened for, and docks or shows it once a receiver here takes it. */
  claimTransfer(token: string): boolean {
    this.expectClaim(token)
    if (this.claimToken !== token || this.claimSent) return false
    this.claimSent = true
    const sent = this.transfer?.claim(token, (grant) => this.whenReceived(grant)) ?? false
    if (!sent) {
      this.setClaimPending(false)
      return false
    }
    // No grant at all (the source closed, the offer expired): stop waiting.
    this.claimTimer = backgroundTimer(() => {
      if (this.waiting.size === 0) this.setClaimPending(false)
    }, DOCK_WINDOW_TIMEOUT)
    return true
  }

  private whenReceived(grant: DockTransferGrant): Promise<boolean> {
    clearTimeout(this.claimTimer)
    return new Promise((resolve) => {
      let done = false
      const finish = (ok: boolean) => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.waiting.delete(check)
        this.setClaimPending(false)
        resolve(ok)
      }
      const check = () => {
        // Shown as the window's own content first, where an owner can.
        for (const receiver of this.receivers) {
          let claimed = false
          try { claimed = receiver.claim?.(grant.panel.id, grant.payload) === true } catch { claimed = false }
          if (claimed) return finish(true)
        }
        if (this.config.enabled && this.matchReceiver(grant.panel.id)) finish(this.acceptIncoming(grant, null))
      }
      // Never later than the source still waits: a late accept would show the panel twice.
      const timer = setTimeout(() => finish(false), DOCK_ACCEPT_LIMIT)
      this.waiting.add(check)
      check()
    })
  }

  /**
   * Docks a granted panel: records the drop's placement first (none for a
   * claimed window: the panel takes its default place), then the receiver
   * renders it. A refusal puts the layout back.
   */
  private acceptIncoming(grant: DockTransferGrant, target: DockTarget | null): boolean {
    if (!this.config.enabled) return false
    const match = this.matchReceiver(grant.panel.id)
    if (!match) return false
    const before = this.layout
    if (target) {
      if (this.isLocked()) return false
      if (this.registrations.has(match.localId)) this.move(match.localId, target)
      else this.placeExternal(match.localId, target)
    }
    const placed = this.layout
    let accepted = false
    try { accepted = match.receiver.accept(grant.panel.id, grant.payload, match.localId) === true } catch { accepted = false }
    if (!accepted && placed !== before && this.layout === placed) this.apply(before, true)
    return accepted
  }

  private cancelIncoming() {
    if (this.drag?.native === "incoming") this.cancelDrag()
  }

  // --- the overlay -----------------------------------------------------------

  /** This window's overlay slot (the dock host sets it); null where there is none. */
  setOverlaySlot(slot: DockOverlaySlot | null) {
    if (slot === this.overlaySlot) return
    if (this.overlay) this.overlaySlot?.vacate(this.overlay.tenant, "released")
    if (this.arrival) this.failArrival(this.arrival.tenant, "refused")
    this.stopOverlaySlot?.()
    this.overlaySlot = slot
    // Another window taking or giving up the overlay changes `overlayElsewhere`.
    this.stopOverlaySlot = slot?.subscribe(() => this.emit()) ?? null
    this.emit()
  }

  setOverlayHooks(hooks: DockOverlayHooks) {
    this.overlayHooks = hooks
  }

  /**
   * "Pop out as overlay" is offered for the panel: the browser can open the
   * overlay here, docking is on, and the panel's owner did not opt out. The
   * lock leaves it on: the overlay never changes the layout.
   */
  overlayAvailable(panelId: string): boolean {
    const meta = this.registrations.get(panelId)?.meta
    return !!meta && meta.overlay !== false && this.config.enabled && this.overlay?.panelId !== panelId
      && this.overlaySlot !== null && this.overlaySlot.supported()
  }

  /**
   * Moves the panel into the overlay window, its content still mounted. Call it
   * straight from the click or key press that asked: a window that is not open
   * yet is requested before anything else runs. A panel already there returns
   * home first; the open window is reused. The lock does not stop it: the panel
   * keeps its place in the layout for the way back.
   *
   * A panel that is not registered yet (its owner renders it in this same
   * click) gets the window as soon as it registers. If it has not within
   * `arrivalLimit`, the window closes and the host hears `failed("timeout")`.
   * False when nothing was requested.
   */
  popOut(panelId: string): boolean {
    const slot = this.overlaySlot
    if (!slot || !panelId || !this.config.enabled || !slot.supported()) return false
    const registered = this.registrations.has(panelId)
    if (registered && !this.overlayAvailable(panelId)) return false
    const size = this.overlayRequestSize(panelId)
    // A window already open (or opening) keeps the size it was requested at.
    const sized = slot.isOpen() ? null : size
    const tenant: DockOverlayTenant = {
      owner: this,
      enter: (surface) => this.enterOverlay(panelId, tenant, surface, sized),
      leave: (reason, next) => this.leaveOverlay(tenant, reason, next),
      failed: () => this.overlayDenied(panelId, tenant),
    }
    const previous = this.arrival
    if (!registered) {
      this.arrival = { panelId, tenant, surface: null, sized, timer: setTimeout(() => this.failArrival(tenant, "timeout"), this.arrivalLimit) }
    }
    if (!slot.take(tenant, size)) {
      if (this.arrival?.tenant === tenant) {
        clearTimeout(this.arrival.timer)
        this.arrival = previous
      }
      return false
    }
    // A newer pop-out supersedes one still waiting for its panel: the slot gave the window to this one.
    if (previous) {
      clearTimeout(previous.timer)
      if (this.arrival === previous) this.arrival = null
    }
    return true
  }

  /**
   * "Pop out as overlay" for something that is not a dock panel here (a page's
   * centre content, `DockTransferGrip`). This window's receiver makes it a
   * panel as a drop here would, in the panel's default place, and that panel
   * goes straight into the overlay window. In order: the receiver's `match`
   * names the panel (no side effect), the window is requested (still inside the
   * click), then `accept` renders it; the overlay takes it as it registers, and
   * `onMoved` runs then. False, with nothing made, when no receiver here takes
   * it, the lock is on, or no window could be requested; a refusing `accept`
   * gives the window up.
   */
  popOutSource(panel: DockTransferPanel, hooks: DockTransferHooks): boolean {
    if (this.isLocked()) return false
    const match = this.sourceOverlayMatch(panel.id)
    if (!match) return false
    let payload: unknown
    try { payload = hooks.payload?.() } catch { return false }
    if (!this.popOut(match.localId)) return false
    const { localId } = match
    const timer = setTimeout(() => this.arrivals.delete(localId), this.arrivalLimit)
    const earlier = this.arrivals.get(localId)
    if (earlier) clearTimeout(earlier.timer)
    this.arrivals.set(localId, { moved: hooks.onMoved, timer })
    let accepted = false
    try { accepted = match.receiver.accept(panel.id, payload, localId) === true } catch { accepted = false }
    if (accepted) return true
    clearTimeout(timer)
    this.arrivals.delete(localId)
    const arrival = this.arrival
    if (arrival?.panelId === localId) this.dropArrival(arrival)
    return false
  }

  /**
   * `popOutSource` is offered for the id (the lock disables it without hiding
   * it): the overlay can open here and a receiver here would make it a new panel.
   */
  sourceOverlayAvailable(panelId: string): boolean {
    return this.sourceOverlayMatch(panelId) !== null
  }

  private sourceOverlayMatch(panelId: string) {
    if (!this.config.enabled || !this.overlaySlot?.supported()) return null
    const match = this.matchReceiver(panelId)
    return match && !this.registrations.has(match.localId) ? match : null
  }

  /** A panel registered: the overlay waiting for it takes it, and what moved into it is done at its source. */
  private arrived(panelId: string) {
    const moved = this.arrivals.get(panelId)
    if (moved) {
      clearTimeout(moved.timer)
      this.arrivals.delete(panelId)
    }
    const arrival = this.arrival
    if (arrival?.panelId === panelId && arrival.surface) this.enterOverlay(panelId, arrival.tenant, arrival.surface, arrival.sized)
    try { moved?.moved() } catch { /* the source's own failure */ }
  }

  /** The panel a pop-out waited for never came, or cannot go: its window closes and the host hears why. */
  private failArrival(tenant: DockOverlayTenant, reason: DockOverlayFailure) {
    const arrival = this.arrival
    if (!arrival || arrival.tenant !== tenant) return
    this.dropArrival(arrival)
    this.overlayHooks.failed?.(reason, arrival.panelId)
  }

  /** Gives up the window held or requested for a panel that has not come. */
  private dropArrival(arrival: OverlayArrival) {
    clearTimeout(arrival.timer)
    // An open window ends through `leaveOverlay`, which clears the arrival and tells the host it closed.
    this.overlaySlot?.vacate(arrival.tenant, "released")
    if (this.arrival === arrival) this.arrival = null
  }

  /** The browser refused the window. */
  private overlayDenied(panelId: string, tenant: DockOverlayTenant) {
    if (this.arrival?.tenant === tenant) {
      clearTimeout(this.arrival.timer)
      this.arrival = null
    }
    this.overlayHooks.failed?.("denied", panelId)
  }

  /** Returns the overlay's panel to its place in the layout and closes the overlay window. */
  dockBack() {
    if (this.overlay) this.overlaySlot?.vacate(this.overlay.tenant, "docked")
    // A window still empty for a panel about to register: given up, as the host asked.
    else if (this.arrival) this.dropArrival(this.arrival)
  }

  /** The overlay window, while it shows a panel of this dock. */
  overlaySurface(): DockOverlaySurface | null {
    return this.overlay?.surface ?? null
  }

  private overlaySizeKey(panelId: string): string {
    return dockOverlaySizeKey(this.config.storagePrefix, this.config.layoutId, panelId)
  }

  /** The size this panel's overlay was last left at, else its owner's hint, else its own size, else the default. */
  private overlayRequestSize(panelId: string): DockOverlaySize {
    const saved = readOverlaySize(this.storage(), this.overlaySizeKey(panelId))
    if (saved) return saved
    const host = this.hosts.get(panelId)
    const rect = host?.isConnected ? host.getBoundingClientRect() : null
    return resolveOverlaySize(null, this.registrations.get(panelId)?.meta.overlaySize, rect)
  }

  private enterOverlay(panelId: string, tenant: DockOverlayTenant, surface: DockOverlaySurface, sized: DockOverlaySize | null) {
    const registration = this.registrations.get(panelId)
    if (!registration) {
      // Its owner is rendering it: the window waits, empty, until it registers.
      if (this.arrival?.tenant === tenant) {
        this.arrival.surface = surface
        return
      }
      // Closed while the window opened.
      this.overlaySlot?.vacate(tenant, "released")
      return
    }
    if (!this.config.enabled || registration.meta.overlay === false) {
      if (this.arrival?.tenant === tenant) this.failArrival(tenant, "refused")
      else this.overlaySlot?.vacate(tenant, "released")
      return
    }
    if (this.arrival?.tenant === tenant) {
      clearTimeout(this.arrival.timer)
      this.arrival = null
    }
    // Read before the panel leaves the page: its own size there is a fallback.
    const wanted = this.overlayRequestSize(panelId)
    const host = this.hostElement(panelId)
    this.captureMoveState()
    this.overlayScroll = host.isConnected ? captureScroll(host) : null
    this.overlay = { panelId, tenant, surface, stop: this.overlayBindings(panelId, surface) }
    try { surface.window.document.title = registration.meta.title } catch { /* a closing window */ }
    // A window requested for another panel, or before this one's size was known.
    if (!sized || sized.width !== wanted.width || sized.height !== wanted.height) resizeOverlayWindow(surface.window, wanted)
    this.emit()
    if (this.hookWindow !== surface.window) {
      this.hookWindow = surface.window
      this.overlayHooks.opened?.(surface.window, panelId)
    }
  }

  /** The panel's CSS scope on the overlay's roots, and the window's size saved for the panel as it changes. */
  private overlayBindings(panelId: string, surface: DockOverlaySurface): () => void {
    const stopScope = mirrorOverlayScope(this.registrations.get(panelId)?.scope ?? null, [surface.root, surface.portal])
    const view = surface.window
    const key = this.overlaySizeKey(panelId)
    const save = () => writeOverlaySize(this.storage(), key, view)
    view.addEventListener("resize", save)
    return () => {
      stopScope()
      view.removeEventListener("resize", save)
      save()
    }
  }

  private leaveOverlay(tenant: DockOverlayTenant, reason: DockOverlayCloseReason, next: DockOverlayTenant | null) {
    const arrival = this.arrival
    if (arrival?.tenant === tenant) {
      // Still waiting for its panel: the panel, once it registers, docks in its place as usual.
      clearTimeout(arrival.timer)
      this.arrival = null
      if (next?.owner !== this && this.hookWindow) {
        this.hookWindow = null
        this.overlayHooks.closed?.(reason, arrival.panelId)
      }
      return
    }
    const overlay = this.overlay
    if (!overlay || overlay.tenant !== tenant) return
    overlay.stop()
    this.captureMoveState()
    this.overlay = null
    this.overlayScroll = null
    // Out of the overlay document at once, while it still exists; its group re-attaches it on the next commit.
    const host = this.hosts.get(overlay.panelId)
    if (host) {
      hideHost(host)
      if (this.parking?.isConnected) this.parking.appendChild(host)
      else host.remove()
    }
    this.emit()
    // Handed to another panel of this dock: the window stays this dock's.
    if (next?.owner === this) return
    if (this.hookWindow) {
      this.hookWindow = null
      this.overlayHooks.closed?.(reason, overlay.panelId)
    }
  }

  /** Moves the overlay's panel host into the overlay body. React content inside is untouched. */
  attachOverlay(panelId: string, container: HTMLElement): boolean {
    if (this.overlay?.panelId !== panelId) return false
    const host = this.hostElement(panelId)
    if (host.parentElement !== container) container.appendChild(host)
    host.style.visibility = ""
    host.inert = false
    host.removeAttribute("aria-hidden")
    host.removeAttribute("aria-labelledby")
    host.setAttribute("role", "region")
    host.setAttribute("aria-label", this.registrations.get(panelId)?.meta.title ?? panelId)
    const records = this.overlayScroll
    this.overlayScroll = null
    if (records) {
      restoreScroll(records)
      resyncScrollListeners(host)
    }
    return true
  }

  /** Floating windows dock only when dropped on an explicit target, leaving the rest of the frame free. */
  private floatingDropTargets(defaultSize: DockSize | undefined): DockDropCandidate[] {
    if (!this.frame) return []
    const frame = toRect(this.frame.getBoundingClientRect())
    const edgeWidth = Math.min(ZONE_EDGE, frame.width / 3)
    const edgeHeight = Math.min(ZONE_EDGE, frame.height / 3)
    const right = frame.left + frame.width
    const bottom = frame.top + frame.height
    const targetSize = (zone: DockZone, span: number) => Math.min(
      (typeof defaultSize === "string" ? parseFloat(defaultSize) * span / 100 : defaultSize) ?? FALLBACK_ZONE_SIZE[zone],
      span * 0.45,
    )
    const leftSize = targetSize("left", frame.width)
    const rightSize = targetSize("right", frame.width)
    const bottomSize = targetSize("bottom", frame.height)
    return [
      {
        target: { kind: "zone", zone: "left" }, label: "Dock on the left",
        hit: { ...frame, width: edgeWidth },
        preview: { ...frame, width: leftSize },
      },
      {
        target: { kind: "zone", zone: "right" }, label: "Dock on the right",
        hit: { ...frame, left: right - edgeWidth, width: edgeWidth },
        preview: { ...frame, left: right - rightSize, width: rightSize },
      },
      {
        target: { kind: "zone", zone: "bottom" }, label: "Dock at the bottom",
        hit: { left: frame.left + edgeWidth, top: bottom - edgeHeight, width: frame.width - 2 * edgeWidth, height: edgeHeight },
        preview: { ...frame, top: bottom - bottomSize, height: bottomSize },
      },
    ]
  }

  private dropCandidates(panelId: string, tabs = true): DockDropCandidate[] {
    const frame = this.frame
    if (!frame) return []
    const candidates: DockDropCandidate[] = []
    const visible = this.snapshot.visible
    const title = (id: string) => this.registrations.get(id)?.meta.title ?? id
    const laneLabel = (lane: VisibleDockLane) => lane.groups.flatMap((group) => group.panels).map(title).join(", ")
    const laneElement = (laneId: string) => [...frame.querySelectorAll<HTMLElement>("[data-dock-lane]")]
      .find((element) => element.dataset.dockLane === laneId) ?? null

    for (const element of frame.querySelectorAll<HTMLElement>("[data-dock-group]")) {
      const groupId = element.dataset.dockGroup!
      const zone = element.dataset.dockGroupZone as DockZone
      const lanes = visible.zones[zone] ?? []
      const laneIndex = lanes.findIndex((candidate) => candidate.groups.some((group) => group.id === groupId))
      const lane = lanes[laneIndex]
      const group = lane?.groups.find((candidate) => candidate.id === groupId)
      if (!lane || !group) continue
      const rect = toRect(element.getBoundingClientRect())
      const groupLabel = group.panels.map(title).join(", ")
      const soleSelf = group.panels.length === 1 && group.panels[0] === panelId
      if (soleSelf) continue
      const horizontal = zone === "bottom"

      // Side zones, unfolded: strips on the group's inner and outer edges start a new column.
      let middle = rect
      if (zone !== "bottom" && !this.fold[zone]) {
        const strip = Math.min(LANE_EDGE_MAX, rect.width * LANE_EDGE_RATIO)
        const laneRect = toRect((laneElement(lane.id) ?? element).getBoundingClientRect())
        // The centre is left of the right zone and right of the left zone.
        const innerIsLeft = zone === "right"
        const leftStrip: DockRect = { ...rect, width: strip }
        const rightStrip: DockRect = { ...rect, left: rect.left + rect.width - strip, width: strip }
        const leftHalf: DockRect = { ...laneRect, width: laneRect.width / 2 }
        const rightHalf: DockRect = { ...laneRect, left: laneRect.left + laneRect.width / 2, width: laneRect.width / 2 }
        const own = ownLaneIndex(lanes, panelId)
        // Right beside the dragged panel's own column nothing would change.
        const innerNoop = own !== null && (own === laneIndex || own === laneIndex - 1)
        const outerNoop = own !== null && (own === laneIndex || own === laneIndex + 1)
        if (!innerNoop) {
          candidates.push({
            target: { kind: "lane", laneId: lane.id, side: "inner" },
            hit: innerIsLeft ? leftStrip : rightStrip,
            preview: innerIsLeft ? leftHalf : rightHalf,
            label: `New column ${innerIsLeft ? "left" : "right"} of ${laneLabel(lane)}`,
          })
        }
        // The outermost lane's outer strip is the zone edge, added below.
        if (!outerNoop && laneIndex < lanes.length - 1) {
          candidates.push({
            target: { kind: "lane", laneId: lane.id, side: "outer" },
            hit: innerIsLeft ? rightStrip : leftStrip,
            preview: innerIsLeft ? rightHalf : leftHalf,
            label: `New column ${innerIsLeft ? "right" : "left"} of ${laneLabel(lane)}`,
          })
        }
        middle = { ...rect, left: rect.left + strip, width: rect.width - 2 * strip }
      }

      const edge = (horizontal ? middle.width : middle.height) * GROUP_EDGE_RATIO
      const before: DockRect = horizontal
        ? { ...middle, width: edge }
        : { ...middle, height: edge }
      const after: DockRect = horizontal
        ? { ...middle, left: middle.left + middle.width - edge, width: edge }
        : { ...middle, top: middle.top + middle.height - edge, height: edge }
      const centre: DockRect = horizontal
        ? { ...middle, left: middle.left + edge, width: middle.width - 2 * edge }
        : { ...middle, top: middle.top + edge, height: middle.height - 2 * edge }
      const half = (side: "before" | "after"): DockRect => horizontal
        ? { ...rect, width: rect.width / 2, left: side === "before" ? rect.left : rect.left + rect.width / 2 }
        : { ...rect, height: rect.height / 2, top: side === "before" ? rect.top : rect.top + rect.height / 2 }
      candidates.push({
        target: { kind: "split", groupId, side: "before" },
        hit: before,
        preview: half("before"),
        label: `Split ${horizontal ? "left of" : "above"} ${groupLabel}`,
      })
      candidates.push({
        target: { kind: "split", groupId, side: "after" },
        hit: after,
        preview: half("after"),
        label: `Split ${horizontal ? "right of" : "below"} ${groupLabel}`,
      })
      // A panel that never tabs neither joins a group as a tab nor lets another panel tab onto it (and hide it).
      const refusesTabs = group.panels.some((id) => this.registrations.get(id)?.meta.tabs === false)
      if (tabs && !refusesTabs) candidates.push({ target: { kind: "tab", groupId }, hit: centre, preview: rect, label: `Tab with ${groupLabel}` })
    }

    const column = frame.querySelector<HTMLElement>("[data-dock-column]")
    const center = frame.querySelector<HTMLElement>("[data-dock-center]")
    if (column && center) {
      const frameRect = toRect(frame.getBoundingClientRect())
      const columnRect = toRect(column.getBoundingClientRect())
      const centerRect = toRect(center.getBoundingClientRect())
      for (const zone of DOCK_ZONES) {
        const lanes = visible.zones[zone]
        if (lanes.length > 0) {
          // A side zone in use: its outer edge starts a new outermost column.
          if (zone === "bottom" || this.fold[zone]) continue
          if (ownLaneIndex(lanes, panelId) === lanes.length - 1) continue
          const outer = lanes[lanes.length - 1]!
          const element = laneElement(outer.id)
          if (!element) continue
          const laneRect = toRect(element.getBoundingClientRect())
          const strip = Math.min(LANE_EDGE_MAX, laneRect.width * LANE_EDGE_RATIO)
          candidates.push({
            target: { kind: "edge", zone },
            hit: zone === "left"
              ? { ...laneRect, left: frameRect.left, width: laneRect.left + strip - frameRect.left }
              : { ...laneRect, left: laneRect.left + laneRect.width - strip, width: frameRect.left + frameRect.width - (laneRect.left + laneRect.width - strip) },
            preview: zone === "left"
              ? { ...laneRect, width: laneRect.width / 2 }
              : { ...laneRect, left: laneRect.left + laneRect.width / 2, width: laneRect.width / 2 },
            label: `New column at the ${zone} edge`,
          })
          continue
        }
        if (visible.collapsed[zone].length > 0) continue
        const declared = this.registrations.get(panelId)?.meta.defaultSize
        const span = zone === "bottom" ? centerRect.height : columnRect.width
        const size = (typeof declared === "string" ? (parseFloat(declared) / 100) * span : declared)
          ?? FALLBACK_ZONE_SIZE[zone]
        if (zone === "bottom") {
          const height = Math.min(size, centerRect.height * 0.5)
          candidates.push({
            target: { kind: "zone", zone },
            hit: { ...centerRect, top: centerRect.top + centerRect.height - ZONE_EDGE, height: ZONE_EDGE },
            preview: { ...centerRect, top: centerRect.top + centerRect.height - height, height },
            label: "Dock at the bottom",
          })
        } else {
          const width = Math.min(size, columnRect.width * 0.45)
          candidates.push({
            target: { kind: "zone", zone },
            hit: zone === "left"
              ? { ...columnRect, width: ZONE_EDGE }
              : { ...columnRect, left: columnRect.left + columnRect.width - ZONE_EDGE, width: ZONE_EDGE },
            preview: zone === "left"
              ? { ...columnRect, width }
              : { ...columnRect, left: columnRect.left + columnRect.width - width, width },
            label: zone === "left" ? "Dock on the left" : "Dock on the right",
          })
        }
      }
    }
    // Zone edges win over the group regions they may overlap, then the new-column strips.
    const rank = (candidate: DockDropCandidate) => {
      const kind = candidate.target.kind
      return kind === "zone" || kind === "edge" ? 0 : kind === "lane" ? 1 : 2
    }
    return candidates.sort((a, b) => rank(a) - rank(b))
  }
}

/** Index of the visible lane the dragged panel has to itself (no other shown panel), or null. */
function ownLaneIndex(lanes: readonly VisibleDockLane[], panelId: string): number | null {
  const index = lanes.findIndex((lane) => lane.groups.some((group) => group.panels.includes(panelId)))
  if (index < 0) return null
  const lane = lanes[index]!
  return lane.groups.length === 1 && lane.groups[0]!.panels.length === 1 && lane.collapsed.length === 0 ? index : null
}

function toRect(rect: DOMRect): DockRect {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

function sameMeta(a: DockPanelMeta, b: DockPanelMeta): boolean {
  return a.title === b.title && a.icon === b.icon && a.defaultZone === b.defaultZone && a.order === b.order
    && a.minSize === b.minSize && a.maxSize === b.maxSize && a.defaultSize === b.defaultSize && a.surface === b.surface
    && a.collapsible === b.collapsible && a.closable === b.closable && a.tabs === b.tabs && a.travels === b.travels
    && a.overlay === b.overlay
    && a.overlaySize?.width === b.overlaySize?.width && a.overlaySize?.height === b.overlaySize?.height
    && !!a.floating === !!b.floating
    && a.floating?.defaultPlacement === b.floating?.defaultPlacement
    && a.floating?.anchor === b.floating?.anchor
    && a.floating?.width === b.floating?.width
    && a.floating?.height === b.floating?.height
    && a.floating?.offset?.x === b.floating?.offset?.x
    && a.floating?.offset?.y === b.floating?.offset?.y && a.affinity === b.affinity
}

export const DOCK_DEFAULT_ZONE_SIZE = FALLBACK_ZONE_SIZE
