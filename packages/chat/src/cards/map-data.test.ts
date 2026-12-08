import { test } from "node:test"
import assert from "node:assert/strict"
import {
  MAX_PLACES, fitView, googleMapsUrl, mapPlaces, panBy, placeOffset, project, tilesFor, unproject, zoomAround,
} from "./map-data.ts"

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`)

test("places keep real coordinates with their titles and drop the rest", () => {
  const places = mapPlaces([[46.5197, 6.6323], [91, 0], ["46.2", "6.14"], [1], "x", [0, 181], [NaN, 2]], ["Lausanne", "bad", "Genève"])
  assert.deepEqual(places.map(p => [p.title, p.lat, p.lon, p.index]), [["Lausanne", 46.5197, 6.6323, 0], ["Genève", 46.2, 6.14, 2]])
  assert.equal(mapPlaces([[0, 0]], [])[0]!.title, "Place 1")
  assert.equal(mapPlaces(Array.from({ length: 30 }, () => [1, 1]), []).length, MAX_PLACES)
})

test("Web Mercator matches the slippy map tile scheme", () => {
  // The OSM wiki's tile formula, written out independently: x = (lon+180)/360·2^z, y = (1 − ln(tan φ + sec φ)/π)/2·2^z.
  const osmTile = (lat: number, lon: number, z: number) => {
    const r = (lat * Math.PI) / 180
    return [Math.floor(((lon + 180) / 360) * 2 ** z), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)]
  }
  for (const [lat, lon, z] of [[46.5197, 6.6323, 13], [-33.8568, 151.2153, 15], [64.1466, -21.9426, 9]] as const) {
    const p = project(lat, lon, z)
    assert.deepEqual([Math.floor(p.x / 256), Math.floor(p.y / 256)], osmTile(lat, lon, z), `${lat},${lon} at ${z}`)
  }
  const p = project(46.5197, 6.6323, 13)
  const back = unproject(p.x, p.y, 13)
  near(back.lat, 46.5197); near(back.lon, 6.6323)
  assert.deepEqual(project(0, 0, 1), { x: 256, y: 256 })
})

test("framing: one place at street level, several at the closest zoom that fits; a zoom caps closeness but never hides a place", () => {
  const one = mapPlaces([[46.5197, 6.6323]], ["Lausanne"])
  assert.deepEqual(fitView(one, 480, 256), { lat: 46.5197, lon: 6.6323, zoom: 15 })
  const lake = mapPlaces([[46.5197, 6.6323], [46.2044, 6.1432], [46.4312, 6.9107]], [])
  const v = fitView(lake, 480, 256)
  for (const p of lake) {
    const o = placeOffset(p, v, 480, 256)
    assert.ok(o.left >= 40 - 1 && o.left <= 440 + 1 && o.top >= 40 - 1 && o.top <= 216 + 1, `${p.lat},${p.lon} inside the padded frame`)
  }
  const closer = { ...v, zoom: v.zoom + 1 }
  assert.ok(lake.some(p => { const o = placeOffset(p, closer, 480, 256); return o.left < 40 || o.left > 440 || o.top < 40 || o.top > 216 }), "one step closer no longer fits")
  assert.equal(fitView(lake, 480, 256, 5).zoom, 5, "a wider zoom is kept")
  assert.equal(fitView(lake, 480, 256, 14).zoom, v.zoom, "a closer zoom than fits is held back")
  assert.equal(fitView(one, 480, 256, 17).zoom, 17, "one place takes its zoom as given")
  assert.equal(fitView(one, 480, 256, 40).zoom, 18)
  assert.equal(fitView([], 480, 256).zoom, 1)
})

test("panning and zooming keep the right point still", () => {
  const v = { lat: 46.5, lon: 6.6, zoom: 12 }
  const moved = panBy(v, 100, 0)
  assert.ok(moved.lon < v.lon, "dragging right shows the west")
  const back = panBy(moved, -100, 0)
  near(back.lat, v.lat); near(back.lon, v.lon)
  const z = zoomAround(v, 1, 120, -40)
  assert.equal(z.zoom, 13)
  const before = project(v.lat, v.lon, 12)
  const anchor = unproject(before.x + 120, before.y - 40, 12)
  const after = placeOffset({ ...anchor, title: "", index: 0 }, z, 480, 256)
  near(after.left, 240 + 120, 1e-3); near(after.top, 128 - 40, 1e-3)
  assert.equal(zoomAround({ ...v, zoom: 18 }, 1).zoom, 18)
})

test("tiles cover the view, wrap around the date line and skip rows off the world", () => {
  const tiles = tilesFor({ lat: 46.5197, lon: 6.6323, zoom: 13 }, 480, 256)
  assert.ok(tiles.length >= 2 * 2 && tiles.length <= 3 * 3)
  assert.ok(tiles.every(t => /^https:\/\/tile\.openstreetmap\.org\/13\/\d+\/\d+\.png$/.test(t.url)))
  assert.ok(tiles.some(t => t.left <= 0) && tiles.some(t => t.left + 256 >= 480), "covers the width")
  assert.ok(tiles.some(t => t.top <= 0) && tiles.some(t => t.top + 256 >= 256), "covers the height")
  const pacific = tilesFor({ lat: 0, lon: 179.99, zoom: 2 }, 480, 256)
  assert.ok(pacific.some(t => t.url.includes("/2/0/")) && pacific.some(t => t.url.includes("/2/3/")), "both sides of the date line")
  assert.ok(tilesFor({ lat: 85, lon: 0, zoom: 1 }, 480, 256).every(t => /\/1\/\d\/[01]\.png$/.test(t.url)))
})

test("Google Maps links carry the coordinate and nothing else", () => {
  assert.equal(googleMapsUrl({ lat: 46.51970123, lon: 6.6323 }), "https://www.google.com/maps/search/?api=1&query=46.519701,6.6323")
})
