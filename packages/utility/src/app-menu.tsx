import { useUiText } from "./localization"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  cn,
  DialogSearchField,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useContextTarget,
} from "@redbamboo/ui"
import type { SwitcherApp, SwitcherAppLiveStatus, SwitcherAppSection } from "./app-switcher"
import {
  appGroupId,
  groupApps,
  isGroupOpen,
  reorderWithinGroup,
  resolvePinnedApps,
  searchSwitcher,
  splitAtMatch,
  stepHighlight,
  toggleCollapsedGroup,
  togglePinned,
  APP_GROUPS,
  FALLBACK_APP_GROUP,
  type TextMatch,
  pinTitle,
} from "./app-menu-model"
import { usePinReorder, type PinDragView } from "./use-pin-reorder"
import "./app-menu.css"

export interface AppMenuProps {
  /** Apps listed in the dropdown, in display order (grouped by `group`). */
  apps: SwitcherApp[]
  /** Controlled open state -- lets a shell command open the menu programmatically. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** When provided, rows become drag-reorderable within their group and the callback receives the new id order. */
  onReorder?: (ids: string[]) => void
  /** Pinned app ids, in pin order. Shown as an icon row under the search field. */
  pinnedIds?: string[]
  /** When provided, rows get a pin toggle and the callback receives the new pin list. */
  onPinnedChange?: (ids: string[]) => void
  /**
   * Show the pinned apps as an icon row under the search field. Off when the header bar already
   * shows them (desktop), on where it doesn't (narrow layouts). Defaults to true.
   */
  showPinRow?: boolean
  /** Group ids the user folded. */
  collapsedGroups?: string[]
  /** When provided, group headers fold and unfold and the callback receives the folded ids. */
  onCollapsedGroupsChange?: (ids: string[]) => void
  /** Trigger content -- typically an AppHeaderBrand with a caret. */
  children: React.ReactNode
}

const GROUP_LABELS = new Map([...APP_GROUPS, FALLBACK_APP_GROUP].map((group) => [group.id, group.label]))

/** Fine pointers get the search field focused on open; touch keeps the keyboard down. */
function prefersFieldFocus(openType: string): boolean {
  if (openType === "touch") return false
  return typeof window === "undefined" || typeof window.matchMedia !== "function"
    || window.matchMedia("(pointer: fine)").matches
}

// ── Shared pieces ────────────────────────────────────────────────────────────

/** The app's icon on a 15% tint of its colour, as on today's rows and the header brand. */
function AppTile({ icon, color, size = "sm" }: { icon: string; color?: string; size?: "sm" | "md" }) {
  return (
    <span
      data-slot="app-menu-tile"
      className={cn(
        "relative flex shrink-0 items-center justify-center",
        size === "sm" ? "size-6 rounded" : "size-8 rounded-md",
      )}
      style={{ color: color ?? "var(--color-muted-foreground)" }}
    >
      <span className="app-menu-tile__bg absolute inset-0 rounded-[inherit] bg-current opacity-15 transition-opacity" />
      <i aria-hidden className={cn(icon, "relative", size === "sm" ? "text-xs" : "text-sm")} />
    </span>
  )
}

function BadgePill({ app, floating }: { app: SwitcherApp; floating?: boolean }) {
  if ((app.badge ?? 0) <= 0) return null
  return (
    <span
      data-slot="app-menu-badge"
      className={cn(
        "shrink-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-medium leading-4 text-primary-foreground",
        floating && "absolute -top-1.5 -right-1.5 z-10",
      )}
      title={app.badgeTooltip}
    >
      {app.badge! > 99 ? "99+" : app.badge}
    </span>
  )
}

function Highlighted({ text, match }: { text: string; match: TextMatch | null }) {
  const [before, hit, after] = splitAtMatch(text, match)
  if (!hit) return <>{text}</>
  return (
    <>
      {before}
      <mark data-slot="app-menu-match" className="bg-transparent text-primary">{hit}</mark>
      {after}
    </>
  )
}

/** A pinned app as an icon button: the dropdown's pin row and the header bar share it. */
function PinnedAppButton({
  app,
  size,
  onSelect,
  onUnpin,
  drag,
}: {
  app: SwitcherApp
  size: "sm" | "md"
  onSelect: () => void
  onUnpin?: () => void
  drag?: PinDragView
}) {
  const { t: uiText } = useUiText()
  const ref = useRef<HTMLButtonElement>(null)
  useContextTarget(ref, () => {
    const open = !app.disabled ? app.onOpenWindow : undefined
    return [
      ...(open ? [{
        id: "app-menu-open-window",
        label: uiText("openAppInNewWindow", { v0: app.name }),
        icon: "ph-bold ph-arrow-square-out",
        run: open,
      }] : []),
      ...(onUnpin ? [{ id: "app-menu-unpin", label: uiText("unpinFromHeader"), icon: "ph-bold ph-push-pin-slash", run: onUnpin }] : []),
    ]
  })
  const lifted = drag?.phase === "dragging" || drag?.phase === "settling"
  const onStep = drag?.onStep
  return (
    <button
      ref={ref}
      type="button"
      data-slot="app-pin"
      data-app-id={app.id}
      data-active={app.active || undefined}
      data-drag={drag?.phase}
      aria-label={app.active ? uiText("open", { v0: app.name }) : uiText("open2", { v0: app.name })}
      aria-current={app.active ? "page" : undefined}
      title={pinTitle(app)}
      disabled={app.disabled}
      onClick={onSelect}
      onPointerDown={drag?.onPointerDown}
      draggable={false}
      aria-keyshortcuts={onStep ? "Control+Shift+ArrowLeft Control+Shift+ArrowRight" : undefined}
      onKeyDown={onStep
        ? (event) => {
            if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
            event.preventDefault()
            onStep(event.key === "ArrowLeft" ? -1 : 1)
          }
        : undefined}
      style={lifted && drag.offset
        ? { transform: `translate(${drag.offset.x}px, ${drag.offset.y}px)${drag.phase === "dragging" ? " scale(1.12)" : ""}` }
        : drag?.shift ? { transform: `translateX(${drag.shift}px)` } : undefined}
      className="app-pin relative shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
    >
      {drag?.indicator && (
        <span
          aria-hidden
          data-slot="app-pin-drop-indicator"
          className={cn(
            "absolute inset-y-0.5 z-10 w-0.5 rounded-full bg-primary",
            drag.indicator === "before" ? "-left-1" : "-right-1",
          )}
        />
      )}
      <AppTile icon={app.icon} color={app.color} size={size} />
      <BadgePill app={app} floating />
    </button>
  )
}

/** The dropdown's pin row. Drag a pin with a mouse or pen, or hold and move it by touch, to reorder. */
function PinTray({
  pinnedApps,
  pinnedIds,
  onPinnedChange,
  onOpen,
}: {
  pinnedApps: SwitcherApp[]
  pinnedIds: string[]
  onPinnedChange?: (ids: string[]) => void
  onOpen: (app: SwitcherApp) => void
}) {
  const { t: uiText } = useUiText()
  const reorder = usePinReorder({ shown: pinnedApps, pinnedIds, onPinnedChange, layout: "flow" })
  return (
    <div
      ref={reorder.containerRef}
      role="group"
      aria-label={uiText("pinnedApps")}
      data-slot="app-menu-pins"
      {...reorder.containerProps}
      className="app-menu-pins flex flex-wrap gap-1.5 px-1 pt-1 pb-0.5"
    >
      {pinnedApps.map((app) => (
        <PinnedAppButton
          key={app.id}
          app={app}
          size="md"
          onSelect={() => {
            if (reorder.clickSuppressed()) return
            onOpen(app)
          }}
          onUnpin={onPinnedChange ? () => onPinnedChange(togglePinned(pinnedIds, app.id)) : undefined}
          drag={reorder.pinView(app)}
        />
      ))}
      <span role="status" aria-live="polite" className="sr-only">{reorder.announcement}</span>
    </div>
  )
}

/**
 * An app's live status at the right edge of its row: muted text, a live dot before it when work is
 * in progress, the warning colour when it needs the person.
 */
function LiveStatus({ status }: { status: SwitcherAppLiveStatus }) {
  const tone = status.tone ?? "neutral"
  return (
    <span
      data-slot="app-menu-live-status"
      data-tone={tone}
      className={cn(
        "inline-flex max-w-full items-center justify-end gap-1.5",
        tone === "attention" ? "text-accent-gold" : "text-muted-foreground",
      )}
    >
      {tone === "active" && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-status-live" />}
      <span className="min-w-0 truncate">{status.text}</span>
    </span>
  )
}

function selectApp(app: SwitcherApp) {
  if (app.disabled) return
  if (!app.active) app.onSelect?.()
}

// ── Rows ─────────────────────────────────────────────────────────────────────

interface RowHandlers {
  highlighted: boolean
  optionId: string
  onHighlight: () => void
  onActivate: () => void
}

function PinToggle({ app, pinned, onToggle }: { app: SwitcherApp; pinned: boolean; onToggle: () => void }) {
  const { t: uiText } = useUiText()
  return (
    <button
      type="button"
      data-slot="app-menu-pin-toggle"
      data-pinned={pinned || undefined}
      aria-pressed={pinned}
      aria-label={pinned ? uiText("unpinFromTheHeader", { v0: app.name }) : uiText("pinToTheHeader", { v0: app.name })}
      title={pinned ? uiText("unpinFromHeader") : uiText("pinToHeader")}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className="app-menu-pin-toggle relative z-10 flex size-6 shrink-0 items-center justify-center rounded text-xs text-muted-foreground outline-none transition-opacity hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <i aria-hidden className={pinned ? "ph-fill ph-push-pin" : "ph-bold ph-push-pin"} />
    </button>
  )
}

function AppRow({
  app,
  nameMatch,
  trailing,
  pinned,
  onTogglePin,
  drag,
  handlers,
  closeMenu,
}: {
  app: SwitcherApp
  nameMatch?: TextMatch | null
  /** At the right edge: the app's live status in the list, its group in search results. */
  trailing?: React.ReactNode
  pinned: boolean
  onTogglePin?: () => void
  drag?: {
    isSource: boolean
    indicator: "before" | "after" | null
    onDragStart: (event: React.DragEvent) => void
    onDragOver: (event: React.DragEvent) => void
    onDrop: (event: React.DragEvent) => void
    onDragEnd: () => void
  }
  handlers: RowHandlers
  closeMenu: () => void
}) {
  const { t: uiText } = useUiText()
  const rowRef = useRef<HTMLDivElement>(null)
  useContextTarget(rowRef, () => onTogglePin
    ? [{
        id: "app-menu-pin",
        label: pinned ? uiText("unpinFromHeader") : uiText("pinToHeader"),
        icon: pinned ? "ph-bold ph-push-pin-slash" : "ph-bold ph-push-pin",
        run: onTogglePin,
      }]
    : null)

  return (
    <div
      ref={rowRef}
      id={handlers.optionId}
      data-slot="app-menu-row"
      data-app-id={app.id}
      data-active={app.active || undefined}
      data-highlighted={handlers.highlighted || undefined}
      data-disabled={app.disabled || undefined}
      draggable={!!drag && !app.disabled}
      onDragStart={drag?.onDragStart}
      onDragOver={drag?.onDragOver}
      onDrop={drag?.onDrop}
      onDragEnd={drag?.onDragEnd}
      onMouseMove={handlers.onHighlight}
      className={cn(
        "group/row app-menu-row relative flex select-none items-center gap-2 rounded-md py-1.5 pr-2 text-sm transition-colors",
        // A draggable row leaves room for its grip, so the grip never touches the icon.
        drag ? "pl-4" : "pl-2",
        app.active
          ? "bg-primary-a15"
          : handlers.highlighted && "bg-accent text-accent-foreground",
        app.disabled && "opacity-50",
        drag?.isSource && "opacity-40",
      )}
    >
      {drag?.indicator === "before" && (
        <span aria-hidden className="absolute top-0 left-2 right-2 z-10 h-0.5 -translate-y-px rounded-full bg-primary" />
      )}
      {drag && (
        <i
          aria-hidden
          className="ph-bold ph-dots-six-vertical absolute left-1 top-1/2 -translate-y-1/2 cursor-grab text-[10px] text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100"
        />
      )}
      <button
        type="button"
        tabIndex={-1}
        disabled={app.disabled}
        aria-current={app.active ? "page" : undefined}
        title={app.description}
        onClick={handlers.onActivate}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-md disabled:cursor-default"
      >
        <AppTile icon={app.icon} color={app.color} />
        <span
          data-slot="app-menu-row-name"
          className={cn("min-w-0 max-w-[65%] shrink-0 truncate font-medium", app.active && "text-primary")}
        >
          <Highlighted text={app.name} match={nameMatch ?? null} />
        </span>
        <BadgePill app={app} />
        {app.status && (
          <span
            className="shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
            style={{
              color: app.status.color ?? "var(--color-muted-foreground)",
              background: "color-mix(in srgb, currentColor 15%, transparent)",
            }}
          >
            {app.status.label}
          </span>
        )}
        <span data-slot="app-menu-row-trailing" className="ml-auto min-w-0 truncate pl-3 text-right text-xs text-muted-foreground">
          {trailing}
        </span>
      </button>
      {app.onOpenWindow && !app.disabled && (
        <button
          type="button"
          data-slot="app-menu-open-window"
          aria-label={uiText("openAppInNewWindow", { v0: app.name })}
          title={uiText("openAppInNewWindow", { v0: app.name })}
          onClick={() => {
            app.onOpenWindow?.()
            closeMenu()
          }}
          className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded text-xs text-muted-foreground opacity-0 transition-opacity outline-none group-hover/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <i aria-hidden className="ph-bold ph-arrow-square-out" />
        </button>
      )}
      {onTogglePin && !app.disabled && <PinToggle app={app} pinned={pinned} onToggle={onTogglePin} />}
      {drag?.indicator === "after" && (
        <span aria-hidden className="absolute bottom-0 left-2 right-2 z-10 h-0.5 translate-y-px rounded-full bg-primary" />
      )}
    </div>
  )
}

function SectionRow({
  app,
  section,
  appMatch,
  sectionMatch,
  handlers,
}: {
  app: SwitcherApp
  section: SwitcherAppSection
  appMatch: TextMatch | null
  sectionMatch: TextMatch | null
  handlers: RowHandlers
}) {
  return (
    <div
      id={handlers.optionId}
      data-slot="app-menu-section-row"
      data-app-id={app.id}
      data-section-id={section.id}
      data-highlighted={handlers.highlighted || undefined}
      onMouseMove={handlers.onHighlight}
      className={cn(
        "relative flex select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
        handlers.highlighted && "bg-accent text-accent-foreground",
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        onClick={handlers.onActivate}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none after:absolute after:inset-0 after:rounded-md"
      >
        <AppTile icon={section.icon ?? app.icon} color={app.color} />
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 shrink truncate text-muted-foreground">
            <Highlighted text={app.name} match={appMatch} />
          </span>
          <i aria-hidden className="ph-bold ph-caret-right shrink-0 text-[10px] text-muted-foreground" />
          <span className="min-w-0 shrink-0 truncate font-medium">
            <Highlighted text={section.name} match={sectionMatch} />
          </span>
        </span>
      </button>
    </div>
  )
}

function GroupHeading({
  label,
  count,
  open,
  locked,
  onToggle,
}: {
  label: string
  count?: number
  open?: boolean
  /** The group holds the open app, so it can't fold. */
  locked?: boolean
  onToggle?: () => void
}) {
  const { t: uiText } = useUiText()
  const text = (
    <>
      <span>{label}</span>
      {count !== undefined && <span className="font-normal opacity-70">· {count}</span>}
    </>
  )
  if (!onToggle) {
    return (
      <div data-slot="app-menu-group-label" className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {text}
      </div>
    )
  }
  return (
    <button
      type="button"
      data-slot="app-menu-group-toggle"
      aria-expanded={open}
      disabled={locked}
      title={locked ? uiText("holdsTheOpenApp") : undefined}
      onClick={onToggle}
      className="flex w-full items-center gap-1.5 rounded-md px-2 pt-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:text-muted-foreground"
    >
      {text}
      <i aria-hidden className={cn("ph-bold ml-auto text-[10px]", open ? "ph-caret-down" : "ph-caret-right")} />
    </button>
  )
}

// ── The menu ─────────────────────────────────────────────────────────────────

interface NavEntry {
  key: string
  disabled: boolean
  activate: () => void
}

function AppMenu({
  apps,
  open,
  onOpenChange,
  onReorder,
  pinnedIds = [],
  showPinRow = true,
  onPinnedChange,
  collapsedGroups = [],
  onCollapsedGroupsChange,
  children: triggerChildren,
}: AppMenuProps) {
  const { t: uiText } = useUiText()
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const isOpen = open ?? uncontrolledOpen
  const [query, setQuery] = useState("")
  const [highlight, setHighlight] = useState(-1)
  const [dragSourceId, setDragSourceId] = useState<string | null>(null)
  const [dropIndicator, setDropIndicator] = useState<{ id: string; position: "before" | "after" } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const keyboardHighlight = useRef(false)
  const listId = useId()

  const hasUnread = apps.some((a) => (a.badge ?? 0) > 0)
  const searching = query.trim().length > 0
  const groups = useMemo(() => groupApps(apps), [apps])
  const activeGroupId = useMemo(() => {
    const active = apps.find((app) => app.active)
    return active ? appGroupId(active.group) : null
  }, [apps])
  const pinnedApps = useMemo(() => resolvePinnedApps(apps, pinnedIds), [apps, pinnedIds])
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds])
  const results = useMemo(() => searchSwitcher<SwitcherAppSection, SwitcherApp>(apps, query), [apps, query])

  const setOpen = useCallback((next: boolean) => {
    if (open === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [open, onOpenChange])

  // A fresh open starts from the full list.
  useEffect(() => {
    if (!isOpen) {
      setQuery("")
      setHighlight(-1)
    }
  }, [isOpen])

  const close = useCallback(() => setOpen(false), [setOpen])

  const openApp = useCallback((app: SwitcherApp) => {
    if (app.disabled) return
    selectApp(app)
    close()
  }, [close])

  const openSection = useCallback((section: SwitcherAppSection) => {
    section.onSelect()
    close()
  }, [close])

  const togglePin = useCallback((id: string) => {
    onPinnedChange?.(togglePinned(pinnedIds, id))
  }, [onPinnedChange, pinnedIds])

  // Rows that ↑/↓ walk, in on-screen order.
  const navEntries = useMemo<NavEntry[]>(() => {
    if (searching) {
      return [
        ...results.apps.map(({ app }) => ({ key: `app:${app.id}`, disabled: !!app.disabled, activate: () => openApp(app) })),
        ...results.sections.map(({ app, section }) => ({
          key: `section:${app.id}:${section.id}`,
          disabled: false,
          activate: () => openSection(section),
        })),
      ]
    }
    return groups
      .filter((group) => isGroupOpen(group.id, collapsedGroups, activeGroupId))
      .flatMap((group) => group.apps.map((app) => ({
        key: `app:${app.id}`,
        disabled: !!app.disabled,
        activate: () => openApp(app),
      })))
  }, [searching, results, groups, collapsedGroups, activeGroupId, openApp, openSection])

  const indexByKey = useMemo(() => new Map(navEntries.map((entry, index) => [entry.key, index])), [navEntries])
  const optionId = (key: string) => `${listId}-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`
  const highlightedKey = navEntries[highlight]?.key

  // Typing highlights the best result, so Enter opens it.
  useEffect(() => {
    keyboardHighlight.current = true
    setHighlight(searching ? stepHighlight(-1, 1, navEntries.length, (i) => navEntries[i].disabled) : -1)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the query changes
  }, [query])

  // A row under the pointer is already in view, and scrolling measures the whole page:
  // that would stall the very click that opens an app.
  useEffect(() => {
    if (!highlightedKey || !keyboardHighlight.current) return
    document.getElementById(optionId(highlightedKey))?.scrollIntoView({ block: "nearest" })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId is derived from listId
  }, [highlightedKey])

  const rowHandlers = (key: string, activate: () => void): RowHandlers => {
    const index = indexByKey.get(key) ?? -1
    return {
      highlighted: index !== -1 && index === highlight,
      optionId: optionId(key),
      onHighlight: () => {
        if (index === highlight) return
        keyboardHighlight.current = false
        setHighlight(index)
      },
      onActivate: activate,
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      keyboardHighlight.current = true
      setHighlight((current) =>
        stepHighlight(current, event.key === "ArrowDown" ? 1 : -1, navEntries.length, (i) => navEntries[i].disabled))
    } else if (event.key === "Enter") {
      const entry = navEntries[highlight]
      if (entry && !entry.disabled) {
        event.preventDefault()
        entry.activate()
      }
    }
  }

  const handleOpenChange = (next: boolean, details: { reason: string; cancel: () => void }) => {
    // Esc clears a search first, and closes on the next press.
    if (!next && details.reason === "escape-key" && query) {
      details.cancel()
      setQuery("")
      return
    }
    // Dropping a dragged row must not count as a press outside.
    if (!next && dragSourceId) {
      details.cancel()
      return
    }
    setOpen(next)
  }

  // ── Drag reorder, within a group ──
  const endDrag = useCallback(() => {
    setDragSourceId(null)
    setDropIndicator(null)
  }, [])

  const dragFor = (app: SwitcherApp, groupId: string) => {
    if (!onReorder || searching) return undefined
    const sourceGroup = dragSourceId ? appGroupId(apps.find((a) => a.id === dragSourceId)?.group) : null
    const sameGroup = sourceGroup === groupId
    return {
      isSource: dragSourceId === app.id,
      indicator: dropIndicator?.id === app.id && dragSourceId !== app.id ? dropIndicator.position : null,
      onDragStart: (event: React.DragEvent) => {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", app.id)
        setDragSourceId(app.id)
      },
      onDragOver: (event: React.DragEvent) => {
        if (!dragSourceId || !sameGroup) {
          if (dropIndicator) setDropIndicator(null)
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        const rect = event.currentTarget.getBoundingClientRect()
        const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after"
        if (dropIndicator?.id !== app.id || dropIndicator.position !== position) setDropIndicator({ id: app.id, position })
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault()
        if (dragSourceId && dropIndicator) {
          const ids = reorderWithinGroup(groups, dragSourceId, dropIndicator.id, dropIndicator.position)
          if (ids) onReorder(ids)
        }
        endDrag()
      },
      onDragEnd: endDrag,
    }
  }

  const renderAppRow = (app: SwitcherApp, groupId: string) => (
    <AppRow
      key={app.id}
      app={app}
      trailing={app.liveStatus?.text.trim() ? <LiveStatus status={app.liveStatus} /> : undefined}
      pinned={pinnedSet.has(app.id)}
      onTogglePin={onPinnedChange ? () => togglePin(app.id) : undefined}
      drag={dragFor(app, groupId)}
      handlers={rowHandlers(`app:${app.id}`, () => openApp(app))}
      closeMenu={() => setOpen(false)}
    />
  )

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-slot="app-menu-trigger"
            className="shrink-0 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        <div className="relative">
          {triggerChildren}
          {hasUnread && (
            <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary" />
          )}
        </div>
      </PopoverTrigger>
      <PopoverContent
        ref={popupRef}
        align="start"
        data-slot="app-menu-content"
        aria-label={uiText("switchApp")}
        initialFocus={(openType) => (prefersFieldFocus(openType) ? inputRef.current : popupRef.current)}
        className="app-menu w-[21rem] max-w-[calc(100vw-1rem)] max-h-[min(36rem,var(--available-height))] gap-1.5 overflow-hidden p-1.5"
      >
        <DialogSearchField className="shrink-0">
          <input
            ref={inputRef}
            type="text"
            data-slot="app-menu-search"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={highlightedKey ? optionId(highlightedKey) : undefined}
            aria-label={uiText("jumpToAnAppOrASection")}
            placeholder={uiText("jumpTo")}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <kbd className="shrink-0 text-xs tracking-widest text-muted-a60 [@media(hover:none)_and_(pointer:coarse)]:hidden">
              {uiText("esc")}
            </kbd>
          )}
        </DialogSearchField>

        <div
          ref={listRef}
          id={listId}
          data-slot="app-menu-list"
          className="-mx-1.5 min-h-0 flex-1 overflow-y-auto px-1.5"
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropIndicator(null)
          }}
        >
          {searching ? (
            <>
              {results.apps.length > 0 && (
                <div role="group" aria-label={uiText("apps")} data-slot="app-menu-results-apps">
                  <GroupHeading label={uiText("apps")} />
                  <div className="flex flex-col gap-0.5">
                  {results.apps.map(({ app, match }) => (
                    <AppRow
                      key={app.id}
                      app={app}
                      nameMatch={match}
                      trailing={GROUP_LABELS.get(appGroupId(app.group))}
                      pinned={pinnedSet.has(app.id)}
                      onTogglePin={onPinnedChange ? () => togglePin(app.id) : undefined}
                      handlers={rowHandlers(`app:${app.id}`, () => openApp(app))}
                      closeMenu={() => setOpen(false)}
                    />
                  ))}
                  </div>
                </div>
              )}
              {results.sections.length > 0 && (
                <div role="group" aria-label={uiText("sections")} data-slot="app-menu-results-sections">
                  <GroupHeading label={uiText("sections")} />
                  <div className="flex flex-col gap-0.5">
                  {results.sections.map(({ app, section, appMatch, sectionMatch }) => {
                    const key = `section:${app.id}:${section.id}`
                    return (
                      <SectionRow
                        key={key}
                        app={app}
                        section={section}
                        appMatch={appMatch}
                        sectionMatch={sectionMatch}
                        handlers={rowHandlers(key, () => openSection(section))}
                      />
                    )
                  })}
                  </div>
                </div>
              )}
              {navEntries.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">{uiText("noAppsOrSectionsMatch")}</p>
              )}
            </>
          ) : (
            <>
              {showPinRow && pinnedApps.length > 0 && (
                <PinTray pinnedApps={pinnedApps} pinnedIds={pinnedIds} onPinnedChange={onPinnedChange} onOpen={openApp} />
              )}
              {groups.map((group) => {
                const groupOpen = isGroupOpen(group.id, collapsedGroups, activeGroupId)
                return (
                  <div key={group.id} role="group" aria-label={group.label} data-slot="app-menu-group" data-group-id={group.id}>
                    <GroupHeading
                      label={group.label}
                      count={group.apps.length}
                      open={groupOpen}
                      locked={group.id === activeGroupId}
                      onToggle={onCollapsedGroupsChange
                        ? () => onCollapsedGroupsChange(toggleCollapsedGroup(collapsedGroups, group.id))
                        : undefined}
                    />
                    {groupOpen && (
                      <div className="flex flex-col gap-0.5">{group.apps.map((app) => renderAppRow(app, group.id))}</div>
                    )}
                  </div>
                )
              })}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export interface AppHeaderPinsProps {
  /** All switcher apps; the pinned ones are picked out in pin order. */
  apps: SwitcherApp[]
  pinnedIds: string[]
  /** When provided, pins can be dragged to reorder, and its context menu offers "Unpin from header". */
  onPinnedChange?: (ids: string[]) => void
}

/** Pinned apps as icon buttons on the header bar, after the app chip. Renders nothing without pins. */
function AppHeaderPins({ apps, pinnedIds, onPinnedChange }: AppHeaderPinsProps) {
  const { t: uiText } = useUiText()
  const pinned = useMemo(() => resolvePinnedApps(apps, pinnedIds), [apps, pinnedIds])
  const reorder = usePinReorder({ shown: pinned, pinnedIds, onPinnedChange, layout: "row" })
  if (pinned.length === 0) return null
  return (
    <div
      ref={reorder.containerRef}
      data-slot="app-header-pins"
      role="group"
      aria-label={uiText("pinnedApps")}
      {...reorder.containerProps}
      className="app-header-pins flex shrink-0 items-center gap-1.5"
    >
      <span aria-hidden className="mr-1.5 h-4 w-px shrink-0 bg-border/60" />
      {pinned.map((app) => (
        <PinnedAppButton
          key={app.id}
          app={app}
          size="sm"
          onSelect={() => {
            if (reorder.clickSuppressed()) return
            selectApp(app)
          }}
          onUnpin={onPinnedChange ? () => onPinnedChange(togglePinned(pinnedIds, app.id)) : undefined}
          drag={reorder.pinView(app)}
        />
      ))}
      <span aria-hidden className="ml-1.5 h-4 w-px shrink-0 bg-border/60" />
      <span role="status" aria-live="polite" className="sr-only">{reorder.announcement}</span>
    </div>
  )
}

export { AppMenu, AppHeaderPins }
