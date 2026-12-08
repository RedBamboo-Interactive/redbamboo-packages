/*
 * leaf-cards@1 Map: places on an OpenStreetMap map the person can drag and zoom, with a list that names each place,
 * links it to Google Maps and, when the Agent names the map, lets the person pick one.
 *
 * No map library and no key: tiles are plain images placed by the Web Mercator maths in map-data.ts, so the card
 * stays a few kilobytes and follows the card tokens. The tiles are the only outside requests a card makes; they
 * load only once the map is near the screen and only for the area in view, with OpenStreetMap's attribution on it.
 */
import { defineComponent, reactive, useIsStreaming, useStateField } from "@openuidev/react-lang"
import { buttonVariants, cn } from "@redbamboo/ui"
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react"
import { z } from "zod/v4"
import { ITEM_RESET, LIST_RESET, optionClass } from "./card-shared"
import {
  OSM_COPYRIGHT_URL, TILE_SIZE, fitView, googleMapsUrl, mapPlaces, panBy, placeOffset, tilesFor, zoomAround,
  type Place, type View,
} from "./map-data"

const HEIGHT = 256
/** The width a server render assumes; the browser measures the real one. */
const SSR_WIDTH = 480
const PAN_STEP = 96
/** How far two fingers must spread or pinch before the map takes one zoom step. */
const PINCH_STEP = 1.6
/** What keeps its own click inside the map: no drag or double-click zoom starts there. */
/** The message's unlayered link rules (teal, underlined, break-all) would beat the button's utilities. */
const CTA_RESET = { color: "var(--color-foreground)", textDecoration: "none", wordBreak: "normal" } as const
const OWN_CLICK = "button, a, [data-slot=\"leaf-card-map-pin\"]"

export const MapCard = defineComponent({
  name: "Map",
  description: 'Places on a map the person can drag and zoom. places are [latitude, longitude] pairs in decimal degrees (up to 20), with titles parallel to them. The map frames every place; zoom (1 world … 18 street) sets how close it comes, though every place stays in view. Each place is listed under the map with a link to open it in Google Maps. Give it a name to let the person pick a place: the bound value is the picked title. Only use coordinates you are sure of.',
  props: z.object({
    places: z.array(z.array(z.number())),
    titles: z.array(z.string()).optional(),
    zoom: z.number().optional(),
    name: z.string().optional(),
    value: reactive(z.string().optional()),
  }),
  component: ({ props }) => <MapView points={props.places} titles={props.titles} zoom={props.zoom} name={props.name} value={props.value} />,
})

function MapView({ points, titles, zoom, name, value }: { points: unknown; titles: unknown; zoom?: number; name?: string; value: unknown }) {
  const field = useStateField(name ?? "", value)
  const streaming = useIsStreaming()
  const places = useMemo(() => mapPlaces(points, titles), [points, titles])
  const pickable = Boolean(name)
  const picked = pickable && typeof field.value === "string" ? field.value : undefined
  const [shownIndex, setShownIndex] = useState<number | null>(null)
  const active = (p: Place) => (pickable ? p.title === picked : p.index === shownIndex)

  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(SSR_WIDTH)
  const [moved, setMoved] = useState<View | null>(null)
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () => setWidth(Math.max(1, Math.round(el.clientWidth)))
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // Tiles are requested only once the map comes near the screen: a map far back in a conversation fetches nothing.
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const el = frame.current
    if (!el || typeof IntersectionObserver === "undefined") { setOnScreen(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setOnScreen(true); observer.disconnect() }
    }, { rootMargin: "200px" })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const fitted = fitView(places, width, HEIGHT, zoom)
  const view = moved ?? fitted
  const tiles = onScreen ? tilesFor(view, width, HEIGHT) : []
  const move = (next: (v: View) => View) => setMoved(v => next(v ?? fitted))
  const zoomBy = (delta: number, px = 0, py = 0) => move(v => zoomAround(v, delta, px, py))
  const showPlace = (p: Place) => move(v => ({ lat: p.lat, lon: p.lon, zoom: v.zoom }))
  const choose = (p: Place) => {
    showPlace(p)
    if (pickable) { if (!streaming) field.setValue(p.title) } else setShownIndex(p.index)
  }

  // Dragging pans; two fingers spreading or pinching zoom one step at a time. Pins and controls keep their clicks.
  const pointers = useRef(new globalThis.Map<number, { x: number; y: number }>())
  const pinch = useRef<number | null>(null)
  const spread = () => {
    const [a, b] = [...pointers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.pointerType === "mouse" && e.button !== 0) || (e.target as HTMLElement).closest(OWN_CLICK)) return
    // Capture keeps a drag going past the frame; a pointer the browser no longer tracks cannot be captured.
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the drag still works inside the frame */ }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    pinch.current = pointers.current.size === 2 ? spread() : null
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId)
    if (!last) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2) {
      const now = spread()
      if (pinch.current && now / pinch.current >= PINCH_STEP) { zoomBy(1); pinch.current = now }
      else if (pinch.current && pinch.current / now >= PINCH_STEP) { zoomBy(-1); pinch.current = now }
      return
    }
    move(v => panBy(v, e.clientX - last.x, e.clientY - last.y))
  }
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    pinch.current = pointers.current.size === 2 ? spread() : null
  }
  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(OWN_CLICK)) return
    const rect = e.currentTarget.getBoundingClientRect()
    zoomBy(e.shiftKey ? -1 : 1, e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const pan = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] }[e.key]
    if (pan) move(v => panBy(v, pan[0]!, pan[1]!))
    else if (e.key === "+" || e.key === "=") zoomBy(1)
    else if (e.key === "-" || e.key === "_") zoomBy(-1)
    else if (e.key === "0") setMoved(null)
    else return
    e.preventDefault()
  }

  const hintId = useId()
  const label = places.length === 1 ? `Map of ${places[0]!.title}` : `Map of ${places.length} places`
  const number = new globalThis.Map(places.map((p, i) => [p.index, i + 1]))

  return (
    <div data-slot="leaf-card-map" className="flex flex-col gap-2">
      <div ref={frame} role="region" aria-roledescription="map" aria-label={label} aria-describedby={hintId} tabIndex={0}
        data-slot="leaf-card-map-frame" data-zoom={view.zoom}
        className="relative touch-none select-none overflow-hidden rounded-lg bg-muted outline-none ring-1 ring-foreground-a10 focus-visible:ring-3 focus-visible:ring-ring-a50 cursor-grab active:cursor-grabbing"
        style={{ height: HEIGHT }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
        onDoubleClick={onDoubleClick} onKeyDown={onKeyDown}>
        <span id={hintId} className="sr-only">Arrow keys move the map, plus and minus zoom, 0 shows every place again.</span>
        <div aria-hidden className="pointer-events-none absolute inset-0 dark:[filter:brightness(.8)_contrast(1.08)_saturate(.85)]">
          {tiles.map(t => (
            <img key={t.key} src={t.url} alt="" draggable={false} data-slot="leaf-card-map-tile"
              className="absolute max-w-none select-none" width={TILE_SIZE} height={TILE_SIZE}
              style={{ left: t.left, top: t.top, width: TILE_SIZE, height: TILE_SIZE }}
              onError={e => { e.currentTarget.style.visibility = "hidden" }} />
          ))}
        </div>
        {places.map(p => {
          const at = placeOffset(p, view, width, HEIGHT)
          if (at.left < -24 || at.left > width + 24 || at.top < -24 || at.top > HEIGHT + 24) return null
          const on = active(p)
          return (
            <span key={p.index} aria-hidden title={p.title} data-slot="leaf-card-map-pin" data-active={on || undefined}
              className={cn(
                "absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground tabular-nums shadow-md ring-2 ring-background transition-[width,height,box-shadow]",
                on ? "z-10 size-8 text-sm shadow-[0_0_0_5px_color-mix(in_oklab,var(--color-primary)_35%,transparent)]" : "size-6 text-xs",
                !(pickable && streaming) && "cursor-pointer",
              )}
              style={{ left: at.left, top: at.top }}
              onPointerDown={e => e.stopPropagation()}
              onClick={() => choose(p)}>
              {number.get(p.index)}
            </span>
          )
        })}
        <div className="absolute right-2 top-2 flex flex-col gap-1">
          <MapButton label="Zoom in" onClick={() => zoomBy(1)} disabled={view.zoom >= 18}><path d="M8 3v10M3 8h10" /></MapButton>
          <MapButton label="Zoom out" onClick={() => zoomBy(-1)} disabled={view.zoom <= 1}><path d="M3 8h10" /></MapButton>
          {moved && (
            <MapButton label={places.length > 1 ? "Show every place" : "Back to the place"} onClick={() => setMoved(null)}>
              <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
            </MapButton>
          )}
        </div>
        <a href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer" data-slot="leaf-card-map-attribution"
          className="absolute bottom-0 right-0 rounded-tl-md bg-background/85 px-1.5 py-0.5 text-[0.6875rem] leading-tight text-muted-foreground"
          style={{ color: "var(--color-muted-foreground)", textDecoration: "none", wordBreak: "normal" }}>
          © OpenStreetMap
        </a>
      </div>
      {places.length > 0 && (
        <ol role={pickable ? "radiogroup" : undefined} aria-label={pickable ? "Places" : undefined} data-slot="leaf-card-map-places"
          className="flex flex-col gap-0.5" style={LIST_RESET}>
          {places.map(p => {
            const on = active(p)
            return (
              <li key={p.index} className="flex items-center gap-2" style={ITEM_RESET}>
                {pickable
                  ? (
                    <button type="button" role="radio" aria-checked={on} disabled={streaming} onClick={() => choose(p)}
                      className={cn(optionClass(on), "flex min-w-0 flex-1 items-center gap-2 text-left")}>
                      <PlaceNumber n={number.get(p.index)!} on={on} /><span className="truncate">{p.title}</span>
                    </button>
                  )
                  : (
                    <button type="button" aria-label={`Show ${p.title} on the map`} aria-pressed={on} onClick={() => choose(p)}
                      className={cn(optionClass(false), "flex min-w-0 flex-1 items-center gap-2 text-left text-foreground", on && "bg-muted")}>
                      <PlaceNumber n={number.get(p.index)!} on={on} /><span className="truncate">{p.title}</span>
                    </button>
                  )}
                <a href={googleMapsUrl(p)} target="_blank" rel="noopener noreferrer" data-slot="leaf-card-map-link"
                  aria-label={`Open ${p.title} in Google Maps`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}
                  style={CTA_RESET}>
                  <svg data-icon="inline-start" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M8 14.5s4.5-4.2 4.5-8a4.5 4.5 0 0 0-9 0c0 3.8 4.5 8 4.5 8Z" /><circle cx="8" cy="6.5" r="1.6" />
                  </svg>
                  Google Maps
                  <svg data-icon="inline-end" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-3 opacity-60">
                    <path d="M6 3.5h6.5V10M12.5 3.5 4 12" />
                  </svg>
                </a>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

function PlaceNumber({ n, on }: { n: number; on: boolean }) {
  return (
    <span aria-hidden className={cn(
      "flex size-5 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-medium tabular-nums",
      on ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
    )}>{n}</span>
  )
}

function MapButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className="flex size-8 items-center justify-center rounded-md bg-background/90 text-foreground shadow-sm ring-1 ring-foreground-a10 outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring-a50 disabled:opacity-40">
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>{children}</svg>
    </button>
  )
}
