import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react"
import { createPortal } from "react-dom"
import { Popover, PopoverContent, useUiEnvironment } from "@redbamboo/ui"
import { useCommand } from "@redbamboo/utility"
import { useUiText } from "../localization"
import { resolveChatMediaSrc } from "../lib/media-url"
import {
  TIMELINE_RADIUS, layoutTimeline, nextTimelineIndex, previousTimelineIndex, timelineIndexAt, timelinePosition, type TimelineItem,
} from "../lib/conversation-timeline"

const PADDING = 8
const MARK_WIDTH = 6
const PROSE_FONT = { fontFamily: "var(--leaf-discussion-font, var(--font-serif))" }

/** Each message's distance from the top of the view, null while it is not rendered. */
function readTops(scroller: HTMLElement, items: readonly TimelineItem[]): (number | null)[] {
  const rows = new Map<string, HTMLElement>()
  for (const row of scroller.querySelectorAll<HTMLElement>("[data-message-uid]")) rows.set(row.dataset.messageUid!, row)
  const viewTop = scroller.getBoundingClientRect().top
  return items.map(item => {
    const row = rows.get(item.uid)
    return row ? row.getBoundingClientRect().top - viewTop : null
  })
}

const isAtEnd = (scroller: HTMLElement) => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 60

function Pictures({ item, resolveImageSrc }: { item: TimelineItem; resolveImageSrc?: (src: string) => string | undefined }) {
  const sources = item.images.flatMap(src => {
    const resolved = resolveChatMediaSrc(src, resolveImageSrc)
    return resolved && !/^[a-z]:[\\/]/i.test(resolved) ? [resolved] : []
  })
  if (!sources.length) return null
  if (sources.length === 1 && item.imageCount === 1) {
    return <img src={sources[0]} alt="" decoding="async" className="mb-2 h-24 w-full rounded-md object-cover" />
  }
  const more = item.imageCount - sources.length
  return (
    <div className="mb-2 flex gap-1.5">
      {sources.map((src, index) => (
        <span key={index} className="relative min-w-0 flex-1 overflow-hidden rounded-md">
          <img src={src} alt="" decoding="async" className="aspect-square w-full object-cover" />
          {more > 0 && index === sources.length - 1 && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs font-medium text-white">+{more}</span>
          )}
        </span>
      ))}
    </div>
  )
}

export interface ConversationTimelineProps {
  items: readonly TimelineItem[]
  scrollerRef: RefObject<HTMLDivElement | null>
  contentRef: RefObject<HTMLDivElement | null>
  onGoTo: (uid: string) => void
  resolveImageSrc?: (src: string) => string | undefined
  /** What is loaded stops before the conversation's end, so its lower edge isn't the end. */
  detached?: boolean
}

/**
 * One mark per message the person wrote, in the free margin right of the text: thicker when more work and text
 * followed. Hover previews a message, a click goes to it; touch and the keyboard open the list instead.
 *
 * It lives inside the scroller, stuck to its top, so the wheel and a finger on it still scroll the conversation.
 */
export function ConversationTimeline({ items, scrollerRef, contentRef, onGoTo, resolveImageSrc, detached = false }: ConversationTimelineProps) {
  const { t: uiText, locale } = useUiText()
  const environment = useUiEnvironment()
  const [viewHeight, setViewHeight] = useState(0)
  const [position, setPosition] = useState(items.length - 1)
  const [hovered, setHovered] = useState<string | null>(null)
  const [listOpen, setListOpen] = useState(false)
  const strip = useRef<HTMLButtonElement>(null)
  // The list opens on the message being read.
  const currentRow = useRef<HTMLButtonElement>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const update = useCallback(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    setViewHeight(scroller.clientHeight)
    setPosition(timelinePosition(readTops(scroller, itemsRef.current), !detached && isAtEnd(scroller)))
  }, [detached, scrollerRef])
  useLayoutEffect(update, [items, update])
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    let frame = 0
    const schedule = () => { frame ||= requestAnimationFrame(() => { frame = 0; update() }) }
    scroller.addEventListener("scroll", schedule, { passive: true })
    const sizes = new ResizeObserver(schedule)
    sizes.observe(scroller)
    if (contentRef.current) sizes.observe(contentRef.current)
    return () => { cancelAnimationFrame(frame); scroller.removeEventListener("scroll", schedule); sizes.disconnect() }
  }, [contentRef, scrollerRef, update])

  const layout = useMemo(() => layoutTimeline(items, viewHeight * 0.8), [items, viewHeight])
  const hoveredIndex = hovered === null || listOpen ? -1 : items.findIndex(item => item.uid === hovered)
  const indexAt = (clientY: number) => timelineIndexAt(layout.starts, clientY - strip.current!.getBoundingClientRect().top - PADDING)

  // One message is already on screen or one key away.
  if (items.length < 2 || !viewHeight) return null
  const when = (item: TimelineItem) => {
    const date = new Date(item.timestamp)
    if (Number.isNaN(date.getTime())) return ""
    const today = date.toDateString() === new Date().toDateString()
    return locale.dateTimeFormat({ ...(today ? {} : { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit" }).format(date)
  }
  const label = uiText("yourMessages")

  return (
    <div data-slot="conversation-timeline" className="sticky top-0 z-10 -mt-3 mb-3 h-0">
      <button
        ref={strip}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={listOpen}
        // The composer keeps its focus and its selection.
        onMouseDown={event => event.preventDefault()}
        onPointerMove={event => { if (event.pointerType === "mouse") setHovered(items[indexAt(event.clientY)]?.uid ?? null) }}
        onPointerLeave={() => setHovered(null)}
        onClick={event => {
          const pointer = (event.nativeEvent as PointerEvent).pointerType
          // No pointer position to read (keyboard), or a finger wider than the marks.
          if (event.detail === 0 || (pointer && pointer !== "mouse")) { setListOpen(open => !open); return }
          const item = items[indexAt(event.clientY)]
          if (item) onGoTo(item.uid)
        }}
        className="absolute right-0 w-4 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:right-1 md:w-6"
        style={{ top: Math.max(0, Math.round((viewHeight - layout.height) / 2) - PADDING), height: layout.height + PADDING * 2 }}
      >
        <svg aria-hidden="true" width={MARK_WIDTH} height={layout.height} className="absolute right-[3px] md:right-1" style={{ top: PADDING }}>
          {layout.marks.map((mark, index) => (
            <rect
              key={items[index]!.uid}
              y={mark.top}
              width={MARK_WIDTH}
              height={mark.height}
              rx={TIMELINE_RADIUS}
              fill="var(--contrast)"
              opacity={index === position || index === hoveredIndex ? 1 : 0.4}
            />
          ))}
        </svg>
      </button>
      {hoveredIndex >= 0 && strip.current && createPortal(
        <TimelinePreview
          item={items[hoveredIndex]!}
          when={when(items[hoveredIndex]!)}
          amount={uiText("timelineAmount", {
            steps: locale.number(items[hoveredIndex]!.steps), words: locale.number(items[hoveredIndex]!.words),
          })}
          strip={strip.current}
          scroller={scrollerRef.current!}
          middle={PADDING + layout.marks[hoveredIndex]!.top + layout.marks[hoveredIndex]!.height / 2}
          viewportWidth={environment.window.innerWidth}
          resolveImageSrc={resolveImageSrc}
        />,
        environment.portalContainer,
      )}
      <Popover open={listOpen} onOpenChange={open => setListOpen(open)}>
        <PopoverContent anchor={strip} side="left" sideOffset={6} aria-label={label} initialFocus={currentRow}
          className="max-h-[min(28rem,var(--available-height))] w-64 max-w-[calc(100vw-3rem)] gap-0 overflow-y-auto p-1">
          {items.map((item, index) => (
            <button
              key={item.uid}
              type="button"
              aria-current={index === position ? "true" : undefined}
              ref={index === position ? currentRow : undefined}
              onClick={() => { setListOpen(false); onGoTo(item.uid) }}
              className="flex min-h-11 w-full shrink-0 cursor-pointer flex-col justify-center rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-overlay-6 focus-visible:bg-overlay-10 aria-[current=true]:bg-overlay-6"
            >
              <span className="w-full truncate text-xs text-text-primary" style={PROSE_FONT}>
                {item.preview || uiText("timelineAttachmentOnly")}
              </span>
              <span className="text-[10px] tabular-nums text-text-muted">{when(item)}</span>
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  )
}

function TimelinePreview({ item, when, amount, strip, scroller, middle, viewportWidth, resolveImageSrc }: {
  item: TimelineItem
  when: string
  amount: string
  strip: HTMLElement
  scroller: HTMLElement
  middle: number
  viewportWidth: number
  resolveImageSrc?: (src: string) => string | undefined
}) {
  const { t: uiText } = useUiText()
  const card = useRef<HTMLDivElement>(null)
  const box = strip.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  const [height, setHeight] = useState(0)
  useLayoutEffect(() => setHeight(card.current!.offsetHeight), [item])
  const top = Math.max(view.top + 8, Math.min(view.bottom - height - 8, box.top + middle - height / 2))
  return (
    <div
      ref={card}
      role="tooltip"
      data-slot="conversation-timeline-preview"
      className="pointer-events-none fixed z-50 w-64 rounded-lg border border-border-subtle p-2.5 shadow-xl"
      // Solid on purpose: Cozy's glass would let the conversation show through the words.
      style={{ top, right: viewportWidth - box.left + 6, backgroundColor: "var(--popover)", visibility: height ? undefined : "hidden" }}
    >
      <Pictures item={item} resolveImageSrc={resolveImageSrc} />
      <p className="line-clamp-2 px-0.5 text-xs leading-relaxed text-text-primary" style={PROSE_FONT}>
        {item.preview || uiText("timelineAttachmentOnly")}
      </p>
      <p className="mt-1 flex justify-between gap-3 whitespace-nowrap px-0.5 text-[10px] text-text-muted"><span>{when}</span><span>{amount}</span></p>
    </div>
  )
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
export const TIMELINE_KEYS = { up: "Alt+Shift+ArrowUp", down: "Alt+Shift+ArrowDown" } as const
export const timelineKeyLabel = (key: "up" | "down") => `${isMac ? "⌥⇧" : "Alt+Shift+"}${key === "up" ? "↑" : "↓"}`

/**
 * The keys belong to whatever text field is focused, unless it is the chat's own: code editors use them to copy a
 * line. On a Mac they also select by paragraph, so a draft keeps them there.
 */
function keysAreFree(): boolean {
  const field = document.activeElement
  if (!(field instanceof HTMLElement) || !(field.isContentEditable || field.matches("input, textarea, select, iframe"))) return true
  // The palette lists these commands, so they stay registered while it is open.
  if (field.closest('[data-slot="command-palette"]')) return true
  if (!field.closest('[data-slot="chat-panel"]')) return false
  return !isMac || !(field as HTMLTextAreaElement).value
}

function subscribeToFocus(changed: () => void) {
  const events = isMac ? ["focusin", "focusout", "input"] : ["focusin", "focusout"]
  for (const event of events) document.addEventListener(event, changed)
  return () => { for (const event of events) document.removeEventListener(event, changed) }
}

/** Alt+Shift+Up and Down step through the person's messages. Renders nothing; needs the shell's CommandProvider. */
export function ConversationTimelineShortcuts({ group, items, scrollerRef, onGoTo, onEnd, detached = false }: {
  group: string
  items: readonly TimelineItem[]
  scrollerRef: RefObject<HTMLDivElement | null>
  onGoTo: (uid: string) => void
  onEnd: () => void
  detached?: boolean
}) {
  const { t: uiText } = useUiText()
  const free = useSyncExternalStore(subscribeToFocus, keysAreFree, () => true)
  useCommand("conversation-previous-message", {
    label: uiText("myPreviousMessage"),
    description: uiText("myPreviousMessageHint"),
    group,
    shortcut: TIMELINE_KEYS.up,
    enabled: free,
    action: () => {
      const item = scrollerRef.current && items[previousTimelineIndex(readTops(scrollerRef.current, items))]
      if (item) onGoTo(item.uid)
    },
  })
  useCommand("conversation-next-message", {
    label: uiText("myNextMessage"),
    description: uiText("myNextMessageHint"),
    group,
    shortcut: TIMELINE_KEYS.down,
    enabled: free,
    action: () => {
      const scroller = scrollerRef.current
      if (!scroller) return
      const item = !detached && isAtEnd(scroller) ? undefined : items[nextTimelineIndex(readTops(scroller, items), detached)]
      if (item) onGoTo(item.uid)
      else onEnd()
    },
  })
  return null
}
