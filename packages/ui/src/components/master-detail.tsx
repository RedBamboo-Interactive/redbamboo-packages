import { type ReactNode, createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from "react"
import { createPortal } from "react-dom"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./tabs"
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "./resizable"
import { useDockPanel } from "./dock/dock"
import { HostSlot, useStableHost } from "./dock/host-slot"
import { MobileBack, MobileBackContext, MobileBackProvider } from "../mobile-back"
import { cn } from "../utils"

interface MasterDetailLayoutProps {
  sidebar: ReactNode
  detail: ReactNode
  /** Render only the detail surface, without mounting the sidebar or mobile tabs. */
  detailOnly?: boolean
  sidebarWidth?: string
  layoutKey?: string
  sidebarDefault?: number
  sidebarMin?: number
  sidebarMax?: number
  mobileLabels?: [string, string]
  mobileTab?: number
  /** Use false when browser history already leads to the list. */
  mobileBack?: false | (() => void)
  onMobileTabChange?: (tab: number) => void
  header?: ReactNode
  className?: string
  /** Force compact tabbed presentation for constrained secondary windows. */
  presentation?: "responsive" | "compact"
  /**
   * Inside a `DockHost` on desktop, the sidebar becomes the app's dockable
   * `list` panel and only the detail renders here. Pass false to keep the
   * sidebar inline (setup flows, bespoke studio shells).
   */
  dock?: boolean
}

/** Set inside a layout's sidebar and detail, so nested layouts never claim the dock slot. */
const MasterDetailNesting = createContext(false)

/** Shared dock id: every section of an app places its list in the same spot. */
export const MASTER_DETAIL_DOCK_PANEL_ID = "list"

function MasterDetailLayout({
  sidebar,
  detail,
  detailOnly = false,
  sidebarWidth = "w-80",
  layoutKey,
  sidebarDefault = 320,
  sidebarMin = 240,
  sidebarMax = 560,
  mobileLabels = ["List", "Detail"],
  mobileTab: controlledTab,
  mobileBack,
  onMobileTabChange,
  header,
  className,
  presentation = "responsive",
  dock = true,
}: MasterDetailLayoutProps) {
  const [internalTab, setInternalTab] = useState(0)
  const tab = controlledTab ?? internalTab
  const setTab = onMobileTabChange ?? setInternalTab
  const nested = useContext(MasterDetailNesting)
  const registerBack = useContext(MobileBackContext)
  // Responsive layouts switch between desktop and tabs at 768px and between
  // docked and inline at the shell breakpoint. The detail renders into a stable
  // host that moves between those slots (and is detached while the mobile list
  // tab shows), so it is never remounted and a chat keeps its draft and scroll.
  // Compact (Float) keeps its original tabs exactly.
  const stableDetail = presentation === "responsive"
  const detailHost = useStableHost("master-detail-detail", "display:contents")
  const detailNode = stableDetail ? <HostSlot host={detailHost} slot="master-detail-detail-slot" /> : detail

  const [isDesktop, setIsDesktop] = useState(() =>
    presentation === "compact" ? false : typeof window !== "undefined"
      ? window.matchMedia("(min-width: 768px)").matches
      : true,
  )

  useEffect(() => {
    if (presentation === "compact") {
      setIsDesktop(false)
      return
    }
    const mql = window.matchMedia("(min-width: 768px)")
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    mql.addEventListener("change", handler)
    return () => mql.removeEventListener("change", handler)
  }, [presentation])

  const savedSidebarSize = useMemo(() => {
    if (!layoutKey) return undefined
    try {
      const raw = localStorage.getItem(layoutKey)
      if (!raw) return undefined
      const saved = JSON.parse(raw) as { version?: number; sidebarPixels?: number }
      return saved.version === 2 && Number.isFinite(saved.sidebarPixels)
        ? saved.sidebarPixels
        : undefined
    } catch {
      return undefined
    }
  }, [layoutKey])

  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingSidebarSize = useRef<number | null>(null)

  const persistSidebarSize = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (!layoutKey || pendingSidebarSize.current === null) return
    try {
      localStorage.setItem(
        layoutKey,
        JSON.stringify({ version: 2, sidebarPixels: Math.round(pendingSidebarSize.current) }),
      )
    } catch { /* ignore */ }
    pendingSidebarSize.current = null
  }, [layoutKey])

  const handleSidebarResize = useCallback(
    (size: { inPixels: number }) => {
      if (!layoutKey) return
      pendingSidebarSize.current = size.inPixels
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(persistSidebarSize, 300)
    },
    [layoutKey, persistSidebarSize],
  )

  useEffect(() => () => persistSidebarSize(), [persistSidebarSize])

  const resizable = !!layoutKey

  const list = useDockPanel(MASTER_DETAIL_DOCK_PANEL_ID, {
    title: mobileLabels[0],
    icon: "ph-bold ph-list",
    defaultZone: "left",
    // The list stays pinned to the screen edge; tool panels open beside the centre.
    affinity: "list",
    order: 0,
    minSize: sidebarMin,
    maxSize: sidebarMax,
    // The pre-dock sidebar width seeds the app's first list placement.
    defaultSize: savedSidebarSize ?? sidebarDefault,
    // The dock paints the elevated surface (the default) over the list's header row
    // and body together; the sidebar element inside paints nothing.
    collapsible: true,
    disabled: detailOnly || !dock || nested || presentation !== "responsive" || !isDesktop,
    content: (
      <MasterDetailNesting.Provider value>
        <div
          data-slot="master-detail-sidebar"
          data-docked=""
          className="h-full flex flex-col overflow-hidden"
        >
          {sidebar}
        </div>
      </MasterDetailNesting.Provider>
    ),
  })
  const docked = list.docked

  // The detail first mounts in the same commit as its first slot, exactly as
  // before (a phone opening on the list tab does not mount it yet), and then
  // stays mounted across tab switches and breakpoints.
  const slotVisible = detailOnly || isDesktop || tab === 1
  const [detailMounted, setDetailMounted] = useState(slotVisible)
  if (stableDetail && slotVisible && !detailMounted) setDetailMounted(true)

  // Docked and inline desktop share one tree; only the sidebar slots come and
  // go, so the detail keeps its position (and its state) across the switch.
  return (
    <div
      data-slot="master-detail"
      data-docked={docked ? "" : undefined}
      className={cn("flex flex-col h-full w-full overflow-hidden", className)}
    >
      {!detailOnly && stableDetail && !isDesktop && tab === 1 && mobileBack !== false && (
        <MobileBack kind="detail" close={mobileBack ?? (() => setTab(0))} />
      )}
      {header}

      <MasterDetailNesting.Provider value>
        {detailOnly ? (
          <div data-slot="master-detail-content" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {detailNode}
          </div>
        ) : isDesktop ? (
          resizable ? (
            <ResizablePanelGroup
              orientation="horizontal"
              className="flex-1 min-h-0"
            >
              {!docked && (
                <ResizablePanel
                  id="sidebar"
                  defaultSize={savedSidebarSize ?? sidebarDefault}
                  minSize={sidebarMin}
                  maxSize={sidebarMax}
                  groupResizeBehavior="preserve-pixel-size"
                  onResize={handleSidebarResize}
                >
                  <div
                    data-slot="master-detail-sidebar"
                    className="h-full bg-surface-elevated flex flex-col overflow-hidden"
                  >
                    {sidebar}
                  </div>
                </ResizablePanel>
              )}
              {!docked && <ResizableHandle withHandle aria-label="Resize sidebar" />}
              <ResizablePanel id="content" groupResizeBehavior="preserve-relative-size">
                <div
                  data-slot="master-detail-content"
                  className="h-full overflow-hidden flex flex-col min-h-0"
                >
                  {detailNode}
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            <div className="flex flex-1 min-h-0">
              {!docked && (
                <div
                  data-slot="master-detail-sidebar"
                  className={cn(
                    sidebarWidth,
                    "shrink-0 bg-surface-elevated border-r border-overlay-6 flex flex-col overflow-hidden",
                  )}
                >
                  {sidebar}
                </div>
              )}
              <div
                data-slot="master-detail-content"
                className="flex-1 overflow-hidden flex flex-col min-h-0"
              >
                {detailNode}
              </div>
            </div>
          )
        ) : (
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as number)}
            className="flex-1 min-w-0 min-h-0 p-3 overflow-hidden"
          >
            <TabsList className="w-full">
              <TabsTrigger value={0}>{mobileLabels[0]}</TabsTrigger>
              <TabsTrigger value={1}>{mobileLabels[1]}</TabsTrigger>
            </TabsList>
            <TabsContent
              value={0}
              className="min-w-0 min-h-0 overflow-hidden flex flex-col"
            >
              <div
                data-slot="master-detail-mobile-list"
                className="bg-surface-elevated rounded-lg overflow-hidden flex flex-col flex-1 min-h-0"
              >
                {sidebar}
              </div>
            </TabsContent>
            <TabsContent
              value={1}
              className="min-w-0 min-h-0 overflow-hidden flex flex-col"
            >
              {detailNode}
            </TabsContent>
          </Tabs>
        )}
      </MasterDetailNesting.Provider>
      {list.element}
      {stableDetail && detailMounted && createPortal(
        <MobileBackProvider value={slotVisible ? registerBack : null}>
          <MasterDetailNesting.Provider value>{detail}</MasterDetailNesting.Provider>
        </MobileBackProvider>,
        detailHost,
      )}
    </div>
  )
}

export { MasterDetailLayout }
export type { MasterDetailLayoutProps }
