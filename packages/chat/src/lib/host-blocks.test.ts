import { test } from "node:test"
import assert from "node:assert/strict"
import { fencedBlockLanguage, type HastElementLike } from "./host-blocks.ts"
import { codeBlockSource } from "./chat-actions.ts"

const pre = (className: unknown, text = "done ad7278d0: shipped\n"): HastElementLike => ({
  type: "element",
  tagName: "pre",
  children: [{ type: "element", tagName: "code", properties: { className }, children: [{ type: "text", value: text }] }],
})

test("a fenced block's language comes from its code element's language class", () => {
  assert.equal(fencedBlockLanguage(pre(["language-nova-report"])), "nova-report")
  assert.equal(fencedBlockLanguage(pre(["hljs", "language-Nova-Report"])), "nova-report")
  assert.equal(fencedBlockLanguage(pre("language-nova-report hljs")), "nova-report")
})

test("blocks without a language, or with an empty one, have none", () => {
  assert.equal(fencedBlockLanguage(pre(undefined)), null)
  assert.equal(fencedBlockLanguage(pre(["hljs"])), null)
  assert.equal(fencedBlockLanguage(pre(["language-"])), null)
  assert.equal(fencedBlockLanguage(undefined), null)
  assert.equal(fencedBlockLanguage({ type: "element", tagName: "pre", children: [{ type: "text", value: "x" }] }), null)
})

test("the host gets the authored source, as Code Copy does", () => {
  assert.equal(codeBlockSource(pre(["language-nova-report"], "title: Morning\ndone ad7278d0: shipped\n")), "title: Morning\ndone ad7278d0: shipped")
})

test("a block key depends only on the authored source", async () => {
  const { hostBlockKey } = await import("./host-blocks.ts")
  const a = hostBlockKey('root = Card("A", [])\n')
  assert.match(a, /^[0-9a-f]{8}$/)
  assert.equal(hostBlockKey('root = Card("A", [])'), a, "trailing whitespace does not change the key")
  assert.equal(hostBlockKey('root = Card("A", [])\r\n'), a, "line endings do not change the key")
  assert.notEqual(hostBlockKey('root = Card("B", [])'), a)
})

test("only provider-minted message ids can key stored state", async () => {
  const { stableMessageKey } = await import("./host-blocks.ts")
  assert.equal(stableMessageKey("6f1c2a9e-1111-4c4c-9d9d-123456789abc"), "6f1c2a9e-1111-4c4c-9d9d-123456789abc")
  assert.equal(stableMessageKey("6f1c2a9e:segment:2"), "6f1c2a9e:segment:2")
  assert.equal(stableMessageKey("assistant-1765150000000"), undefined)
  assert.equal(stableMessageKey("db-4211"), undefined)
  assert.equal(stableMessageKey(undefined), undefined)
})
