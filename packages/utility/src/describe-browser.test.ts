import assert from "node:assert/strict"
import test from "node:test"
import { describeBrowser } from "./describe-browser.ts"

const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"

test("names the browser a person would name", () => {
  assert.equal(describeBrowser(chrome), "Chrome 143")
  assert.equal(describeBrowser(`${chrome} Edg/143.0.3650.80`), "Edge 143")
  assert.equal(describeBrowser("Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0"), "Firefox 146")
  assert.equal(describeBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"), "Safari 26")
  assert.equal(describeBrowser("something else"), undefined)
})
