import type { ChatEvent, MessageBlock, MessagePart, PendingQuestion, ProcessEventResult, QuestionOutcome, QuestionState, StructuredQuestion } from "../types"
import { abandonPermissions, approvalForToolResult, closePermission, isPermissionQuestion, openPermission, permissionOutcome, reparkOnOpenApproval, resolvedApproval, withPendingRecorded } from "./permission-approval.ts"
// Explicit extension: this module is exercised by node:test, and bare Node ESM
// does not resolve extensionless relative specifiers.
import { isEventBlock, streamTargetIndex } from "./event-parts.ts"
import { questionActivityPart } from "./question-activity.ts"
import {
  KNOWN_EVENT_TYPES,
  TURN_ORIGIN_KEY,
  attachBackground,
  backgroundPart,
  collectOrphans,
  isBackgroundEvent,
  resolveBackgroundOrphans,
  toolUseIdOf,
} from "./background-work.ts"

let partIdCounter = 0

function finalizePartials(block: MessageBlock): MessageBlock {
  const hasPartial = block.parts.some(p => p.isPartial)
  if (!hasPartial) return block
  return { ...block, parts: block.parts.map(p => p.isPartial ? { ...p, isPartial: false } : p) }
}

/** Close every partial segment of the in-flight turn. Ambient events can split
 * one turn into chronological continuation blocks. */
export function finalizeStreamBlock(messages: MessageBlock[]): MessageBlock[] {
  let changed = false
  const finalized = messages.map((block) => {
    const next = block.role === "assistant" && !isEventBlock(block) ? finalizePartials(block) : block
    changed ||= next !== block
    return next
  })
  return changed ? finalized : messages
}

/**
 * Read structured questions from a question payload. Claude Code sends its
 * AskUserQuestion input (`{questions: [...]}`); Codex's requestUserInput sends
 * the bare questions array. Both carry the same per-question fields.
 */
export function parseStructuredQuestions(raw: unknown): StructuredQuestion[] | undefined {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { questions?: unknown }).questions)
      ? (raw as { questions: unknown[] }).questions
      : undefined
  if (!list?.length) return undefined
  return (list as Record<string, unknown>[]).map((q) => ({
    question: typeof q.question === "string" ? q.question : "",
    header: typeof q.header === "string" ? q.header : undefined,
    multiSelect: !!q.multiSelect,
    options: Array.isArray(q.options)
      ? (q.options as Record<string, unknown>[]).map((o) => ({
          label: typeof o === "string" ? o : (typeof o.label === "string" ? o.label : ""),
          description: typeof o === "string" ? undefined : (typeof o.description === "string" ? o.description : undefined),
          ...(typeof o !== "string" && typeof o.preview === "string" && o.preview.trim() ? { preview: o.preview } : {}),
        }))
      : [],
  }))
}

/** Read `{question, questions}` out of a question payload (see parseStructuredQuestions). */
function readQuestion(toolInput: string | null | undefined): PendingQuestion {
  let question = "The assistant is asking a question..."
  let questions: StructuredQuestion[] | undefined
  try {
    const raw = typeof toolInput === "string" ? JSON.parse(toolInput) : toolInput
    if (raw && typeof raw === "object") {
      questions = parseStructuredQuestions(raw)
      if (questions) {
        question = questions[0].question || question
      } else if ("question" in raw && typeof (raw as Record<string, unknown>).question === "string") {
        question = (raw as { question: string }).question
      }
    }
  } catch { /* use fallback */ }
  return { question, questions }
}

/**
 * Fallback for backends that never emit `question` events: infer a pending
 * question from an AskUserQuestion tool_use with nothing answering it yet.
 *
 * This inference used to be the *only* path, and that was the bug — a tool
 * that was rejected rather than answered still produces a tool_result, so the
 * card was born already resolved and ticked "Answered". It survives only as a
 * compatibility path and is switched off the moment the stream proves it
 * speaks the newer protocol (see `nextQuestion`).
 */
function detectPendingQuestion(block: MessageBlock): PendingQuestion | null {
  for (let i = block.parts.length - 1; i >= 0; i--) {
    const part = block.parts[i]
    if (part.type === "tool_use" && part.toolName === "AskUserQuestion") {
      const hasResult = block.parts.slice(i + 1).some(p => p.type === "tool_result")
      if (hasResult) return null
      return readQuestion(part.toolInput)
    }
  }
  return null
}

const KNOWN_OUTCOMES = new Set<string>(["answered", "declined", "timeout", "cancelled", "session_ended"])

const NO_QUESTION: QuestionState = { pending: null, outcome: null }

function toOutcome(content: string | null | undefined): QuestionOutcome {
  // An unfamiliar outcome string is still a resolution; "answered" is the
  // benign reading and matches what older backends meant by saying nothing.
  return content && KNOWN_OUTCOMES.has(content) ? content as QuestionOutcome : "answered"
}

/**
 * Advance the question lifecycle for one event.
 *
 * A pending question is *opened* by a `question` event (the only thing that
 * carries a live requestId) and closed by `question_resolved`, by the turn
 * ending, or — as a last resort — by a tool_result landing on it. It is never
 * re-derived from the parts once the stream has shown it speaks this protocol,
 * because that would silently drop the requestId the answer has to echo.
 */
function nextQuestion(prev: QuestionState, msgs: MessageBlock[], event: ChatEvent): QuestionState {
  const recorded = withPendingRecorded(prev)
  const next = nextQuestionState(recorded, msgs, event)
  // The question paths below predate approvals and rebuild the state from
  // scratch; the approvals seen so far carry through them untouched.
  const merged = next.permissions || !recorded.permissions ? next : { ...next, permissions: recorded.permissions }
  return reparkOnOpenApproval(merged)
}

function nextQuestionState(prev: QuestionState, msgs: MessageBlock[], event: ChatEvent): QuestionState {
  // A permission request is its own lifecycle, keyed by tool call; it never
  // touches `outcome`, which says how the last AskUserQuestion ended.
  if (event.type === "question" && event.kind === "permission") return openPermission(prev, event)
  if (event.type === "question_resolved") {
    const approval = resolvedApproval(prev, event)
    if (approval) return closePermission(prev, approval.key, permissionOutcome(event))
  }
  if (event.type === "tool_result") {
    // Only the call waiting for approval is settled by its own result: a
    // parallel call finishing says nothing about this one.
    const approval = approvalForToolResult(prev, event)
    if (approval) return closePermission(prev, approval.key, "unresolved")
    if (isPermissionQuestion(prev.pending)) return prev
  }

  if (event.type === "question") {
    return {
      // Claude carries the questions in toolInput; Codex carries them in content.
      pending: { ...readQuestion(event.toolInput ?? event.content), requestId: event.requestId ?? null },
      outcome: null,
    }
  }

  if (event.type === "question_resolved") {
    // A resolution for some *other* request is stale (two questions can overlap
    // if the model asked twice); leave the live one alone.
    if (prev.pending?.requestId && event.requestId && prev.pending.requestId !== event.requestId) {
      return prev
    }
    return { pending: null, outcome: toOutcome(event.content) }
  }

  // A tool_result on a still-pending question means the tool call finished
  // without anyone answering — the backend emits `question_resolved` before the
  // CLI's tool_result, so reaching here with something pending means no
  // resolution ever arrived. That is emphatically not "Answered".
  if (event.type === "tool_result" && prev.pending) {
    return { pending: null, outcome: prev.pending.requestId ? "unresolved" : null }
  }

  // An open question stays open: only the events above can close it.
  if (prev.pending) return prev

  // A freshly streamed AskUserQuestion tool_use is unambiguously a *new*
  // question starting — how the last one ended is no longer what the card
  // should be saying. Inferring from it also puts the card up immediately,
  // ahead of the question event that upgrades it with the requestId.
  const opensQuestion = event.type === "tool_use" && event.toolName === "AskUserQuestion"

  // Compatibility path — see detectPendingQuestion. Outside that opening event,
  // a recorded outcome proves the backend speaks the newer protocol, so stop
  // guessing: re-deriving a question from the parts would lose its requestId.
  if (prev.outcome !== null && !opensQuestion) return prev
  const idx = streamTargetIndex(msgs)
  const inferred = idx === -1 ? null : detectPendingQuestion(msgs[idx])
  if (!inferred) return opensQuestion ? { pending: null, outcome: null } : prev
  return { pending: inferred, outcome: null }
}

export function processStreamEvent(
  messages: MessageBlock[],
  isStreaming: boolean,
  event: ChatEvent,
  resumePending = false,
  question: QuestionState = NO_QUESTION,
): ProcessEventResult {
  // An event type this client does not know is skipped rather than rendered
  // as a junk part, so a newer backend cannot corrupt an older client.
  if (!KNOWN_EVENT_TYPES.has(event.type)) {
    // `background` is what tells a host this moved no turn state: hosts pass isStreaming=true here.
    return { background: true, messages, isStreaming, pendingQuestion: question.pending, question, interrupting: false, resumePending }
  }

  // Background work (a subagent's calls, a task's lifecycle) is routed to the
  // tool call that launched it before any block is selected. It never opens,
  // extends or closes a turn and moves no turn-level state: the main loop may
  // be idle while it runs.
  if (isBackgroundEvent(event)) {
    return {
      messages: attachBackground(messages, [backgroundPart(event)]),
      isStreaming,
      pendingQuestion: question.pending,
      question,
      interrupting: false,
      resumePending,
      background: true,
    }
  }

  if (event.type === "status") {
    // "interrupting" fires the instant an interrupt request reaches the CLI's
    // stdin — an ack of receipt, not a turn-ended signal. The turn is still
    // unwinding (up to ~10s if a tool ignores cancellation), so this is NOT
    // terminal: isStreaming stays true and the block is not finalized.
    if (event.content === "interrupting") {
      const q = nextQuestion(question, messages, event)
      return { messages, isStreaming: true, pendingQuestion: q.pending, question: q, interrupting: true, resumePending }
    }
    // Every other status is terminal. "killed" means the CLI process was
    // force-replaced and a write isn't safe until the follow-up "idle" (or an
    // "error" if the resume failed) arrives — anything else, including a
    // status string this build doesn't recognize, is treated as safe-to-write
    // so an unfamiliar provider's vocabulary fails closed to prior behaviour.
    //
    // The turn is over, so nothing can still be waiting on an answer; any
    // outcome already recorded is kept so the card keeps saying how it ended.
    return {
      messages: withStatusTurnOrigin(finalizeStreamBlock(messages), event),
      isStreaming: false,
      pendingQuestion: null,
      question: closeQuestion(question),
      interrupting: false,
      resumePending: event.content === "killed",
    }
  }

  if (event.type === "error") {
    return {
      messages: finalizeStreamBlock(applyEvent(messages, event)),
      isStreaming: false,
      pendingQuestion: null,
      question: closeQuestion(question),
      interrupting: false,
      resumePending: false,
    }
  }

  // The native receipt is read-only. Pending and permission control events
  // continue to affect the lifecycle without creating activity squares.
  const isControl = event.type === "question" || event.type === "question_resolved"
  const receipt = event.type === "question_resolved" ? questionActivityPart(event) : null
  const alreadyShown = receipt && messages.some(block =>
    (!event.messageUid || block.id === event.messageUid || block.metadata?.messageUid === event.messageUid)
    && block.parts.some(part => part.type === "question_activity" && part.messageId === receipt.messageId),
  )
  const msgs = receipt && !alreadyShown ? applyEvent(messages, event, receipt)
    : isControl ? messages : applyEvent(messages, event)
  const q = nextQuestion(question, msgs, event)
  // A pending question parks the turn: the backend is blocked on the user, so
  // the composer must look idle even though the turn hasn't ended. Resolving it
  // hands the turn back — except for "session_ended", which resolves the card
  // by tearing the session down, and nothing is going to resume after it.
  const endedUnderQuestion = event.type === "question_resolved"
    && (q.outcome === "session_ended" || (q.permissions !== question.permissions && permissionOutcome(event) === "session_ended"))
  const streamingOut = q.pending || endedUnderQuestion ? false : isStreaming
  return { messages: msgs, isStreaming: streamingOut, pendingQuestion: q.pending, question: q, interrupting: false, resumePending }
}

/**
 * A self-started turn's closing status names its origin too. Mark the turn
 * when its first event was missed (a client that joined mid-turn).
 */
function withStatusTurnOrigin(messages: MessageBlock[], event: ChatEvent): MessageBlock[] {
  if (!event.turnOrigin) return messages
  for (let index = messages.length - 1; index >= 0; index--) {
    const block = messages[index]
    if (block.role === "user") return messages
    if (isEventBlock(block)) continue
    if (block.metadata?.[TURN_ORIGIN_KEY]) return messages
    const next = [...messages]
    next[index] = { ...block, metadata: { ...block.metadata, [TURN_ORIGIN_KEY]: event.turnOrigin } }
    return next
  }
  return messages
}

/** Drop anything still pending without claiming it was answered. */
function closeQuestion(question: QuestionState): QuestionState {
  const state = abandonPermissions(question)
  if (!state.pending) return state
  const closed: QuestionState = { pending: null, outcome: state.pending.requestId ? "unresolved" : state.outcome }
  return state.permissions ? { ...closed, permissions: state.permissions } : closed
}

/** Update the same native thinking item, even across an ambient visual boundary. */
function reconcileThinkingItem(messages: MessageBlock[], event: ChatEvent): MessageBlock[] | null {
  if (event.type !== "thinking" || !event.messageId || event.isPartial === undefined) return null
  for (let blockIndex = messages.length - 1; blockIndex >= 0; blockIndex--) {
    const block = messages[blockIndex]
    if (block.role !== "assistant") {
      if (isEventBlock(block)) continue
      break
    }
    if (event.messageUid && block.metadata?.messageUid !== event.messageUid && block.id !== event.messageUid) continue
    for (let partIndex = block.parts.length - 1; partIndex >= 0; partIndex--) {
      const part = block.parts[partIndex]
      if (part.type !== "thinking" || part.messageId !== event.messageId) continue
      // OpenCode can reuse a message id for a later reasoning part. A completed
      // part must not absorb the next part's live chunks.
      if (event.isPartial && part.thinkingState === "completed") return null
      const parts = [...block.parts]
      parts[partIndex] = {
        ...part,
        content: event.isPartial ? part.content + (event.content ?? "") : event.content || part.content,
        isPartial: event.isPartial,
        thinkingState: event.isPartial ? "active" : "completed",
      }
      const next = [...messages]
      next[blockIndex] = { ...block, parts }
      return next
    }
  }
  return null
}

function applyEvent(messages: MessageBlock[], event: ChatEvent, projectedPart?: MessagePart): MessageBlock[] {
  const thinkingUpdate = reconcileThinkingItem(messages, event)
  if (thinkingUpdate) return thinkingUpdate
  let msgs = [...messages]
  let idx = streamTargetIndex(msgs)
  const incomingTurnUid = event.messageUid || null
  if (idx !== -1 && event.provider && msgs[idx].provider && event.provider !== msgs[idx].provider) idx = -1

  if (idx !== -1 && incomingTurnUid) {
    const target = msgs[idx]
    const targetTurnUid = typeof target.metadata?.messageUid === "string"
      ? target.metadata.messageUid
      : null
    const targetIsOpen = target.parts.some(part => part.isPartial)

    // Transcript refresh can lag the live stream: the first event for a new
    // turn may arrive while the previous assistant block is still the tail.
    // A provider-neutral uid is the authoritative turn boundary. For legacy
    // uid-less blocks, a finalized tail is likewise previous-turn history;
    // only an actually open partial is safe to extend.
    if ((targetTurnUid && targetTurnUid !== incomingTurnUid) || (!targetTurnUid && !targetIsOpen)) {
      idx = -1
    }
  }
  let lastBlock: MessageBlock

  if (idx === -1) {
    // A trailing ambient event closes the previous visual segment. Finalize it
    // before opening the continuation so no old dot keeps animating forever.
    msgs = finalizeStreamBlock(msgs)
    const timestamp = event.timestamp || new Date().toISOString()
    const turnUid = event.messageUid || null
    const priorSegments = turnUid
      ? msgs.filter((block) => block.role === "assistant" && (
          block.id === turnUid
          || block.metadata?.messageUid === turnUid
          || block.id.startsWith(`${turnUid}:segment:`)
        )).length
      : 0
    // Prefer the server-minted message uid: the persisted records of this
    // turn carry the same value. Continuations need a unique React identity
    // while retaining the canonical uid in metadata.
    lastBlock = {
      id: turnUid
        ? (priorSegments === 0 ? turnUid : `${turnUid}:segment:${priorSegments}`)
        : `assistant-${Date.now()}-${partIdCounter++}`,
      role: "assistant",
      ...(event.provider ? { provider: event.provider } : {}),
      parts: [],
      timestamp,
      metadata: turnUid || event.turnOrigin
        ? {
            ...(turnUid ? { messageUid: turnUid } : {}),
            ...(event.turnOrigin ? { [TURN_ORIGIN_KEY]: event.turnOrigin } : {}),
          }
        : undefined,
    }
    // Appended after any trailing event group. This may begin a new turn or
    // continue the same turn after an ambient chronological boundary.
    msgs.push(lastBlock)
  } else {
    lastBlock = { ...msgs[idx], parts: [...msgs[idx].parts] }
    if (event.provider && !lastBlock.provider) lastBlock.provider = event.provider
    if (event.turnOrigin && !lastBlock.metadata?.[TURN_ORIGIN_KEY])
      lastBlock.metadata = { ...lastBlock.metadata, [TURN_ORIGIN_KEY]: event.turnOrigin }
    msgs[idx] = lastBlock
  }

  const toolUseId = toolUseIdOf(event)
  const part: MessagePart = projectedPart ?? {
    type: event.type as MessagePart["type"],
    content: event.content || event.toolResult || "",
    toolName: event.toolName || undefined,
    toolInput: event.toolInput || undefined,
    payloadRef: event.payloadRef || undefined,
    ...(event.toolInputRef ? { toolInputRef: event.toolInputRef } : {}),
    ...(event.toolResultRef ? { toolResultRef: event.toolResultRef } : {}),
    ...(event.toolActivity ? { toolActivity: event.toolActivity } : {}),
    phase: event.phase || undefined,
    ...((event.type === "thinking" || toolUseId) && event.messageId ? { messageId: event.messageId } : {}),
    ...(toolUseId ? { toolUseId } : {}),
    ...(event.type === "tool_use" && event.timestamp ? { startedAt: event.timestamp } : {}),
    ...(event.type === "thinking" && event.isPartial !== undefined
      ? { thinkingState: event.isPartial ? "active" : "completed" } : {}),
  }

  if (event.type === "text" && lastBlock.parts.length > 0) {
    const lastPart = lastBlock.parts[lastBlock.parts.length - 1]
    if (lastPart.type === "text" && lastPart.phase === part.phase) {
      lastBlock.parts[lastBlock.parts.length - 1] = {
        ...lastPart,
        content: lastPart.content + (event.content || ""),
      }
      return msgs
    }
  }

  if (event.type === "thinking" && lastBlock.parts.length > 0) {
    const lastPart = lastBlock.parts[lastBlock.parts.length - 1]
    if (lastPart.type === "thinking" && lastPart.isPartial
        && (!part.messageId || part.messageId === lastPart.messageId)) {
      lastBlock.parts[lastBlock.parts.length - 1] = {
        ...lastPart,
        content: lastPart.content + (event.content || ""),
      }
      return msgs
    }
  }

  if (lastBlock.parts.length > 0) {
    const lastPart = lastBlock.parts[lastBlock.parts.length - 1]
    if (lastPart.isPartial) {
      lastBlock.parts[lastBlock.parts.length - 1] = { ...lastPart, isPartial: false }
    }
  }

  lastBlock.parts.push(projectedPart ?? { ...part, isPartial: event.type === "thinking" ? event.isPartial ?? true : true })
  // A launching tool call can arrive after work that names it (reconnect,
  // out-of-order delivery). Its parked children attach now.
  if (part.type === "tool_use" && toolUseId && collectOrphans(msgs).length > 0)
    return resolveBackgroundOrphans(msgs)
  return msgs
}

/** Background parts for a batch of events, attached in one pass. Exposed for hosts and tests. */
export function applyBackgroundEvents(messages: MessageBlock[], events: readonly ChatEvent[]): MessageBlock[] {
  return attachBackground(messages, events.filter(isBackgroundEvent).map(backgroundPart))
}
