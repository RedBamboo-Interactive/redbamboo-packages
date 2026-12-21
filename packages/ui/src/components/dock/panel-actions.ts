// The dock panel menu as item descriptors: the grip's menu and a right-click
// on a panel's tab or header show the same array. Import-free for node tests;
// the shape matches `ContextMenuEntry`.

export type DockMenuZone = "left" | "right" | "bottom"

export interface DockPanelActionState {
  /** Zones in menu order. */
  zones: readonly DockMenuZone[]
  /** The panel's current zone, or null when it is not placed. */
  zone: DockMenuZone | null
  canMoveToOwnLane: boolean
  collapsible: boolean
  closable: boolean
  floating?: boolean
  locked?: boolean
  /** "Open in new window", localized; present only while the panel can move to a new window of its app. */
  openInNewWindow?: string
  /** "Pop out as overlay", localized; present only where the browser can open the overlay and the panel allows it. Never disabled by the lock. */
  overlay?: string
}

export interface DockPanelActionHandlers {
  moveToZone: (zone: DockMenuZone) => void
  moveToOwnLane: () => void
  collapse: () => void
  close: () => void
  toggleFloating?: () => void
  openInNewWindow?: () => void
  /** Must reach the dock in the same click or key press: the overlay window needs the user's activation. */
  popOut?: () => void
}

export type DockPanelEntry =
  | { id: string; label: string; icon: string; disabled?: boolean; run: () => void }
  | { id: string; separator: true }

const ZONE_ICON: Record<DockMenuZone, string> = {
  left: "ph-arrow-line-left",
  right: "ph-arrow-line-right",
  bottom: "ph-arrow-line-down",
}

/**
 * "Open in new window": one entry for a dock panel's menu and for a grip that
 * moves something that is not a dock panel yet (`DockTransferGrip`).
 */
export function openInNewWindowEntry(label: string, locked: boolean, run: () => void): DockPanelEntry {
  return { id: "dock-new-window", label, icon: "ph-bold ph-arrow-square-out", disabled: locked, run }
}

/**
 * "Pop out as overlay": the panel moves into the always-on-top overlay window,
 * live. A locked layout still offers it: the overlay never changes the layout.
 */
export function overlayEntry(label: string, run: () => void, disabled = false): DockPanelEntry {
  return { id: "dock-overlay", label, icon: "ph-bold ph-picture-in-picture", disabled, run }
}

/** Move to each zone (the current one disabled), own column, Open in new window, Pop out as overlay, Collapse, Close. */
export function dockPanelEntries(state: DockPanelActionState, handlers: DockPanelActionHandlers): DockPanelEntry[] {
  const entries: DockPanelEntry[] = state.zones.map((target) => ({
    id: `dock-move-${target}`,
    label: `Move to ${target}`,
    icon: `ph-bold ${ZONE_ICON[target]}`,
    disabled: !!state.locked || (!state.floating && target === state.zone),
    run: () => handlers.moveToZone(target),
  }))
  if (state.floating !== undefined && handlers.toggleFloating) {
    entries.unshift({
      id: "dock-toggle-floating",
      label: state.floating ? "Return to dock" : "Float panel",
      icon: state.floating ? "ph-bold ph-sidebar-simple" : "ph-bold ph-browsers",
      disabled: state.locked || undefined,
      run: handlers.toggleFloating,
    })
  }
  if (!state.floating && state.zone !== "bottom") {
    entries.push({ id: "dock-own-column", label: "Move to own column", icon: "ph-bold ph-columns", disabled: !!state.locked || !state.canMoveToOwnLane, run: () => handlers.moveToOwnLane() })
  }
  if (state.openInNewWindow && handlers.openInNewWindow) {
    entries.push(openInNewWindowEntry(state.openInNewWindow, !!state.locked, handlers.openInNewWindow))
  }
  if (state.overlay && handlers.popOut) {
    entries.push(overlayEntry(state.overlay, handlers.popOut))
  }
  if (state.collapsible && !state.floating) {
    entries.push(
      { id: "dock-collapse-separator", separator: true },
      { id: "dock-collapse", label: "Collapse", icon: "ph-bold ph-arrows-in-line-horizontal", disabled: state.locked || undefined, run: () => handlers.collapse() },
    )
  }
  if (state.closable) {
    entries.push(
      { id: "dock-close-separator", separator: true },
      { id: "dock-close", label: "Close", icon: "ph-bold ph-x", run: () => handlers.close() },
    )
  }
  return entries
}
