import assert from "node:assert/strict"
import test from "node:test"
import type { MessageBlock, MessagePart } from "../types"
import {
  layoutTimeline, mergeTimeline, nextTimelineIndex, previousTimelineIndex, timelineFromMessages, timelineIndexAt, timelinePosition,
  TIMELINE_RADIUS, type TimelineItem,
} from "./conversation-timeline.ts"

const block = (id: string, role: MessageBlock["role"], ...parts: Partial<MessagePart>[]): MessageBlock => ({
  id, role, timestamp: "2026-12-29T09:00:00Z", parts: parts.map(part => ({ type: "text", content: "", ...part })),
})
const item = (uid: string, steps = 0, words = 0): TimelineItem =>
  ({ uid, timestamp: "", preview: uid, images: [], imageCount: 0, steps, words })

test("counts the steps and words between the person's messages, and never notes or events", () => {
  const items = timelineFromMessages([
    block("a0", "assistant", { content: "before anyone wrote" }),
    block("u1", "user", { content: "<nova-context x=\"1\">hidden</nova-context>\nFix   the\nmap ![m](/api/assets/m.png)" }),
    block("a1", "assistant", { type: "tool_use", toolName: "Read" }, { type: "tool_result" }, { content: "It is fixed now." }),
    block("event-n", "assistant", { type: "tool_use", toolName: "event:agent-note" }),
    block("note", "user", { type: "tool_use", toolName: "event:agent-note" }),
    block("empty", "user", { content: "<nova-context>only context</nova-context>" }),
    block("a2", "assistant", { type: "tool_use", toolName: "Edit" }),
    block("u2", "user", { attachments: [{ id: "f", kind: "file", name: "a.pdf", mediaType: "application/pdf", size: 1, downloadUrl: "/f" }] }),
  ])
  assert.deepEqual(items.map(({ uid, preview, images, steps, words }) => ({ uid, preview, images, steps, words })), [
    { uid: "u1", preview: "Fix the map", images: ["/api/assets/m.png"], steps: 2, words: 4 },
    { uid: "u2", preview: "", images: [], steps: 0, words: 0 },
  ])
})

test("the outline supplies what is not loaded, the page what the outline has not seen", () => {
  const outline = [item("u1", 900), item("u2", 40, 10), item("u3", 5)]
  const merged = mergeTimeline(outline, [item("u2", 3, 12), item("u3", 9), item("u4", 1)])
  assert.deepEqual(merged.map(({ uid, steps, words }) => [uid, steps, words]), [["u1", 900, 0], ["u2", 40, 12], ["u3", 9, 0], ["u4", 1, 0]])
  assert.deepEqual(mergeTimeline(null, [item("u4")]).map(i => i.uid), ["u4"])
  assert.deepEqual(mergeTimeline(outline, []).map(i => i.uid), ["u1", "u2", "u3"])
})

test("a rewound message leaves the timeline before the outline is read again", () => {
  const outline = [item("u1"), item("u2"), item("u3"), item("u4")]
  assert.deepEqual(mergeTimeline(outline, [item("u2"), item("u5")]).map(i => i.uid), ["u1", "u2", "u5"])
})

test("messages newer than everything in the outline are added after it", () => {
  assert.deepEqual(mergeTimeline([item("u1"), item("u2")], [item("u8"), item("u9")]).map(i => i.uid), ["u1", "u2", "u8", "u9"])
})

test("more work makes a thicker mark, and every mark fits its corner radius", () => {
  const { marks, height } = layoutTimeline([item("a"), item("b", 44), item("c", 4604)], 600)
  assert.equal(marks[0]!.height, TIMELINE_RADIUS * 2)
  assert.ok(marks[0]!.height < marks[1]!.height && marks[1]!.height < marks[2]!.height)
  assert.ok(marks[2]!.height < 20)
  assert.ok(height <= 600)
})

test("a long conversation still fits, in order and without overlaps", () => {
  for (const count of [2, 46, 150, 2000]) {
    const { marks, starts, height } = layoutTimeline(Array.from({ length: count }, (_, i) => item(`${i}`, (i * 37) % 1700)), 500)
    assert.ok(height <= 500.001, `${count}: ${height}`)
    for (let i = 1; i < count; i++) assert.ok(marks[i]!.top >= marks[i - 1]!.top + marks[i - 1]!.height)
    assert.equal(timelineIndexAt(starts, starts[count - 1]! + 0.01), count - 1)
  }
  assert.equal(timelineIndexAt([0, 7, 14], -20), 0)
  assert.equal(layoutTimeline([], 500).height, 0)
})

test("the reader's position, also between messages that are not rendered", () => {
  assert.equal(timelinePosition([null, -900, 20, 700], false), 2)
  assert.equal(timelinePosition([null, null, 300, 700], false), 1)
  assert.equal(timelinePosition([300, 700], false), 0)
  assert.equal(timelinePosition([null, null], false), 1)
  assert.equal(timelinePosition([-900, 100], true), 1)
})

test("up goes to the start of what is being read, then further back; down to the next one, then the end", () => {
  assert.equal(previousTimelineIndex([null, -900, -200, 700]), 2)
  assert.equal(previousTimelineIndex([null, -900, 16, 700]), 1)
  assert.equal(previousTimelineIndex([null, 16, 700]), 0)
  assert.equal(previousTimelineIndex([16, 700]), -1)
  assert.equal(previousTimelineIndex([null, null]), 1)
  // Loaded only up to the third of five: past it comes the fourth, not the end.
  assert.equal(nextTimelineIndex([null, -900, 16, null, null], true), 3)
  assert.equal(nextTimelineIndex([null, -900, 16, null, null]), -1)
  assert.equal(nextTimelineIndex([-900, 16], true), -1)
  assert.equal(nextTimelineIndex([null, 16, 700]), 2)
  assert.equal(nextTimelineIndex([null, -900, 16]), -1)
})
