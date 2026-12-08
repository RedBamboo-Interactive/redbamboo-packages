/*
 * Map maths for leaf-cards: Web Mercator ("slippy map") projection, framing, panning, zooming and the tiles that
 * cover a view. Pure functions on plain numbers, so the card stays a thin layer and the maths is unit tested.
 *
 * Tiles come from OpenStreetMap's standard tile server. Its usage policy asks for visible attribution, a normal
 * browser Referer (so no referrerpolicy override) and no bulk or prefetch downloads: a card loads only the tiles in
 * view, and the browser caches them.
 */

export const TILE_SIZE = 256
export const MIN_ZOOM = 1
export const MAX_ZOOM = 18
/** How close a framed view of several places may come, so two nearby places do not frame a single building. */
export const FIT_MAX_ZOOM = 16
/** A single place opens at street level. */
export const SINGLE_PLACE_ZOOM = 15
export const MAX_PLACES = 20
const MAX_LAT = 85.05112878

export interface Place { lat: number; lon: number; title: string; index: number }
export interface View { lat: number; lon: number; zoom: number }
export interface Tile { key: string; url: string; left: number; top: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const worldSize = (zoom: number) => TILE_SIZE * 2 ** zoom
export const clampZoom = (zoom: number) => clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM)
const wrapLon = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180

/** Parallel [lat, lon] pairs and titles into places; anything that is not a real coordinate is dropped. */
export function mapPlaces(points: unknown, titles: unknown): Place[] {
  const ps = Array.isArray(points) ? points : []
  const ts = Array.isArray(titles) ? titles : []
  const out: Place[] = []
  ps.forEach((p, index) => {
    if (out.length >= MAX_PLACES || !Array.isArray(p) || p.length < 2) return
    const [lat, lon] = [Number(p[0]), Number(p[1])]
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return
    out.push({ lat, lon, title: ts[index] == null || ts[index] === "" ? `Place ${index + 1}` : String(ts[index]), index })
  })
  return out
}

/** World pixel coordinates of a coordinate at a zoom level. */
export function project(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const size = worldSize(zoom)
  const phi = (clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + Math.sin(phi)) / (1 - Math.sin(phi))) / (4 * Math.PI)) * size,
  }
}

export function unproject(x: number, y: number, zoom: number): { lat: number; lon: number } {
  const size = worldSize(zoom)
  const n = Math.PI - (2 * Math.PI * y) / size
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lon: wrapLon((x / size) * 360 - 180) }
}

/**
 * The view that shows every place with some room around it: the closest zoom at which they fit, centred on their
 * bounds. One place opens at street level (or at an explicit zoom), none shows the world. With several places an
 * explicit zoom is how close the map may come: the Agent cannot know the screen, so no zoom pushes a place out of view.
 */
export function fitView(places: Place[], width: number, height: number, zoom?: number, pad = 40): View {
  if (places.length === 0) return { lat: 20, lon: 0, zoom: clampZoom(zoom ?? MIN_ZOOM) }
  const lats = places.map(p => p.lat)
  const lons = places.map(p => p.lon)
  const centre = (z: number) => {
    const a = project(Math.max(...lats), Math.min(...lons), z)
    const b = project(Math.min(...lats), Math.max(...lons), z)
    return { ...unproject((a.x + b.x) / 2, (a.y + b.y) / 2, z), w: b.x - a.x, h: b.y - a.y }
  }
  if (places.length === 1) return { lat: places[0]!.lat, lon: places[0]!.lon, zoom: zoom != null ? clampZoom(zoom) : SINGLE_PLACE_ZOOM }
  for (let z = zoom != null ? Math.min(clampZoom(zoom), MAX_ZOOM) : FIT_MAX_ZOOM; z > MIN_ZOOM; z--) {
    const c = centre(z)
    if (c.w <= Math.max(width - 2 * pad, 1) && c.h <= Math.max(height - 2 * pad, 1)) return { lat: c.lat, lon: c.lon, zoom: z }
  }
  const c = centre(MIN_ZOOM)
  return { lat: c.lat, lon: c.lon, zoom: MIN_ZOOM }
}

/** Move the view by a screen distance: dragging right (dx > 0) shows what lies to the west. */
export function panBy(view: View, dx: number, dy: number): View {
  const c = project(view.lat, view.lon, view.zoom)
  const size = worldSize(view.zoom)
  const next = unproject(c.x - dx, clamp(c.y - dy, 0, size), view.zoom)
  return { ...next, zoom: view.zoom }
}

/** Zoom by whole steps, keeping the point at (px, py) from the view's centre where it is on screen. */
export function zoomAround(view: View, delta: number, px = 0, py = 0): View {
  const zoom = clampZoom(view.zoom + delta)
  if (zoom === view.zoom) return view
  const c = project(view.lat, view.lon, view.zoom)
  const anchor = unproject(c.x + px, c.y + py, view.zoom)
  const a = project(anchor.lat, anchor.lon, zoom)
  return { ...unproject(a.x - px, a.y - py, zoom), zoom }
}

/** Where a place sits in a view of the given size, in pixels from the top left; the nearest copy of the world wins. */
export function placeOffset(place: Place, view: View, width: number, height: number): { left: number; top: number } {
  const c = project(view.lat, view.lon, view.zoom)
  const p = project(place.lat, place.lon, view.zoom)
  const size = worldSize(view.zoom)
  let dx = p.x - c.x
  dx -= Math.round(dx / size) * size
  return { left: width / 2 + dx, top: height / 2 + (p.y - c.y) }
}

export const tileUrl = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`

/** The tiles covering a view, positioned from its top left. Rows above and below the world are left out. */
export function tilesFor(view: View, width: number, height: number): Tile[] {
  const z = view.zoom
  const n = 2 ** z
  const c = project(view.lat, view.lon, z)
  const x0 = c.x - width / 2
  const y0 = c.y - height / 2
  const tiles: Tile[] = []
  for (let ty = Math.floor(y0 / TILE_SIZE); ty <= Math.floor((y0 + height - 1) / TILE_SIZE); ty++) {
    if (ty < 0 || ty >= n) continue
    for (let tx = Math.floor(x0 / TILE_SIZE); tx <= Math.floor((x0 + width - 1) / TILE_SIZE); tx++) {
      const wx = ((tx % n) + n) % n
      tiles.push({ key: `${z}/${tx}/${ty}`, url: tileUrl(z, wx, ty), left: Math.round(tx * TILE_SIZE - x0), top: Math.round(ty * TILE_SIZE - y0) })
    }
  }
  return tiles
}

const coord = (v: number) => String(Math.round(v * 1e6) / 1e6)

/** Opens the place in Google Maps (its public search URL, no key). */
export const googleMapsUrl = (place: Pick<Place, "lat" | "lon">) =>
  `https://www.google.com/maps/search/?api=1&query=${coord(place.lat)},${coord(place.lon)}`

export const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright"
