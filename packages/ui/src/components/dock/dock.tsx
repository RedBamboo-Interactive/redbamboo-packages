import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react"
import { createPortal } from "react-dom"
import { Group, Panel, Separator, type Layout } from "react-resizable-panels"
import { cn } from "../../utils"
import { UiEnvironmentProvider, useUiEnvironment, type UiEnvironment } from "../../ui-environment"
import { Button } from "../button"
import { ContextMenuHost } from "../context-menu-host"
import { Toaster } from "../toast"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../dropdown-menu"
import {
  computeFold,
  DOCK_CENTER_FLOOR,
  DOCK_ZONES,
  findPanel,
  type DockAffinity,
  type DockFloatRect,
  type DockFold,
  type DockZone,
  type VisibleDockGroup,
  type VisibleDockLane,
} from "./layout"
import { appearanceThemeAttributes, isAppearanceThemeId, type AppearanceThemeId } from "../../themes/registry"
import { DockStore, DOCK_DEFAULT_ZONE_SIZE, type DockDragSourceMeta, type DockDragState, type DockPanelMeta, type DockPanelReceiver, type DockPanelTravel, type DockSize, type DockSnapshot, type DockSurface } from "./store"
import { DOCK_PANEL_MIME, spendDockTransferClaim, takeDockTransferClaim, windowPanelTransfer } from "./panel-transfer"
import { useUiText } from "../../ui-messages"
import { DockDropIndicator } from "./drop-indicator"
import { HostSlot, useStableHost } from "./host-slot"
import { ResizablePanel, ResizablePanelGroup } from "../resizable"
import { ActionMenuItems, useContextMenuEnabled, useContextTarget } from "../action-menu"
import { dockPanelEntries, openInNewWindowEntry, overlayEntry, type DockPanelEntry } from "./panel-actions"
import { windowOverlaySlot, type DockOverlayCloseReason, type DockOverlayFailure, type DockOverlaySize, type DockOverlaySurface } from "./overlay"
import { clampFloatRect, floatingGroupId, initialFloatRect, type DockFloatOptions } from "./float-layout"

const DockStoreContext = createContext<DockStore | null>(null)

interface DockPanelContextValue {
  store: DockStore
  panelId: string
}

const DockPanelContext = createContext<DockPanelContextValue | null>(null)

/** The CSS scope docked content must carry (a federated plugin's), or null. */
const DockScopeContext = createContext<ScopeAttributes | null>(null)

const noopSubscribe = () => () => {}
const DRAG_THRESHOLD = 4
const RAIL_SIZE = 36
const ZONE_LABEL: Record<DockZone, string> = { left: "left", right: "right", bottom: "bottom" }
const INTERACTIVE = "button, a[href], input, textarea, select, [role='button'], [role='menuitem'], [role='switch'], [role='checkbox'], [contenteditable=''], [contenteditable='true'], [data-dock-no-drag]"

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

export interface DockHostProps {
  /** Identity of the layout being edited, typically the active app id. */
  layoutId: string
  /** localStorage prefix; the key is `<prefix>:<layoutId>:v1`. Omit to keep layouts in memory. */
  storagePrefix?: string | null
  /** Docking is off when false: `useDockPanel` reports `docked: false` and callers render inline. */
  enabled?: boolean
  /**
   * Opens a new window of the current app, same origin, with `token` in its
   * address as `withDockTransferClaim` puts it. Given, panels that can travel
   * get "Open in new window". Return false when no window opened.
   */
  openPanelWindow?: (token: string) => boolean | void
  /**
   * The overlay window ("Pop out as overlay") is this dock's now: opened for one
   * of its panels, or handed over by another dock of this window. Not called
   * again when another panel of this dock takes the same window.
   */
  onOverlayOpened?: (window: Window, panelId: string) => void
  /** This dock's panel left the overlay and the window is no longer this dock's (usually closed). */
  onOverlayClosed?: (reason: DockOverlayCloseReason, panelId: string) => void
  /**
   * A requested pop-out came to nothing: the browser refused the window
   * ("denied"), a panel popped out before it registered never did ("timeout"),
   * or it cannot go there ("refused"). Any window opened for it is closed.
   */
  onOverlayFailed?: (reason: DockOverlayFailure, panelId: string) => void
  children: ReactNode
}

export function DockHost({ layoutId, storagePrefix = null, enabled = true, openPanelWindow, onOverlayOpened, onOverlayClosed, onOverlayFailed, children }: DockHostProps) {
  const environment = useUiEnvironment()
  const [store] = useState(() => {
    const created = new DockStore(environment.document, { layoutId, storagePrefix, enabled })
    created.setTransfer(windowPanelTransfer(environment.window))
    // Pending from the first render: the owner holds back its default content until the claim settles.
    const claim = takeDockTransferClaim(environment.window)
    if (claim) created.expectClaim(claim)
    return created
  })
  useLayoutEffect(() => {
    store.setWindowOpener(openPanelWindow ?? null)
  }, [store, openPanelWindow])
  const overlayHooks = useRef({ onOverlayOpened, onOverlayClosed, onOverlayFailed })
  overlayHooks.current = { onOverlayOpened, onOverlayClosed, onOverlayFailed }
  // The overlay slot is the window's, shared by its docks; leaving it hands this dock's panel back.
  useLayoutEffect(() => {
    store.setOverlayHooks({
      opened: (view, panelId) => overlayHooks.current.onOverlayOpened?.(view, panelId),
      closed: (reason, panelId) => overlayHooks.current.onOverlayClosed?.(reason, panelId),
      failed: (reason, panelId) => overlayHooks.current.onOverlayFailed?.(reason, panelId),
    })
    store.setOverlaySlot(windowOverlaySlot(environment.window))
    return () => store.setOverlaySlot(null)
  }, [store, environment.window])
  // The window's transfer outlives this host: let go of it (its withdraw subscription) on unmount.
  useEffect(() => {
    store.setTransfer(windowPanelTransfer(environment.window))
    return () => store.setTransfer(null)
  }, [store, environment.window])
  // A window opened for a panel claims it; the panel docks once its owner's receiver takes it.
  useEffect(() => {
    const token = takeDockTransferClaim(environment.window)
    if (!token) return
    store.claimTransfer(token)
    // Sent: a remounted host or a reload of this tab never claims it again.
    spendDockTransferClaim(environment.window, token)
  }, [store, environment.window])
  return (
    <DockStoreContext.Provider value={store}>
      <DockConfigSync store={store} layoutId={layoutId} storagePrefix={storagePrefix} enabled={enabled} />
      {children}
      <DockOverlayLayer store={store} />
    </DockStoreContext.Provider>
  )
}

/** First child, so its layout effect switches layouts before newly mounted panels register. */
function DockConfigSync({ store, layoutId, storagePrefix, enabled }: { store: DockStore; layoutId: string; storagePrefix: string | null; enabled: boolean }) {
  useLayoutEffect(() => {
    store.configure({ layoutId, storagePrefix, enabled })
  }, [store, layoutId, storagePrefix, enabled])
  return null
}

function useDockSnapshot(store: DockStore): DockSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

function useRequiredStore(): DockStore {
  const store = useContext(DockStoreContext)
  if (!store) throw new Error("Dock components must render inside <DockHost>")
  return store
}

// ---------------------------------------------------------------------------
// Panel registration
// ---------------------------------------------------------------------------

export interface DockPanelOptions {
  title: string
  /** Phosphor icon class, e.g. `ph-bold ph-terminal`. */
  icon?: string
  defaultZone?: DockZone
  /** Default stacking order among new groups of the same zone. */
  order?: number
  minSize?: number
  maxSize?: number
  /**
   * Zone thickness used when this panel is the first to size its zone: pixels, or a
   * share of the dock frame ("26.3%") that stays proportional until the user resizes.
   */
  defaultSize?: DockSize
  /**
   * What the panel paints behind its header row and body, as one surface.
   * "elevated" (default) is the list's surface, which Ambience turns into a
   * translucent blur over the wallpaper; "none" opts out and lets the shell show
   * through, for a panel that genuinely needs to paint nothing.
   */
  surface?: DockSurface
  /**
   * Placement kind (default "tools"). When the panel first appears it joins the
   * innermost column of its default zone holding panels of the same kind, else
   * gets a column of its own: beside the centre for tools, at the screen edge
   * for the app's list. A saved placement always wins.
   */
  affinity?: DockAffinity
  collapsible?: boolean
  /** Opt in to moving this panel between its dock and an in-page window. */
  floating?: DockFloatOptions
  /** False: the panel only splits, never joins a tab group (its drags offer no tab targets). */
  tabs?: false
  /**
   * Lets the panel move to another window of the app: dragged out by its grip or
   * header, or "Open in new window". The other window's `useDockPanelReceiver`
   * gets the panel id and `payload`; this one removes the panel (`onMoved`, else
   * `onClose`) only once that window has docked it.
   */
  transfer?: DockPanelTravel
  /**
   * False: the panel is never offered "Pop out as overlay" (default allowed).
   * In the overlay a panel's content stays mounted and renders into the overlay
   * window's document; `useIsInDockOverlay` tells it so it can turn compact.
   */
  overlay?: boolean
  /**
   * The overlay window's size (its viewport, in CSS pixels) the first time
   * this panel pops out. Each panel then keeps the size it was last left at,
   * which wins. Without either, the panel's own size on the page.
   */
  overlaySize?: { width: number; height: number }
  content: ReactNode
  onClose?: () => void
  /** Register only while true (default true). Closing unregisters and unmounts the content. */
  open?: boolean
  /** Never dock; the caller renders the content inline. */
  disabled?: boolean
}

export interface DockPanelHandle {
  /** The dock renders the content; the caller must render `element` and nothing else for it. */
  docked: boolean
  /** Portal into the panel's stable host element; null when not docked. */
  element: ReactNode
}

export function useDockPanel(id: string, options: DockPanelOptions): DockPanelHandle {
  const store = useContext(DockStoreContext)
  const insidePanel = useContext(DockPanelContext) !== null
  const environment = useUiEnvironment()
  const enabled = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    () => store?.isEnabled() ?? false,
    () => false,
  )
  const wanted = store !== null && (options.open ?? true) && !options.disabled && !insidePanel
  const [token] = useState(() => ({ id }))
  const [rejected, setRejected] = useState(false)
  const active = wanted && enabled && !rejected

  const {
    title, icon, defaultZone = "right", order, minSize, maxSize, defaultSize, surface = "elevated", affinity = "tools", collapsible = false, floating,
  } = options
  const tabs = options.tabs === false ? false : undefined
  const travel = options.transfer
  const travels = travel ? true : undefined
  const overlay = options.overlay === false ? false : undefined
  const overlayWidth = options.overlaySize?.width
  const overlayHeight = options.overlaySize?.height
  const closable = typeof options.onClose === "function"
  const meta = useMemo<DockPanelMeta>(
    () => {
      const overlaySize: DockOverlaySize | undefined = overlayWidth !== undefined && overlayHeight !== undefined
        ? { width: overlayWidth, height: overlayHeight }
        : undefined
      return { title, icon, defaultZone, order, minSize, maxSize, defaultSize, surface, affinity, collapsible, closable, floating, tabs, travels, overlay, overlaySize }
    },
    [title, icon, defaultZone, order, minSize, maxSize, defaultSize, surface, affinity, collapsible, closable, floating, tabs, travels, overlay, overlayWidth, overlayHeight],
  )
  const metaRef = useRef(meta)
  metaRef.current = meta
  const travelRef = useRef(travel)
  travelRef.current = travel
  const onCloseRef = useRef(options.onClose)
  onCloseRef.current = options.onClose
  const close = useCallback(() => onCloseRef.current?.(), [])

  useLayoutEffect(() => {
    if (!store || !wanted || !enabled) return
    if (!store.claim(id, token, metaRef.current, close, travelRef.current)) {
      setRejected(true)
      return
    }
    return () => store.release(id, token)
  }, [store, id, token, wanted, enabled, close])

  useLayoutEffect(() => {
    if (active) store!.update(id, token, meta, close, travel)
  }, [active, store, id, token, meta, close, travel])

  // The overlay's roots take the same CSS scope as the content (see DockScope).
  const scopeElement = isScoped(environment) ? environment.portalContainer : null
  useLayoutEffect(() => {
    if (active) store!.setScope(id, token, scopeElement)
  }, [active, store, id, token, scopeElement])

  const panelContext = useMemo(() => (store ? { store, panelId: id } : null), [store, id])
  const element = active && store
    ? createPortal(
        <DockPanelContext.Provider value={panelContext}>
          <DockPanelEnvironment store={store} panelId={id} environment={environment}>
            <DockScope environment={environment}>{options.content}</DockScope>
          </DockPanelEnvironment>
        </DockPanelContext.Provider>,
        store.hostElement(id),
        `dock:${id}`,
      )
    : null
  return { docked: active, element }
}

export interface DockPanelProps extends Omit<DockPanelOptions, "content"> {
  id: string
  children: ReactNode
  /** Rendered in place when the panel is not docked. */
  fallback?: ReactNode
}

/** Component form of `useDockPanel`, convenient for conditionally open panels. */
export function DockPanel({ id, children, fallback = null, ...options }: DockPanelProps) {
  const handle = useDockPanel(id, { ...options, content: children })
  return <>{handle.docked ? handle.element : fallback}</>
}

/**
 * Takes panels that another window of this app moves here (dragged across, or
 * "Open in new window"). Render it in every window the app runs in, where its
 * panels are rendered; null receives nothing. The answers may depend on state:
 * a new `match` or `accept` is asked again by a window still waiting to dock.
 */
export function useDockPanelReceiver(receiver: DockPanelReceiver | null) {
  const store = useContext(DockStoreContext)
  const ref = useRef(receiver)
  ref.current = receiver
  const [proxy] = useState<DockPanelReceiver>(() => ({
    match: (panelId) => ref.current?.match(panelId) ?? null,
    accept: (panelId, payload, localId) => ref.current?.accept(panelId, payload, localId) ?? false,
    claim: (panelId, payload) => ref.current?.claim?.(panelId, payload) ?? false,
  }))
  useLayoutEffect(() => store?.addReceiver(proxy), [store, proxy])
  useLayoutEffect(() => {
    store?.receiversChanged()
  }, [store, receiver, receiver?.match, receiver?.accept])
}

/**
 * True while this window, opened for something moving here ("Open in new
 * window"), waits for it: hold back default content (a page's first item) that
 * the receiver's `claim` is about to replace.
 */
export function useDockWindowClaimPending(): boolean {
  const store = useContext(DockStoreContext)
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, () => store?.isClaimPending() ?? false, () => false)
}

/** True inside content rendered by a dock panel. */
export function useIsInDockPanel(): boolean {
  return useContext(DockPanelContext) !== null
}

/**
 * True while the panel this content renders in is in the overlay window ("Pop
 * out as overlay"), for a compact presentation there. False outside dock panels.
 */
export function useIsInDockOverlay(): boolean {
  const panel = useContext(DockPanelContext)
  return useSyncExternalStore(
    panel?.store.subscribe ?? noopSubscribe,
    () => (panel ? panel.store.getSnapshot().overlayPanelId === panel.panelId : false),
    () => false,
  )
}

/**
 * The document a panel's content lives in: its owner's, or the overlay
 * window's while it is there, so its menus, dialogs, tooltips and toasts open
 * in the window the panel is in. Same element either way: nothing remounts.
 */
function DockPanelEnvironment({ store, panelId, environment, children }: {
  store: DockStore
  panelId: string
  environment: UiEnvironment
  children: ReactNode
}) {
  const surface = useSyncExternalStore(
    store.subscribe,
    () => (store.getSnapshot().overlayPanelId === panelId ? store.overlaySurface() : null),
    () => null,
  )
  return (
    <UiEnvironmentProvider
      document={surface?.window.document ?? environment.document}
      portalContainer={surface?.portal ?? environment.portalContainer}
    >
      {children}
    </UiEnvironmentProvider>
  )
}

interface ScopeAttributes {
  pluginCss?: string
  contrast?: string
  theme?: AppearanceThemeId
  className?: string
}

function readScope(container: HTMLElement): ScopeAttributes {
  const theme = container.dataset.theme
  return {
    pluginCss: container.dataset.pluginCss,
    contrast: container.dataset.contrast,
    theme: isAppearanceThemeId(theme) ? theme : undefined,
    className: container.className || undefined,
  }
}

/**
 * Federated plugins scope their stylesheet to `[data-plugin-css="<id>"]` and
 * mirror theme state (mode, contrast, appearance theme) onto their portal container. Docked content leaves the
 * plugin's DOM subtree, so it re-enters the same scope from that container.
 */
function isScoped(environment: UiEnvironment): boolean {
  const container = environment.portalContainer
  return container !== environment.document.body && container.hasAttribute("data-plugin-css")
}

function DockScope({ environment, children }: { environment: UiEnvironment; children: ReactNode }) {
  const container = environment.portalContainer
  const scoped = isScoped(environment)
  const [scope, setScope] = useState<ScopeAttributes>(() => (scoped ? readScope(container) : {}))
  useLayoutEffect(() => {
    if (!scoped) return
    const sync = () => setScope(readScope(container))
    sync()
    const view = container.ownerDocument.defaultView ?? window
    const observer = new view.MutationObserver(sync)
    observer.observe(container, { attributes: true, attributeFilter: ["class", "data-contrast", "data-theme", "data-plugin-css"] })
    return () => observer.disconnect()
  }, [container, scoped])
  if (!scoped) return <DockScopeContext.Provider value={null}>{children}</DockScopeContext.Provider>
  return (
    <DockScopeContext.Provider value={scope}>
      <ScopeAttributesWrapper scope={scope}>{children}</ScopeAttributesWrapper>
    </DockScopeContext.Provider>
  )
}

function ScopeAttributesWrapper({ scope, children }: { scope: ScopeAttributes; children: ReactNode }) {
  return (
    <div
      data-plugin-css={scope.pluginCss}
      data-contrast={scope.contrast}
      {...appearanceThemeAttributes(scope.theme)}
      className={scope.className}
      style={{ display: "contents" }}
    >
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Controller (palette commands, shell menus)
// ---------------------------------------------------------------------------

export interface DockPanelInfo {
  id: string
  title: string
  icon?: string
  zone: DockZone | null
  collapsible: boolean
  collapsed: boolean
  floating?: boolean
  /** Shares its column with another shown panel in a side zone, so it can get its own. */
  canMoveToOwnColumn: boolean
  /** Shown in the overlay window. */
  overlay: boolean
  /** "Pop out as overlay" is available for it (a locked layout allows it too). */
  canPopOut: boolean
}

export interface DockController {
  enabled: boolean
  layoutId: string
  locked: boolean
  setLocked(locked: boolean): void
  /** Captures placement and sizes; the lock is a separate workspace preference. */
  exportLayout(): string
  restoreLayout(snapshot: string): boolean
  panels: DockPanelInfo[]
  movePanel(panelId: string, zone: DockZone): void
  /** A new column beside the panel's current one: toward the centre for tools, the edge for a list. */
  moveToOwnColumn(panelId: string): void
  setCollapsed(panelId: string, collapsed: boolean): void
  resetLayout(): void
  /** The panel in the overlay window, if one of this dock's is. */
  overlayPanelId: string | null
  /** Another window of the app holds the overlay; popping out here hands its panel back. */
  overlayElsewhere: boolean
  /**
   * Moves the panel into the overlay window. Call it from the user's click or
   * key press, with nothing awaited first: the browser opens the window only
   * inside the user's activation. A locked layout allows it (the panel keeps
   * its place for the way back). The panel may be one its owner starts
   * rendering in the same click: the window is requested now and the panel
   * goes there as it registers; if it has not within about a second, the
   * window closes and `onOverlayFailed("timeout")` runs. False when nothing
   * was requested.
   */
  popOutToOverlay(panelId: string): boolean
  /** Returns the overlay's panel to its place and closes the overlay window. */
  dockBackFromOverlay(): void
}

export function useDockController(): DockController | null {
  const store = useContext(DockStoreContext)
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  )
  return useMemo(() => {
    if (!store || !snapshot) return null
    const panels: DockPanelInfo[] = []
    for (const [id, meta] of snapshot.panels) {
      panels.push({
        id,
        title: meta.title,
        icon: meta.icon,
        zone: snapshot.floating.includes(id) ? null : findPanel(snapshot.layout, id)?.zone ?? null,
        collapsible: meta.collapsible,
        collapsed: snapshot.layout.collapsed.includes(id),
        floating: snapshot.floating.includes(id),
        canMoveToOwnColumn: store.canMoveToOwnLane(id),
        overlay: snapshot.overlayPanelId === id,
        canPopOut: store.overlayAvailable(id),
      })
    }
    return {
      enabled: snapshot.enabled,
      layoutId: snapshot.layoutId,
      locked: snapshot.layout.locked === true,
      setLocked: (locked) => store.setLocked(locked),
      exportLayout: () => store.exportLayout(),
      restoreLayout: (layout) => store.restoreLayout(layout),
      panels,
      movePanel: (panelId, zone) => store.moveToZone(panelId, zone),
      moveToOwnColumn: (panelId) => store.moveToOwnLane(panelId),
      setCollapsed: (panelId, collapsed) => store.setCollapsed(panelId, collapsed),
      resetLayout: () => store.reset(),
      overlayPanelId: snapshot.overlayPanelId,
      overlayElsewhere: snapshot.overlayElsewhere,
      popOutToOverlay: (panelId) => store.popOut(panelId),
      dockBackFromOverlay: () => store.dockBack(),
    }
  }, [store, snapshot])
}

// ---------------------------------------------------------------------------
// Header integration (used by PanelHeader)
// ---------------------------------------------------------------------------

export interface DockedHeaderBinding {
  /** The header's in-place container; hidden while the dock shows the header in its row. */
  containerRef: RefObject<HTMLDivElement | null>
  /** Stable element the header renders its content into. */
  contentHost: HTMLElement
  /** This is the panel's header, shown in the dock group's header row. */
  primary: boolean
  /** In a tab group the tabs name the panel, so only the header's actions are shown. */
  mode: "single" | "tab" | null
  /** Wraps content so a federated plugin's CSS scope survives the move into the row. */
  wrap: (content: ReactNode) => ReactNode
}

/**
 * The dock owns one header row per group. A `PanelHeader` inside a dock panel
 * renders its content into a stable host: the panel's first header is taken
 * over (the dock moves that host into the group's header row and the in-place
 * header is hidden); any other header keeps its host in place. Moving the host
 * never remounts the header's content.
 */
export function useDockedHeader(rowClassName: string): DockedHeaderBinding | null {
  const panel = useContext(DockPanelContext)
  const scope = useContext(DockScopeContext)
  const containerRef = useRef<HTMLDivElement>(null)
  const contentHost = useStableHost("panel-header-content", "display:contents")
  const [token] = useState(() => ({}))
  const store = panel?.store ?? null
  const primary = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    () => (panel ? panel.store.isPrimaryHeader(panel.panelId, token) : false),
    () => false,
  )
  const mode = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    () => (panel ? panel.store.headerMode(panel.panelId) : null),
    () => null,
  )
  useLayoutEffect(() => {
    if (!panel || !containerRef.current) return
    panel.store.registerHeader(panel.panelId, token, containerRef.current, contentHost, rowClassName)
    return () => panel.store.unregisterHeader(panel.panelId, token)
    // The class is kept current by the effect below, not by re-registering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, token, contentHost])
  useLayoutEffect(() => {
    panel?.store.setHeaderClass(panel.panelId, token, rowClassName)
  }, [panel, token, rowClassName])
  // A header the dock does not display keeps its content where it is.
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!primary && container && contentHost.parentElement !== container) container.appendChild(contentHost)
  })
  const wrap = useCallback(
    (content: ReactNode) => (scope ? <ScopeAttributesWrapper scope={scope}>{content}</ScopeAttributesWrapper> : <>{content}</>),
    [scope],
  )
  if (!panel) return null
  return { containerRef, contentHost, primary, mode, wrap }
}

// ---------------------------------------------------------------------------
// Drag
// ---------------------------------------------------------------------------

type PointerDownLike = Pick<PointerEvent, "button" | "isPrimary" | "pointerId" | "clientX" | "clientY" | "target"> & {
  currentTarget: EventTarget | null
}

/** The pressed element, when a pointer-down there may start a drag: primary button, not on a control inside it. */
function dragHandleOf(event: PointerDownLike): HTMLElement | null {
  if (event.button !== 0 || !event.isPrimary) return null
  const handle = event.currentTarget as HTMLElement | null
  if (!handle) return null
  const origin = event.target as Element | null
  const interactive = origin?.closest(INTERACTIVE)
  // The grip is a button but also the handle: a click opens its menu, a drag moves the panel.
  if (interactive && interactive !== handle && handle.contains(interactive)
    && !interactive.hasAttribute("data-dock-grip")) return null
  return handle
}

function startDragFrom(store: DockStore | null, panelId: string | null, event: PointerDownLike & { pointerType?: string }) {
  if (!store || !panelId || store.isLocked()) return
  const handle = dragHandleOf(event)
  if (!handle) return
  // A panel that can travel drags natively, so the drag can cross into another
  // window; touch keeps the pointer drag, which stays in this window.
  if (event.pointerType !== "touch" && store.dragsNatively(panelId)) armNativeDrag(handle, event)
  else trackPointerDrag(store, panelId, handle, event)
}

/** The element a press armed for a native panel drag, until its drag starts or the press ends. */
let armedSource: HTMLElement | null = null

/**
 * Lets the browser start a native drag from the pressed handle (or the grip in
 * it). Only for this press: a header that is always draggable would stop text
 * selection in the inputs it holds (a rename field).
 */
function armNativeDrag(handle: HTMLElement, event: PointerDownLike) {
  const grip = (event.target as Element | null)?.closest?.("[data-dock-grip]")
  const source = grip instanceof HTMLElement && handle.contains(grip) ? grip : handle
  const view = handle.ownerDocument.defaultView ?? window
  armedSource = source
  source.draggable = true
  const disarm = () => {
    source.draggable = false
    if (armedSource === source) armedSource = null
    view.removeEventListener("pointerup", disarm, true)
    view.removeEventListener("dragend", disarm, true)
  }
  view.addEventListener("pointerup", disarm, true)
  view.addEventListener("dragend", disarm, true)
}

/**
 * `dragstart` on a handle: starts the native drag of the panel when this press
 * armed it (a link or image dragged from a header is left alone). Returns
 * whether it did.
 */
function startNativeDragFrom(store: DockStore, panelId: string, event: DragEvent): boolean {
  const source = armedSource
  // The armed handle itself, or something natively draggable inside it (an avatar image).
  if (!source || !(event.target instanceof Node) || !source.contains(event.target) || !event.dataTransfer) return false
  if (!store.startNativeDrag(panelId, event.clientX, event.clientY, event.dataTransfer)) {
    event.preventDefault()
    return false
  }
  hideDragImage(event.dataTransfer, source.ownerDocument)
  // A source removed mid-drag (its panel moved away) gets dragend while detached: listen on it.
  event.target.addEventListener("dragend", () => store.nativeDragEnd(), { once: true })
  return true
}

/** What an external drag source carries: the id the panel will register with, and how it looks while dragged. */
export interface DockDragSource extends DockDragSourceMeta {
  panelId: string
}

export interface DockDragSourceOptions {
  /**
   * Runs after a drop placed the panel. The placement is already recorded under
   * `panelId`: render a `DockPanel` with that id and it registers into it.
   */
  onDrop?: (panelId: string) => void
}

/**
 * Lets an element outside the dock (a list row, a page header) drag a panel
 * that does not exist yet onto the dock's drop targets. Returns a pointer-down
 * handler; call it with the panel the drop should create. Nothing registers
 * while dragging, and a cancelled drag (Escape, a release off target) leaves
 * nothing behind. Inert without a `DockHost`, while docking is off (narrow
 * screens) and while the dock is locked.
 */
export function useDockDragSource(options: DockDragSourceOptions = {}) {
  const store = useContext(DockStoreContext)
  const onDropRef = useRef(options.onDrop)
  onDropRef.current = options.onDrop
  return useCallback((event: PointerDownLike, source: DockDragSource) => {
    if (!store || !store.isEnabled() || store.isLocked()) return
    const handle = dragHandleOf(event)
    if (!handle) return
    const { panelId, title, icon, tabs } = source
    trackPointerDrag(store, panelId, handle, event, { title, icon, tabs }, () => onDropRef.current?.(panelId))
  }, [store])
}

function useDragHandle(store: DockStore | null, panelId: string | null) {
  return useCallback((event: ReactPointerEvent<HTMLElement>) => startDragFrom(store, panelId, event), [store, panelId])
}

function trackPointerDrag(
  store: DockStore,
  panelId: string,
  handle: HTMLElement,
  event: PointerDownLike,
  source?: DockDragSourceMeta,
  onDrop?: () => void,
) {
  const doc = handle.ownerDocument
  const view = doc.defaultView ?? window
  const pointerId = event.pointerId
  const startX = event.clientX
  const startY = event.clientY
  let dragging = false
  let restoreBody: (() => void) | null = null

  const onMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== pointerId) return
    if (!dragging) {
      if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < DRAG_THRESHOLD) return
      if (!store.startDrag(panelId, moveEvent.clientX, moveEvent.clientY, source)) {
        cleanup()
        return
      }
      dragging = true
      view.getSelection()?.removeAllRanges()
      const { cursor, userSelect } = doc.body.style
      doc.body.style.cursor = "grabbing"
      doc.body.style.userSelect = "none"
      restoreBody = () => {
        doc.body.style.cursor = cursor
        doc.body.style.userSelect = userSelect
      }
    }
    moveEvent.preventDefault()
    store.updateDrag(moveEvent.clientX, moveEvent.clientY)
  }

  const finish = (commit: boolean) => {
    cleanup()
    if (!dragging) return
    restoreBody?.()
    // The pointerup of a drag must not also click whatever is under it.
    const swallow = (clickEvent: MouseEvent) => {
      clickEvent.stopPropagation()
      clickEvent.preventDefault()
    }
    view.addEventListener("click", swallow, { capture: true, once: true })
    view.setTimeout(() => view.removeEventListener("click", swallow, { capture: true }), 0)
    if (!commit) {
      store.cancelDrag()
      return
    }
    if (store.drop()) onDrop?.()
  }

  const onUp = (upEvent: PointerEvent) => {
    if (upEvent.pointerId === pointerId) finish(true)
  }
  const onCancel = (cancelEvent: PointerEvent) => {
    if (cancelEvent.pointerId === pointerId) finish(false)
  }
  const onKey = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape" || !dragging) return
    keyEvent.preventDefault()
    keyEvent.stopPropagation()
    finish(false)
  }
  // Leaving the window mid-drag (Alt+Tab) never delivers the pointerup: drop nothing.
  const onBlur = () => finish(false)

  function cleanup() {
    view.removeEventListener("pointermove", onMove)
    view.removeEventListener("pointerup", onUp)
    view.removeEventListener("pointercancel", onCancel)
    view.removeEventListener("keydown", onKey, { capture: true })
    view.removeEventListener("blur", onBlur)
  }

  view.addEventListener("pointermove", onMove, { passive: false })
  view.addEventListener("pointerup", onUp)
  view.addEventListener("pointercancel", onCancel)
  view.addEventListener("keydown", onKey, { capture: true })
  view.addEventListener("blur", onBlur)
}

/** The dock's own indicator follows the pointer, in this window and in the one it is over: no browser ghost. */
function hideDragImage(data: DataTransfer, doc: Document) {
  const blank = doc.createElement("canvas")
  blank.width = blank.height = 1
  data.setDragImage(blank, 0, 0)
}

function DockDragOverlay({ store }: { store: DockStore }) {
  const drag = useSyncExternalStore(store.subscribeDrag, store.getDrag, store.getDrag)
  if (!drag || drag.hidden) return null
  const icon = drag.icon && <i className={cn(drag.icon, "text-text-muted")} aria-hidden="true" />
  return <DockDropIndicator {...drag} icon={icon} describeTarget={describeTarget} />
}

function describeTarget(target: DockDragState["candidates"][number]["target"]): string {
  if (target.kind === "zone") return `zone:${target.zone}`
  if (target.kind === "tab") return `tab:${target.groupId}`
  if (target.kind === "lane") return `lane:${target.laneId}:${target.side}`
  if (target.kind === "edge") return `edge:${target.zone}`
  return `split:${target.groupId}:${target.side}`
}

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

export interface DockFrameProps {
  /** The fixed centre: main route content. It is never remounted by the dock. */
  children: ReactNode
  className?: string
}

/** One resize separator's width, which the fold computation counts per column. */
const SEPARATOR_SIZE = 1
const NO_FOLD: DockFold = { left: false, right: false }

interface LaneBounds {
  min: number
  max?: number
  /** Pixels ("320px"), or a share of the frame ("26.3%") that stays proportional until resized. */
  size: string
  proportional: boolean
}

function laneBounds(snapshot: DockSnapshot, zone: DockZone, lane: VisibleDockLane): LaneBounds {
  const metas = lane.groups.flatMap((group) => group.panels)
    .map((id) => snapshot.panels.get(id))
    .filter((meta): meta is DockPanelMeta => !!meta)
  const min = Math.max(120, ...metas.map((meta) => meta.minSize ?? 0))
  const maxes = metas.map((meta) => meta.maxSize)
  const max = maxes.length > 0 && maxes.every((value) => typeof value === "number")
    ? Math.max(min, ...(maxes as number[]))
    : undefined
  const declared = metas.find((meta) => meta.defaultSize !== undefined)?.defaultSize ?? DOCK_DEFAULT_ZONE_SIZE[zone]
  // A declared share of the frame stays a share (and proportional on window
  // resize) until the user resizes the lane, which stores pixels.
  if (lane.size === undefined && typeof declared === "string") return { min, max, size: declared, proportional: true }
  const pixels = lane.size ?? (declared as number)
  return { min, max, size: `${Math.max(min, max ? Math.min(max, pixels) : pixels)}px`, proportional: false }
}

/** The pixels a lane asks for at a given frame width (rails are fixed). */
function lanePixels(snapshot: DockSnapshot, zone: DockZone, lane: VisibleDockLane, frameWidth: number): number {
  if (lane.groups.length === 0) return RAIL_SIZE
  const bounds = laneBounds(snapshot, zone, lane)
  const raw = bounds.proportional ? (parseFloat(bounds.size) / 100) * frameWidth : parseFloat(bounds.size)
  return Math.max(bounds.min, bounds.max ? Math.min(bounds.max, raw) : raw)
}

/** Which side zones fold at this frame width. Pure: computed from the saved layout, never written back. */
function foldFor(snapshot: DockSnapshot, frameWidth: number): DockFold {
  if (!snapshot.enabled) return NO_FOLD
  const widths = (zone: "left" | "right") => snapshot.visible.zones[zone].map((lane) => lanePixels(snapshot, zone, lane, frameWidth))
  return computeFold({
    frameWidth,
    floor: DOCK_CENTER_FLOOR,
    separator: SEPARATOR_SIZE,
    lanes: { left: widths("left"), right: widths("right") },
  })
}

const capitalize = (value: string) => `${value[0]!.toUpperCase()}${value.slice(1)}`

/**
 * Lays out the three dock zones around the centre. The tree is shaped so the
 * centre keeps its position whatever zones appear: lanes are keyed siblings
 * that come and go, and panels only ever move by re-parenting host elements.
 *
 * Side lanes are direct columns of one horizontal resize group, in screen order
 * (the left zone's lanes outer to inner, then the centre, then the right zone's
 * inner to outer), so every lane keeps its own pixel width and the centre
 * absorbs window resizes. When a side's lanes and the centre floor do not fit,
 * that side renders folded: its lanes' groups stacked in one column. Folding is
 * render-time only and, like every other change here, re-parents hosts.
 */
export function DockFrame({ children, className }: DockFrameProps) {
  const store = useRequiredStore()
  const snapshot = useDockSnapshot(store)
  const frameRef = useRef<HTMLDivElement>(null)
  const parkingRef = useRef<HTMLDivElement>(null)
  const pixelsRef = useRef<Record<string, number>>({})
  const resizeIntent = useRef(false)
  const frameWidth = useRef(0)
  const [, setFoldVersion] = useState(0)
  const { enabled, visible, generation } = snapshot
  // The centre renders into one stable host for the frame's whole life, so the
  // structure around it can change (docking on/off, a bottom zone appearing)
  // without ever remounting the main content.
  const centerHost = useStableHost("dock-center-host", "height:100%;min-height:0;min-width:0;overflow:hidden")
  const centerSlot = <HostSlot host={centerHost} slot="dock-center-slot" />
  // Fold state follows the measured width (a ref, so window resizes only re-render
  // when a side actually folds or unfolds) and the current lanes.
  const fold = enabled ? foldFor(snapshot, frameWidth.current) : NO_FOLD
  const foldRef = useRef(fold)
  foldRef.current = fold

  // Each side's column structure (lanes in order, their modes, folding) has an
  // epoch. A side whose structure changes gets new panel ids; the other side
  // keeps its panels, so opening a first tool panel lays out exactly as before lanes.
  const structure = (zone: "left" | "right") => (fold[zone] ? "fold:" : "")
    + (enabled ? visible.zones[zone] : []).map((lane) => `${lane.id}=${lane.groups.length > 0 ? "groups" : "rail"}`).join(",")
  const epochs: Record<"left" | "right", number> = {
    left: useStructureEpoch(structure("left")),
    right: useStructureEpoch(structure("right")),
  }

  useLayoutEffect(() => {
    store.setFrame(frameRef.current)
    return () => store.setFrame(null)
  }, [store, enabled])

  useLayoutEffect(() => {
    store.setFold(fold)
  })

  useLayoutEffect(() => {
    const frame = frameRef.current
    const view = frame?.ownerDocument.defaultView
    if (!enabled || !frame || !view) return
    const measure = () => {
      frameWidth.current = frame.getBoundingClientRect().width
      const next = foldFor(store.getSnapshot(), frameWidth.current)
      const current = foldRef.current
      if (next.left === current.left && next.right === current.right) return
      // Hosts are about to move between lane and fold slots: keep scroll and focus.
      store.prepareStructuralChange()
      setFoldVersion((version) => version + 1)
    }
    measure()
    const observer = new view.ResizeObserver(measure)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [store, enabled])

  useLayoutEffect(() => {
    if (enabled) centerHost.setAttribute("data-dock-center", "")
    else centerHost.removeAttribute("data-dock-center")
  }, [centerHost, enabled])

  // The resize library swallows pointerdown at the document, so React never sees
  // it; a window capture listener runs first.
  useLayoutEffect(() => {
    const frame = frameRef.current
    const view = frame?.ownerDocument.defaultView
    if (!frame || !view) return
    const onPointerDown = (event: PointerEvent) => {
      if (frame.contains(event.target as Node) && isResizing(frame, event.target, event)) resizeIntent.current = true
    }
    view.addEventListener("pointerdown", onPointerDown, { capture: true })
    return () => view.removeEventListener("pointerdown", onPointerDown, { capture: true })
  }, [enabled])

  // Native panel drags, this window's own or another window's of the same app:
  // the same targets and indicator as a pointer drag. Only an allowed drop
  // prevents the default, so anywhere else shows no-drop and releases nothing.
  useLayoutEffect(() => {
    const view = frameRef.current?.ownerDocument.defaultView
    if (!enabled || !view) return
    const panelDrag = (event: DragEvent) => event.dataTransfer && Array.from(event.dataTransfer.types).includes(DOCK_PANEL_MIME) ? event.dataTransfer : null
    const onOver = (event: DragEvent) => {
      const data = panelDrag(event)
      if (!data) return
      event.stopPropagation()
      if (store.nativeDragOver(event.clientX, event.clientY, data)) {
        event.preventDefault()
        data.dropEffect = "move"
      } else {
        data.dropEffect = "none"
      }
    }
    const onLeave = (event: DragEvent) => {
      if (panelDrag(event) && event.relatedTarget === null) store.nativeDragLeave()
    }
    const onDrop = (event: DragEvent) => {
      const data = panelDrag(event)
      if (!data) return
      event.preventDefault()
      event.stopPropagation()
      store.nativeDrop(event.clientX, event.clientY, data)
    }
    const onEnd = () => store.nativeDragEnd()
    view.addEventListener("dragenter", onOver, true)
    view.addEventListener("dragover", onOver, true)
    view.addEventListener("dragleave", onLeave, true)
    view.addEventListener("drop", onDrop, true)
    view.addEventListener("dragend", onEnd, true)
    return () => {
      view.removeEventListener("dragenter", onOver, true)
      view.removeEventListener("dragover", onOver, true)
      view.removeEventListener("dragleave", onLeave, true)
      view.removeEventListener("drop", onDrop, true)
      view.removeEventListener("dragend", onEnd, true)
    }
  }, [store, enabled])

  // Children (group bodies) have attached their panels by now.
  useLayoutEffect(() => {
    if (parkingRef.current) store.park(parkingRef.current)
    store.restoreMoveState()
  })

  // Only user resizes are saved; mounts and structural changes also report layouts.
  const markIntent = (event: { target: EventTarget | null }) => {
    if (frameRef.current && isResizing(frameRef.current, event.target)) resizeIntent.current = true
  }

  /** The lanes each zone renders as real, resizable lanes (a folded side and a multi-lane bottom render one view). */
  const realLanes = (zone: DockZone): VisibleDockLane[] => {
    const lanes = visible.zones[zone]
    if (zone === "bottom") return lanes.length === 1 ? lanes : []
    return fold[zone] && lanes.length > 1 ? [] : lanes
  }

  const saveColumnSizes = (_layout: Layout) => {
    if (!resizeIntent.current) return
    resizeIntent.current = false
    const sizes: Record<string, number> = {}
    for (const zone of DOCK_ZONES) {
      const lanes = zone === "bottom" ? visible.zones.bottom.slice(0, 1) : realLanes(zone)
      for (const lane of lanes) {
        const pixels = pixelsRef.current[lane.id]
        if (lane.groups.length > 0 && pixels) sizes[lane.id] = pixels
      }
    }
    store.setLaneSizes(sizes)
  }

  const trackPixels = (id: string) => (size: { inPixels: number }) => { pixelsRef.current[id] = size.inPixels }

  const separator = (zone: DockZone, key: string, label: string, disabled: boolean) => (
    <DockSeparator key={key} orientation={zone === "bottom" ? "vertical" : "horizontal"} disabled={disabled || snapshot.layout.locked} label={label} />
  )

  /** One side lane: a column with its own pixel width, and the separator on its inner side. */
  const laneColumn = (zone: "left" | "right", lanes: VisibleDockLane[], index: number) => {
    const lane = lanes[index]!
    const mode = lane.groups.length > 0 ? "groups" : "rail"
    const bounds = mode === "rail" ? RAIL_BOUNDS : laneBounds(snapshot, zone, lane)
    const many = lanes.length > 1
    // Lane numbers follow screen order: the left zone is drawn outer to inner.
    const column = zone === "left" ? lanes.length - index : index + 1
    const label = `${capitalize(zone)} dock${many ? `, column ${column} of ${lanes.length}` : ""}`
    const innerRail = mode === "rail" || (index > 0 && lanes[index - 1]!.groups.length === 0)
    const panel = (
      <Panel
        // react-resizable-panels remembers layouts by panel ids and orders panels only
        // when they register: a side with a new column structure gets new ids (its
        // epoch), so its lanes register in screen order and start from their saved
        // widths. Lane content is a re-parented host and never remounts.
        id={`dock-lane-${lane.id}-${mode}-${generation}-${epochs[zone]}`}
        defaultSize={bounds.size}
        minSize={`${bounds.min}px`}
        maxSize={bounds.max ? `${bounds.max}px` : "60%"}
        groupResizeBehavior={bounds.proportional ? "preserve-relative-size" : "preserve-pixel-size"}
        onResize={trackPixels(lane.id)}
        className="min-h-0 min-w-0"
      >
        {mode === "rail"
          ? <DockRail store={store} zone={zone} laneId={lane.id} panels={lane.collapsed} snapshot={snapshot} label={`Collapsed ${label.charAt(0).toLowerCase()}${label.slice(1)}`} />
          : <DockLaneView store={store} lane={lane} snapshot={snapshot} resizeIntent={resizeIntent} label={label} persistGroups />}
      </Panel>
    )
    const handle = separator(zone, "separator", index === 0 ? `Resize ${ZONE_LABEL[zone]} dock` : `Resize ${ZONE_LABEL[zone]} dock columns`, innerRail)
    return (
      <Fragment key={`${lane.id}:${generation}:${epochs[zone]}:${mode}`}>
        {zone === "right" ? <>{handle}{panel}</> : <>{panel}{handle}</>}
      </Fragment>
    )
  }

  /** A folded side (or a multi-lane bottom): every lane's groups in one stacked view. */
  const combinedView = (zone: DockZone, lanes: VisibleDockLane[], key: string) => {
    // Stacked in screen order: left to right becomes top to bottom.
    const ordered = zone === "left" ? [...lanes].reverse() : lanes
    const combined: VisibleDockLane = {
      id: `${key}:${zone}`,
      zone,
      groups: ordered.flatMap((lane) => lane.groups),
      collapsed: ordered.flatMap((lane) => lane.collapsed),
    }
    const mode = combined.groups.length > 0 ? "groups" : "rail"
    const sized = lanes.filter((lane) => lane.groups.length > 0)
    const bounds: LaneBounds = mode === "rail" ? RAIL_BOUNDS : (() => {
      const all = sized.map((lane) => laneBounds(snapshot, zone, lane))
      const pixels = Math.max(...sized.map((lane) => lanePixels(snapshot, zone, lane, frameWidth.current)))
      const min = Math.max(...all.map((entry) => entry.min))
      return { min, size: `${Math.max(min, pixels)}px`, proportional: false }
    })()
    const label = `${capitalize(zone)} dock`
    const panel = (
      <Panel
        id={`dock-${key}-${zone}-${mode}-${generation}-${zone === "bottom" ? 0 : epochs[zone]}`}
        defaultSize={bounds.size}
        minSize={`${bounds.min}px`}
        maxSize={bounds.max ? `${bounds.max}px` : zone === "bottom" ? "70%" : "60%"}
        groupResizeBehavior="preserve-pixel-size"
        onResize={zone === "bottom" ? trackPixels(lanes[0]!.id) : undefined}
        className="min-h-0 min-w-0"
      >
        {mode === "rail"
          ? <DockRail store={store} zone={zone} panels={combined.collapsed} snapshot={snapshot} label={`Collapsed ${ZONE_LABEL[zone]} dock`} />
          : <DockLaneView store={store} lane={combined} snapshot={snapshot} resizeIntent={resizeIntent} label={label} folded={zone !== "bottom"} />}
      </Panel>
    )
    const handle = separator(zone, "separator", `Resize ${ZONE_LABEL[zone]} dock`, mode === "rail")
    return (
      <Fragment key={`${zone}:${key}:${generation}:${zone === "bottom" ? 0 : epochs[zone]}:${mode}`}>
        {zone === "left" ? <>{panel}{handle}</> : <>{handle}{panel}</>}
      </Fragment>
    )
  }

  const sideColumns = (zone: "left" | "right") => {
    const lanes = enabled ? visible.zones[zone] : []
    if (lanes.length === 0) return null
    if (fold[zone] && lanes.length > 1) return combinedView(zone, lanes, "fold")
    const columns = lanes.map((_, index) => laneColumn(zone, lanes, index))
    return zone === "left" ? columns.reverse() : columns
  }

  const bottomLanes = enabled ? visible.zones.bottom : []
  const bottom = bottomLanes.length === 0 ? null
    : bottomLanes.length === 1
      ? (() => {
          // The bottom zone's one lane, exactly as before lanes existed.
          const lane = bottomLanes[0]!
          const mode = lane.groups.length > 0 ? "groups" : "rail"
          const bounds = mode === "rail" ? RAIL_BOUNDS : laneBounds(snapshot, "bottom", lane)
          return (
            <Fragment key={`bottom:${generation}:${mode}`}>
              {separator("bottom", "separator", "Resize bottom dock", mode === "rail")}
              <Panel
                id={`dock-zone-bottom-${mode}-${generation}`}
                defaultSize={bounds.size}
                minSize={`${bounds.min}px`}
                maxSize={bounds.max ? `${bounds.max}px` : "70%"}
                groupResizeBehavior={bounds.proportional ? "preserve-relative-size" : "preserve-pixel-size"}
                onResize={trackPixels(lane.id)}
                className="min-h-0 min-w-0"
              >
                {mode === "rail"
                  ? <DockRail store={store} zone="bottom" laneId={lane.id} panels={lane.collapsed} snapshot={snapshot} label="Collapsed bottom dock" />
                  : <DockLaneView store={store} lane={lane} snapshot={snapshot} resizeIntent={resizeIntent} label="Bottom dock" persistGroups />}
              </Panel>
            </Fragment>
          )
        })()
      : combinedView("bottom", bottomLanes, "lanes")

  // Side by side lanes keep the centre at its floor; a lone lane per side keeps the old 25% minimum.
  const sideBySide = (["left", "right"] as const).some((zone) => realLanes(zone).length > 1)

  // Only the slot moves; the portal keeps one tree position (second child of
  // the fragment below) in every mode, which is what keeps the centre mounted.
  const centerPortal = createPortal(children, centerHost)

  // Docking off (narrow shell, phones): exactly the shell's previous structure,
  // one full-width panel, no frame, no zones, no handlers.
  if (!enabled) {
    return (
      <>
        <ResizablePanelGroup orientation="horizontal" className={cn("flex-1 min-h-0", className)}>
          <ResizablePanel defaultSize={100} minSize={30}>
            {centerSlot}
          </ResizablePanel>
        </ResizablePanelGroup>
        {centerPortal}
      </>
    )
  }

  return (
    <>
    <div
      ref={frameRef}
      data-slot="dock-frame"
      data-dock-enabled=""
      data-dock-locked={snapshot.layout.locked || undefined}
      data-dock-fold={[fold.left && "left", fold.right && "right"].filter(Boolean).join(" ") || undefined}
      className={cn("relative flex min-h-0 min-w-0 flex-1", className)}
      onKeyDownCapture={markIntent}
    >
      <Group id="dock-columns" disabled={snapshot.layout.locked} orientation="horizontal" className="flex h-full w-full min-h-0" onLayoutChanged={saveColumnSizes}>
        {sideColumns("left")}
        <Panel
          key="center"
          id="dock-column"
          data-dock-column=""
          minSize={sideBySide ? `${DOCK_CENTER_FLOOR}px` : "25%"}
          groupResizeBehavior="preserve-relative-size"
          className="min-h-0 min-w-0"
        >
          {/* The column only becomes a resizable group while the bottom zone is in use. */}
          {bottom ? (
            <Group id="dock-center-column" disabled={snapshot.layout.locked} orientation="vertical" className="flex h-full w-full min-h-0 flex-col" onLayoutChanged={saveColumnSizes}>
              <Panel key="main" id="dock-main" minSize="20%" groupResizeBehavior="preserve-relative-size" className="min-h-0 min-w-0">
                {centerSlot}
              </Panel>
              {bottom}
            </Group>
          ) : centerSlot}
        </Panel>
        {sideColumns("right")}
      </Group>
      <div ref={parkingRef} data-dock-parking="" hidden />
      {snapshot.floating.length > 0 && <DockFloatLayer store={store} snapshot={snapshot} />}
      <DockDragOverlay store={store} />
    </div>
    {centerPortal}
    </>
  )
}

/** Increments whenever `signature` changes, so ids derived from it are never reused. */
function useStructureEpoch(signature: string): number {
  const ref = useRef({ signature, epoch: 0 })
  if (ref.current.signature !== signature) ref.current = { signature, epoch: ref.current.epoch + 1 }
  return ref.current.epoch
}

const RAIL_BOUNDS: LaneBounds = { min: RAIL_SIZE, max: RAIL_SIZE, size: `${RAIL_SIZE}px`, proportional: false }

const SEPARATOR_HIT_MARGIN = 8

/**
 * The library hit-tests a margin around each separator, so the event target may
 * be a neighbouring panel: hit-test the same margin around dock separators.
 */
function isResizing(frame: HTMLElement, target: EventTarget | null, point?: { clientX: number; clientY: number }): boolean {
  if ((target as Element | null)?.closest?.("[data-dock-separator]")) return true
  if (!point) return false
  for (const separator of frame.querySelectorAll<HTMLElement>("[data-dock-separator]")) {
    const rect = separator.getBoundingClientRect()
    if (point.clientX >= rect.left - SEPARATOR_HIT_MARGIN && point.clientX <= rect.right + SEPARATOR_HIT_MARGIN
      && point.clientY >= rect.top - SEPARATOR_HIT_MARGIN && point.clientY <= rect.bottom + SEPARATOR_HIT_MARGIN) {
      return true
    }
  }
  return false
}

function DockSeparator({ orientation, disabled, label }: { orientation: "horizontal" | "vertical"; disabled?: boolean; label: string }) {
  // `orientation` is the group's orientation: a horizontal group gets a vertical bar.
  return (
    <Separator
      data-dock-separator=""
      data-slot="resizable-handle"
      disabled={disabled}
      aria-label={label}
      className={cn(
        "relative shrink-0 bg-overlay-6 [&[data-separator=hover]]:bg-overlay-12 [&[data-separator=focus]]:bg-accent-teal-a50 [&[data-separator=active]]:bg-accent-teal-a50",
        orientation === "horizontal"
          ? "w-px after:absolute after:inset-y-0 after:-left-1 after:-right-1"
          : "h-px after:absolute after:inset-x-0 after:-top-1 after:-bottom-1",
        disabled && "pointer-events-none",
      )}
    />
  )
}

// ---------------------------------------------------------------------------
// Lanes and groups
// ---------------------------------------------------------------------------

function DockLaneView({
  store,
  lane,
  snapshot,
  resizeIntent,
  label,
  persistGroups = false,
  folded = false,
}: {
  store: DockStore
  lane: VisibleDockLane
  snapshot: DockSnapshot
  resizeIntent: RefObject<boolean>
  label: string
  /** A real lane saves its group sizes; a combined view (fold, multi-lane bottom) only lays them out. */
  persistGroups?: boolean
  folded?: boolean
}) {
  const { zone, groups, collapsed } = lane
  const horizontal = zone === "bottom"
  const saveGroupSizes = (sizes: Layout) => {
    if (!resizeIntent.current) return
    resizeIntent.current = false
    if (persistGroups) store.setGroupSizes(lane.id, sizes)
  }
  return (
    <div
      data-dock-zone={zone}
      data-dock-lane={folded ? undefined : lane.id}
      data-dock-folded={folded ? "" : undefined}
      role="region"
      aria-label={label}
      // Lanes paint nothing: the shell, and any wallpaper behind it, shows through.
      className={cn("flex h-full w-full min-h-0 min-w-0", horizontal ? "flex-row" : "flex-col")}
    >
      {collapsed.length > 0 && <CollapsedBar store={store} zone={zone} panels={collapsed} snapshot={snapshot} />}
      <Group
        id={`dock-${lane.id}-groups-${snapshot.generation}`}
        disabled={snapshot.layout.locked}
        orientation={horizontal ? "horizontal" : "vertical"}
        className={cn("flex min-h-0 min-w-0 flex-1", horizontal ? "flex-row" : "flex-col")}
        onLayoutChanged={saveGroupSizes}
      >
        {groups.map((group, index) => (
          <Fragment key={group.id}>
            {index > 0 && <DockSeparator orientation={horizontal ? "horizontal" : "vertical"} label="Resize dock group" />}
            <Panel
              id={group.id}
              defaultSize={persistGroups && group.size !== undefined ? `${group.size}%` : undefined}
              minSize="64px"
              className="min-h-0 min-w-0"
            >
              <DockGroupView store={store} group={group} snapshot={snapshot} />
            </Panel>
          </Fragment>
        ))}
      </Group>
    </div>
  )
}

interface DockGroupProps {
  store: DockStore
  group: VisibleDockGroup
  snapshot: DockSnapshot
  floatHeader?: { onPointerDown(event: PointerEvent): void; onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void }
}

/** In-page windows use the same panel and header hosts as a docked group. */
function DockFloatLayer({ store, snapshot }: { store: DockStore; snapshot: DockSnapshot }) {
  const layer = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const [order, setOrder] = useState<string[]>([])
  useLayoutEffect(() => {
    const node = layer.current
    if (!node) return
    const measure = () => setFrame({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={layer} data-slot="dock-float-layer" className="pointer-events-none absolute inset-0 z-20">
      {frame.width > 0 && frame.height > 0 && snapshot.floating.map((id) => (
        <DockFloatWindow key={id} id={id} store={store} snapshot={snapshot} frame={frame}
          order={order.indexOf(id) + 1}
          onRaise={() => setOrder((current) => current.at(-1) === id ? current : [...current.filter((item) => item !== id), id])}
        />
      ))}
    </div>
  )
}

function DockFloatWindow({ id, store, snapshot, frame, order, onRaise }: {
  id: string
  store: DockStore
  snapshot: DockSnapshot
  frame: { width: number; height: number }
  order: number
  onRaise: () => void
}) {
  const [draft, setDraft] = useState<DockFloatRect | null>(null)
  const cancelGesture = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => cancelGesture.current?.(), [])
  useLayoutEffect(() => {
    if (!snapshot.layout.locked) return
    cancelGesture.current?.()
    setDraft(null)
  }, [snapshot.layout.locked])

  const options = snapshot.panels.get(id)?.floating
  if (!options) return null
  const saved = snapshot.layout.floating?.[id]?.rect
  const rect = clampFloatRect(draft ?? saved ?? initialFloatRect(options, frame), frame)
  const group: VisibleDockGroup = { id: floatingGroupId(id), zone: store.zoneOf(id) ?? "left", laneId: "", panels: [id], active: id }

  function changed(dx: number, dy: number, resize: boolean): DockFloatRect {
    return resize
      ? clampFloatRect({
        ...rect,
        width: Math.min(rect.width + dx, frame.width - rect.x),
        height: Math.min(rect.height + dy, frame.height - rect.y),
      }, frame)
      : clampFloatRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, frame)
  }

  function nudge(event: ReactKeyboardEvent<HTMLElement>, resize: boolean) {
    if (store.isLocked() || (!resize && !event.altKey)) return
    const step = event.shiftKey ? 32 : 8
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
    if (dx === 0 && dy === 0) return
    event.preventDefault()
    event.stopPropagation()
    store.setFloatRect(id, changed(dx, dy, resize))
  }

  function begin(event: PointerEvent, resize: boolean) {
    if (store.isLocked() || event.button !== 0 || !event.isPrimary) return
    const interactive = (event.target as Element | null)?.closest(INTERACTIVE)
    if (!resize && interactive && !interactive.hasAttribute("data-dock-grip")) return
    const view = (event.target as HTMLElement).ownerDocument.defaultView
    if (!view) return
    cancelGesture.current?.()
    const { clientX, clientY, pointerId } = event
    let next: DockFloatRect | null = null

    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const dx = event.clientX - clientX
      const dy = event.clientY - clientY
      if (!next && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      event.preventDefault()
      if (!resize) {
        if (!next) store.startDrag(id, event.clientX, event.clientY)
        else store.updateDrag(event.clientX, event.clientY)
      }
      next = changed(dx, dy, resize)
      setDraft(next)
    }
    const cleanup = () => {
      view.removeEventListener("pointermove", move)
      view.removeEventListener("pointerup", up, true)
      view.removeEventListener("pointercancel", cancel)
      view.removeEventListener("blur", stop)
      view.removeEventListener("keydown", key, true)
      cancelGesture.current = null
    }
    const cancelDocking = () => {
      cleanup()
      if (!resize && next) store.cancelDrag()
    }
    const stop = () => { cancelDocking(); setDraft(null) }
    const up = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      cleanup()
      setDraft(null)
      if (!next) return
      if (!resize) store.updateDrag(event.clientX, event.clientY)
      if (resize || !store.drop()) store.setFloatRect(id, next)
      const swallow = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation() }
      view.addEventListener("click", swallow, { capture: true, once: true })
      view.setTimeout(() => view.removeEventListener("click", swallow, true), 0)
    }
    const cancel = (event: PointerEvent) => { if (event.pointerId === pointerId) stop() }
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !next) return
      event.preventDefault()
      event.stopPropagation()
      stop()
    }
    cancelGesture.current = cancelDocking
    view.addEventListener("pointermove", move, { passive: false })
    view.addEventListener("pointerup", up, true)
    view.addEventListener("pointercancel", cancel)
    view.addEventListener("blur", stop)
    view.addEventListener("keydown", key, true)
  }

  return (
    <div data-slot="dock-float-window" data-dock-float={id}
      className="pointer-events-auto absolute overflow-hidden rounded-[var(--panel-radius)] border border-overlay-10 shadow-xl"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, zIndex: order }}
      onPointerDownCapture={onRaise} onFocusCapture={onRaise}
    >
      <DockGroupView store={store} group={group} snapshot={snapshot}
        floatHeader={{ onPointerDown: (event) => begin(event, false), onKeyDown: (event) => nudge(event, false) }} />
      {!snapshot.layout.locked && <button type="button" data-slot="dock-float-resize"
        className="absolute bottom-0 right-0 size-6 touch-none appearance-none rounded-sm border-0 bg-transparent p-0 text-text-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        style={{ cursor: "nwse-resize" }}
        aria-label={`Resize ${snapshot.panels.get(id)?.title ?? id}`} title="Drag or use arrow keys to resize"
        onPointerDown={(event) => begin(event.nativeEvent, true)} onKeyDown={(event) => nudge(event, true)}>
        <span aria-hidden="true" className="pointer-events-none absolute bottom-1 right-1 size-3"
          style={{ backgroundImage: "linear-gradient(135deg, transparent 48%, currentColor 48% 56%, transparent 56% 69%, currentColor 69% 77%, transparent 77%)" }} />
      </button>}
    </div>
  )
}

function DockGroupView({ store, group, snapshot, floatHeader }: DockGroupProps) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const multiple = group.panels.length > 1

  // Re-parent host elements into this body and expose only the active tab.
  // Inactive tabs stay laid out (visibility, not display) so their scroll survives.
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    for (const id of group.panels) {
      if (!store.attach(id, body)) continue
      const host = store.hostElement(id)
      const isActive = id === group.active
      host.style.visibility = isActive ? "" : "hidden"
      host.inert = !isActive
      if (isActive) host.removeAttribute("aria-hidden")
      else host.setAttribute("aria-hidden", "true")
      const title = snapshot.panels.get(id)?.title ?? id
      if (multiple) {
        host.setAttribute("role", "tabpanel")
        host.setAttribute("aria-labelledby", tabId(id))
        host.removeAttribute("aria-label")
      } else {
        host.setAttribute("role", "region")
        host.setAttribute("aria-label", title)
        host.removeAttribute("aria-labelledby")
      }
    }
  })

  // The group is the panel's one surface: header row and body together, as the
  // active panel declares it. Theming layers (Ambience) style it by data-dock-surface.
  const surface = snapshot.panels.get(group.active)?.surface ?? "elevated"
  return (
    <div
      data-dock-group={group.id}
      data-dock-group-zone={floatHeader ? undefined : group.zone}
      data-dock-group-lane={group.laneId}
      data-slot="dock-panel-surface"
      data-dock-surface={surface}
      className={cn("flex h-full w-full min-h-0 min-w-0 flex-col", surface === "elevated" && "bg-surface-elevated")}
    >
      <DockGroupHeader store={store} group={group} snapshot={snapshot} floatHeader={floatHeader} />
      <div ref={bodyRef} data-dock-group-body="" className="relative min-h-0 min-w-0 flex-1" />
    </div>
  )
}

/**
 * The group's one header row: grip (drag handle and panel menu), then either
 * the panel's own header (single panel) or tabs plus the active panel's header
 * actions. The panel's own close button, when it has one, is the close.
 */
function DockGroupHeader({ store, group, snapshot, floatHeader }: DockGroupProps) {
  const slotRef = useRef<HTMLDivElement>(null)
  const multiple = group.panels.length > 1
  const active = group.active
  const meta = snapshot.panels.get(active)
  const hasHeader = snapshot.headers.has(active)
  const rowRef = useRef<HTMLDivElement>(null)

  // The taken-over header is portalled from inside the panel, so React events
  // from it never reach this row: listen to the DOM instead. Tabs move themselves.
  useLayoutEffect(() => {
    const row = rowRef.current
    if (!row) return
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest?.("[data-dock-tab]")) return
      if (floatHeader) floatHeader.onPointerDown(event)
      else startDragFrom(store, active, event)
    }
    const onDragStart = (event: DragEvent) => {
      if (floatHeader || (event.target as Element | null)?.closest?.("[data-dock-tab]")) return
      startNativeDragFrom(store, active, event)
    }
    row.addEventListener("pointerdown", onPointerDown)
    row.addEventListener("dragstart", onDragStart)
    return () => {
      row.removeEventListener("pointerdown", onPointerDown)
      row.removeEventListener("dragstart", onDragStart)
    }
  }, [store, active, floatHeader])

  // Show only the active panel's taken-over header; others wait detached.
  useLayoutEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const host = hasHeader ? store.headerHost(active) : null
    for (const child of [...slot.children]) if (child !== host) slot.removeChild(child)
    if (host && host.parentElement !== slot) slot.appendChild(host)
  })

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = group.panels.indexOf(active)
    let next: number | null = null
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % group.panels.length
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + group.panels.length) % group.panels.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = group.panels.length - 1
    if (next === null) return
    event.preventDefault()
    const id = group.panels[next]!
    store.activate(id)
    event.currentTarget.ownerDocument.getElementById(tabId(id))?.focus()
  }

  // The row is the panel's own header: same classes, so the same height, gaps and
  // right padding as before docking. The grip has its own slot: the left padding
  // narrows to 8px and the header's own gap (icon to title) follows the grip, so
  // the title moves right by the grip's slot, by design.
  const rowClass = (hasHeader ? snapshot.headerClasses.get(active) : undefined) ?? DEFAULT_HEADER_ROW
  const { t } = useUiText()
  // A right-click on the header row (outside a tab) is the active panel's menu.
  useContextTarget(rowRef, () => dockPanelMenuEntries(store, store.getSnapshot(), active, menuLabels(t)))
  return (
    <div
      data-slot="dock-group-header"
      data-dock-group-header=""
      ref={rowRef}
      data-dock-handle={active}
      onKeyDown={floatHeader?.onKeyDown}
      className={cn(rowClass, "select-none pl-2", floatHeader && "cursor-move touch-none")}
    >
      <DockPanelMenu store={store} panelId={active} />
      {multiple ? (
        <div
          role="tablist"
          aria-label={`Panels: ${group.panels.map((id) => snapshot.panels.get(id)?.title ?? id).join(", ")}`}
          className="flex min-w-0 shrink items-stretch self-stretch overflow-x-auto"
          onKeyDown={onTabKeyDown}
        >
          {group.panels.map((id) => (
            <DockTab key={id} store={store} panelId={id} meta={snapshot.panels.get(id)} active={id === active} />
          ))}
        </div>
      ) : !hasHeader && meta ? (
        <>
          {meta.icon && <i className={cn(meta.icon, "text-sm text-text-muted")} aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-contrast">{meta.title}</span>
        </>
      ) : null}
      {/* The header's own items live here, with the row's gap. The slot is the
          dock-header container, so a header can adapt to the width it really has
          (after the grip) with @container/dock-header queries; a header rendered
          outside the dock declares the same container name on itself. */}
      <div
        ref={slotRef}
        data-dock-header-slot=""
        className={cn(
          "@container/dock-header flex min-w-0 items-center",
          multiple ? "flex-1 justify-end" : hasHeader && "flex-1",
        )}
        style={{ gap: "inherit" }}
      />
      {!hasHeader && meta?.closable && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Close ${meta.title}`}
          title={`Close ${meta.title}`}
          onClick={() => store.close(active)}
        >
          <i className="ph-bold ph-x" aria-hidden="true" />
        </Button>
      )}
    </div>
  )
}

/** PanelHeader's default classes, for panels that bring no header of their own. */
const DEFAULT_HEADER_ROW = "flex items-center gap-2 px-3 border-b border-overlay-6 shrink-0 h-12"

function tabId(panelId: string) {
  return `dock-tab-${panelId.replace(/[^A-Za-z0-9_-]/g, "_")}`
}

function DockTab({ store, panelId, meta, active }: { store: DockStore; panelId: string; meta?: DockPanelMeta; active: boolean }) {
  const onPointerDown = useDragHandle(store, panelId)
  const title = meta?.title ?? panelId
  const tabRef = useRef<HTMLDivElement>(null)
  const { t } = useUiText()
  useContextTarget(tabRef, () => dockPanelMenuEntries(store, store.getSnapshot(), panelId, menuLabels(t)))
  return (
    <div
      ref={tabRef}
      id={tabId(panelId)}
      role="tab"
      aria-selected={active}
      aria-controls={store.hostElement(panelId).id}
      tabIndex={active ? 0 : -1}
      data-dock-handle={panelId}
      data-dock-tab={panelId}
      onPointerDown={onPointerDown}
      onDragStart={(event) => startNativeDragFrom(store, panelId, event.nativeEvent)}
      onClick={() => store.activate(panelId)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          store.activate(panelId)
        }
      }}
      className={cn(
        "flex max-w-48 shrink-0 select-none items-center gap-1.5 border-b-2 px-2.5 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-teal-a50",
        active ? "border-accent-teal font-medium text-contrast" : "border-transparent text-text-muted hover:text-contrast",
      )}
    >
      {meta?.icon && <i className={cn(meta.icon, "text-[12px]")} aria-hidden="true" />}
      <span className="truncate">{title}</span>
    </div>
  )
}

function CollapsedBar({ store, zone, panels, snapshot }: { store: DockStore; zone: DockZone; panels: string[]; snapshot: DockSnapshot }) {
  const horizontal = zone === "bottom"
  return (
    <div
      data-dock-collapsed-bar={zone}
      className={cn(
        "flex shrink-0 items-center gap-1 border-overlay-6 bg-surface-base p-1",
        horizontal ? "flex-col border-r" : "flex-row border-b",
      )}
    >
      {panels.map((id) => <ExpandButton key={id} store={store} panelId={id} meta={snapshot.panels.get(id)} />)}
    </div>
  )
}

function DockRail({ store, zone, laneId, panels, snapshot, label }: {
  store: DockStore
  zone: DockZone
  laneId?: string
  panels: string[]
  snapshot: DockSnapshot
  label: string
}) {
  const horizontal = zone === "bottom"
  return (
    <div
      data-dock-zone={zone}
      data-dock-lane={laneId}
      data-dock-rail=""
      role="toolbar"
      aria-label={label}
      aria-orientation={horizontal ? "horizontal" : "vertical"}
      className={cn(
        "flex h-full w-full items-center gap-1 bg-surface-elevated p-1",
        horizontal ? "flex-row" : "flex-col",
      )}
    >
      {panels.map((id) => <ExpandButton key={id} store={store} panelId={id} meta={snapshot.panels.get(id)} />)}
    </div>
  )
}

function ExpandButton({ store, panelId, meta }: { store: DockStore; panelId: string; meta?: DockPanelMeta }) {
  const title = meta?.title ?? panelId
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Expand ${title}`}
      title={`Expand ${title}`}
      disabled={store.isLocked()}
      onClick={() => store.setCollapsed(panelId, false)}
    >
      <i className={meta?.icon ?? "ph-bold ph-sidebar"} aria-hidden="true" />
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Overlay
// ---------------------------------------------------------------------------

/** Renders the overlay window's content while one of this dock's panels is there. */
function DockOverlayLayer({ store }: { store: DockStore }) {
  const snapshot = useDockSnapshot(store)
  const panelId = snapshot.overlayPanelId
  const surface = panelId ? store.overlaySurface() : null
  if (!panelId || !surface) return null
  return createPortal(<DockOverlayView store={store} panelId={panelId} surface={surface} snapshot={snapshot} />, surface.root)
}

/**
 * The overlay window: one header row (the panel's own header taken over, as a
 * docked group's row does, or its title) with Dock back, and the panel's host
 * below it. The window has its own context menu and toasts, like any document.
 */
function DockOverlayView({ store, panelId, surface, snapshot }: {
  store: DockStore
  panelId: string
  surface: DockOverlaySurface
  snapshot: DockSnapshot
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const slotRef = useRef<HTMLDivElement>(null)
  const { t } = useUiText()
  const meta = snapshot.panels.get(panelId)
  const hasHeader = snapshot.headers.has(panelId)

  useLayoutEffect(() => {
    if (bodyRef.current) store.attachOverlay(panelId, bodyRef.current)
  })

  useLayoutEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const host = hasHeader ? store.headerHost(panelId) : null
    for (const child of [...slot.children]) if (child !== host) slot.removeChild(child)
    if (host && host.parentElement !== slot) slot.appendChild(host)
  })

  const surfaceKind = meta?.surface ?? "elevated"
  const rowClass = (hasHeader ? snapshot.headerClasses.get(panelId) : undefined) ?? DEFAULT_HEADER_ROW
  const dockBack = t("dockBackFromOverlay")
  return (
    <UiEnvironmentProvider document={surface.window.document} portalContainer={surface.portal}>
      <ContextMenuHost pageActions={false} />
      <Toaster />
      <div
        data-slot="dock-overlay"
        data-dock-overlay={panelId}
        data-dock-surface={surfaceKind}
        className={cn("flex h-full w-full min-h-0 min-w-0 flex-col", surfaceKind === "elevated" && "bg-surface-elevated")}
      >
        {/* The same slot as a docked group's row, so themes style both alike. */}
        <div data-slot="dock-group-header" data-dock-overlay-header="" className={cn(rowClass, "select-none")}>
          {!hasHeader && meta && (
            <>
              {meta.icon && <i className={cn(meta.icon, "text-sm text-text-muted")} aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-contrast">{meta.title}</span>
            </>
          )}
          <div
            ref={slotRef}
            data-dock-header-slot=""
            className={cn("@container/dock-header flex min-w-0 items-center", hasHeader && "flex-1")}
            style={{ gap: "inherit" }}
          />
          <Button
            variant="ghost"
            size="icon-xs"
            data-dock-action="dock-back"
            aria-label={dockBack}
            title={dockBack}
            onClick={() => store.dockBack()}
          >
            <i className="ph-bold ph-arrow-square-in" aria-hidden="true" />
          </Button>
          {!hasHeader && meta?.closable && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Close ${meta.title}`}
              title={`Close ${meta.title}`}
              onClick={() => store.close(panelId)}
            >
              <i className="ph-bold ph-x" aria-hidden="true" />
            </Button>
          )}
        </div>
        <div ref={bodyRef} data-dock-overlay-body="" className="relative min-h-0 min-w-0 flex-1" />
      </div>
    </UiEnvironmentProvider>
  )
}

// ---------------------------------------------------------------------------
// Panel menu
// ---------------------------------------------------------------------------

interface DockMenuLabels {
  openInNewWindow: string
  popOut: string
}

function menuLabels(t: ReturnType<typeof useUiText>["t"]): DockMenuLabels {
  return { openInNewWindow: t("openPanelInNewWindow"), popOut: t("popOutAsOverlay") }
}

/** The panel menu's items (grip menu and right-click), or null for an unknown panel. */
function dockPanelMenuEntries(store: DockStore, snapshot: DockSnapshot, panelId: string, labels: DockMenuLabels): DockPanelEntry[] | null {
  const meta = snapshot.panels.get(panelId)
  if (!meta) return null
  return dockPanelEntries({
    zones: DOCK_ZONES,
    zone: findPanel(snapshot.layout, panelId)?.zone ?? null,
    canMoveToOwnLane: store.canMoveToOwnLane(panelId),
    collapsible: !!meta.collapsible,
    closable: !!meta.closable,
    floating: meta.floating ? store.isFloating(panelId) : undefined,
    locked: store.isLocked(),
    openInNewWindow: store.canOpenInNewWindow(panelId) ? labels.openInNewWindow : undefined,
    overlay: store.overlayAvailable(panelId) ? labels.popOut : undefined,
  }, {
    moveToZone: (zone) => store.moveToZone(panelId, zone),
    moveToOwnLane: () => store.moveToOwnLane(panelId),
    collapse: () => store.setCollapsed(panelId, true),
    close: () => store.close(panelId),
    toggleFloating: () => store.setFloating(panelId, !store.isFloating(panelId)),
    openInNewWindow: () => { store.openInNewWindow(panelId) },
    // Straight from the menu's click: the overlay window needs the user's activation.
    popOut: () => { store.popOut(panelId) },
  })
}

function DockPanelMenu({ store, panelId, label }: { store: DockStore; panelId: string; label?: string }) {
  const snapshot = useDockSnapshot(store)
  // With the Leaf context menu on, the grip menu renders the same descriptors
  // as a right-click on the panel's tab or header; off, it is the JSX below.
  const leafMenu = useContextMenuEnabled()
  const { t } = useUiText()
  // The grip is also the drag handle. A menu trigger opens on press and expects the release; a native drag
  // never delivers it (the browser takes the mouse), so a grip that drags natively opens its menu on a click
  // instead, and the menu stays shut while any drag of this dock is under way.
  const [open, setOpen] = useState(false)
  const native = store.dragsNatively(panelId)
  const dragging = useSyncExternalStore(store.subscribeDrag, () => store.getDrag() !== null, () => false)
  useLayoutEffect(() => {
    if (dragging) setOpen(false)
  }, [dragging])
  const meta = snapshot.panels.get(panelId)
  if (!meta) return null
  const labels = menuLabels(t)
  const zone = findPanel(snapshot.layout, panelId)?.zone ?? null
  const ownColumn = store.canMoveToOwnLane(panelId)
  const floating = store.isFloating(panelId)
  return (
    <DropdownMenu open={open && !dragging} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        onMouseDown={native ? (event) => event.preventBaseUIHandler() : undefined}
        onClick={native ? (event) => {
          // A pointer click; a keyboard click (detail 0) stays the trigger's own.
          if (event.detail === 0) return
          event.preventBaseUIHandler()
          setOpen((current) => !current)
        } : undefined}
        render={(
          <Button
            variant="ghost"
            size="icon-xs"
            data-dock-menu={panelId}
            data-dock-grip=""
            aria-label={label ?? `${meta.title} panel options`}
            title={floating ? "Drag to move, click for options. Alt + arrow keys move the panel." : "Drag to move, click for options"}
            aria-keyshortcuts={floating ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined}
            className={GRIP_CLASS}
          />
        )}
      >
        <i className={GRIP_ICON} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {leafMenu || meta.floating || snapshot.layout.locked ? <ActionMenuItems entries={dockPanelMenuEntries(store, snapshot, panelId, labels) ?? []} /> : <>
        {DOCK_ZONES.map((target) => (
          <DropdownMenuItem
            key={target}
            disabled={target === zone}
            onClick={() => store.moveToZone(panelId, target)}
          >
            <i className={cn("ph-bold", ZONE_ICON[target], "size-4 text-center")} aria-hidden="true" />
            Move to {ZONE_LABEL[target]}
          </DropdownMenuItem>
        ))}
        {zone !== "bottom" && (
          <DropdownMenuItem disabled={!ownColumn} onClick={() => store.moveToOwnLane(panelId)}>
            <i className="ph-bold ph-columns size-4 text-center" aria-hidden="true" />
            Move to own column
          </DropdownMenuItem>
        )}
        {store.canOpenInNewWindow(panelId) && (
          <DropdownMenuItem data-dock-action="new-window" onClick={() => store.openInNewWindow(panelId)}>
            <i className="ph-bold ph-arrow-square-out size-4 text-center" aria-hidden="true" />
            {labels.openInNewWindow}
          </DropdownMenuItem>
        )}
        {store.overlayAvailable(panelId) && (
          // The click itself requests the overlay window: nothing may be awaited before it.
          <DropdownMenuItem data-dock-action="overlay" onClick={() => store.popOut(panelId)}>
            <i className="ph-bold ph-picture-in-picture size-4 text-center" aria-hidden="true" />
            {labels.popOut}
          </DropdownMenuItem>
        )}
        {meta.collapsible && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => store.setCollapsed(panelId, true)}>
              <i className="ph-bold ph-arrows-in-line-horizontal size-4 text-center" aria-hidden="true" />
              Collapse
            </DropdownMenuItem>
          </>
        )}
        {meta.closable && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => store.close(panelId)}>
              <i className="ph-bold ph-x size-4 text-center" aria-hidden="true" />
              Close
            </DropdownMenuItem>
          </>
        )}
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const GRIP_CLASS = "h-6 w-4 shrink-0 cursor-grab rounded-sm text-[12px] text-text-muted active:cursor-grabbing"
const GRIP_ICON = "ph-bold ph-dots-six-vertical"

export interface DockTransferGripProps {
  /** The id receivers in other windows match on (`useDockPanelReceiver`). */
  panelId: string
  /** Shown by the receiving window's drop indicator. */
  title: string
  icon?: string
  /** False: the receiving window offers no tab targets for it. */
  tabs?: false
  /** Small JSON the receiver gets (a record id, never content). */
  payload?: unknown
  /**
   * It moved: another window docked it, or ("Pop out as overlay") the panel
   * this window's receiver made of it registered. Remove it here.
   */
  onMoved: () => void
  /**
   * True: the menu also offers "Pop out as overlay". One click, and this
   * window's receiver makes it a dock panel (the panel id its `match` gives,
   * in that panel's default place, as an "Open in new window" claim docks it)
   * and that panel goes straight into the always-on-top overlay window; Dock
   * back leaves it there as a pane. Offered only where the overlay can open
   * and a receiver here would make a new panel of it; disabled while the
   * layout is locked, since it adds a panel to it.
   */
  overlay?: boolean
  /** Accessible name; defaults to "<title> options". */
  label?: string
  className?: string
}

/**
 * The dock panel grip, for something that is not a dock panel here, such as a
 * page's centre content: put it left of its title. One gesture wherever it is
 * dropped: in this window the dock shows its targets for what this window's
 * receiver would make of it, and docks it there through that receiver (nothing
 * is removed: the owner sees its receiver take it); in another window of the
 * app, that window's dock does the same, and `onMoved` runs once it has. A click
 * opens a menu with "Open in new window", which also ends in `onMoved`, and,
 * with `overlay`, "Pop out as overlay". Renders nothing where nothing can move
 * (no dock, docking off, no channel and no overlay).
 */
export function DockTransferGrip({ panelId, title, icon, tabs, payload, onMoved, overlay = false, label, className }: DockTransferGripProps) {
  const store = useContext(DockStoreContext)
  const { t } = useUiText()
  const [open, setOpen] = useState(false)
  // Re-render as docking, the lock or the host's opener change.
  useSyncExternalStore(store?.subscribe ?? noopSubscribe, () => store?.getSnapshot() ?? null, () => null)
  const latest = useRef({ payload, onMoved })
  latest.current = { payload, onMoved }
  const overlayOffered = !!store && overlay && store.sourceOverlayAvailable(panelId)
  if (!store || (!store.canTransfer() && !overlayOffered)) return null
  const locked = store.isLocked()
  const panel = { id: panelId, title, icon, ...(tabs === false ? { tabs: false as const } : {}) }
  // Read when an offer is made (drag start, Open in new window): the item offered then is the one the other
  // window gets and the one `onMoved` removes, whatever this grip shows by the time that window confirms.
  const offered = () => {
    const { payload: snapshot, onMoved: moved } = latest.current
    return { payload: () => snapshot, onMoved: () => moved() }
  }
  const entries: DockPanelEntry[] = store.canOpenWindows()
    ? [openInNewWindowEntry(t("openPanelInNewWindow"), locked, () => { store.openSourceInNewWindow(panel, offered()) })]
    : []
  // Straight from the item's click: the overlay window is requested before the receiver makes the panel.
  if (overlayOffered) entries.push(overlayEntry(t("popOutAsOverlay"), () => { store.popOutSource(panel, offered()) }, locked))
  return (
    <DropdownMenu open={open && entries.length > 0} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        // Opens on a click: a native drag never delivers the release a press-to-open menu waits for.
        onMouseDown={(event) => event.preventBaseUIHandler()}
        onClick={(event) => {
          if (event.detail === 0) return
          event.preventBaseUIHandler()
          setOpen((current) => !current)
        }}
        render={(
          <Button
            variant="ghost"
            size="icon-xs"
            data-dock-grip=""
            data-dock-transfer-grip={panelId}
            draggable={!locked && store.canTransfer()}
            aria-label={label ?? `${title} options`}
            title="Drag to move, click for options"
            className={cn(GRIP_CLASS, className)}
            // The press is the grip's own: a drag that the surrounding header starts must not start too.
            onPointerDown={(event) => event.stopPropagation()}
            onDragStart={(event) => {
              setOpen(false)
              if (!store.startSourceDrag(panel, offered(), event.dataTransfer, event.clientX, event.clientY)) {
                event.preventDefault()
                return
              }
              hideDragImage(event.dataTransfer, event.currentTarget.ownerDocument)
              // The grip can unmount mid-drag (a drop here empties the centre it sits in): dragend then reaches
              // only the detached grip, never the window, so listen on the grip itself.
              event.currentTarget.addEventListener("dragend", () => store.nativeDragEnd(), { once: true })
            }}
          />
        )}
      >
        <i className={GRIP_ICON} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        <ActionMenuItems entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const ZONE_ICON: Record<DockZone, string> = {
  left: "ph-arrow-line-left",
  right: "ph-arrow-line-right",
  bottom: "ph-arrow-line-down",
}

export type { DockZone } from "./layout"
