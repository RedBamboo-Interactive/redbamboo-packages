import type { MessageBlock, MessagePart, TurnOrigin } from "../types"
import { TURN_ORIGIN_KEY, turnOriginOf } from "./background-work.ts"
import { isEventBlock, isEventPart } from "./event-parts.ts"
import { filterFriezeParts, type FriezeMarkerVisibility } from "./frieze-markers.ts"

/** A turn-origin marker drawn inside an activity frieze, before `parts[before]`. */
export interface ActivityTurnOrigin {
  /** Index into the row's parts; equal to `parts.length` when nothing follows it. */
  before: number
  origin: TurnOrigin
  /** The originating turn's identity (its messageUid when known). */
  turnKey: string
}

export interface ActivityTimelineRow {
  key: string
  /** `event-row` is one event part the host draws itself; only hosts that ask get one. */
  kind: "activity" | "message" | "event-row"
  block: MessageBlock
  /** Original message indexes contributing parts to this rendered row. */
  sourceIndices: number[]
  /** Remove the normal inter-message gap when the next row continues a source block. */
  compactAfter: boolean
  /** Message-level actions belong to the final content row of an original block. */
  ownsActions: boolean
  /** Sender identity belongs to the first content row of an original block. */
  ownsSender: boolean
  /** Turns that start inside this activity row, positioned among its parts. */
  turnOrigins?: ActivityTurnOrigin[]
  /** Named results are looked up in the turn, even when the call and result draw in different rows. */
  toolResults?: ReadonlyMap<MessagePart, MessagePart>
}

function isVisibleContent(part: MessagePart): boolean {
  if (part.type === "audio" || part.type === "image") return true
  if (part.type !== "text") return false
  return !!(
    part.content.trim()
    || part.images?.length
    || part.attachments?.length
  )
}

export function messageProviderName(provider: string): string {
  if (provider === "claude-code") return "Claude Code"
  if (provider === "codex") return "Codex"
  if (provider === "opencode") return "OpenCode"
  return provider
}

function isProviderActivity(part: MessagePart): boolean {
  return !isEventPart(part) && part.type !== "tool_result" && (part.type !== "text" || isVisibleContent(part))
}

export function activityProviderBefore(blocks: readonly MessageBlock[], index: number): string | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const block = blocks[i]
    if (block.role === "assistant" && block.provider && block.parts.some(isProviderActivity)) return block.provider
  }
}

function uniqueIndexes(indexes: number[]): number[] {
  return [...new Set(indexes)]
}

/**
 * A native tool ID is meaningful within its logical turn and provider. Match
 * successive occurrences in transcript order when a provider reuses an ID.
 * An ambient block can interrupt the turn without ending it.
 */
function pairNamedToolResults(blocks: readonly MessageBlock[]) {
  const byCall = new Map<MessagePart, MessagePart>()
  const paired = new Set<MessagePart>()
  const pending = new Map<string, { calls: MessagePart[]; head: number }>()
  let turn: string | undefined
  let provider: string | undefined
  for (const block of blocks) {
    if (block.role === "user") {
      pending.clear()
      turn = undefined
      continue
    }
    if (isEventBlock(block)) continue
    const turnKey = typeof block.metadata?.messageUid === "string" ? block.metadata.messageUid : block.id
    if (turnKey !== turn || (provider && block.provider && block.provider !== provider)) {
      pending.clear()
      turn = turnKey
      provider = block.provider
    } else if (block.provider) {
      provider = block.provider
    }
    for (const part of block.parts) {
      const id = part.toolUseId
      if (!id) continue
      if (part.type === "tool_use" && !isEventPart(part)) {
        const queue = pending.get(id)
        if (queue) queue.calls.push(part)
        else pending.set(id, { calls: [part], head: 0 })
      } else if (part.type === "tool_result") {
        const queue = pending.get(id)
        if (!queue) continue
        byCall.set(queue.calls[queue.head++], part)
        paired.add(part)
        if (queue.head === queue.calls.length) pending.delete(id)
      }
    }
  }
  return { byCall, paired }
}

function withoutTurnOrigin(block: MessageBlock): MessageBlock {
  if (!block.metadata || !(TURN_ORIGIN_KEY in block.metadata)) return block
  const { [TURN_ORIGIN_KEY]: _origin, ...metadata } = block.metadata
  return { ...block, metadata }
}

/**
 * Project canonical conversation blocks into visual timeline rows.
 *
 * Events, thinking, tool calls, results and errors share one activity frieze.
 * Persisted message boundaries are deliberately irrelevant to that frieze:
 * only visible conversational content flushes it. The canonical blocks remain
 * untouched for stream targeting, persistence, metadata and reactions.
 *
 * A turn origin (what woke a self-started turn) is turn-level, not segment-level:
 * it joins the frieze once, at the turn's chronological start, and is stripped
 * from the content rows the turn is split into.
 *
 * `isMarkerShown` hides frieze markers for display only: a hidden marker (and
 * the result its call owns) leaves its row, and a row left with nothing to draw
 * is not emitted, so it leaves no empty padded frieze behind. Row keys keep the
 * anchor of the unfiltered run, so toggling a preference does not remount rows.
 */
export function projectActivityTimeline(
  blocks: MessageBlock[],
  indexOffset = 0,
  isEventRow?: (part: MessagePart) => boolean,
  isMarkerShown?: FriezeMarkerVisibility,
  previousProvider?: string,
  waitingMarkers: readonly MessagePart[] = [],
  canonicalBlocks: readonly MessageBlock[] = blocks,
): ActivityTimelineRow[] {
  const toolResults = pairNamedToolResults(canonicalBlocks)
  const rows: ActivityTimelineRow[] = []
  let activityParts: MessagePart[] = []
  let activitySources: number[] = []
  // Parallel to activityParts; activitySources also holds origin blocks.
  let activityPartSources: number[] = []
  let activityOriginSources: number[] = []
  let activityFirstBlock: MessageBlock | null = null
  let activityLastBlock: MessageBlock | null = null
  let activityAnchor: string | null = null
  let activityOrigins: ActivityTurnOrigin[] = []
  const placedOrigins = new Set<string>()

  const resetActivity = () => {
    activityParts = []
    activityOrigins = []
    activitySources = []
    activityPartSources = []
    activityOriginSources = []
    activityFirstBlock = null
    activityLastBlock = null
    activityAnchor = null
  }

  const flushActivity = () => {
    if ((!activityParts.length && !activityOrigins.length) || !activityFirstBlock || !activityLastBlock || !activityAnchor) return
    let parts = activityParts
    let origins = activityOrigins
    let sources = activitySources
    if (isMarkerShown) {
      const visible = filterFriezeParts(activityParts, isMarkerShown, true)
      // An origin keeps its place: before the first kept part at or after it.
      origins = activityOrigins.map(entry => ({ ...entry, before: visible.kept.filter(index => index < entry.before).length }))
      parts = visible.parts
      // Sources follow what is drawn; an origin's own block stays a source.
      sources = [...activityOriginSources, ...visible.kept.flatMap(index => activityPartSources[index] === undefined ? [] : [activityPartSources[index]])]
        .sort((a, b) => a - b)
    }
    if (!parts.some(part => part.type !== "tool_result" || part.toolInputRef || part.toolResultRef) && !origins.length) {
      resetActivity()
      return
    }
    const sourceIndices = uniqueIndexes(sources)
    rows.push({
      // Anchor the React identity to the first canonical part in this activity
      // run. Appending activity or inserting an unrelated earlier row must not
      // remount the frieze and replay its entrance animation.
      key: `activity:${activityAnchor}`,
      kind: "activity",
      block: {
        id: `activity:${activityAnchor}`,
        role: "assistant",
        parts,
        timestamp: activityFirstBlock.timestamp,
        senderAgentId: activityLastBlock.senderAgentId,
      },
      sourceIndices,
      compactAfter: false,
      ownsActions: false,
      ownsSender: false,
      ...(origins.length ? { turnOrigins: origins } : {}),
      toolResults: toolResults.byCall,
    })
    resetActivity()
  }

  for (let localIndex = 0; localIndex < blocks.length; localIndex++) {
    const block = blocks[localIndex]
    const sourceIndex = indexOffset + localIndex

    // User messages are always conversational boundaries, including context
    // cards and attachment-only messages whose text happens to be empty.
    if (block.role === "user") {
      flushActivity()
      rows.push({
        key: `message:${block.id}`,
        kind: "message",
        block,
        sourceIndices: [sourceIndex],
        compactAfter: false,
        ownsActions: true,
        ownsSender: true,
      })
      continue
    }

    // Continuation segments of one turn share its messageUid; mark it once.
    const origin = turnOriginOf(block)
    const turnKey = typeof block.metadata?.messageUid === "string" ? block.metadata.messageUid : block.id
    if (origin && !placedOrigins.has(turnKey)) {
      placedOrigins.add(turnKey)
      activityFirstBlock ??= block
      // Same anchor the block's own leading activity part would take, so an
      // origin learned late (closing status) does not remount the row.
      activityAnchor ??= `${block.id}:0`
      activityLastBlock = block
      activityOrigins.push({ before: activityParts.length, origin, turnKey })
      activityOriginSources.push(sourceIndex)
      activitySources.push(sourceIndex)
    }
    const contentBlock = withoutTurnOrigin(block)
    const provider = block.role === "assistant" ? block.provider : undefined

    let contentParts: MessagePart[] = []
    let contentSegment = 0

    const flushContent = () => {
      if (!contentParts.length) return
      rows.push({
        key: `message:${block.id}:${contentSegment++}`,
        kind: "message",
        block: { ...contentBlock, parts: contentParts },
        sourceIndices: [sourceIndex],
        compactAfter: false,
        ownsActions: false,
        ownsSender: false,
      })
      contentParts = []
    }

    for (let partIndex = 0; partIndex < block.parts.length; partIndex++) {
      const part = block.parts[partIndex]
      if (provider && provider !== previousProvider && isProviderActivity(part)) {
        if (previousProvider) {
          activityFirstBlock ??= block
          activityAnchor ??= `${block.id}:${partIndex}`
          activityLastBlock = block
          activityParts.push({
            type: "provider_switch",
            content: `${messageProviderName(previousProvider)} → ${messageProviderName(provider)}`,
          })
          activityPartSources.push(sourceIndex)
          activitySources.push(sourceIndex)
        }
        previousProvider = provider
      }
      if (isVisibleContent(part)) {
        flushActivity()
        contentParts.push(part)
        continue
      }

      // A lifted event is a row in its own right, so it splits the frieze. It
      // keeps the block's timestamp: the panel sorts rows on it, and a merged
      // group's later parts must not overtake the rows that follow them.
      if (isEventRow && isEventPart(part) && isEventRow(part)) {
        flushContent()
        flushActivity()
        rows.push({
          key: `event-row:${part.messageUid || `${block.id}:${partIndex}`}`,
          kind: "event-row",
          block: { ...contentBlock, id: `event-row:${part.messageUid || `${block.id}:${partIndex}`}`, parts: [part] },
          sourceIndices: [sourceIndex],
          compactAfter: false,
          ownsActions: false,
          ownsSender: false,
        })
        continue
      }

      // Empty text is not an activity and renders no content. Ignoring it here
      // prevents a terminal empty turn from manufacturing a visual boundary.
      if (part.type === "text") continue
      flushContent()
      // The output stays in the canonical transcript. Its owner displays it.
      if (toolResults.paired.has(part)) continue
      activityFirstBlock ??= block
      activityAnchor ??= `${block.id}:${partIndex}`
      activityLastBlock = block
      activityParts.push(part)
      activityPartSources.push(sourceIndex)
      activitySources.push(sourceIndex)
    }
    flushContent()
  }

  // Waiting notes join the trailing frieze without contributing any transcript positions.
  if (waitingMarkers.length) {
    activityFirstBlock ??= {
      id: "queued-events", role: "assistant", parts: [],
      timestamp: blocks.at(-1)?.timestamp ?? "",
    }
    activityLastBlock ??= activityFirstBlock
    activityAnchor ??= "queued-events"
    activityParts.push(...waitingMarkers)
  }
  flushActivity()

  // A split block should retain the spacing it had before projection: adjacent
  // rows sharing a source block are two segments of one message, not two posts.
  for (let i = 0; i < rows.length - 1; i++) {
    const next = new Set(rows[i + 1].sourceIndices)
    rows[i].compactAfter = rows[i].sourceIndices.some(index => next.has(index))
  }

  // Keep message metadata/reactions on one stable content row per source block.
  const firstContent = new Map<number, number>()
  const lastContent = new Map<number, number>()
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    if (rows[rowIndex].kind !== "message") continue
    for (const sourceIndex of rows[rowIndex].sourceIndices) {
      if (!firstContent.has(sourceIndex)) firstContent.set(sourceIndex, rowIndex)
      lastContent.set(sourceIndex, rowIndex)
    }
  }
  for (const [sourceIndex, rowIndex] of firstContent) {
    if (rows[rowIndex].sourceIndices.length === 1) rows[rowIndex].ownsSender = true
    const lastRow = lastContent.get(sourceIndex)
    if (lastRow !== undefined && rows[lastRow].sourceIndices.length === 1) rows[lastRow].ownsActions = true
  }

  return rows
}

function sameShallow(a: object, b: object): boolean {
  if (a === b) return true
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every(key => key in right && Object.is(left[key], right[key]))
}

function sameParts(a: readonly MessagePart[], b: readonly MessagePart[]): boolean {
  // A part drawn from the transcript keeps its identity until it changes; one the projection makes
  // up (a provider switch) is new each time and is compared by value.
  return a === b || (a.length === b.length && a.every((part, index) => sameShallow(part, b[index])))
}

function sameBlock(a: MessageBlock, b: MessageBlock): boolean {
  if (a === b) return true
  const { parts: aParts, metadata: aMetadata, ...aRest } = a
  const { parts: bParts, metadata: bMetadata, ...bRest } = b
  return sameShallow(aRest, bRest)
    && (aMetadata === bMetadata || (!!aMetadata && !!bMetadata && sameShallow(aMetadata, bMetadata)))
    && sameParts(aParts, bParts)
}

function sameOrigins(a?: readonly ActivityTurnOrigin[], b?: readonly ActivityTurnOrigin[]): boolean {
  if (a === b) return true
  return !!a && !!b && a.length === b.length && a.every((entry, index) =>
    entry.before === b[index].before && entry.turnKey === b[index].turnKey && sameShallow(entry.origin, b[index].origin))
}

function sameToolResults(a?: ReadonlyMap<MessagePart, MessagePart>, b?: ReadonlyMap<MessagePart, MessagePart>): boolean {
  if (a === b) return true
  if (!a || !b || a.size !== b.size) return false
  for (const [call, result] of a) if (b.get(call) !== result) return false
  return true
}

/**
 * Give the rows of a fresh projection the identity of the previous projection's rows wherever nothing
 * they draw has changed. The projection rebuilds every row's block, turn-origin list and tool-result
 * map on each call, and a row is memoised on exactly those props: without this, one streamed delta
 * re-renders every visible message. Rows are matched by key; a changed row keeps whatever else is
 * unchanged (the streaming row's `toolResults`, for one), so only the changed prop moves.
 */
export function reuseTimelineRows(previous: readonly ActivityTimelineRow[], next: ActivityTimelineRow[]): ActivityTimelineRow[] {
  if (!previous.length) return next
  const byKey = new Map(previous.map(row => [row.key, row]))
  return next.map(row => {
    const old = byKey.get(row.key)
    if (!old || old.kind !== row.kind) return row
    const block = sameBlock(old.block, row.block) ? old.block : row.block
    const turnOrigins = sameOrigins(old.turnOrigins, row.turnOrigins) ? old.turnOrigins : row.turnOrigins
    const toolResults = sameToolResults(old.toolResults, row.toolResults) ? old.toolResults : row.toolResults
    const sourceIndices = old.sourceIndices.length === row.sourceIndices.length
      && old.sourceIndices.every((index, at) => index === row.sourceIndices[at]) ? old.sourceIndices : row.sourceIndices
    if (block === old.block && turnOrigins === old.turnOrigins && toolResults === old.toolResults && sourceIndices === old.sourceIndices
      && old.compactAfter === row.compactAfter && old.ownsActions === row.ownsActions && old.ownsSender === row.ownsSender) return old
    return { ...row, block, sourceIndices, ...(turnOrigins ? { turnOrigins } : {}), toolResults }
  })
}
