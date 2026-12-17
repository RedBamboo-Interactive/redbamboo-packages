import { test } from "node:test"
import assert from "node:assert/strict"
import { SHARED_MEDIA_PLACEHOLDER, readSharedCard, sharedCardMediaResolver } from "./shared-card-data.ts"

test("a shared card's copied media win; public images load as written", () => {
  const resolve = sharedCardMediaResolver({
    "/api/assets/duck.jpg": "data:image/jpeg;base64,ZHVjaw==",
    "/shared-media/0": "data:image/png;base64,Z29vc2U=",
    "/shared-media/1": "data:image/svg+xml;base64,PHN2Zz4=",
  })
  assert.equal(resolve("/api/assets/duck.jpg"), "data:image/jpeg;base64,ZHVjaw==")
  assert.equal(resolve("/shared-media/0"), "data:image/png;base64,Z29vc2U=")
  assert.equal(resolve("https://images.example/turkey.jpg"), "https://images.example/turkey.jpg")
  assert.equal(resolve("/shared-media/1"), SHARED_MEDIA_PLACEHOLDER, "only raster images the share copied")
})

test("app paths and private hosts never make the viewer's browser ask for them", () => {
  const resolve = sharedCardMediaResolver(undefined)
  for (const src of [
    "/api/assets/missing.png",
    "/image-gen/jobs/j1/output",
    "http://127.0.0.1:18804/api/assets/a.png",
    "http://localhost:18800/x.png",
    "http://192.168.1.4/x.png",
    "http://10.1.2.3/x.png",
    "http://172.16.0.9/x.png",
    "http://169.254.1.1/x.png",
    "http://[::1]/x.png",
    "http://printer.local/x.png",
    "https://user:secret@images.example/x.png",
    "constructor",
  ]) assert.equal(resolve(src), SHARED_MEDIA_PLACEHOLDER, src)
})

test("a mount point's data reads safely", () => {
  const element = (value: string | null) => ({ getAttribute: () => value })
  assert.deepEqual(readSharedCard(element('{"source":"root = Card(\\"A\\", [])","blockKey":"6cdc58f0","state":{"$a":1},"media":{"/x":"data:image/png;base64,eA=="}}')),
    { source: 'root = Card("A", [])', blockKey: "6cdc58f0", state: { $a: 1 }, media: { "/x": "data:image/png;base64,eA==" } })
  assert.deepEqual(readSharedCard(element('{"source":"s","blockKey":"k","state":[1],"media":"x"}')), { source: "s", blockKey: "k", state: null, media: undefined })
  assert.equal(readSharedCard(element("not json")), null)
  assert.equal(readSharedCard(element('{"blockKey":"k"}')), null)
  assert.equal(readSharedCard(element(null)), null)
})
