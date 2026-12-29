import { useUiText } from "../localization"
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react"
import { composerDelivery } from "../lib/composer-delivery"
import type { ActivityStatusItem, BackgroundTaskInfo, ChatInputPart, ChatPanelProps, FocusMessageRequest, ImageAttachment, MessageBlock as MessageBlockType, MessagePart, OutgoingMessageDraft, SendOptions, UploadedAttachment } from "../types"
import { useChatStream } from "../hooks/use-chat-stream"
import { useVoiceInput } from "../hooks/use-voice-input"
import { useMessageQueue } from "../hooks/use-message-queue"
import { ChatMessage, PartModal, extractPlanFileContent } from "./chat-message"
import { eventQueueStatus, type EventSendAction, type ResolveEventQueueStatus } from "./event-queue-status"
import { isEventBlock, eventInputMessageUid } from "../lib/event-parts"
import { activityProviderBefore, projectActivityTimeline, reuseTimelineRows } from "../lib/activity-timeline"
import { friezeMarkerNeedsAttention, type FriezeMarkerVisibility } from "../lib/frieze-markers"
import type { SquareRow } from "../lib/part-navigation"
import { ActivityRowsContext } from "./activity-rows-context"
import { Composer, type ComposerHandle } from "./composer"
import { QueuedMessageGhost } from "./queued-message-ghost"
import { canonicalUserMessageUids, isCanonicalQueuedMessage, isVisibleOutgoingMessage, isAgentNoteInput, placeQueuedEvents, queuedItemsByInputUid, queuedMessageTimelineTimestamp, type QueuedMessage } from "../lib/message-queue"
import { ChatStatusLine, StreamingStatusLine } from "./streaming-status-line"
import { BackgroundTaskList, BackgroundWorkContext, taskTitle, type BackgroundWorkContextValue } from "./background-task-view"
import { ActivityItemDialog, ActivityNoteProvider, ActivityShapes, ActivityShapesProvider, type ActivityShape } from "./activity-status-row"
import { backgroundStopWarning, describeAlsoRunning, findLaunchingSquare, indexBackgroundTasks, orderBackgroundActivity, runningBackgroundTasks as filterRunningTasks, summarizeBackgroundActivity, taskKindWord } from "../lib/background-work"
import { PART_COLOR, getPartColor } from "../lib/part-colors"
import { parseEventPart } from "./event-view"
import type { SessionStatusInput } from "./session-health-pill"
import { PendingQuestionLine } from "./pending-question-line"
import { QuestionCard } from "./question-card"
import { questionCardRowKey } from "../lib/question-card"
import { PermissionApprovalCard } from "./permission-approval-card"
import { answerableQuestion, isPermissionQuestion, toolUseIdOf, unanchoredApprovals as findUnanchoredApprovals, visibleApprovals } from "../lib/permission-approval"
import { MorphSpinner } from "./morph-spinner"
import { FriezeDisclosure } from "./frieze-disclosure"
import { MediaLightbox } from "./streaming-text"
import { ConversationTimeline, ConversationTimelineShortcuts, timelineKeyLabel } from "./conversation-timeline"
import { mergeTimeline, timelineFromMessages, type TimelineItem } from "../lib/conversation-timeline"
import { findFocusBlockIndex, findFocusRow, pulseMessageHighlight } from "../lib/focus-message"
import { canOfferRollback, hasErrorPart, restoredDraftText, rollbackMessageEntries, rollbackTargetBefore } from "../lib/conversation-rollback"
import { RollbackDialog } from "./rollback-dialog"
import { anchorChatJobs, describeJobActivity, isActiveJob, jobLaunchIndex, jobsByTimelineRow, type ChatJob } from "../lib/chat-jobs"
import { JobSummary } from "./job-summary"
import { ChatJobsContext, createChatJobsStore } from "./job-twin"

// Windowed rendering: long conversations are read from the tail, so only the
// last WINDOW blocks are mounted. Scrolling up (or the "earlier messages"
// pill) reveals CHUNK more; re-pinning to the bottom releases them again.
const WINDOW = 40
const CHUNK = 80
// How far from the lower edge of a reading window its next page is asked for.
const LATER_MARGIN = 800
const CONVERSATION_ENTRANCE_STAGGER_MS = 180
const NO_APPROVALS: readonly import("../types").PermissionApproval[] = []
const NO_JOBS: readonly ChatJob[] = []
const NO_TIMELINE: readonly TimelineItem[] = []

function hasExitPlanPart(block: MessageBlockType): boolean {
  return block.parts.some(p => p.type === "tool_use" && p.toolName === "ExitPlanMode")
}

export function ChatPanel(props: ChatPanelProps) {
  const { t: uiText } = useUiText()
  const internal = useChatStream(props.backend ?? null)

  const sourceMessages = props.messages ?? internal.messages
  const isStreaming = props.isStreaming ?? internal.isStreaming
  const supportsSteering = props.supportsSteering ?? false
  const sendMessage = props.onSend ?? internal.sendMessage
  const sendInput = props.onSendInput ?? internal.sendInput
  const interrupt = props.onInterrupt ?? internal.interrupt
  const pendingQuestion = props.pendingQuestion !== undefined ? props.pendingQuestion : internal.pendingQuestion
  const questionOutcome = props.questionOutcome !== undefined ? props.questionOutcome : internal.questionOutcome
  const interrupting = props.interrupting ?? internal.interrupting
  const resumePending = props.resumePending ?? internal.resumePending
  // Uncontrolled mode answers through the hook, which knows the live requestId.
  const onAnswerQuestion = props.onAnswerQuestion ?? (props.backend ? internal.answerQuestion : undefined)
  // A pending approval parks the turn like a question (the queue holds, steering
  // waits), but only its buttons decide it: typing or speaking is a message.
  const answerable = answerableQuestion(pendingQuestion)
  const permissionApprovals = props.permissionApprovals !== undefined ? props.permissionApprovals : internal.permissionApprovals
  const onPermissionDecision = props.onPermissionDecision ?? (props.backend ? internal.decidePermission : undefined)
  const approvals = useMemo(() => {
    const list = visibleApprovals(permissionApprovals, pendingQuestion)
    return list.length ? list : NO_APPROVALS
  }, [permissionApprovals, pendingQuestion])

  const {
    sessionId, autoFocusMode, queueTransport, persistQueue = true, disabled = false, hideComposer = false, onResume,
    isReconnecting = false, providerRetry = null,
    maintenanceStatus, maintenanceStatusUnavailable = false, hasServerSession = Boolean(sessionId),
    readingWindow: reading = null,
    focusMessageRequest, onFocusMessageResult, timeline,
    placeholder, className, header, footer,
    resolveImageSrc, resolveFileLink, resolveEventLink, resolveAgentNote, renderEventDetails, loadTranscriptPayload, getTranscriptPayloadMediaUrl, getTranscriptPayloadDownloadUrl,
    permissionMode, onTogglePlanMode, onExecutePlan,
    enableImageAttachments, enableFileAttachments, attachmentTransport, draftStorageKey,
    prepareOutgoingMessage,
    speechBackend, pushToTalkKey, globalPushToTalk,
    renderStatusLine, renderComposerInlineAction, renderComposerAttachments, renderAttachmentActions, renderMessageExtra, renderSideActions, getMessageActions,
    backgroundTasks, onStopBackgroundTask, hostActivity: hostWork, jobs, onStopJob,
  } = props
  const toolDetails = {
    loadToolField: props.loadToolField,
    getToolFieldDownloadUrl: props.getToolFieldDownloadUrl,
    downloadToolField: props.downloadToolField,
    toolDetailScopeKey: props.toolDetailScopeKey !== undefined || props.loadToolField || props.getToolFieldDownloadUrl || props.downloadToolField
      ? JSON.stringify([sessionId, props.toolDetailScopeKey]) : undefined,
  }
  const hasEarlierMessages = reading ? reading.hasEarlier : props.hasEarlierMessages ?? false
  const onLoadEarlier = reading ? reading.onLoadEarlier : props.onLoadEarlier
  const isLoadingEarlier = reading ? reading.isLoadingEarlier : props.isLoadingEarlier ?? false
  const runningBackgroundTasks = useMemo(() => filterRunningTasks(backgroundTasks), [backgroundTasks])

  const prepareMessage = useCallback((message: OutgoingMessageDraft): OutgoingMessageDraft => (
    prepareOutgoingMessage ? prepareOutgoingMessage(message) : message
  ), [prepareOutgoingMessage])

  const deliverMessage = useCallback((message: OutgoingMessageDraft, options?: SendOptions) => {
    if (message.attachments?.length) {
      const input: ChatInputPart[] = []
      if (message.content) input.push({ type: "text", text: message.content })
      input.push(...message.attachments.map(attachment => ({ type: "attachment" as const, attachmentId: attachment.id })))
      return Promise.resolve(sendInput(input, message.attachments, options))
    }
    return Promise.resolve(sendMessage(message.content, message.images, options))
  }, [sendInput, sendMessage])

  const composerRef = useRef<ComposerHandle>(null)
  const drainMessage = useCallback((text: string, images?: ImageAttachment[], attachments?: UploadedAttachment[], options?: SendOptions) => (
    deliverMessage({ content: text, images, attachments }, options)
  ), [deliverMessage])
  const messageQueue = useMessageQueue({
    sessionId,
    persistQueue,
    isStreaming,
    disabled,
    resumePending,
    questionPending: !!pendingQuestion,
    queueTransport,
    onDrain: drainMessage,
    onDiscardAttachments: attachments => {
      if (!attachmentTransport) return
      for (const attachment of attachments) void attachmentTransport.delete(attachment.id).catch(() => {})
    },
  })

  const rollback = props.rollback
  const hasRollback = !!rollback
  const rollbackRef = useRef(rollback)
  rollbackRef.current = rollback
  const rollbackAvailable = canOfferRollback({
    supported: !!rollback?.supported,
    disabled,
    isStreaming,
    interrupting,
    resumePending,
    questionPending: !!pendingQuestion,
    queuedCount: messageQueue.queue.length,
    runningBackgroundTaskCount: runningBackgroundTasks.length,
  })
  const rollbackAvailableRef = useRef(rollbackAvailable)
  rollbackAvailableRef.current = rollbackAvailable
  const [rollbackTarget, setRollbackTarget] = useState<string | null>(null)
  useEffect(() => { setRollbackTarget(null) }, [sessionId])
  // Read when the menu opens: a stable function keeps every row's memo while a turn streams.
  const messageActions = useMemo(() => hasRollback
    ? (block: MessageBlockType, index: number) => [
        ...(getMessageActions?.(block, index) ?? []),
        ...rollbackMessageEntries(block, rollbackAvailableRef.current, setRollbackTarget),
      ]
    : getMessageActions, [hasRollback, getMessageActions])
  const confirmRollback = useCallback(async (messageUid: string) => {
    const result = await rollbackRef.current?.request(messageUid)
    const text = restoredDraftText(result?.restoredText)
    if (text) composerRef.current?.restoreText(text)
  }, [])

  const canonicalUserUids = useMemo(() => canonicalUserMessageUids(sourceMessages), [sourceMessages])
  const queuedEventsWait = !!props.queuedEventsWait
  const eventPlacement = useMemo(
    () => queuedEventsWait ? placeQueuedEvents(sourceMessages, messageQueue.queue, isStreaming, messageQueue.cancelledInputUids) : null,
    [queuedEventsWait, sourceMessages, messageQueue.queue, isStreaming, messageQueue.cancelledInputUids],
  )
  // Everything below reads the conversation without the events that aren't in it yet.
  const liveMessages = eventPlacement?.messages ?? sourceMessages
  // What is drawn. Everything that follows the conversation itself reads the live messages.
  const messages = reading?.messages ?? liveMessages
  // A delivered event's receipt holds its place until its canonical record has placed it.
  const settledAgainst = eventPlacement?.placedUids ?? canonicalUserUids
  const settledUids = useMemo(() => messageQueue.queue.flatMap(item => {
    const uid = item.deliveredMessageUid ?? item.messageUid
    return item.remoteState === "delivered" && uid && isCanonicalQueuedMessage(item, settledAgainst) ? [uid] : []
  }), [settledAgainst, messageQueue.queue])
  const settledKey = settledUids.join("\u0000")
  const entranceActivationRef = useRef<{ sessionKey: string | null; shown: boolean }>({
    sessionKey: sessionId ?? null,
    shown: false,
  })
  const entranceSessionKey = sessionId ?? null
  if (entranceActivationRef.current.sessionKey !== entranceSessionKey) {
    entranceActivationRef.current = { sessionKey: entranceSessionKey, shown: false }
  }
  const isConversationEntrance = messages.length > 0 && !entranceActivationRef.current.shown
  useEffect(() => {
    if (messages.length > 0 && entranceActivationRef.current.sessionKey === entranceSessionKey) {
      entranceActivationRef.current.shown = true
    }
  }, [entranceSessionKey, messages.length])
  useLayoutEffect(() => {
    if (settledUids.length > 0) messageQueue.settleDelivered(settledUids)
  }, [messageQueue.settleDelivered, settledKey])
  const visibleOutgoing = useMemo(() => messageQueue.queue.filter(
    item => !eventPlacement?.waitingMarkers.has(item.id) && isVisibleOutgoingMessage(item, canonicalUserUids),
  ), [canonicalUserUids, eventPlacement, messageQueue.queue])

  // What he sends appears at the live end, so sending goes there.
  const leaveReadingRef = useRef<(() => void) | null>(null)
  const enqueueMessage = useCallback((content: string, images?: ImageAttachment[], options?: SendOptions) => {
    leaveReadingRef.current?.()
    const prepared = prepareMessage({ content, images })
    if (prepared.attachments?.length) messageQueue.addInput(prepared.content, prepared.attachments, prepared.images, options)
    else messageQueue.add(prepared.content, prepared.images, options)
  }, [messageQueue, prepareMessage])

  const enqueueInput = useCallback((content: string, attachments: UploadedAttachment[], options?: SendOptions) => {
    leaveReadingRef.current?.()
    const prepared = prepareMessage({ content, attachments })
    if (prepared.attachments?.length) messageQueue.addInput(prepared.content, prepared.attachments, prepared.images, options)
    else messageQueue.add(prepared.content, prepared.images, options)
  }, [messageQueue, prepareMessage])

  const voice = useVoiceInput(speechBackend ? {
    speech: speechBackend,
    messages: sourceMessages,
    onSend: (content, options) => {
      const sendOptions = { ...options, delivery: composerDelivery({ isStreaming, supportsSteering }) }
      if (messageQueue.remote) enqueueMessage(content, undefined, sendOptions)
      else void deliverMessage(prepareMessage({ content }), sendOptions)
    },
    onAnswerQuestion,
    pendingQuestion: !!answerable,
    disabled: disabled || hideComposer,
    scopeKey: sessionId,
    pushToTalkKey,
    globalPushToTalk,
  } : null)

  const handleEditQueued = useCallback((id: string) => {
    const item = messageQueue.pullback(id)
    if (item) composerRef.current?.loadDraft(item.text, item.images, item.attachments)
  }, [messageQueue])

  const handleSendQueued = useCallback((id: string) => {
    const current = messageQueue.queue.find(message => message.id === id)
    if (current?.remoteState === "failed" || current?.deliveryError) messageQueue.retry(id)
    else if (!messageQueue.sendNow()) interrupt()
  }, [messageQueue.queue, messageQueue.retry, messageQueue.sendNow, interrupt])

  // A queued event's send button joins the running turn where it can, and otherwise does what it
  // always did. A person's queued message keeps its own button.
  const eventSteers = supportsSteering && !!queueTransport?.steer
  const eventSend = useMemo<EventSendAction | undefined>(() => eventSteers
    ? { steers: true, title: isStreaming ? "Send into this turn (does not interrupt it)" : "Send now" }
    : undefined, [eventSteers, isStreaming])
  const handleSendQueuedEvent = useCallback((id: string) => {
    const current = messageQueue.queue.find(message => message.id === id)
    if (eventSteers && current?.remoteState !== "failed" && !current?.deliveryError && messageQueue.steer(id)) return
    handleSendQueued(id)
  }, [eventSteers, messageQueue.queue, messageQueue.steer, handleSendQueued])

  const eventQueueByUid = useMemo(() => queuedItemsByInputUid(messageQueue.queue), [messageQueue.queue])
  const { resolveHostEventStatus } = props
  const resolveEventQueueStatus = useCallback<ResolveEventQueueStatus>(part => {
    const uid = eventInputMessageUid(part)
    const item = uid ? eventQueueByUid.get(uid) : undefined
    if (queuedEventsWait && part.inputPlaced && isAgentNoteInput(part, item) && item?.remoteState !== "failed") return undefined
    const pending = !!item && !!eventPlacement?.waitingMarkers.has(item.id) && !part.inputPlaced
    const queued = eventQueueStatus(item, id => messageQueue.cancel(id, pending), handleSendQueuedEvent, eventSend, pending)
    return queued ?? resolveHostEventStatus?.(part)
  }, [eventQueueByUid, eventPlacement, queuedEventsWait, messageQueue.cancel, handleSendQueuedEvent, eventSend, resolveHostEventStatus])

  // The host's marker preference, except where a marker needs attention.
  const { isFriezeMarkerVisible, friezeDensity } = props
  const approvalToolUseIds = useMemo(() => new Set(approvals.flatMap(approval => approval.request.toolUseId ? [approval.request.toolUseId] : [])), [approvals])
  const isMarkerShown = useMemo<FriezeMarkerVisibility | undefined>(() => isFriezeMarkerVisible
    ? part => isFriezeMarkerVisible(part) || friezeMarkerNeedsAttention(part, {
      queued: !!resolveEventQueueStatus(part),
      approval: part.type === "tool_use" && approvalToolUseIds.has(toolUseIdOf(part) ?? ""),
    })
    : undefined, [isFriezeMarkerVisible, resolveEventQueueStatus, approvalToolUseIds])

  const renderWaitingEvent = (part: MessagePart) => {
    if (props.eventRows?.isRow(part)) return props.eventRows.render(part, { waiting: true })
    return <ChatMessage
      block={{ id: `waiting:${part.messageUid}`, role: "assistant", parts: [part], timestamp: "" }}
      blockIndex={-1}
      isStreaming={false}
      isLastAssistantBlock={false}
      friezeDensity={friezeDensity}
      resolveEventLink={resolveEventLink} resolveAgentNote={resolveAgentNote} renderEventDetails={renderEventDetails}
      resolveEventQueueStatus={resolveEventQueueStatus}
      resolveImageSrc={resolveImageSrc}
      resolveFileLink={resolveFileLink}
      animateEntrance={false}
      showActions={false}
      compactAfter
    />
  }

  const renderQueuedGhost = (item: QueuedMessage) => {
    const waitingPart = eventPlacement?.waiting.get(item.id)
    const event = waitingPart ? parseEventPart(waitingPart) : null
    const note = event?.key === "agent-note" ? resolveAgentNote?.(event) : undefined
    const title = typeof event?.data?.title === "string" ? event.data.title : null
    const delegationLabel = event?.data?.outcome === "completed" ? "Delegation finished" : "Delegation update"
    let compactEventLabel: string | undefined
    if (waitingPart && !props.eventRows?.isRow(waitingPart)) {
      if (event?.key === "agent-note") compactEventLabel = `Note from ${note?.discussion ?? "another discussion"}`
      if (event?.key === "delegate") compactEventLabel = [delegationLabel, title].filter(Boolean).join(" · ")
    }
    return (
      <QueuedMessageGhost
        key={`outgoing:${item.id}`}
        item={item}
        friezeDensity={friezeDensity}
        onCancel={messageQueue.cancel}
        onEdit={handleEditQueued}
        onSendNow={handleSendQueued}
        onSendEvent={handleSendQueuedEvent}
        eventSend={eventSend}
        compactEventLabel={compactEventLabel}
        eventContent={waitingPart && !compactEventLabel ? renderWaitingEvent(waitingPart) : undefined}
        eventDrawsOwnShape={!!waitingPart && !!props.eventRows?.isRow(waitingPart)}
      />
    )
  }

  const activityRowsRef = useRef<SquareRow[]>([])
  const rowJobsRef = useRef<ReadonlyMap<string, readonly ChatJob[]>>(new Map())
  const getActivityRows = useCallback(() => activityRowsRef.current, [])

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const shouldAutoScroll = useRef(!reading)
  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const planFileContent = useMemo(() => extractPlanFileContent(messages), [messages])

  // --- Render window over the message list ---
  const [startIndex, setStartIndex] = useState(() => reading ? 0 : Math.max(0, messages.length - WINDOW))
  const sessionKey = sessionId ?? null
  const [prevSessionKey, setPrevSessionKey] = useState(sessionKey)
  const windowKey = reading?.key ?? null
  const [prevWindowKey, setPrevWindowKey] = useState(windowKey)
  const [prevLen, setPrevLen] = useState(messages.length)
  const shownRef = useRef<{ messages: MessageBlockType[]; startIndex: number }>({ messages, startIndex })
  const snapToBottomRef = useRef(false)

  // Render-time adjustments (never paint a stale window):
  // - conversation switch → jump to the tail, pinned to the bottom
  // - a reading window opens → show it from its start; the focus request places its message
  // - it is dropped → same place when it met the live messages, else the tail
  // - list grows while pinned → slide the window, releasing old blocks
  // - list shrinks below the window start (clear/reload) → clamp
  if (sessionKey !== prevSessionKey) {
    setPrevSessionKey(sessionKey)
    setPrevWindowKey(windowKey)
    setPrevLen(messages.length)
    setStartIndex(reading ? 0 : Math.max(0, messages.length - WINDOW))
    shouldAutoScroll.current = !reading
    snapToBottomRef.current = !reading
  } else if (windowKey !== prevWindowKey) {
    setPrevWindowKey(windowKey)
    setPrevLen(messages.length)
    const tail = Math.max(0, messages.length - WINDOW)
    if (reading) {
      shouldAutoScroll.current = false
      snapToBottomRef.current = false
      setStartIndex(0)
    } else {
      const now = new Map(messages.map((block, index) => [block.id, index]))
      const kept = shouldAutoScroll.current ? undefined
        : shownRef.current.messages.slice(shownRef.current.startIndex).find(block => now.has(block.id))
      if (!kept) {
        shouldAutoScroll.current = true
        snapToBottomRef.current = true
        setShowScrollBtn(false)
      }
      setStartIndex(kept ? now.get(kept.id)! : tail)
    }
  } else if (messages.length !== prevLen) {
    setPrevLen(messages.length)
    const tail = Math.max(0, messages.length - WINDOW)
    if (shouldAutoScroll.current) {
      if (startIndex !== tail) setStartIndex(tail)
      snapToBottomRef.current = true
    } else if (startIndex >= messages.length) {
      setStartIndex(tail)
    }
  }

  const startIndexRef = useRef(startIndex)
  startIndexRef.current = startIndex
  useLayoutEffect(() => { shownRef.current = { messages, startIndex } }, [messages, startIndex])
  const expandAnchorRef = useRef<{ height: number; top: number; messageCount: number; startIndex: number } | null>(null)

  const revealEarlier = useCallback(() => {
    const el = scrollRef.current
    if (!el || expandAnchorRef.current || snapToBottomRef.current) return
    if (startIndexRef.current > 0) {
      expandAnchorRef.current = {
        height: el.scrollHeight,
        top: el.scrollTop,
        messageCount: messages.length,
        startIndex: startIndexRef.current,
      }
      setStartIndex(i => Math.max(0, i - CHUNK))
      return
    }
    // One page at a time: a page that lands below would be taken for the one asked for above.
    if (!hasEarlierMessages || !onLoadEarlier || isLoadingEarlier || reading?.isLoadingLater) return
    expandAnchorRef.current = {
      height: el.scrollHeight,
      top: el.scrollTop,
      messageCount: messages.length,
      startIndex: startIndexRef.current,
    }
    void Promise.resolve(onLoadEarlier()).catch(() => {
      expandAnchorRef.current = null
    })
  }, [hasEarlierMessages, isLoadingEarlier, messages.length, onLoadEarlier, reading?.isLoadingLater])

  const revealLater = useCallback(() => {
    if (!reading || reading.isLoadingLater || reading.isLoadingEarlier) return
    void Promise.resolve(reading.onLoadLater()).catch(() => {})
  }, [reading])
  // A page can be shorter than the view, and only a scroll asks for more: read on until it isn't.
  const fillReadingRef = useRef<() => void>(() => {})
  fillReadingRef.current = () => {
    const el = scrollRef.current
    if (!reading || !el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < LATER_MARGIN) {
      // Until what follows is there, a message near the end of its page can't reach its place.
      if (focusSettleRef.current) focusSettleRef.current.until = Date.now() + 5000
      revealLater()
    }
    else if (el.scrollTop < 300) revealEarlier()
  }
  useEffect(() => fillReadingRef.current(), [windowKey, messages])

  // After a window change: keep the viewport anchored on the previously-visible
  // message when older ones are prepended above it, or jump to the bottom when
  // the window just snapped back to the tail.
  useLayoutEffect(() => {
    const el = scrollRef.current
    // Snap wins over a pending anchor restore: when both were queued in the
    // same batch (reveal then scroll-to-bottom), the click is the later intent.
    if (snapToBottomRef.current) {
      snapToBottomRef.current = false
      expandAnchorRef.current = null
      if (el) el.scrollTop = el.scrollHeight
      return
    }
    const anchor = expandAnchorRef.current
    if (anchor && (messages.length > anchor.messageCount || startIndex !== anchor.startIndex || !hasEarlierMessages)) {
      expandAnchorRef.current = null
      if (el) el.scrollTop = anchor.top + (el.scrollHeight - anchor.height)
    }
  }, [startIndex, sessionKey, messages.length, hasEarlierMessages])

  // --- Go to message -------------------------------------------------------
  // A controlled request: widen the render window to the block, release bottom
  // pinning (so streaming never pulls the viewport back), place it, pulse it.
  // The window is only ever widened (never slid), exactly like `requestOpen`,
  // and `snapToBottomRef` / `expandAnchorRef` are cleared because a focus is
  // the later intent over any queued snap or anchor restore.
  const timelineRowsRef = useRef<ReturnType<typeof projectActivityTimeline>>([])
  const focusResultRef = useRef(onFocusMessageResult)
  focusResultRef.current = onFocusMessageResult
  const handledFocusRef = useRef<{ uid: string; nonce: number } | null>(null)
  const pendingFocusRef = useRef<{ uid: string; nonce: number; index: number } | null>(null)
  const focusSettleRef = useRef<{ uid: string; until: number } | null>(null)
  const focusUidRef = useRef<string | null>(null)
  const focusAlignRef = useRef<FocusMessageRequest["align"]>("center")

  // The reader moves on: late layout no longer brings the message back to its place.
  const releaseFocus = useCallback(() => { focusSettleRef.current = null }, [])

  const placeBlockRef = useRef<(index: number, highlight: boolean) => boolean>(() => false)
  const placeBlock = useCallback((index: number, highlight: boolean): boolean => {
    const scroller = scrollRef.current
    if (!scroller) return false
    // The block may share a rendered row (an activity frieze) with others.
    const row = findFocusRow(timelineRowsRef.current, index, focusUidRef.current)
    if (!row) return false
    const nodes = scroller.querySelectorAll<HTMLElement>("[data-message-uid]")
    const element = Array.from(nodes).find(node => node.dataset.messageUid === row.block.id)
    if (!element) return false
    const bounds = scroller.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    const delta = focusAlignRef.current === "start" || rect.height > bounds.height
      ? rect.top - bounds.top - 16
      : rect.top + rect.height / 2 - (bounds.top + bounds.height / 2)
    scroller.scrollTop += delta
    if (highlight) {
      // A row still sliding in was measured on the way: place it again once it rests.
      const uid = focusUidRef.current
      const entrance = element.getAnimations()
      if (entrance.length) void Promise.allSettled(entrance.map(animation => animation.finished)).then(() => {
        const at = focusSettleRef.current?.uid === uid && uid ? findFocusBlockIndex(messagesRef.current, uid) : -1
        if (at >= 0) placeBlockRef.current(at, false)
      })
      pulseMessageHighlight(element)
    }
    return true
  }, [])

  placeBlockRef.current = placeBlock

  useLayoutEffect(() => {
    if (!focusMessageRequest) return
    const handled = handledFocusRef.current
    if (handled && handled.uid === focusMessageRequest.uid && handled.nonce === focusMessageRequest.nonce) return
    handledFocusRef.current = { uid: focusMessageRequest.uid, nonce: focusMessageRequest.nonce }
    pendingFocusRef.current = null
    focusSettleRef.current = null

    const { uid, nonce } = focusMessageRequest
    focusUidRef.current = uid
    focusAlignRef.current = focusMessageRequest.align ?? "center"
    const index = findFocusBlockIndex(messagesRef.current, uid)
    if (index < 0) {
      focusResultRef.current?.({ uid, nonce, found: false })
      return
    }
    shouldAutoScroll.current = false
    snapToBottomRef.current = false
    expandAnchorRef.current = null
    setShowScrollBtn(true)
    if (index < startIndexRef.current) {
      pendingFocusRef.current = { uid, nonce, index }
      setStartIndex(index)
      return
    }
    placeBlock(index, true)
    focusSettleRef.current = { uid, until: Date.now() + 600 }
    focusResultRef.current?.({ uid, nonce, found: true })
  }, [focusMessageRequest, placeBlock])

  // The widened window has rendered: now the block exists in the DOM.
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current
    if (!pending || pending.index < startIndex) return
    pendingFocusRef.current = null
    shouldAutoScroll.current = false
    placeBlock(pending.index, true)
    focusSettleRef.current = { uid: pending.uid, until: Date.now() + 600 }
    focusResultRef.current?.({ uid: pending.uid, nonce: pending.nonce, found: true })
  }, [startIndex, placeBlock])

  const lastAssistantIndex = useMemo(() => {
    // The live treatment belongs to the live end, which a reading window doesn't reach.
    if (reading) return -1
    for (let i = messages.length - 1; i >= 0; i--) {
      // Skip ambient event groups: a host can append one while a response is
      // still streaming, and the live treatment belongs to the response.
      if (messages[i].role === "assistant" && !isEventBlock(messages[i])) return i
    }
    return -1
  }, [messages, reading])

  // Jobs: a display-only overlay, each a twin in its launching message's frieze
  // row. Absent `jobs`, everything below is null or the host's own value, so
  // the panel renders as it always has.
  const anchoredJobs = useMemo(() => jobs?.length ? anchorChatJobs(jobs, messages) : null, [jobs, messages])
  const jobsRef = useRef(!!anchoredJobs)
  jobsRef.current = !!anchoredJobs
  // A squares' dialog stepping onto another row's twin reads the job live from here.
  const [jobsStore] = useState(createChatJobsStore)
  jobsStore.update(anchoredJobs?.all ?? NO_JOBS, onStopJob)
  useLayoutEffect(() => { jobsStore.notify() }, [jobsStore, anchoredJobs, onStopJob])
  const activeJobs = useMemo(() => anchoredJobs?.all.filter(isActiveJob) ?? [], [anchoredJobs])
  // Running jobs are host-owned work after the host's own (Nova's delegations): twins after its
  // shapes, words after its words, through the same summary and priority.
  const hostActivity = useMemo<import("../types").ActivityStatusGroup | null | undefined>(() => {
    if (!activeJobs.length) return hostWork
    const words = describeJobActivity(activeJobs)!
    return {
      items: hostWork?.items ?? [],
      label: hostWork?.label ? `${hostWork.label} · ${words}` : words,
      ...(hostWork?.label ? (hostWork.icon ? { icon: hostWork.icon } : {}) : { icon: "ph-bold ph-cube" }),
      // The text still leads with the host's words, so it still opens what they name.
      ...(hostWork?.label && hostWork.openKey ? { openKey: hostWork.openKey } : {}),
      title: [hostWork?.title ?? hostWork?.label, ...activeJobs.map(job => job.title)].filter(Boolean).join("\n"),
    }
  }, [activeJobs, hostWork])
  const jobsLayoutKey = anchoredJobs
    ? anchoredJobs.all.map(job => `${job.id}:${job.state}:${job.children.length}:${job.outputs.length}:${job.errorMessage ? 1 : 0}`).join("\u0000")
    : ""

  const scrollToEnd = useCallback(() => {
    if (!shouldAutoScroll.current || !scrollRef.current) return
    requestAnimationFrame(() => {
      // Pinning may have been released since this was asked for: a go-to-message that landed
      // in between keeps its place instead of being pulled back to the tail.
      if (shouldAutoScroll.current && scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight
      }
    })
  }, [])

  const outgoingLayoutKey = [...visibleOutgoing, ...messageQueue.queue.filter(item => eventPlacement?.waiting.has(item.id) || eventPlacement?.waitingMarkers.has(item.id))].map(item => (
    `${item.id}:${item.appearance ?? "queue"}:${item.remoteState ?? "local"}`
  )).join("\u0000")

  // New transcript rows, status lines and outgoing queue bubbles are known
  // during React's layout phase. Keep a pinned viewport at the real tail
  // before the browser can emit a scroll event for the increased content
  // height and incorrectly reinterpret that layout shift as user intent.
  useLayoutEffect(() => {
    if (!shouldAutoScroll.current || !scrollRef.current) return
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, isStreaming, outgoingLayoutKey, jobsLayoutKey])

  useEffect(() => {
    const content = contentRef.current
    const scroller = scrollRef.current
    if (!content) return

    const observer = new ResizeObserver(() => {
      scrollToEnd()
      // Late layout (images, markdown) above a freshly focused block moves it;
      // keep it in place for a moment, until the user scrolls away.
      const settle = focusSettleRef.current
      if (settle && !shouldAutoScroll.current) {
        if (Date.now() > settle.until) focusSettleRef.current = null
        else {
          // By uid: an earlier page may have landed above it meanwhile.
          const index = findFocusBlockIndex(messagesRef.current, settle.uid)
          if (index >= 0) placeBlock(index, false)
        }
      }
    })
    observer.observe(content)
    if (scroller) observer.observe(scroller)
    return () => observer.disconnect()
  }, [scrollToEnd, placeBlock])

  // A reader scrolled up keeps their place while a job card above them appears, grows or
  // shrinks. Browsers' own scroll anchoring doesn't hold here (and Safari has none), so the
  // first row in view is remembered on scroll and put back when the cards' layout changes.
  // Only the residual offset is corrected, so it never doubles a browser's own correction.
  const readerAnchorRef = useRef<{ element: Element; top: number } | null>(null)
  const recordReaderAnchor = useCallback(() => {
    const scroller = scrollRef.current
    const content = contentRef.current
    if (!scroller || !content || shouldAutoScroll.current) { readerAnchorRef.current = null; return }
    const viewTop = scroller.getBoundingClientRect().top
    for (const child of Array.from(content.children)) {
      const rect = child.getBoundingClientRect()
      if (rect.bottom > viewTop) {
        readerAnchorRef.current = { element: child, top: rect.top - viewTop }
        return
      }
    }
    readerAnchorRef.current = null
  }, [])
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const anchor = readerAnchorRef.current
    if (!scroller || !anchor || shouldAutoScroll.current || !anchor.element.isConnected) return
    const drift = anchor.element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.top
    if (Math.abs(drift) >= 0.5) scroller.scrollTop += drift
    recordReaderAnchor()
  }, [jobsLayoutKey, recordReaderAnchor])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const below = el.scrollHeight - el.scrollTop - el.clientHeight
    const atBottom = !reading && below < 60
    shouldAutoScroll.current = atBottom
    setShowScrollBtn(!atBottom)
    if (jobsRef.current) recordReaderAnchor()
    if (reading && below < LATER_MARGIN) revealLater()
    if (!atBottom && el.scrollTop < 300) revealEarlier()
  }, [reading, revealEarlier, revealLater, recordReaderAnchor])

  const messageCountRef = useRef(messages.length)
  messageCountRef.current = messages.length
  const scrollToBottom = useCallback(() => {
    shouldAutoScroll.current = true
    setShowScrollBtn(false)
    if (reading) {
      // Dropping the window shows the live messages, at their end.
      focusSettleRef.current = null
      reading.onReturnToLatest()
      return
    }
    const tail = Math.max(0, messageCountRef.current - WINDOW)
    if (startIndexRef.current !== tail) {
      // History was revealed: the DOM above the viewport is about to be
      // released, so a smooth scroll started now would animate toward a stale
      // scrollHeight (and pass through the near-top zone, re-triggering
      // revealEarlier). Snap the window and jump in the layout effect instead,
      // after the re-render, with revealEarlier suppressed until then.
      snapToBottomRef.current = true
      setStartIndex(tail)
    } else {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
    }
  }, [reading])
  leaveReadingRef.current = reading ? scrollToBottom : null

  const hasTimeline = !!timeline
  const timelineOutline = timeline?.outline
  const timelineItems = useMemo(
    () => hasTimeline ? mergeTimeline(timelineOutline ?? null, timelineFromMessages(liveMessages)) : NO_TIMELINE,
    [hasTimeline, liveMessages, timelineOutline],
  )

  const defaultVoiceAction = !speechBackend ? null : (
    { value, hasImages }: { value: string; hasImages: boolean },
  ) => {
    const isActive = voice.state !== "idle"
    if (!isActive && (value.trim() || hasImages)) return null
    const voiceLabel = voice.state === "recording"
      ? "Recording"
      : voice.state === "processing"
        ? voice.interimTranscript ? "Refining" : "Transcribing"
        : voice.state === "error"
          ? "Error"
          : null
    return (
      <button
        onPointerDown={(e) => { e.preventDefault(); voice.startRecording() }}
        onPointerUp={(e) => { e.preventDefault(); voice.stopRecording() }}
        onPointerLeave={(e) => { e.preventDefault(); if (voice.state === "recording") voice.cancelRecording() }}
        disabled={disabled || voice.state === "processing"}
        className={`absolute right-2 bottom-1.5 flex items-center justify-center rounded-md transition-all select-none touch-none disabled:opacity-30 disabled:cursor-not-allowed ${
          isActive ? "gap-1.5 px-2.5 h-7" : "w-7 h-7"
        } ${
          voice.state === "recording"
            ? "bg-red-500-a30 text-red-400"
            : voice.state === "processing"
              ? "bg-amber-500-a20 text-amber-400"
              : voice.state === "error"
                ? "bg-red-500-a20 text-red-400"
                : "text-muted-a50 hover:text-text-muted hover:bg-overlay-6"
        }`}
        title={uiText("holdToTalk")}
      >
        {voice.state === "recording" ? (
          <span className="relative flex h-3 w-3">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500" />
          </span>
        ) : voice.state === "processing" ? (
          <MorphSpinner color="#fbbf24" />
        ) : voice.state === "error" ? (
          <i className="ph-bold ph-warning text-xs" />
        ) : (
          <i className="ph-bold ph-microphone text-xs" />
        )}
        {voiceLabel && <span className="text-xs font-medium">{voiceLabel}</span>}
      </button>
    )
  }

  // Conversation history is already snapped to the tail by the earlier
  // layout effect. Measure the rows that actually occupy this viewport once,
  // before paint, so the entrance wave follows their physical position rather
  // than spending nearly all of its timing budget on off-screen history.
  useLayoutEffect(() => {
    if (!isConversationEntrance) return
    const scroller = scrollRef.current
    const content = contentRef.current
    if (!scroller || !content) return

    const rows = Array.from(content.querySelectorAll<HTMLElement>("[data-chat-entrance-row]"))
    const viewport = scroller.getBoundingClientRect()
    const measured = rows.map(row => ({ row, rect: row.getBoundingClientRect() }))
    const visible = measured.filter(({ rect }) => rect.bottom > viewport.top && rect.top < viewport.bottom)
    if (visible.length === 0) return

    const centers = visible.map(({ rect }) => (rect.top + rect.bottom) / 2)
    const topCenter = Math.min(...centers)
    const bottomCenter = Math.max(...centers)
    const span = Math.max(1, bottomCenter - topCenter)

    for (const { row, rect } of measured) {
      const center = (rect.top + rect.bottom) / 2
      const progress = Math.max(0, Math.min(1, (bottomCenter - center) / span))
      row.style.setProperty("--msg-enter-delay", `${Math.round(progress * CONVERSATION_ENTRANCE_STAGGER_MS)}ms`)
    }
  }, [entranceSessionKey, isConversationEntrance])

  const inlineAction = renderComposerInlineAction ?? defaultVoiceAction ?? undefined

  // Background work lives on its launching squares. Rows read the task index,
  // live progress and open requests from one context instead of new props.
  const [openRequest, setOpenRequest] = useState<BackgroundWorkContextValue["openRequest"]>(null)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const requestOpen = useCallback((toolUseId: string): boolean => {
    const square = findLaunchingSquare(messagesRef.current, toolUseId)
    if (!square) return false
    if (square.blockIndex < startIndexRef.current) {
      shouldAutoScroll.current = false
      setStartIndex(square.blockIndex)
    }
    setOpenRequest(previous => ({ toolUseId: square.toolUseId, nonce: (previous?.nonce ?? 0) + 1 }))
    return true
  }, [])
  const backgroundTaskIndex = useMemo(() => indexBackgroundTasks(messages), [messages])
  const liveBackgroundTasks = useMemo(
    () => new Map((backgroundTasks ?? []).map(task => [task.taskId, task] as const)), [backgroundTasks])
  const backgroundWork = useMemo<BackgroundWorkContextValue>(() => ({
    onStopBackgroundTask, requestOpen, openRequest, tasks: backgroundTaskIndex, live: liveBackgroundTasks,
  }), [onStopBackgroundTask, requestOpen, openRequest, backgroundTaskIndex, liveBackgroundTasks])
  // One activity row: spinner, a shape per piece of background work, one text.
  // The text follows priority: the session itself, then agents, then other
  // background tasks, then host work (Nova's delegations). Shapes follow the
  // same order. A task's shape opens its launching square's own details; a task
  // whose launching square is not in the loaded transcript opens the same
  // dialog from its live state. Details opened from the row close once their
  // work leaves it, and never follow the panel to another session.
  const [detachedTaskId, setDetachedTaskId] = useState<string | null>(null)
  const [openHostKey, setOpenHostKey] = useState<string | null>(null)
  const [openJobId, setOpenJobId] = useState<string | null>(null)
  const [taskListOpen, setTaskListOpen] = useState(false)
  useEffect(() => {
    setDetachedTaskId(null)
    setOpenHostKey(null)
    setOpenJobId(null)
    setTaskListOpen(false)
  }, [sessionId])
  // The turn itself is over: what still runs was left behind, not waited on.
  const turnEnded = !isStreaming && !isReconnecting && !pendingQuestion
  const orderedTasks = useMemo(() => orderBackgroundActivity(runningBackgroundTasks), [runningBackgroundTasks])
  const hostItems = hostActivity?.items ?? []
  const taskColor = (task: BackgroundTaskInfo) => {
    const launcher = backgroundTaskIndex.get(task.taskId)?.part
    if (launcher) return getPartColor(launcher)
    return task.kind === "agent" ? PART_COLOR.delegation : task.kind === "shell" ? PART_COLOR.shell : PART_COLOR.fallback
  }
  const openTask = (task: BackgroundTaskInfo) => {
    const launcher = task.parentToolUseId ?? backgroundTaskIndex.get(task.taskId)?.part.toolUseId
    if (!launcher || !requestOpen(launcher)) setDetachedTaskId(task.taskId)
  }
  // One task opens its own details; a count opens the list of each one.
  const openRunningWork = orderedTasks.length === 0 ? undefined
    : orderedTasks.length === 1 ? () => openTask(orderedTasks[0]) : () => setTaskListOpen(true)
  const activityShapes: ActivityShape[] = [
    ...orderedTasks.map(task => ({
      key: `task:${task.taskId}`,
      label: uiText("background", { v0: taskTitle(task), v1: taskKindWord(task.kind) }),
      color: taskColor(task),
      shape: "square" as const,
      // Left behind by a finished turn, only an agent is known to be moving.
      running: !turnEnded || task.kind === "agent",
      onOpen: () => openTask(task),
    })),
    ...hostItems.map(item => ({
      key: `host:${item.key}`,
      label: item.label,
      color: item.color,
      shape: item.shape ?? "square",
      running: item.running,
      onOpen: () => setOpenHostKey(item.key),
    })),
    // The job square opens the same summary from the status row and the thread.
    ...activeJobs.map(job => ({
      key: `host:job:${job.id}`,
      label: uiText("job", { v0: job.title }),
      color: PART_COLOR.delegation,
      shape: "square" as const,
      running: job.state === "running",
      onOpen: () => setOpenJobId(job.id),
    })),
  ]
  // The summary follows its job to the end, and closes if the job leaves the conversation.
  const shownJob = openJobId ? anchoredJobs?.all.find(job => job.id === openJobId) ?? null : null
  // Open details always read the current item, so they never show a stale state.
  const shownHostItem: ActivityStatusItem | null = openHostKey ? hostItems.find(item => item.key === openHostKey) ?? null : null
  const taskListItem: ActivityStatusItem | null = taskListOpen && orderedTasks.length > 0 ? {
    key: "background-tasks",
    title: uiText("stillRunning"),
    label: uiText("stillRunning"),
    color: taskColor(orderedTasks[0]),
    shape: "square",
    running: !turnEnded,
    renderDetails: close => <BackgroundTaskList tasks={orderedTasks} turnEnded={turnEnded}
      onStop={onStopBackgroundTask} onOpen={task => { close(); openTask(task) }} />,
  } : null
  const detachedTask = detachedTaskId ? liveBackgroundTasks.get(detachedTaskId) : undefined
  const detachedPart = useMemo<MessagePart | undefined>(() => detachedTask ? {
    type: "tool_use",
    content: "",
    toolName: detachedTask.kind === "agent" ? "Agent" : detachedTask.kind === "shell" ? "Bash" : "Task",
    toolUseId: detachedTask.parentToolUseId ?? detachedTask.taskId,
    task: detachedTask,
  } : undefined, [detachedTask])

  const sessionLine = isStreaming || isReconnecting
    ? renderStatusLine
      ? renderStatusLine({ isStreaming, isReconnecting, messages: liveMessages, pendingQuestion: pendingQuestion ?? null, providerRetry })
      : <StreamingStatusLine isStreaming={isStreaming} isReconnecting={isReconnecting} messages={liveMessages} providerRetry={providerRetry} />
    : pendingQuestion && !renderStatusLine
      ? <PendingQuestionLine kind={isPermissionQuestion(pendingQuestion) ? "permission" : "question"} />
      : null
  const backgroundSummary = sessionLine ? null : summarizeBackgroundActivity(orderedTasks, hostActivity, { turnEnded })
  const backgroundColor = backgroundSummary?.source === "host"
    ? hostItems[0]?.color ?? PART_COLOR.delegation
    : orderedTasks[0] ? taskColor(orderedTasks[0]) : PART_COLOR.delegation
  // Host work that is only waiting, blocked or unknown keeps the spinner still, like its shapes.
  const backgroundPaused = backgroundSummary?.paused || backgroundSummary?.source === "host"
    && !hostItems.some(item => item.running) && !activeJobs.some(job => job.state === "running")
  const alsoRunning = sessionLine ? describeAlsoRunning(orderedTasks) : null
  // The session is not working and host work has the words: a first host item that is a square in the spinner's
  // colour would only repeat it, so its own marker leads the row (its button and painted layer keep the hover).
  // Items that don't ask for a square (circles, or no shape at all) keep the spinner as they always have.
  const hostItemLeads = !sessionLine && backgroundSummary?.source === "host"
    && (hostItems[0]?.shape === "square" || hostItems[0]?.shape === "check") && hostItems[0].color === backgroundColor
  // Host words open the host item they name, when the host says which; the same dialog as its shape.
  const hostOpenKey = hostActivity?.openKey && hostItems.some(item => item.key === hostActivity.openKey) ? hostActivity.openKey : null
  const openHostText = hostOpenKey ? () => setOpenHostKey(hostOpenKey) : undefined
  const statusLine = (
    <div data-slot="activity-status-row" className="min-w-0">
      <ActivityShapesProvider value={<ActivityShapes shapes={activityShapes} />}>
        <ActivityNoteProvider value={alsoRunning ? { label: alsoRunning, onOpen: openRunningWork } : null}>
          {sessionLine ?? (backgroundSummary && (
            <ChatStatusLine color={backgroundColor} paused={backgroundPaused} spinner={!hostItemLeads} icon={backgroundSummary.icon} label={backgroundSummary.label} title={backgroundSummary.title}
              trailing={backgroundSummary.source === "host" ? hostActivity?.action : undefined}
              onOpen={backgroundSummary.source === "host" ? openHostText : openRunningWork} />
          ))}
        </ActivityNoteProvider>
      </ActivityShapesProvider>
      <PartModal part={detachedPart} open={!!detachedPart} onClose={() => setDetachedTaskId(null)}
        {...toolDetails}
        resolveFileLink={resolveFileLink} resolveImageSrc={resolveImageSrc} resolveEventLink={resolveEventLink} resolveAgentNote={resolveAgentNote} renderEventDetails={renderEventDetails}
        resolveAgentInfo={props.resolveAgentInfo}
        loadTranscriptPayload={loadTranscriptPayload} getTranscriptPayloadDownloadUrl={getTranscriptPayloadDownloadUrl} />
      <ActivityItemDialog item={shownHostItem} onClose={() => setOpenHostKey(null)} />
      <ActivityItemDialog item={taskListItem} onClose={() => setTaskListOpen(false)} />
      {shownJob && <JobSummary job={shownJob} onStop={onStopJob} resolveImageSrc={resolveImageSrc} onClose={() => setOpenJobId(null)} />}
    </div>
  )

  // Maintenance, an offline node and provider sign-in show in the composer's status badge.
  const offlineSessionNode = props.offlineSessionNode
  const offlineQueued = useMemo(() => offlineSessionNode ? visibleOutgoing.filter(item =>
    item.remoteState === "pending" && !item.optimistic && (!item.kind || item.kind === "message"),
  ).length : 0, [offlineSessionNode, visibleOutgoing])
  const providerAuthentication = props.providerAuthenticationRecovery ?? null
  const composerStatus = useMemo((): SessionStatusInput => ({
    maintenance: maintenanceStatus ? { status: maintenanceStatus, hasServerSession, unavailable: maintenanceStatusUnavailable } : null,
    offlineNode: offlineSessionNode ? { name: offlineSessionNode.name, queued: offlineQueued } : null,
    providerAuthentication,
  }), [maintenanceStatus, hasServerSession, maintenanceStatusUnavailable, offlineSessionNode, offlineQueued, providerAuthentication])

  const composerEl = hideComposer ? null : (
    <Composer
      ref={composerRef}
      onSend={enqueueMessage}
      onSendInput={enqueueInput}
      onInterrupt={interrupt}
      submitHandlesInterrupt={messageQueue.remote}
      disabled={disabled}
      isStreaming={isStreaming}
      supportsSteering={supportsSteering}
      backgroundStopWarning={backgroundStopWarning(runningBackgroundTasks)}
      interrupting={interrupting}
      resumePending={resumePending}
      placeholder={voice.interimTranscript ?? placeholder}
      permissionMode={permissionMode}
      onTogglePlanMode={onTogglePlanMode}
      pendingQuestion={!!answerable}
      onAnswerQuestion={onAnswerQuestion}
      onResume={onResume}
      sessionId={sessionId}
      autoFocusMode={autoFocusMode}
      enableImageAttachments={enableImageAttachments}
      enableFileAttachments={enableFileAttachments}
      attachmentTransport={attachmentTransport}
      draftStorageKey={draftStorageKey}
      renderInlineAction={inlineAction}
      renderComposerAttachments={renderComposerAttachments}
      renderAttachmentActions={renderAttachmentActions}
      sessionHealth={props.sessionHealth}
      status={composerStatus}
    />
  )

  if (messages.length === 0 && !header && visibleOutgoing.length === 0 && !eventPlacement?.waiting.size && !eventPlacement?.waitingMarkers.size && !isStreaming && !answerable) {
    return (
      <div data-slot="chat-panel" className={`flex-1 flex flex-col min-h-0 min-w-0 ${className || ""}`}>
        <div className="flex-1 flex flex-col items-center justify-center gap-4 text-text-muted">
          <div className="text-center">
            <i className="ph ph-terminal-window text-3xl mx-auto mb-3 opacity-30" />
            <p className="text-sm">{uiText("sendAMessageToGetStarted")}</p>
          </div>
        </div>
        {footer}
        {composerEl}
      </div>
    )
  }

  const visibleMessages = startIndex > 0 ? messages.slice(startIndex) : messages
  const previousProvider = activityProviderBefore(messages, startIndex)
  const waitingMarkers = eventPlacement && !reading ? [...eventPlacement.waitingMarkers.values()] : undefined
  // Rows keep their identity while what they draw is unchanged, so a delta re-renders the row it changes.
  const timelineRows = reuseTimelineRows(timelineRowsRef.current, projectActivityTimeline(visibleMessages, startIndex, props.eventRows?.isRow, isMarkerShown, previousProvider, waitingMarkers, messages))
  timelineRowsRef.current = timelineRows
  // A job is a twin right after the square of the tool call that launched it; one no loaded
  // result names sits at the end of its block's last frieze row (a row with none gets one). Not rendered: not shown. A row's list keeps its reference while its
  // jobs are the same, so the row's memo holds while unrelated rows stream.
  const placedJobs = anchoredJobs ? jobsByTimelineRow(timelineRows, anchoredJobs, messages) : null
  const previousRowJobs = rowJobsRef.current
  const rowJobs = new Map<string, readonly ChatJob[]>()
  for (const [key, list] of placedJobs ?? []) {
    const visible = props.hideJobMarkers ? list.filter(job => isActiveJob(job) || job.state === "failed") : list
    if (visible.length === 0) continue
    const previous = previousRowJobs.get(key)
    rowJobs.set(key, previous && previous.length === visible.length && previous.every((job, index) => job === visible[index]) ? previous : visible)
  }
  rowJobsRef.current = rowJobs
  activityRowsRef.current = timelineRows
    .filter(row => row.kind === "activity" || rowJobs.has(row.key))
    .map(row => {
      const twins = rowJobs.get(row.key)
      return {
        id: row.block.id, parts: row.block.parts, toolResults: row.toolResults,
        jobs: twins?.map(job => ({ id: job.id, after: jobLaunchIndex(job, row.block.parts, row.toolResults) })),
      }
    })
  const inlineOutgoing = reading ? [] : visibleOutgoing.filter(item => !eventPlacement?.waiting.has(item.id)
    && (item.appearance === "message" || item.remoteState === "delivered"))
  const waitingOutgoing = reading ? [] : messageQueue.queue.filter(item => eventPlacement?.waiting.has(item.id)
    || (visibleOutgoing.includes(item) && item.appearance !== "message" && item.remoteState !== "delivered"))
  const inlineTimeline = [
    ...timelineRows.map((row, sequence) => ({
      kind: "message" as const,
      key: `timeline:${row.key}`,
      timestamp: Date.parse(row.block.timestamp),
      sequence,
      row,
    })),
    ...inlineOutgoing.map((item, index) => ({
      kind: "outgoing" as const,
      key: `outgoing:${item.id}`,
      timestamp: queuedMessageTimelineTimestamp(item),
      sequence: timelineRows.length + index,
      item,
    })),
  ].sort((left, right) => {
    const leftTime = Number.isFinite(left.timestamp) ? left.timestamp : Number.MAX_SAFE_INTEGER
    const rightTime = Number.isFinite(right.timestamp) ? right.timestamp : Number.MAX_SAFE_INTEGER
    return leftTime - rightTime || left.sequence - right.sequence
  })
  const visualTimeline = [
    ...inlineTimeline,
    ...(reading ? [] : [{ kind: "status" as const, key: "streaming-status" }]),
    ...waitingOutgoing.map(item => ({ kind: "outgoing" as const, key: `outgoing:${item.id}`, item })),
  ]
  // An approval whose tool call isn't on screen still gets its card: at the end
  // of the last assistant row, like a question card, or above the status line
  // when there is no assistant row yet.
  const unanchored = findUnanchoredApprovals(visibleMessages, approvals)
  const unanchoredApprovals = unanchored.length ? unanchored : NO_APPROVALS
  const fallbackApprovalRowKey = unanchored.length
    ? inlineTimeline.filter(visual => visual.kind === "message" && visual.row.kind !== "event-row"
        && visual.row.sourceIndices.includes(lastAssistantIndex)).at(-1)?.key ?? null
    : null
  const standaloneApprovals = unanchored.length && !fallbackApprovalRowKey ? unanchored : NO_APPROVALS
  const liveQuestionRowKey = questionCardRowKey(timelineRows, lastAssistantIndex)
  // One assistant block can yield several activity and content rows. Use the
  // latest activity row for foreground Pulse, or the status line before it exists.
  const workingPulseRowKey = friezeDensity === "pulse" && isStreaming && !answerable
    ? timelineRows.filter(row => row.kind === "activity" && row.sourceIndices.includes(lastAssistantIndex)
        && !isEventBlock(row.block)).at(-1)?.key
    : undefined
  const standaloneAttention = !!(answerable && !liveQuestionRowKey) || standaloneApprovals.some(approval => approval.outcome === null)
  const answerLiveQuestion: typeof onAnswerQuestion = answerable && onAnswerQuestion
    ? (answer, payload) => onAnswerQuestion(answer, { ...payload, requestId: answerable.requestId })
    : undefined
  return (
    <div data-slot="chat-panel" className={`flex-1 flex flex-col min-h-0 min-w-0 relative ${className || ""}`}>
      {header && <div className="shrink-0">{header}</div>}

      {/* The jump control belongs to the history viewport, not the whole chat.
          Composer height is deliberately irrelevant: attachments, textarea
          growth and the mobile keyboard can all resize it independently. */}
      <div className="relative flex-1 min-h-0">
        <div ref={scrollRef} onScroll={handleScroll} onWheel={releaseFocus} onTouchMove={releaseFocus} onPointerDown={releaseFocus} className="h-full overflow-y-auto overflow-x-hidden py-3">
          {timeline?.visible && messages.length > 0 && (
            <ConversationTimeline key={sessionKey} items={timelineItems} scrollerRef={scrollRef} contentRef={contentRef}
              onGoTo={timeline.onGoToMessage} resolveImageSrc={resolveImageSrc} detached={!!reading} />
          )}
          {/* Desktop message actions sit in the gutters beside the transcript. */}
          <div ref={contentRef} className="max-w-3xl mx-auto px-4 md:px-8 min-w-0">
            {(startIndex > 0 || hasEarlierMessages) && (
              <button
                onClick={revealEarlier}
                disabled={isLoadingEarlier}
                className="w-full flex items-center gap-3 py-2 mb-2 text-[11px] text-text-muted hover:text-muted-foreground transition-colors cursor-pointer"
                title={uiText("showEarlierMessages")}
              >
                <span className="h-px flex-1 bg-overlay-6" />
                <i className={`ph-bold ${isLoadingEarlier ? "ph-spinner animate-spin" : "ph-caret-up"} text-[9px]`} />
                <span>{startIndex > 0 ? uiText("olderMessages", { count: startIndex }) : uiText("earlierMessages")}</span>
                <span className="h-px flex-1 bg-overlay-6" />
              </button>
            )}
            <BackgroundWorkContext.Provider value={backgroundWork}>
            <ActivityRowsContext.Provider value={getActivityRows}>
            <ChatJobsContext.Provider value={jobsStore}>
              {visualTimeline.map((visual) => {
                if (visual.kind === "status") return <div key={visual.key}>
                  {friezeDensity === "pulse" && (standaloneAttention || isStreaming && !workingPulseRowKey && !answerable) && (
                    <FriezeDisclosure pulse count={0} needsAttention={standaloneAttention}
                      workingColor={isStreaming ? PART_COLOR.readOnly : undefined} />
                  )}
                  {answerable && !liveQuestionRowKey && (
                    <QuestionCard
                      key={answerable.requestId}
                      question={answerable.question}
                      questions={answerable.questions ?? null}
                      status="pending"
                      onAnswer={answerLiveQuestion}
                      declinable={!!answerable.requestId}
                      resolveImageSrc={resolveImageSrc}
                    />
                  )}
                  {standaloneApprovals.map(approval => (
                    <PermissionApprovalCard key={approval.key} approval={approval}
                      onDecide={onPermissionDecision && approval.requestId
                        ? decision => onPermissionDecision({ requestId: approval.requestId, toolUseId: approval.request.toolUseId ?? null, decision })
                        : undefined} />
                  ))}
                  {statusLine}
                </div>
                if (visual.kind === "outgoing") return renderQueuedGhost(visual.item)
                const row = visual.row
                const block = row.block
                if (row.kind === "event-row") {
                  const part = block.parts[0]
                  return (
                    <div
                      key={visual.key}
                      className="mb-4 msg-enter-ai"
                      data-message-uid={block.id}
                      data-input-message-uid={part.messageUid}
                      data-chat-entrance-row=""
                    >
                      {props.eventRows?.render(part, { queueStatus: resolveEventQueueStatus(part) })}
                    </div>
                  )
                }
                const index = row.sourceIndices[row.sourceIndices.length - 1] ?? 0
                const isLastAssistant = row.sourceIndices.includes(lastAssistantIndex)
                const ownsQuestion = row.key === liveQuestionRowKey
                // A content row from one message: its menu acts on that whole message.
                const singleSource = row.kind === "message" && row.sourceIndices.length === 1
                const reconcilesAnimatedOutgoing = block.role === "user" && settledUids.includes(String(block.id))
                const senderAgent = block.senderAgentId && props.resolveAgentInfo
                  ? props.resolveAgentInfo(block.senderAgentId)
                  : undefined
                const message = (
                  <ChatMessage
                    key={visual.key}
                    {...toolDetails}
                    block={block}
                    // Only the canonical replacement for an outgoing bridge has
                    // already animated. Historical user rows should enter beside
                    // assistant content whenever a conversation is revealed.
                    animateEntrance={isConversationEntrance || !reconcilesAnimatedOutgoing}
                    blockIndex={index}
                    isStreaming={isStreaming && isLastAssistant}
                    isLastAssistantBlock={isLastAssistant}
                    friezeDensity={friezeDensity}
                    ownsWorkingPulse={row.key === workingPulseRowKey}
                    permissionMode={permissionMode}
                    onExecutePlan={onExecutePlan}
                    planFileContent={hasExitPlanPart(block) ? planFileContent : null}
                    pendingQuestion={ownsQuestion ? answerable : null}
                    questionOutcome={ownsQuestion ? questionOutcome : undefined}
                    onAnswerQuestion={ownsQuestion ? answerLiveQuestion : undefined}
                    permissionApprovals={approvals}
                    unanchoredApprovals={visual.key === fallbackApprovalRowKey ? unanchoredApprovals : undefined}
                    onPermissionDecision={onPermissionDecision}
                    resolveImageSrc={resolveImageSrc}
                    resolveFileLink={resolveFileLink}
                    resolveEventLink={resolveEventLink} resolveAgentNote={resolveAgentNote} renderEventDetails={renderEventDetails}
                    resolveEventQueueStatus={resolveEventQueueStatus}
                    resolveAgentInfo={props.resolveAgentInfo}
                    loadTranscriptPayload={loadTranscriptPayload}
                    getTranscriptPayloadMediaUrl={getTranscriptPayloadMediaUrl}
                    getTranscriptPayloadDownloadUrl={getTranscriptPayloadDownloadUrl}
                    assistantAvatar={props.assistantAvatar}
                    senderName={row.ownsSender ? senderAgent?.name : undefined}
                    senderAvatarUrl={row.ownsSender ? senderAgent?.avatarUrl : undefined}
                    senderPresentation={props.senderPresentation}
                    renderExtra={row.ownsActions ? renderMessageExtra : undefined}
                    renderSideActions={row.ownsActions ? renderSideActions : undefined}
                    getMessageActions={singleSource ? messageActions : undefined}
                    actionBlock={singleSource ? messages[row.sourceIndices[0]] : undefined}
                    compactAfter={row.compactAfter}
                    showActions={row.ownsActions}
                    turnOrigins={row.turnOrigins}
                    toolResults={row.toolResults}
                    errorRewindTarget={rollbackAvailable && hasErrorPart(block)
                      ? rollbackTargetBefore(messages, index) ?? undefined
                      : undefined}
                    onRewind={setRollbackTarget}
                    jobs={rowJobs.get(row.key)}
                  />
                )
                return props.renderTranscriptAnchor ? (
                  <Fragment key={visual.key}>
                    {message}
                    {props.renderTranscriptAnchor(block, row.sourceIndices)}
                  </Fragment>
                ) : message
              })}
            </ChatJobsContext.Provider>
            {reading ? (
              <button
                type="button"
                data-slot="later-messages"
                onClick={revealLater}
                disabled={reading.isLoadingLater}
                className="w-full flex items-center gap-3 py-2 mt-2 text-[11px] text-text-muted hover:text-muted-foreground transition-colors cursor-pointer"
              >
                <span className="h-px flex-1 bg-overlay-6" />
                <i aria-hidden="true" className={`ph-bold ${reading.isLoadingLater ? "ph-spinner animate-spin" : "ph-caret-down"} text-[9px]`} />
                <span>{uiText("laterMessages")}</span>
                <span className="h-px flex-1 bg-overlay-6" />
              </button>
            ) : props.transcriptTail}
            </ActivityRowsContext.Provider>
            </BackgroundWorkContext.Provider>
          </div>
        </div>

        {timeline?.shortcutGroup && (
          <ConversationTimelineShortcuts group={timeline.shortcutGroup} items={timelineItems} scrollerRef={scrollRef}
            onGoTo={timeline.onGoToMessage} onEnd={scrollToBottom} detached={!!reading} />
        )}
        {/* In the free margin right of the text, never over it. */}
        {(showScrollBtn || reading) && (
          <button
            type="button"
            data-slot="scroll-to-bottom"
            onMouseDown={event => event.preventDefault()}
            onClick={scrollToBottom}
            className="absolute bottom-0 right-0 z-10 flex h-11 w-6 cursor-pointer items-center justify-end rounded-md pr-0.5 text-text-muted outline-none transition-colors hover:text-contrast focus-visible:ring-2 focus-visible:ring-ring md:bottom-2 md:right-1 md:size-7 md:justify-center md:pr-0 md:hover:bg-overlay-6"
            aria-label={uiText("scrollToBottom")}
            title={timeline?.shortcutGroup ? uiText("scrollToBottomKey", { shortcut: timelineKeyLabel("down") }) : uiText("scrollToBottom")}
          >
            <i aria-hidden="true" className={`ph-bold ph-arrow-down text-xs md:text-sm ${isStreaming ? "text-status-live" : ""}`} />
          </button>
        )}
      </div>

      {footer}
      {composerEl}
      <RollbackDialog
        messageUid={rollbackTarget}
        onConfirm={confirmRollback}
        onClose={() => setRollbackTarget(null)}
      />
      <MediaLightbox />
    </div>
  )
}
