import * as React from "react"
import { createRoot } from "react-dom/client"

import {
  ContextMenuHost,
  DockFrame,
  DockHost,
  DockPanel,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PanelHeader,
  Toaster,
  UiEnvironmentProvider,
  configureContextMenu,
  useContextTarget,
  useDockController,
  useIsInDockOverlay,
  useToast,
} from "../../src/index"
import "./story.css"

declare global {
  interface Window {
    __mounts: Record<string, number>
    __overlayEvents: unknown[][]
    __pipRequests: { event: string | null; activation: boolean | null; width?: number; height?: number }[]
    __pip: Window | null
    __observers: Map<MutationObserver, Node[]>
  }
}

const params = new URLSearchParams(window.location.search)
window.__mounts = {}
window.__overlayEvents = []
window.__pipRequests = []
window.__pip = null

type Requested = { width?: number; height?: number }
const record = (options: Requested) => {
  window.__pipRequests.push({
    event: window.event?.type ?? null,
    activation: (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? null,
    width: options.width,
    height: options.height,
  })
}

/**
 * `?pip=` picks the Document Picture-in-Picture the dock sees:
 * - absent: the browser's own (Chromium has it on a secure origin, headless too),
 *   wrapped only to record each request;
 * - `none`: no API, as in browsers without it;
 * - `fake`: a stand-in on a real same-origin popup, which unlike the browser's never
 *   closes another tab's window: only the dock's own hand-back can.
 */
const pip = params.get("pip")
type Controller = { requestWindow(options?: Requested): Promise<Window> }
const native = (window as Window & { documentPictureInPicture?: Controller }).documentPictureInPicture
if (pip === "none") {
  Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: undefined })
} else if (pip === "fake") {
  let current: Window | null = null
  Object.defineProperty(window, "documentPictureInPicture", {
    configurable: true,
    value: {
      get window() { return current && !current.closed ? current : null },
      requestWindow(options: Requested = {}) {
        record(options)
        if (current && !current.closed) current.close()
        const opened = window.open("", "", `popup,width=${options.width ?? 420},height=${options.height ?? 600}`)
        if (!opened) return Promise.reject(new DOMException("Blocked", "NotAllowedError"))
        current = opened
        window.__pip = opened
        return Promise.resolve(opened)
      },
    },
  })
} else if (native) {
  const request = native.requestWindow.bind(native)
  Object.defineProperty(native, "requestWindow", {
    configurable: true,
    value: (options: Requested = {}) => {
      record(options)
      return request(options).then((opened) => {
        window.__pip = opened
        return opened
      })
    },
  })
}

if (params.has("leafmenu")) configureContextMenu({ enabled: true })

function useMountCount(name: string) {
  React.useEffect(() => {
    window.__mounts[name] = (window.__mounts[name] ?? 0) + 1
  }, [name])
}

/** A Leaf Voice stand-in: state, an effect, a menu, a toast and a scroller that must all survive the overlay. */
function VoicePanel() {
  useMountCount("voice")
  const inOverlay = useIsInDockOverlay()
  const [count, setCount] = React.useState(0)
  const [choice, setChoice] = React.useState("none")
  const { toast } = useToast()
  const counterRef = React.useRef<HTMLButtonElement>(null)
  useContextTarget(counterRef, () => [{ id: "reset", label: "Reset counter", run: () => setCount(0) }])
  return (
    <div className="flex h-full flex-col" data-testid="voice-panel" data-in-overlay={String(inOverlay)}>
      <PanelHeader title="Leaf Voice">
        <button type="button" data-testid="voice-header-action" className="px-1 text-xs">mic</button>
      </PanelHeader>
      <div className="flex flex-wrap items-center gap-2 p-3 text-xs">
        <button ref={counterRef} type="button" data-testid="counter" className="story-scoped rounded border px-2" onClick={() => setCount((value) => value + 1)}>
          {count}
        </button>
        <input data-testid="voice-draft" aria-label="Draft" className="w-32 rounded border bg-transparent px-1" />
        <DropdownMenu>
          <DropdownMenuTrigger data-testid="voice-menu" className="rounded border px-2">Voice options</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem data-testid="voice-menu-item" onClick={() => setChoice("muted")}>Mute</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span data-testid="voice-choice">{choice}</span>
        <button type="button" data-testid="voice-toast" onClick={() => toast({ title: "Voice toast" })}>Toast</button>
        <span data-testid="voice-mode">{inOverlay ? "compact" : "full"}</span>
      </div>
      <div data-testid="voice-scroll" className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        {Array.from({ length: 80 }, (_, index) => <p key={index}>Transcript line {index + 1}</p>)}
      </div>
    </div>
  )
}

function ToolPanel({ name, title }: { name: string; title: string }) {
  useMountCount(name)
  return (
    <div className="flex h-full flex-col" data-testid={`${name}-panel`}>
      <PanelHeader title={title} />
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">{title} content</div>
    </div>
  )
}

function HeaderlessPanel() {
  useMountCount("notes")
  return <div data-testid="notes-panel" className="h-full p-3 text-xs">Notes opt out of the overlay.</div>
}

function DockState() {
  const dock = useDockController()
  const state = {
    overlay: dock?.overlayPanelId ?? null,
    elsewhere: dock?.overlayElsewhere ?? false,
    panels: dock?.panels.map((panel) => [panel.id, panel.zone, panel.overlay, panel.canPopOut]) ?? [],
  }
  return <span data-testid="dock-state" className="text-[10px]">{JSON.stringify(state)}</span>
}

function Story() {
  useMountCount("story")
  // A federated plugin's boundary: its portal container carries the CSS scope and theme state.
  const [portal, setPortal] = React.useState<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    document.documentElement.classList.add("dark")
    document.documentElement.dataset.theme = "flat"
    const container = document.createElement("div")
    container.dataset.pluginCss = "story-plugin"
    container.dataset.contrast = "high"
    container.className = "dark"
    container.style.display = "contents"
    document.body.appendChild(container)
    setPortal(container)
    return () => container.remove()
  }, [])
  const opened = React.useCallback((view: Window, panelId: string) => {
    window.__overlayEvents.push(["opened", panelId, view === window.__pip])
  }, [])
  const closed = React.useCallback((reason: string, panelId: string) => {
    window.__overlayEvents.push(["closed", reason, panelId])
  }, [])
  if (!portal) return null
  return (
    <DockHost layoutId="overlay" storagePrefix="story:overlay" openPanelWindow={() => false}
      onOverlayOpened={opened} onOverlayClosed={closed}>
      {params.has("leafmenu") && <ContextMenuHost />}
      <Toaster />
      <div className="flex h-full flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-overlay-6 px-3 text-xs">
          <DockState />
        </div>
        <DockFrame>
          <main data-testid="main" className="h-full p-4 text-sm">Centre</main>
        </DockFrame>
        <div data-plugin-css="story-plugin" style={{ display: "contents" }}>
          <UiEnvironmentProvider document={document} portalContainer={portal}>
            <DockPanel id="voice" title="Leaf Voice" icon="ph-bold ph-microphone" order={10} defaultSize={360}
              transfer={{ payload: { voice: true } }}>
              <VoicePanel />
            </DockPanel>
          </UiEnvironmentProvider>
        </div>
        <DockPanel id="console" title="Console" icon="ph-bold ph-terminal" order={30} defaultSize={360}>
          <ToolPanel name="console" title="Console" />
        </DockPanel>
        <DockPanel id="history" title="History" icon="ph-bold ph-clock" order={20}>
          <ToolPanel name="history" title="History" />
        </DockPanel>
        <DockPanel id="notes" title="Notes" icon="ph-bold ph-note" defaultZone="bottom" overlay={false}>
          <HeaderlessPanel />
        </DockPanel>
      </div>
    </DockHost>
  )
}

createRoot(document.getElementById("root")!).render(<Story />)
