import type { MessageBlock } from "../types"
import { isEventBlock, isEventPart } from "./event-parts.ts"
import { stripHiddenMessageEnvelopes } from "./message-content.ts"

/** One message the person wrote, and how much work and text followed it. */
export interface TimelineItem {
  uid: string
  timestamp: string
  preview: string
  /** The first images of the message. */
  images: readonly string[]
  /** All the images it holds. */
  imageCount: number
  steps: number
  words: number
}

const PREVIEW_LENGTH = 200
const PREVIEW_IMAGES = 3
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)[^)]*\)/g

function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0
}

function personItem(block: MessageBlock): TimelineItem | null {
  if (block.role !== "user" || isEventBlock(block)) return null
  const text = stripHiddenMessageEnvelopes(block.parts.map(part => part.type === "text" ? part.content : "").join("\n"))
  const images: string[] = [...text.matchAll(MARKDOWN_IMAGE)].map(match => match[1]!)
  let attached = false
  for (const part of block.parts) {
    for (const image of part.images ?? []) images.push(`data:${image.mediaType};base64,${image.base64}`)
    for (const attachment of part.attachments ?? []) {
      attached = true
      if (attachment.kind === "image") images.push(attachment.downloadUrl)
    }
  }
  const preview = text.replace(MARKDOWN_IMAGE, " ").replace(/\s+/g, " ").trim().slice(0, PREVIEW_LENGTH)
  if (!preview && !images.length && !attached) return null
  return { uid: String(block.id), timestamp: block.timestamp, preview, images: images.slice(0, PREVIEW_IMAGES), imageCount: images.length, steps: 0, words: 0 }
}

interface BlockShare { mine: TimelineItem | null; steps: number; words: number }

// A streamed token replaces one block; the others keep their identity, so a long page is counted once.
const shares = new WeakMap<MessageBlock, BlockShare>()

function blockShare(block: MessageBlock): BlockShare {
  let share = shares.get(block)
  if (share) return share
  share = { mine: personItem(block), steps: 0, words: 0 }
  if (block.role === "assistant") {
    for (const part of block.parts) {
      if (part.type === "tool_use" && !isEventPart(part)) share.steps++
      else if (part.type === "text") share.words += countWords(part.content)
    }
  }
  shares.set(block, share)
  return share
}

/** The timeline of the loaded messages alone. */
export function timelineFromMessages(messages: readonly MessageBlock[]): TimelineItem[] {
  const items: TimelineItem[] = []
  for (const block of messages) {
    const { mine, steps, words } = blockShare(block)
    if (mine) { items.push({ ...mine }); continue }
    const current = items[items.length - 1]
    if (!current) continue
    current.steps += steps
    current.words += words
  }
  return items
}

/**
 * The whole conversation's timeline: `outline` is what the server derived from the full transcript,
 * `loaded` what is on this page. The loaded messages are contiguous up to the newest, so from the first
 * one both know, they decide which messages exist (a new one, or a rewound one the outline still has).
 */
export function mergeTimeline(outline: readonly TimelineItem[] | null, loaded: readonly TimelineItem[]): readonly TimelineItem[] {
  if (!outline?.length) return loaded
  if (!loaded.length) return outline
  const known = new Map(outline.map((item, index) => [item.uid, index]))
  const first = loaded.findIndex(item => known.has(item.uid))
  const start = first < 0 ? outline.length : known.get(loaded[first]!.uid)!
  return [...outline.slice(0, start), ...loaded.slice(Math.max(0, first)).map(item => {
    const index = known.get(item.uid)
    const counted = index === undefined ? undefined : outline[index]!
    // Whichever saw more: the page can lead the outline while an answer streams, or lack a turn's start.
    return counted ? { ...item, steps: Math.max(item.steps, counted.steps), words: Math.max(item.words, counted.words) } : item
  })]
}

export interface TimelineMark { top: number; height: number }
export interface TimelineLayout {
  marks: readonly TimelineMark[]
  /** Where each message's pointer area starts; it ends where the next one starts. */
  starts: readonly number[]
  height: number
}

/** The corner radius, one fixed number for every mark, so no mark is thinner than twice this. */
export const TIMELINE_RADIUS = 1
const THINNEST = TIMELINE_RADIUS * 2
const WIDEST_GAP = 5
const WORDS_PER_LINE = 12

/**
 * One mark per message. Thickness follows the logarithm of the steps and lines of text that followed, so 10,
 * 100 and 1,000 are each one notch apart and a night of work never crushes the rest. The gaps give way first
 * when the conversation is long, then the thickness; past that, every mark and gap shrinks to fit.
 */
export function layoutTimeline(items: readonly Pick<TimelineItem, "steps" | "words">[], room: number): TimelineLayout {
  const count = items.length
  if (!count || room <= 0) return { marks: [], starts: [], height: 0 }
  const extra = items.map(item => Math.max(0, Math.log10(Math.max(1, item.steps + item.words / WORDS_PER_LINE)) - 0.7) * 4)
  const total = extra.reduce((sum, value) => sum + value, 0)
  const gap = Math.min(WIDEST_GAP, Math.max(THINNEST, (room - total) / count - THINNEST))
  const squeeze = total > 0 ? Math.max(0, Math.min(1, (room - (gap + THINNEST) * count) / total)) : 1
  const scale = Math.min(1, room / ((gap + THINNEST) * count))
  const marks: TimelineMark[] = [], starts: number[] = []
  let top = 0
  for (const value of extra) {
    const height = (THINNEST + value * squeeze) * scale
    starts.push(top)
    marks.push({ top, height })
    top += height + gap * scale
  }
  return { marks, starts, height: top }
}

/** The message whose area holds `y`. */
export function timelineIndexAt(starts: readonly number[], y: number): number {
  let index = 0
  for (let i = 1; i < starts.length && starts[i]! <= y; i++) index = i
  return index
}

// A message gone to rests 16 px below the top, give or take its entrance animation: neither key counts it as ahead.
const RESTS_FROM = 0
const RESTS_TO = 32

/** Where the reader is: `tops` are the rendered messages' distances from the top of the view, null when not rendered. */
export function timelinePosition(tops: readonly (number | null)[], atEnd: boolean): number {
  if (atEnd) return tops.length - 1
  let position = -1
  tops.forEach((top, index) => { if (top !== null && top <= 40) position = index })
  if (position >= 0) return position
  // Nothing rendered is above the view, so the reader is after the last message that is not rendered yet.
  const firstRendered = tops.findIndex(top => top !== null)
  return firstRendered < 0 ? tops.length - 1 : Math.max(0, firstRendered - 1)
}

/** The message the "up" key goes to: the start of what is being read, then one further back each press. */
export function previousTimelineIndex(tops: readonly (number | null)[]): number {
  const firstRendered = tops.findIndex(top => top !== null)
  for (let index = tops.length - 1; index >= 0; index--) {
    const top = tops[index]
    if (top !== null && top !== undefined && top < RESTS_FROM) return index
    if (top === null && (firstRendered < 0 || index < firstRendered)) return index
  }
  return -1
}

/**
 * The message the "down" key goes to, or -1 for the end of the conversation. `detached`: what is loaded stops
 * before the end, so past its last message comes one that isn't loaded.
 */
export function nextTimelineIndex(tops: readonly (number | null)[], detached = false): number {
  const next = tops.findIndex(top => top !== null && top > RESTS_TO)
  if (next >= 0 || !detached) return next
  for (let index = tops.length - 1; index >= 0; index--) if (tops[index] !== null) return index + 1 < tops.length ? index + 1 : -1
  return -1
}
