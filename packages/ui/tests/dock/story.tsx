import * as React from "react"
import { createRoot } from "react-dom/client"

import {
  DockFrame,
  DockHost,
  DockPanel,
  DockTransferGrip,
  MasterDetailLayout,
  PanelHeader,
  UiEnvironmentProvider,
  useDockController,
  useDockDragSource,
  useDockPanelReceiver,
  useDockWindowClaimPending,
  withDockTransferClaim,
  type DockDragSource,
  type DockPanelReceiver,
} from "../../src/index"
import "./story.css"

declare global {
  interface Window {
    __mounts: Record<string, number>
    __drops: string[]
  }
}
window.__drops = []
window.__mounts = {}

/** Counts real mounts. The story does not use StrictMode, so one mount means no remount. */
function useMountCount(name: string) {
  React.useEffect(() => {
    window.__mounts[name] = (window.__mounts[name] ?? 0) + 1
  }, [name])
}

function useNarrow() {
  const query = "(max-width: 1023px)"
  const [narrow, setNarrow] = React.useState(() => window.matchMedia(query).matches)
  React.useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setNarrow(media.matches)
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])
  return narrow
}

const ROWS = Array.from({ length: 120 }, (_, index) => `Discussion ${index + 1}`)

function DiscussionList({ selected, onSelect }: { selected: number; onSelect: (index: number) => void }) {
  useMountCount("list")
  return (
    <>
      <PanelHeader title="Discussions">
        <button type="button" aria-label="New discussion" className="px-1 text-xs">+</button>
      </PanelHeader>
      <div data-testid="list-scroll" className="min-h-0 flex-1 overflow-y-auto">
        {ROWS.map((row, index) => (
          <button
            key={row}
            type="button"
            aria-selected={index === selected}
            data-testid={`row-${index}`}
            onClick={() => onSelect(index)}
            className="story-plugin-row block w-full px-3 py-2 text-left text-sm aria-selected:bg-overlay-12"
          >
            {row}
          </button>
        ))}
      </div>
    </>
  )
}

const TRAVEL = new URLSearchParams(window.location.search).has("travel")

function Chat({ name, onMoved }: { name: string | null; onMoved: () => void }) {
  useMountCount("chat")
  const [draft, setDraft] = React.useState("")
  return (
    <div className="flex h-full flex-col">
      {TRAVEL ? (
        <div data-testid="centre-header" className="contents">
          <PanelHeader leading={name && <>
            {/* The centre is not a dock panel: the dock's own grip pins it in this dock or moves it to another window. */}
            <DockTransferGrip panelId="centre" title={name} icon="ph-fill ph-push-pin" tabs={false}
              payload={{ discussion: name }} onMoved={onMoved} className="-ml-1" />
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-contrast">{name}</span>
          </>} />
        </div>
      ) : <PanelHeader title={name ?? ROWS[0]} />}
      <div className="flex-1 p-3 text-sm" data-testid="chat-body">{name ? `Transcript for ${name}` : "No discussion open"}</div>
      <textarea
        data-testid="composer"
        aria-label="Message"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="m-3 h-20 rounded border border-overlay-12 bg-transparent p-2 text-sm"
      />
    </div>
  )
}

function NovaLikeApp({ chosen, setChosen }: { chosen: string | null; setChosen: (name: string | null) => void }) {
  // A window opened for a moved discussion holds its centre empty until the claim lands, then shows it there:
  // Nova's centre, never a copy of the source window's centre with the discussion beside it.
  const claimPending = useDockWindowClaimPending()
  const centre = claimPending ? null : chosen
  // `?compact=1` mirrors Floating Nova's compact presentation.
  const compact = new URLSearchParams(window.location.search).has("compact")
  // Stand-in for a federated plugin boundary: its portal container carries the CSS scope.
  const [portal, setPortal] = React.useState<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    const container = document.createElement("div")
    container.dataset.pluginCss = "story-plugin"
    container.dataset.contrast = "high"
    container.className = "dark"
    container.style.display = "contents"
    document.body.appendChild(container)
    setPortal(container)
    return () => container.remove()
  }, [])
  if (!portal) return null
  return (
    <div data-plugin-css="story-plugin" style={{ display: "contents" }}>
      <UiEnvironmentProvider document={document} portalContainer={portal}>
        <MasterDetailLayout
          presentation={compact ? "compact" : "responsive"}
          layoutKey="story-discussions"
          mobileLabels={["Discussions", "Chat"]}
          sidebar={<DiscussionList selected={centre === null ? -1 : ROWS.indexOf(centre)} onSelect={(index) => setChosen(ROWS[index]!)} />}
          detail={<Chat name={centre} onMoved={() => setChosen(null)} />}
        />
      </UiEnvironmentProvider>
    </div>
  )
}

function ToolPanel({ name, title, onClose }: { name: string; title: string; onClose: () => void }) {
  useMountCount(name)
  return (
    <div className="flex h-full flex-col" data-testid={`${name}-panel`}>
      <PanelHeader title={title}>
        <button type="button" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose} className="px-1 text-xs">x</button>
      </PanelHeader>
      <div data-testid={`${name}-scroll`} className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        {Array.from({ length: 80 }, (_, index) => <p key={index}>{title} line {index + 1}</p>)}
      </div>
    </div>
  )
}

function HeaderlessPanel() {
  useMountCount("notes")
  return <div data-testid="notes-panel" className="h-full p-3 text-xs">Notes have no PanelHeader.</div>
}

/** External drag sources, like a discussion row: each drags a panel that only exists once dropped. */
const SOURCES: (DockDragSource & { testId: string })[] = [
  { testId: "source-pane", panelId: "pane:a", title: "Discussion A", icon: "ph-bold ph-push-pin", tabs: false },
  { testId: "source-tabbable", panelId: "pane:b", title: "Discussion B", icon: "ph-bold ph-push-pin" },
]

function DragSources({ onDrop }: { onDrop: (panelId: string) => void }) {
  const startDrag = useDockDragSource({ onDrop })
  return (
    <>
      {SOURCES.map(({ testId, ...source }) => (
        <div
          key={testId}
          data-testid={testId}
          onPointerDown={(event) => startDrag(event, source)}
          className="w-28 shrink-0 cursor-grab select-none truncate rounded border border-overlay-12 px-2 py-1"
        >
          {source.title}
        </div>
      ))}
    </>
  )
}

function Controls({ app, setApp, open, toggle, onDrop }: {
  app: string
  setApp: (app: string) => void
  open: Record<string, boolean>
  toggle: (name: string) => void
  onDrop: (panelId: string) => void
}) {
  const dock = useDockController()
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-overlay-6 px-3 text-xs">
      <button type="button" data-testid="app-a" aria-pressed={app === "a"} onClick={() => setApp("a")}>App A</button>
      <button type="button" data-testid="app-b" aria-pressed={app === "b"} onClick={() => setApp("b")}>App B</button>
      {["console", "settings", "history", "notes"].map((name) => (
        <button key={name} type="button" data-testid={`toggle-${name}`} aria-pressed={!!open[name]} onClick={() => toggle(name)}>
          {name}
        </button>
      ))}
      <button type="button" data-testid="reset" onClick={() => dock?.resetLayout()}>Reset layout</button>
      <button type="button" data-testid="lock" aria-pressed={!!dock?.locked} onClick={() => dock?.setLocked(!dock.locked)}>Lock</button>
      <DragSources onDrop={onDrop} />
      <span data-testid="dock-state">{JSON.stringify(dock?.panels.map((panel) => [panel.id, panel.zone, panel.collapsed]) ?? [])}</span>
    </div>
  )
}

const PIN_SLOTS = 3
const pinPanelId = (slot: number) => `pin:${slot}`

/**
 * `?travel=1`: discussions pinned in dock panes, as Nova's anchored panes are. A pane moves to another window
 * of the story (its grip or header dragged across, or Open in new window) carrying only its discussion's name;
 * a window it is dragged into pins it in its first free slot (where it was dropped); a window opened for it shows
 * it as its centre (NovaLikeApp claims it). The source frees the slot once the other window has it.
 */
function usePins(onClaim: (name: string) => void, onPinned: (name: string) => void) {
  const params = new URLSearchParams(window.location.search)
  const [slots, setSlots] = React.useState<(string | null)[]>(() => {
    const initial = params.getAll("pin").slice(0, PIN_SLOTS)
    return Array.from({ length: PIN_SLOTS }, (_, index) => initial[index] ?? null)
  })
  const free = slots.indexOf(null)
  const receiver = React.useMemo<DockPanelReceiver>(() => ({
    match: (panelId) => (free >= 0 && (/^pin:\d$/.test(panelId) || panelId === "centre") ? pinPanelId(free) : null),
    accept: (_panelId, payload, localId) => {
      const name = (payload as { discussion?: unknown } | undefined)?.discussion
      if (typeof name !== "string" || free < 0 || localId !== pinPanelId(free) || slots.includes(name)) return false
      setSlots((current) => current.map((entry, index) => (index === free ? name : entry)))
      onPinned(name)
      return true
    },
    // One receiver owns both, as Nova's does: claimed by a window opened for it, the discussion is the centre.
    claim: (_panelId, payload) => {
      const name = (payload as { discussion?: unknown } | undefined)?.discussion
      if (typeof name !== "string") return false
      onClaim(name)
      return true
    },
  }), [free, onClaim, onPinned, slots])
  useDockPanelReceiver(receiver)
  const unpin = (slot: number) => setSlots((current) => current.map((entry, index) => (index === slot ? null : entry)))
  return { slots, unpin }
}

function PinnedPane({ name, onUnpin }: { name: string; onUnpin: () => void }) {
  return (
    <div className="flex h-full flex-col" data-testid={`pinned-${name}`}>
      <PanelHeader
        leading={<>
          <i aria-hidden="true" className="ph-fill ph-push-pin text-sm text-text-muted" />
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-contrast">{name}</span>
        </>}
      >
        <button type="button" aria-label="Discussion actions" className="px-1 text-xs">⋮</button>
        <button type="button" aria-label="Unpin discussion" onClick={onUnpin} className="px-1 text-xs">x</button>
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">Transcript for {name}</div>
    </div>
  )
}

function Pins({ onClaim, onPinned }: { onClaim: (name: string) => void; onPinned: (name: string) => void }) {
  const { slots, unpin } = usePins(onClaim, onPinned)
  return (
    <>
      {slots.map((name, slot) => name && (
        <DockPanel key={pinPanelId(slot)} id={pinPanelId(slot)} title={name} icon="ph-fill ph-push-pin" tabs={false}
          defaultZone="right" minSize={260} onClose={() => unpin(slot)}
          transfer={{ payload: { discussion: name }, onMoved: () => unpin(slot) }}>
          <PinnedPane name={name} onUnpin={() => unpin(slot)} />
        </DockPanel>
      ))}
      <span data-testid="pins" hidden>{JSON.stringify(slots)}</span>
    </>
  )
}

/** The story's own window opener, as RedLeaf builds one on `openAppWindow`: same page, in travel mode. */
function openStoryWindow(token: string) {
  window.open(withDockTransferClaim(`${window.location.pathname}?travel=1`, token, window.location.href), "_blank", "popup,noopener,width=1440,height=900")
  return true
}

function Story() {
  useMountCount("story")
  const params = new URLSearchParams(window.location.search)
  const [app, setApp] = React.useState(params.get("app") ?? "a")
  const narrow = useNarrow()
  // The centre discussion, by name (`?centre=` sets it in travel mode).
  const [centre, setCentre] = React.useState<string | null>(() => (params.has("travel") && params.get("centre")) || ROWS[0]!)
  // As Nova's route rule: a centre whose discussion gets pinned (its grip dragged into this dock) empties.
  const unsetCentre = React.useCallback((name: string) => setCentre((current) => (current === name ? null : current)), [])
  const [open, setOpen] = React.useState<Record<string, boolean>>({})
  const toggle = (name: string) => setOpen((current) => ({ ...current, [name]: !current[name] }))
  const close = (name: string) => setOpen((current) => ({ ...current, [name]: false }))
  // Panels created by a drop from an external source, by id.
  const [panes, setPanes] = React.useState<string[]>([])
  const dropped = (panelId: string) => {
    window.__drops.push(panelId)
    setPanes((current) => (current.includes(panelId) ? current : [...current, panelId]))
  }

  React.useLayoutEffect(() => {
    document.documentElement.classList.add("dark")
  }, [])

  return (
    <DockHost layoutId={app} storagePrefix={params.has("travel") ? null : "story:dock"} enabled={!narrow}
      openPanelWindow={params.has("travel") ? openStoryWindow : undefined}>
      <div className="flex h-full flex-col">
        <Controls app={app} setApp={setApp} open={open} toggle={toggle} onDrop={dropped} />
        <DockFrame>
          <main data-testid="main" className="h-full">
            {app === "a" ? <NovaLikeApp chosen={centre} setChosen={setCentre} /> : <div className="p-4 text-sm" data-testid="app-b-content">App B has no list.</div>}
          </main>
        </DockFrame>
        <DockPanel id="history" title="History" icon="ph-bold ph-clock" order={20} defaultSize={340} minSize={180} open={!!open.history} onClose={() => close("history")}>
          <ToolPanel name="history" title="History" onClose={() => close("history")} />
        </DockPanel>
        <DockPanel id="console" title="Console" icon="ph-bold ph-terminal" order={30} defaultSize={340} minSize={180}
          floating={params.has("float") ? { anchor: "top-right", width: 300, height: 320 } : undefined}
          open={!!open.console} onClose={() => close("console")}>
          <ToolPanel name="console" title="Console" onClose={() => close("console")} />
        </DockPanel>
        <DockPanel id="settings" title="Settings" icon="ph-bold ph-gear" order={40} defaultSize={340} minSize={180} open={!!open.settings} onClose={() => close("settings")}>
          <ToolPanel name="settings" title="Settings" onClose={() => close("settings")} />
        </DockPanel>
        <DockPanel id="notes" title="Notes" icon="ph-bold ph-note" defaultZone="bottom" open={!!open.notes}>
          <HeaderlessPanel />
        </DockPanel>
        {params.has("travel") && <Pins onClaim={setCentre} onPinned={unsetCentre} />}
        {panes.map((panelId) => {
          const source = SOURCES.find((entry) => entry.panelId === panelId)!
          const remove = () => setPanes((current) => current.filter((id) => id !== panelId))
          return (
            <DockPanel key={panelId} id={panelId} title={source.title} icon={source.icon} tabs={source.tabs} onClose={remove}>
              <ToolPanel name={panelId} title={source.title} onClose={remove} />
            </DockPanel>
          )
        })}
      </div>
    </DockHost>
  )
}

createRoot(document.getElementById("root")!).render(<Story />)
