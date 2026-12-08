import type { MessageBlock, MessagePart, MessagePhase, ToolActivity, ToolFieldRef, TranscriptPayloadRef, TurnOrigin } from "../types"
import { questionActivityPart } from "./question-activity.ts"
import {
  KNOWN_RECORD_TYPES,
  TURN_ORIGIN_KEY,
  attachBackground,
  backgroundPart,
  isBackgroundRecord,
  toolUseIdOf,
} from "./background-work.ts"

export interface PersistedMessage {
  id: number | string
  provider?: string | null
  role: string
  eventType: string
  content?: string | null
  toolName?: string | null
  toolInput?: string | null
  toolResult?: string | null
  payloadRef?: TranscriptPayloadRef | null
  toolInputRef?: ToolFieldRef | null
  toolResultRef?: ToolFieldRef | null
  toolActivity?: ToolActivity | null
  messageId?: string | null
  /** Provider-neutral message uid (see ChatEvent.messageUid). Used as the
   * block id when present so streamed and reloaded blocks share identity. */
  messageUid?: string | null
  phase?: MessagePhase | null
  /** Native tool-call identity; defaults to `messageId` on tool records. */
  toolUseId?: string | null
  /** Launching tool call of the background work this record belongs to. */
  parentToolUseId?: string | null
  /** Set on the first record of a turn the provider started by itself. */
  turnOrigin?: TurnOrigin | null
  timestamp: string
  attachmentsJson?: string | null
  epoch?: string | null
  sequence?: number | null
}

export function rebuildBlocks(records: PersistedMessage[]): MessageBlock[] {
  const blocks: MessageBlock[] = []
  let currentBlock: MessageBlock | null = null
  let currentTurnUid: string | null = null
  const segmentCounts = new Map<string, number>()

  // Ordered transcript records use RedCompute's sequence. Legacy records keep
  // their timestamp chronology during the additive protocol rollout.
  const indexed = records.map((record, index) => ({ record, index }))
  const byLegacyTime = (a: typeof indexed[number], b: typeof indexed[number]) => {
      const aTime = Date.parse(a.record.timestamp)
      const bTime = Date.parse(b.record.timestamp)
      const delta = (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime)
      return delta || a.index - b.index
  }
  const legacy = indexed.filter(({ record }) => record.sequence == null).sort(byLegacyTime)
  const sequenced = indexed
    .filter(({ record }) => record.sequence != null)
    .sort((a, b) => {
      if (a.record.epoch !== b.record.epoch)
        return byLegacyTime(a, b)
      return a.record.sequence! - b.record.sequence! || a.index - b.index
    })
  // (epoch, sequence) is one event's identity. RedLeaf may hold two rows for it (a write retried
  // after an ambiguous timeout, before writes were idempotent): render the first stored one only,
  // never both, so a final answer cannot read twice. Content equality is not identity.
  const seenSequences = new Set<string>()
  const uniqueSequenced = sequenced.filter(({ record }) => {
    const identity = `${record.epoch ?? ""}:${record.sequence}`
    if (seenSequences.has(identity)) return false
    seenSequences.add(identity)
    return true
  })
  const ordered = [...legacy, ...uniqueSequenced]
    .map(({ record }) => record)
  // Background work never opens or extends a turn: it is attached to its
  // launching tool call after the turns are built, in the same order.
  const background: MessagePart[] = []

  const nativeQuestions = new Map<string, string>()
  const shownAnswers = new Set<string>()
  for (const rec of ordered) {
    const questionKey = rec.provider === "codex" && rec.messageId
      ? JSON.stringify([rec.epoch ?? null, rec.messageUid ?? null, rec.messageId])
      : null
    if (questionKey && rec.eventType === "question" && rec.content) {
      nativeQuestions.set(questionKey, rec.content)
      continue
    }
    const questionPart = questionKey && rec.eventType === "question_resolved" && !shownAnswers.has(questionKey)
      ? questionActivityPart(rec, nativeQuestions.get(questionKey))
      : null
    if (questionPart && questionKey) shownAnswers.add(questionKey)
    if (!questionPart && rec.role !== "user" && !KNOWN_RECORD_TYPES.has(rec.eventType)) continue
    if (isBackgroundRecord(rec)) {
      background.push(backgroundPart(rec))
      continue
    }

    if (rec.role === "user") {
      currentBlock = null
      currentTurnUid = null
      const part: MessagePart = { type: "text", content: rec.content || "" }
      let inputMessageUids: string[] | undefined
      if (rec.attachmentsJson) {
        try {
          const attachments = JSON.parse(rec.attachmentsJson)
          if (Array.isArray(attachments.inputMessageUids)) {
            inputMessageUids = attachments.inputMessageUids.filter(
              (uid: unknown): uid is string => typeof uid === "string" && uid.length > 0,
            )
          }
          if (Array.isArray(attachments.images) && attachments.images.length > 0) {
            part.images = attachments.images
          }
          if (Array.isArray(attachments.attachments) && attachments.attachments.length > 0) {
            part.attachments = attachments.attachments
          }
        } catch { /* ignore parse errors */ }
      }
      const userBlock: MessageBlock = {
        id: rec.messageUid || `db-${rec.id}`,
        role: "user",
        ...(rec.provider ? { provider: rec.provider } : {}),
        parts: [part],
        timestamp: rec.timestamp,
      }
      if (inputMessageUids?.length) userBlock.inputMessageUids = inputMessageUids
      if (rec.content) {
        const ctxMatch = rec.content.match(/<nova-context\s+([^>]*)>/)
        if (ctxMatch) {
          const attrs: Record<string, unknown> = {}
          const re = /(\w+)="([^"]*)"/g
          let m: RegExpExecArray | null
          while ((m = re.exec(ctxMatch[1])) !== null) attrs[m[1]] = m[2]
          if (Object.keys(attrs).length > 0) userBlock.metadata = attrs
        }
      }
      blocks.push(userBlock)
      continue
    }

    if (rec.eventType === "status") {
      // A self-started turn's closing status also names its origin.
      if (rec.turnOrigin && currentBlock?.role === "assistant" && !currentBlock.metadata?.[TURN_ORIGIN_KEY])
        currentBlock.metadata = { ...currentBlock.metadata, [TURN_ORIGIN_KEY]: rec.turnOrigin }
      continue
    }

    const turnUid = rec.messageUid || null
    if (!currentBlock || currentBlock.role !== "assistant" || (!!turnUid && currentTurnUid !== turnUid)
      || (rec.provider && currentBlock.provider && rec.provider !== currentBlock.provider)) {
      // Block identity = uid of the run's first record, matching the id the
      // streaming path assigned when this block was first rendered live. One
      // turn may have several chronological segments around ambient events;
      // keep their React identities unique while retaining the canonical uid.
      const segment: number = turnUid ? (segmentCounts.get(turnUid) ?? 0) : 0
      if (turnUid) segmentCounts.set(turnUid, segment + 1)
      currentBlock = {
        id: turnUid
          ? (segment === 0 ? turnUid : `${turnUid}:segment:${segment}`)
          : `db-${rec.id}`,
        role: "assistant",
        ...(rec.provider ? { provider: rec.provider } : {}),
        parts: [],
        timestamp: rec.timestamp,
        metadata: turnUid ? { messageUid: turnUid } : undefined,
      }
      currentTurnUid = turnUid
      blocks.push(currentBlock)
    }
    if (rec.provider && !currentBlock.provider) currentBlock.provider = rec.provider
    if (rec.turnOrigin && !currentBlock.metadata?.[TURN_ORIGIN_KEY])
      currentBlock.metadata = { ...currentBlock.metadata, [TURN_ORIGIN_KEY]: rec.turnOrigin }

    const toolUseId = toolUseIdOf(rec)
    const part: MessagePart = questionPart ?? {
      type: rec.eventType as MessagePart["type"],
      content: rec.content || rec.toolResult || "",
      toolName: rec.toolName ?? undefined,
      toolInput: rec.toolInput ?? undefined,
      payloadRef: rec.payloadRef ?? undefined,
      ...(rec.toolInputRef ? { toolInputRef: rec.toolInputRef } : {}),
      ...(rec.toolResultRef ? { toolResultRef: rec.toolResultRef } : {}),
      ...(rec.toolActivity ? { toolActivity: rec.toolActivity } : {}),
      phase: rec.phase ?? undefined,
      ...(rec.eventType === "thinking" && rec.messageId
        ? { messageId: rec.messageId, thinkingState: "completed" } : {}),
      ...(toolUseId ? { toolUseId, ...(rec.messageId ? { messageId: rec.messageId } : {}) } : {}),
      ...(rec.eventType === "tool_use" && rec.timestamp ? { startedAt: rec.timestamp } : {}),
    }

    if (rec.eventType === "text" && currentBlock.parts.length > 0) {
      const last = currentBlock.parts[currentBlock.parts.length - 1]
      if (last.type === "text" && last.phase === part.phase) {
        last.content += rec.content || ""
        continue
      }
    }

    if (rec.eventType === "thinking" && currentBlock.parts.length > 0) {
      const last = currentBlock.parts[currentBlock.parts.length - 1]
      if (last.type === "thinking" && (!part.messageId || part.messageId === last.messageId)) {
        last.content += rec.content || ""
        continue
      }
    }

    currentBlock.parts.push(part)

    if (rec.attachmentsJson) {
      try {
        const attachments = JSON.parse(rec.attachmentsJson)
        if (attachments.audioUrl)
          currentBlock.parts.push({ type: "audio", content: attachments.audioUrl })
        if (Array.isArray(attachments.images) && attachments.images.length > 0) {
          part.images = attachments.images
        }
        if (Array.isArray(attachments.attachments) && attachments.attachments.length > 0) {
          part.attachments = attachments.attachments
        }
      } catch { /* ignore parse errors */ }
    }
  }

  return attachBackground(blocks, background)
}
