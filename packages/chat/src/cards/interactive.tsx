/*
 * leaf-cards@1 interactive components: compare two images, rank options, pick a date, and read or pick from a
 * month calendar. Same rules as library.tsx: semantic tokens only, no styling props, append-only positional props,
 * values bound through OpenUI state so the host saves them like any other card choice.
 */
import { defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang"
import { Input, cn } from "@redbamboo/ui"
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { z } from "zod/v4"
import {
  addDays,
  addMonths,
  calendarEvents,
  initialMonth,
  isoDate,
  isoMonth,
  monthGrid,
  moveItem,
  parseDate,
  rankOrder,
  todayParts,
  weekday,
  type CalendarEvent,
} from "./calendar-data"
import { FieldLabel, ITEM_RESET, LIST_RESET, str, useMediaSrc } from "./card-shared"

// ── Compare ────────────────────────────────────────────────────────────────────────────

export const ImageCompare = defineComponent({
  name: "ImageCompare",
  description: "Two versions of one image, one over the other, with a divider the person drags (or moves with arrow keys) to wipe between them: before on the left, after on the right. Labels name each side.",
  props: z.object({
    before: z.string(),
    after: z.string(),
    beforeLabel: z.string().optional(),
    afterLabel: z.string().optional(),
  }),
  component: ({ props }) => {
    const before = useMediaSrc(props.before)
    const after = useMediaSrc(props.after)
    const [position, setPosition] = useState(50)
    const beforeLabel = str(props.beforeLabel) || "Before"
    const afterLabel = str(props.afterLabel) || "After"
    if (!before || !after) return <span data-slot="leaf-card-compare" className="block h-48 rounded-lg bg-muted" />
    return (
      <figure data-slot="leaf-card-compare"
        // The frame hugs the image so the labels and the divider sit on it, whatever its shape.
        className="relative isolate mx-auto w-fit max-w-full select-none overflow-hidden rounded-lg ring-1 ring-foreground-a10 has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring-a50">
        <img src={before} alt={beforeLabel} draggable={false} className="block h-auto max-h-[28rem] w-auto max-w-full" />
        <img src={after} alt={afterLabel} draggable={false} className="absolute inset-0 size-full object-contain"
          style={{ clipPath: `inset(0 0 0 ${position}%)` }} />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" style={{ left: `${position}%` }}>
          <span className="absolute top-1/2 left-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black/70 shadow-md">
            <svg viewBox="0 0 16 16" className="size-3.5"><path d="M6 4 2 8l4 4M10 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </div>
        <span aria-hidden className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/55 px-1.5 py-0.5 text-xs text-white">{beforeLabel}</span>
        <span aria-hidden className="pointer-events-none absolute top-2 right-2 rounded-md bg-black/55 px-1.5 py-0.5 text-xs text-white">{afterLabel}</span>
        <input type="range" min={0} max={100} step={1} value={position} onChange={e => setPosition(Number(e.target.value))}
          aria-label={`Wipe between ${beforeLabel} and ${afterLabel}`} aria-valuetext={`${position}% ${afterLabel} hidden`}
          className="absolute inset-0 size-full cursor-ew-resize opacity-0" />
      </figure>
    )
  },
})

// ── Rank ───────────────────────────────────────────────────────────────────────────────

export const Rank = defineComponent({
  name: "Rank",
  description: "Put options in order, most preferred first: drag a row, or use its arrows or the arrow keys on its handle. The bound value is the full ordered list.",
  props: z.object({
    name: z.string(),
    options: z.array(z.string()),
    value: reactive(z.array(z.string()).optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const order = rankOrder(props.options, field.value)
    const [dragging, setDragging] = useState<{ label: string; order: string[] } | null>(null)
    const shown = dragging?.order ?? order
    const rows = useRef(new Map<string, HTMLLIElement>())
    const handles = useRef(new Map<string, HTMLButtonElement>())
    const [focus, setFocus] = useState<string | null>(null)
    const [announce, setAnnounce] = useState("")

    useEffect(() => {
      if (focus) { handles.current.get(focus)?.focus(); setFocus(null) }
    }, [focus, order])

    const commit = (next: string[], moved: string) => {
      field.setValue(next)
      setAnnounce(`${moved}, now ${next.indexOf(moved) + 1} of ${next.length}`)
    }
    const move = (label: string, delta: number, keepFocus: boolean) => {
      const from = order.indexOf(label)
      const next = moveItem(order, from, from + delta)
      if (next === order) return
      commit(next, label)
      if (keepFocus) setFocus(label)
    }
    const onKey = (label: string) => (e: KeyboardEvent) => {
      if (e.key === "ArrowUp") { e.preventDefault(); move(label, -1, true) }
      if (e.key === "ArrowDown") { e.preventDefault(); move(label, 1, true) }
    }
    const onDown = (label: string) => (e: PointerEvent<HTMLButtonElement>) => {
      if (streaming || e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      setDragging({ label, order })
    }
    const onMove = (e: PointerEvent) => {
      if (!dragging) return
      const others = dragging.order.filter(l => l !== dragging.label)
      const target = others.filter(l => {
        const r = rows.current.get(l)?.getBoundingClientRect()
        return r ? r.top + r.height / 2 < e.clientY : false
      }).length
      const next = [...others.slice(0, target), dragging.label, ...others.slice(target)]
      if (next.join("\u0000") !== dragging.order.join("\u0000")) setDragging({ ...dragging, order: next })
    }
    const onUp = () => {
      if (!dragging) return
      if (dragging.order.join("\u0000") !== order.join("\u0000")) commit(dragging.order, dragging.label)
      setDragging(null)
    }

    return (
      <div data-slot="leaf-card-rank">
        <ol className="flex flex-col gap-1.5" style={LIST_RESET}>
          {shown.map((label, i) => (
            <li key={label} ref={el => { if (el) rows.current.set(label, el); else rows.current.delete(label) }}
              data-dragging={dragging?.label === label || undefined} style={ITEM_RESET}
              className="flex items-center gap-2 rounded-lg bg-muted/40 py-1 pr-1 pl-1.5 ring-1 ring-foreground-a10 data-[dragging]:bg-muted data-[dragging]:shadow-md data-[dragging]:ring-primary">
              <button type="button" disabled={streaming} aria-label={`Reorder ${label}, ${i + 1} of ${shown.length}`}
                aria-describedby={`${props.name}-rank-hint`}
                ref={el => { if (el) handles.current.set(label, el); else handles.current.delete(label) }}
                onKeyDown={onKey(label)} onPointerDown={onDown(label)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDragging(null)}
                className="flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring-a50 active:cursor-grabbing disabled:opacity-50">
                <svg viewBox="0 0 12 12" className="size-3" aria-hidden><g fill="currentColor"><circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" /><circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" /><circle cx="4" cy="9" r="1" /><circle cx="8" cy="9" r="1" /></g></svg>
              </button>
              <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
              <RankArrow label={`Move ${label} up`} up disabled={streaming || i === 0} onClick={() => move(label, -1, false)} />
              <RankArrow label={`Move ${label} down`} disabled={streaming || i === shown.length - 1} onClick={() => move(label, 1, false)} />
            </li>
          ))}
        </ol>
        <span id={`${props.name}-rank-hint`} className="sr-only">Use the up and down arrow keys to move it.</span>
        <span aria-live="polite" className="sr-only">{announce}</span>
      </div>
    )
  },
})

function RankArrow({ label, up, disabled, onClick }: { label: string; up?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} disabled={disabled} onClick={onClick}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring-a50 disabled:opacity-30">
      <svg viewBox="0 0 12 12" className={cn("size-3", !up && "rotate-180")} aria-hidden><path d="M3 7.5 6 4.5l3 3" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}

// ── Dates ──────────────────────────────────────────────────────────────────────────────

export const DateField = defineComponent({
  name: "DateField",
  description: 'Pick a date, or a date and time when time is true. The bound value is "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm", as written, with no time zone. min and max use the same form.',
  props: z.object({
    name: z.string(),
    label: z.string(),
    time: z.boolean().optional(),
    min: z.string().optional(),
    max: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const id = useId()
    const value = typeof field.value === "string" ? field.value : ""
    return (
      <div data-slot="leaf-card-date" className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={id} label={str(props.label)} />
        <Input id={id} type={props.time ? "datetime-local" : "date"} value={value} min={props.min} max={props.max} disabled={streaming}
          onChange={e => field.setValue(e.target.value)} className="w-fit min-w-44" />
      </div>
    )
  },
})

const monthTitle = (year: number, month: number) =>
  new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)))
const dayTitle = (date: string, style: "long" | "short" = "long") => {
  const p = parseDate(date)!
  return new Intl.DateTimeFormat(undefined, style === "long"
    ? { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
    : { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(p.year, p.month - 1, p.day)))
}
const WEEKDAYS = (() => {
  const short = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" })
  const long = new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone: "UTC" })
  // 5 Jan 2026 is a Monday.
  return Array.from({ length: 7 }, (_, i) => ({ short: short.format(new Date(Date.UTC(2026, 0, 5 + i))), long: long.format(new Date(Date.UTC(2026, 0, 5 + i))) }))
})()

export const Calendar = defineComponent({
  name: "Calendar",
  description: 'A month calendar showing events, where the person can pick a day. dates are "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" with titles parallel to them; month ("YYYY-MM") is the month it opens on, else the picked day\'s, else the first event\'s. The bound value is the picked "YYYY-MM-DD". It only shows what you give it: it reads no account and books nothing.',
  props: z.object({
    name: z.string(),
    dates: z.array(z.string()),
    titles: z.array(z.string()).optional(),
    month: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => {
    const field = useStateField(props.name, props.value)
    const streaming = useIsStreaming()
    const events = useMemo(() => calendarEvents(props.dates, props.titles), [props.dates, props.titles])
    const picked = typeof field.value === "string" && parseDate(field.value) ? isoDate(parseDate(field.value)!) : undefined
    const today = isoDate(todayParts())
    const [shown, setShown] = useState(() => initialMonth(props.month, picked, events, todayParts()))
    const [focusDate, setFocusDate] = useState<string | null>(null)
    const grid = useRef<HTMLDivElement>(null)
    const weeks = monthGrid(shown.year, shown.month, events)
    const days = weeks.flat()
    const monthKey = isoMonth(shown.year, shown.month)
    // One day in the grid is tabbable: the picked day, else today, else the first day of the month.
    const tabbable = [picked, today, `${monthKey}-01`].find(d => d && days.some(c => c.date === d && c.inMonth))

    useEffect(() => {
      if (!focusDate) return
      grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus()
      setFocusDate(null)
    }, [focusDate, monthKey])

    const go = (delta: number) => setShown(s => addMonths(s.year, s.month, delta))
    const onKey = (date: string) => (e: KeyboardEvent) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
      const p = parseDate(date)!
      let target: string | null = null
      if (step) target = isoDate(addDays(p, step))
      else if (e.key === "Home") target = isoDate(addDays(p, -weekday(p)))
      else if (e.key === "End") target = isoDate(addDays(p, 6 - weekday(p)))
      else if (e.key === "PageUp" || e.key === "PageDown") {
        const m = addMonths(p.year, p.month, e.key === "PageUp" ? -1 : 1)
        target = isoDate({ ...m, day: Math.min(p.day, new Date(Date.UTC(m.year, m.month, 0)).getUTCDate()) })
      }
      if (!target) return
      e.preventDefault()
      const t = parseDate(target)!
      if (t.year !== shown.year || t.month !== shown.month) setShown({ year: t.year, month: t.month })
      setFocusDate(target)
    }

    const listed: CalendarEvent[] = picked ? events.filter(e => e.date === picked) : events.filter(e => e.date.startsWith(monthKey))
    return (
      <div data-slot="leaf-card-calendar" className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous month" onClick={() => go(-1)} className={NAV}>
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M7.5 3 4.5 6l3 3" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <div aria-live="polite" className="text-sm font-medium" data-slot="leaf-card-calendar-month">{monthTitle(shown.year, shown.month)}</div>
          <button type="button" aria-label="Next month" onClick={() => go(1)} className={NAV}>
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M4.5 3 7.5 6l-3 3" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
        <div ref={grid} role="grid" aria-label={monthTitle(shown.year, shown.month)} className="grid gap-0.5">
          <div role="row" className="grid grid-cols-7 gap-0.5">
            {WEEKDAYS.map(w => <div key={w.long} role="columnheader" aria-label={w.long} className="py-1 text-center text-xs text-muted-foreground">{w.short}</div>)}
          </div>
          {weeks.map((week, r) => (
            <div key={r} role="row" className="grid grid-cols-7 gap-0.5">
              {week.map(d => {
                const on = d.date === picked
                const count = d.events.length
                return (
                  <div key={d.date} role="gridcell" aria-selected={on}>
                    <button type="button" data-date={d.date} data-in-month={d.inMonth || undefined} data-today={d.date === today || undefined}
                      tabIndex={d.date === tabbable ? 0 : -1} disabled={streaming}
                      aria-label={`${dayTitle(d.date)}${count ? `, ${count} event${count > 1 ? "s" : ""}` : ""}`}
                      aria-pressed={on} onClick={() => field.setValue(d.date)} onKeyDown={onKey(d.date)}
                      className={cn("relative flex h-10 w-full flex-col items-center justify-center rounded-md text-sm tabular-nums outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring-a50 disabled:opacity-60",
                        on ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                        !d.inMonth && !on && "text-muted-foreground/50",
                        d.date === today && !on && "font-semibold text-primary")}>
                      {d.day}
                      {count > 0 && (
                        <span aria-hidden className="absolute bottom-1 flex gap-0.5">
                          {d.events.slice(0, 3).map(e => <span key={e.index} className={cn("size-1 rounded-full", on ? "bg-primary-foreground" : "bg-primary")} />)}
                        </span>
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {listed.length > 0 && (
          <ul data-slot="leaf-card-calendar-events" className="flex flex-col gap-1 border-t border-foreground-a10 pt-2" style={LIST_RESET}>
            {listed.map(e => (
              <li key={e.index} className="flex items-baseline gap-2 text-sm" style={ITEM_RESET}>
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{picked ? (e.time ?? "All day") : `${dayTitle(e.date, "short")}${e.time ? ` ${e.time}` : ""}`}</span>
                <span className="min-w-0">{e.title}</span>
              </li>
            ))}
          </ul>
        )}
        {picked && listed.length === 0 && <div className="border-t border-foreground-a10 pt-2 text-xs text-muted-foreground">Nothing on {dayTitle(picked, "short")}.</div>}
      </div>
    )
  },
})

const NAV = "flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring-a50"
