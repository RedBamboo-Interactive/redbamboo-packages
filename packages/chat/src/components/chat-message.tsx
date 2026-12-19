import { getLocaleFormatter } from "@redbamboo/ui"
import { translateUi, useUiText } from "../localization"
import { EventQueueStatusBar, type ResolveEventQueueStatus } from "./event-queue-status"
import { memo, useState, useRef, useEffect, useCallback, useContext } from "react"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { rehypeHighlight } from "../lib/rehype-highlight"
import {
  ActionMenuItems,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  ImageLightbox,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  copyTextToClipboard,
  useContextMenuEnabled,
  useContextTarget,
  useUiEnvironment,
  type ContextMenuEntry,
} from "@redbamboo/ui"
import type { FriezeDensity, MessageBlock, MessagePart, ImageAttachment, PendingQuestion, PermissionApproval, PermissionDecisionPayload, QuestionAnswerPayload, QuestionOutcome, TranscriptPayloadLoader, TranscriptPayloadRef, AgentDisplayInfo, ResolveAgentInfo, ToolDetailProps } from "../types"
import { ImageThumbnail, StreamingText, MarkdownRenderer } from "./streaming-text"
import { HostBlockScope } from "./host-blocks"
import { stableMessageKey } from "../lib/host-blocks"
import { resolveChatMediaSrc } from "../lib/media-url"
import { ContextSquare, parseContextFromMessage, extractRawContextXml } from "./context-card"
import { stripHiddenMessageEnvelopes } from "../lib/message-content"
import { ToolInputView } from "./tool-input-view"
import { ToolOutputView } from "./tool-output"
import { LazyToolOutput } from "./lazy-tool-output"
import { ToolFieldDetails, type ToolFieldSection } from "./tool-field-details"
import { TERMINAL_INPUT_TOOL_NAME, TERMINAL_POLL_TOOL_NAME, TerminalInputDetails, TerminalPollDetails } from "./terminal-activity-details"
import { agentNoteTime, parseEventPart, EventView, type ParsedEvent, type RenderEventDetails, type ResolveAgentNote } from "./event-view"
import { isEventBlock, isEventPart, usesSquareEventMarker } from "../lib/event-parts"
import { getPartToolName, getPartToolCategory } from "../lib/tool-semantics"
import { PART_COLOR, getPartColor, getSpinnerColor, isBackgroundRunning } from "../lib/part-colors"
import { findPairedResult, turnOriginOf } from "../lib/background-work"
import { BackgroundTaskPanel, ChildFrieze, TurnOriginDot, TurnOriginMarker, childLabel, useBackgroundWork } from "./background-task-view"
import { messageProviderName, type ActivityTurnOrigin } from "../lib/activity-timeline"
import { CONTEXT_COMPACTION_TOOL_NAME } from "../lib/chat-status"
import { resolveQuestionCardContent, settledAnswerLoader } from "../lib/question-card"
import { QuestionCard, type QuestionCardStatus } from "./question-card"
import { PermissionApprovalCard } from "./permission-approval-card"
import { StoredMessageContext } from "./message-context-view"
import { MESSAGE_CONTEXT_BLOCK_KEY } from "../lib/message-context"
import { approvalsOnParts } from "../lib/permission-approval"
import { AudioPlayerWidget } from "./audio-player-widget"
import { USER_BUBBLE_SHAPE_STYLE } from "./user-bubble-shape"
import { AttachmentCard } from "./attachment-card"
import { parseNovaEvent } from "../lib/nova-event"
import { NovaEventSquare } from "./nova-event-square"
import { getAgentJobHref } from "../lib/session-resource-links"
import { isVisibleErrorPart, squarePosition, squareSequence, standaloneToolResults, stepSquare, type SquareRef, type SquareRow } from "../lib/part-navigation"
import { ActivityRowsContext } from "./activity-rows-context"
import { rehypeOrderedListMarkers } from "../lib/ordered-list-markers"
import { messageActionEntries, messageMarkdown, partActionEntries } from "../lib/chat-actions"
import { REWIND_ICON, REWIND_LABEL } from "../lib/conversation-rollback"
import { jobLaunchIndex, type ChatJob } from "../lib/chat-jobs"
import { JobTwin, jobTwinColor, useChatJobsStore, useLiveJob } from "./job-twin"
import { FriezeDisclosure } from "./frieze-disclosure"
import { friezeMarkerFailed, friezeMarkerPaint, isCompactFrieze, isErrorResult, toolActivityDescription } from "../lib/frieze-presentation"
import { JobSummaryBody, jobSummaryContentProps } from "./job-summary"

interface TaskNotification {
  taskId: string
  status: string
  summary: string
  outputFile: string
}

function parseTaskNotification(content: string): TaskNotification | null {
  if (!content.includes("<task-notification>")) return null
  return {
    taskId: content.match(/<task-id>(.*?)<\/task-id>/s)?.[1]?.trim() || "",
    status: content.match(/<status>(.*?)<\/status>/s)?.[1]?.trim() || "",
    summary: content.match(/<summary>(.*?)<\/summary>/s)?.[1]?.trim() || "Background task",
    outputFile: content.match(/<output-file>(.*?)<\/output-file>/s)?.[1]?.trim() || "",
  }
}

export { getPartColor, getSpinnerColor }

function isPlanFile(path: string): boolean {
  return path.includes(".claude/plans/") || path.includes(".claude\\plans\\")
}

export function extractPlanFileContent(messages: MessageBlock[]): string | null {
  // Cheap containment pre-check: this runs on every stream event, and parsing
  // every tool input of a long conversation is what makes it expensive.
  const mayHavePlan = messages.some((block) =>
    block.role === "assistant" && block.parts.some((part) =>
      part.type === "tool_use"
      && (part.toolName === "Write" || part.toolName === "Edit")
      && part.toolInput?.includes(".claude"),
    ),
  )
  if (!mayHavePlan) return null

  let planContent: string | null = null
  for (const block of messages) {
    if (block.role !== "assistant") continue
    for (const part of block.parts) {
      if (part.type !== "tool_use" || !part.toolInput) continue
      if (part.toolName !== "Write" && part.toolName !== "Edit") continue
      try {
        const input = JSON.parse(part.toolInput)
        if (part.toolName === "Write" && isPlanFile(input.file_path || "")) {
          planContent = input.content || null
        } else if (part.toolName === "Edit" && planContent && isPlanFile(input.file_path || "")) {
          const { old_string, new_string, replace_all } = input
          if (old_string && typeof new_string === "string") {
            planContent = replace_all
              ? planContent.replaceAll(old_string, new_string)
              : planContent.replace(old_string, new_string)
          }
        }
      } catch { /* malformed JSON — skip */ }
    }
  }
  return planContent
}

interface ChatMessageProps extends ToolDetailProps {
  block: MessageBlock
  animateEntrance?: boolean
  isStreaming?: boolean
  isLastAssistantBlock?: boolean
  friezeDensity?: FriezeDensity
  /** The panel gives one projected row the foreground working Pulse. */
  ownsWorkingPulse?: boolean
  permissionMode?: string
  onExecutePlan?: () => void
  planFileContent?: string | null
  pendingQuestion?: PendingQuestion | null
  /** How the last question ended, when the host tracks it. See QuestionCard. */
  questionOutcome?: QuestionOutcome | null
  onAnswerQuestion?: (answer: string, payload?: QuestionAnswerPayload) => void
  /**
   * Approvals in this conversation. Each is drawn under the frieze holding its
   * tool call, wherever that call renders; keep the reference stable.
   */
  permissionApprovals?: readonly PermissionApproval[]
  /** Approvals with no tool call on screen, drawn standalone at the end of this block. */
  unanchoredApprovals?: readonly PermissionApproval[]
  onPermissionDecision?: (payload: PermissionDecisionPayload) => void | Promise<void>
  resolveImageSrc?: (src: string) => string | undefined
  resolveFileLink?: (filePath: string, opts?: { line?: number }) => (() => void) | undefined
  /**
   * Resolve a frieze event to a navigation action (e.g. open the discussion a
   * discussion-activity event points at). Return undefined when the event
   * isn't linkable — the affordance is hidden in that case.
   */
  resolveEventLink?: (event: ParsedEvent) => (() => void) | undefined
  resolveAgentNote?: ResolveAgentNote
  renderEventDetails?: RenderEventDetails
  resolveEventQueueStatus?: ResolveEventQueueStatus
  /** Agent identity for event senders, e.g. the portrait on an Agent note. */
  resolveAgentInfo?: ResolveAgentInfo
  loadTranscriptPayload?: TranscriptPayloadLoader
  getTranscriptPayloadMediaUrl?: (ref: TranscriptPayloadRef) => string
  getTranscriptPayloadDownloadUrl?: (ref: TranscriptPayloadRef) => string
  assistantAvatar?: string
  senderName?: string
  senderAvatarUrl?: string
  senderPresentation?: "compact" | "portrait"
  extra?: React.ReactNode
  sideActions?: React.ReactNode
  /** Index of the block in the full message list, for the render callbacks. */
  blockIndex?: number
  /**
   * Render-function alternatives to `extra`/`sideActions`. Prefer these from
   * list renderers: element props are recreated every parent render and defeat
   * this component's memo(), while a stable function keeps it effective.
   */
  renderExtra?: (block: MessageBlock, index: number) => React.ReactNode
  renderSideActions?: (block: MessageBlock, index: number) => React.ReactNode
  /**
   * Host items for this message's Leaf menu (Nova's React), after Copy. Passing
   * it says the side actions are reachable from the menu, so while the menu is
   * on a touch long-press opens the shared sheet instead of the action row.
   */
  getMessageActions?: (block: MessageBlock, index: number) => ContextMenuEntry[]
  /**
   * The whole message when this row shows one segment of it (an assistant turn
   * split around its activity). Every segment's menu acts on the whole message.
   */
  actionBlock?: MessageBlock
  /** Projected segments of one canonical message should not add message spacing. */
  compactAfter?: boolean
  /** Activity rows spanning multiple canonical messages have no single owner. */
  showActions?: boolean
  /** Turn-origin circles drawn inside this activity row's frieze. */
  turnOrigins?: readonly ActivityTurnOrigin[]
  toolResults?: ReadonlyMap<MessagePart, MessagePart>
  /**
   * This row shows a refusal or an error and the conversation can be rewound past it: the message
   * to rewind to. A visible button, because a person who just hit a refusal has to find it without
   * knowing about any menu, and it must not depend on the Leaf menu preference.
   */
  errorRewindTarget?: string
  onRewind?: (messageUid: string) => void
  /**
   * Jobs this row draws as twins, in launch order, at the end of its last
   * frieze (one is created when the row has none). Keep the reference stable.
   */
  jobs?: readonly ChatJob[]
  /** Stop a running job from its summary, when no ChatPanel provides it. */
  onStopJob?: (job: ChatJob) => Promise<void> | void
}

export const ChatMessage = memo(function ChatMessage({
  block,
  animateEntrance = true,
  isStreaming,
  isLastAssistantBlock,
  friezeDensity,
  ownsWorkingPulse = true,
  permissionMode,
  onExecutePlan,
  planFileContent,
  pendingQuestion,
  questionOutcome,
  onAnswerQuestion,
  permissionApprovals,
  unanchoredApprovals,
  onPermissionDecision,
  resolveImageSrc,
  resolveFileLink,
  resolveEventLink,
  resolveAgentNote,
  renderEventDetails,
  resolveEventQueueStatus,
  resolveAgentInfo,
  loadTranscriptPayload,
  getTranscriptPayloadMediaUrl,
  getTranscriptPayloadDownloadUrl,
  loadToolField, getToolFieldDownloadUrl, downloadToolField, toolDetailScopeKey,
  assistantAvatar,
  senderName,
  senderAvatarUrl,
  senderPresentation = "compact",
  extra,
  sideActions,
  blockIndex = 0,
  renderExtra,
  renderSideActions,
  getMessageActions,
  actionBlock,
  compactAfter = false,
  showActions = true,
  turnOrigins,
  toolResults,
  errorRewindTarget,
  onRewind,
  jobs,
  onStopJob,
}: ChatMessageProps) {
  const { t: uiText } = useUiText()
  // Entrance is a mount-time decision. Queue reconciliation can remove the
  // outgoing bridge immediately after this row mounts; changing the prop then
  // must not start (or cancel) an animation on an already-present message.
  const animateOnMount = useRef(animateEntrance).current
  const entranceStyle = useRef({ "--msg-enter-delay": "0ms" } as React.CSSProperties).current
  const entranceRowProps = {
    "data-message-uid": block.id,
    "data-chat-entrance-row": animateOnMount ? "" : undefined,
    style: entranceStyle,
  }
  const environment = useUiEnvironment()
  const extraNode = showActions ? (extra ?? renderExtra?.(block, blockIndex)) : null
  const sideActionsNode = showActions ? (sideActions ?? renderSideActions?.(block, blockIndex)) : null
  const [actionsOpen, setActionsOpen] = useState(false)
  const [portraitPreview, setPortraitPreview] = useState<{ src: string; alt: string } | null>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const didFire = useRef(false)
  const actionsRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const leafMenu = useContextMenuEnabled()
  const isLiveBlock = block.role !== "user" && !!isStreaming && !!isLastAssistantBlock
  // A person's row, the row that owns a message's rail, and every other text
  // segment of that message have the message's menu once it has settled.
  const messageBlock = actionBlock ?? block
  const hasMessageActions = (block.role === "user" || showActions || !!actionBlock) && !isLiveBlock
  const messageEntries = (): ContextMenuEntry[] => messageActionEntries({
    markdown: messageMarkdown(messageBlock),
    copyText: () => { void copyTextToClipboard(visibleMessageText(rowRef.current, messageBlock.id) || messageMarkdown(messageBlock), environment.document) },
    copyMarkdown: () => { void copyTextToClipboard(messageMarkdown(messageBlock), environment.document) },
    extra: getMessageActions?.(messageBlock, blockIndex),
    openInfo: () => setInfoOpen(true),
    labels: { copyText: uiText("copyText"), copyMarkdown: uiText("copyMarkdown"), info: uiText("info") },
  })
  useContextTarget(rowRef, () => hasMessageActions ? messageEntries() : null)
  // While the Leaf menu is on, a row whose side actions are all reachable from
  // its menu (it has none, or the host describes them) hands its long-press to
  // the shared sheet. With the menu off, or side actions the menu cannot reach
  // (Roleplay's edit pencil), the row keeps its own action row below.
  const leafLongPress = leafMenu && (!showActions || !!getMessageActions || (!sideActions && !renderSideActions))

  const onTouchStart = useCallback(() => {
    didFire.current = false
    longPressTimer.current = setTimeout(() => {
      didFire.current = true
      setActionsOpen(true)
    }, 500)
  }, [])

  const cancelLongPress = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null }
  }, [])

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    if (didFire.current) e.preventDefault()
  }, [])

  useEffect(() => {
    if (!actionsOpen) return
    const dismiss = (e: Event) => {
      // Taps inside the action row are the entire point of having opened it.
      // Dismissing on those would hide the row between `touchstart` and
      // `touchend`, and the browser never dispatches `click` into a
      // display:none subtree -- so on touch the reaction picker could never
      // be opened on a message that had no reactions yet.
      if (actionsRef.current?.contains(e.target as Node)) return
      setActionsOpen(false)
    }
    // Deferred so the touch that opened the row doesn't immediately close it.
    // Not `once`, or the first tap anywhere (including inside the row) would
    // consume the listener and leave the row stuck open afterwards.
    const id = setTimeout(() => {
      environment.document.addEventListener("touchstart", dismiss)
      environment.document.addEventListener("mousedown", dismiss)
    }, 0)
    return () => { clearTimeout(id); environment.document.removeEventListener("touchstart", dismiss); environment.document.removeEventListener("mousedown", dismiss) }
  }, [actionsOpen, environment.document])

  const touchProps = leafLongPress
    ? { "data-leaf-long-press": "" }
    : { onTouchStart, onTouchEnd: cancelLongPress, onTouchMove: cancelLongPress, onContextMenu }
  const leafActionsMenu = leafMenu && hasMessageActions ? (
    <div className="opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100 group-data-[actions]/msg:opacity-100 has-[[data-popup-open]]:opacity-100 transition-opacity duration-150">
      <MessageActionsMenu getEntries={messageEntries} />
    </div>
  ) : null
  const portraitSender = senderPresentation === "portrait"
    && block.parts.every(part => part.type === "text" || part.type === "image" || part.type === "audio")

  const portrait = (side: "left" | "right") => {
    if (!senderName) return null
    // Hosts do not necessarily scan linked package sources for uncommon
    // Tailwind utilities. Keep placement and the semantic border live at runtime.
    const portraitStyle = {
      borderColor: "var(--color-border-subtle)",
      float: side,
      marginLeft: side === "right" ? "0.75rem" : undefined,
      marginRight: side === "left" ? "0.75rem" : undefined,
      position: "relative",
      zIndex: 1,
    } as React.CSSProperties
    if (!senderAvatarUrl) {
      return (
        <span
          data-chat-sender-presentation="portrait"
          data-chat-sender-name={senderName}
          title={senderName}
          className="mb-1 grid h-10 w-10 place-items-center rounded-xl border border-border-subtle bg-overlay-8 text-sm font-semibold text-text-muted shadow-md sm:h-11 sm:w-11"
          style={portraitStyle}
        >
          {senderName.slice(0, 1).toUpperCase()}
        </span>
      )
    }

    return (
      <button
        type="button"
        data-chat-sender-presentation="portrait"
        data-chat-sender-name={senderName}
        title={senderName}
        aria-label={uiText("openPortrait", { v0: senderName })}
        onClick={() => setPortraitPreview({ src: senderAvatarUrl, alt: senderName })}
        className="mb-1 h-10 w-10 cursor-zoom-in overflow-hidden rounded-xl border border-border-subtle bg-surface-deep shadow-md transition-colors hover:border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-11 sm:w-11"
        style={portraitStyle}
      >
        <img src={senderAvatarUrl} alt="" className="h-full w-full object-cover" />
      </button>
    )
  }

  if (block.role === "user") {
    const rawContent = block.parts[0]?.content || ""
    const content = stripHiddenMessageEnvelopes(rawContent)
    const notification = parseTaskNotification(rawContent)
    if (notification) {
      return <div {...entranceRowProps}><TaskNotificationSquare notification={notification} /></div>
    }

    const novaEvent = parseNovaEvent(rawContent)
    if (novaEvent) {
      return <div {...entranceRowProps}><NovaEventSquare event={novaEvent} friezeDensity={friezeDensity} /></div>
    }

    const contextData = parseContextFromMessage(rawContent)
    const contextXml = contextData ? extractRawContextXml(rawContent) : undefined
    const contextScreenshot = block.parts[0]?.images?.[0]
    const nonContextImages = block.parts[0]?.images?.slice(contextData ? 1 : 0)
    const attachments = block.parts.flatMap(part => part.attachments ?? [])

    if (contextData && !content && (!nonContextImages || nonContextImages.length === 0) && attachments.length === 0) {
      return <div {...entranceRowProps}><ContextSquare context={{ ...contextData, screenshot: contextScreenshot }} rawXml={contextXml} /></div>
    }

    return (
      <>
      <div ref={rowRef} className={`mb-3 ${animateOnMount ? "msg-enter-user" : ""} group/msg relative`} {...entranceRowProps} data-actions={actionsOpen || undefined} {...touchProps}>
        {contextData && (
          <ContextSquare context={{ ...contextData, screenshot: contextScreenshot }} rawXml={contextXml} />
        )}
        <div className="flex justify-end">
          <div className={portraitSender ? "min-w-0 max-w-[88%]" : "contents"}>
            <div
              data-chat-user-bubble
              className={`relative bg-overlay-10 px-4 py-2.5 ${portraitSender ? "max-w-full" : "max-w-[80%]"}`}
              style={portraitSender ? { ...USER_BUBBLE_SHAPE_STYLE, display: "flow-root" } : USER_BUBBLE_SHAPE_STYLE}
            >
            {portraitSender && portrait("right")}
            {senderName && !portraitSender && (
              <div className="flex items-center gap-1.5 mb-1.5">
                {senderAvatarUrl && <img src={senderAvatarUrl} alt="" className="w-4 h-4 rounded-full object-cover" />}
                <span className="text-xs text-text-muted font-medium">{senderName}</span>
              </div>
            )}
            {nonContextImages && nonContextImages.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2">
                {nonContextImages.map((img: ImageAttachment, i: number) => (
                  <img
                    key={i}
                    src={`data:${img.mediaType};base64,${img.base64}`}
                    alt=""
                    className="max-h-48 rounded-md border border-overlay-10"
                  />
                ))}
              </div>
            )}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2">
                {attachments.map(attachment => attachment.kind === "image" ? (
                  <a key={attachment.id} href={attachment.downloadUrl} target="_blank" rel="noreferrer" title={uiText("open", { v0: attachment.name })}>
                    <img src={attachment.downloadUrl} alt={attachment.name} className="max-h-48 rounded-md border border-overlay-10" />
                  </a>
                ) : (
                  <a
                    key={attachment.id}
                    href={`${attachment.downloadUrl}${attachment.downloadUrl.includes("?") ? "&" : "?"}download=true`}
                    className="block no-underline"
                    download={attachment.name}
                    data-context-media={attachmentMediaKind(attachment.mediaType)}
                    data-context-media-src={attachmentMediaKind(attachment.mediaType) ? attachment.downloadUrl : undefined}
                  >
                    <AttachmentCard attachment={attachment} />
                  </a>
                ))}
              </div>
            )}
            {content && (
              <div data-chat-user-text className="text-sm font-serif markdown-body [&>:first-child]:mt-0 [&>:last-child]:mb-0">
                <MarkdownRenderer content={content} userText resolveImageSrc={resolveImageSrc} resolveFileLink={resolveFileLink} />
              </div>
            )}
            </div>
          </div>
        </div>
        {/* Mobile styles are `max-md:`-qualified rather than unquantified base
            utilities on purpose: the host app's Tailwind sheet loads after this
            plugin's, so a bare `flex-row`/`gap-1` here loses to the host's own
            copy of that class and the `md:` override never applies. */}
        <div ref={actionsRef} className="hidden group-data-[actions]/msg:!flex [&:has([data-visible])]:!flex md:!flex max-md:flex-row-reverse items-center max-md:gap-1 max-md:mt-1 md:absolute md:left-full md:ml-1.5 md:top-0 md:flex-col md:items-center md:gap-0.5">
          {sideActionsNode}
          <div className="opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100 group-data-[actions]/msg:opacity-100 transition-opacity duration-150">
            <MessageMetadata block={block} inline open={infoOpen} onOpenChange={setInfoOpen} />
          </div>
          {leafActionsMenu}
        </div>
        {extraNode}
      </div>
      {portraitPreview && <ImageLightbox src={portraitPreview.src} alt={portraitPreview.alt} onClose={() => setPortraitPreview(null)} />}
      </>
    )
  }

  const groups = groupParts(block.parts, isLiveBlock)
  // A turn can start with visible text, leaving its origin alone in a row;
  // a job launched by a message without squares is alone in its row too.
  const twins = jobs?.length ? jobs : undefined
  const pulse = friezeDensity === "pulse"
  const waitingOnApproval = unanchoredApprovals?.some(approval => approval.outcome === null) ?? false
  const workingPulse = pulse && isLiveBlock && ownsWorkingPulse
  const needsPulse = pulse && (workingPulse || !!pendingQuestion || waitingOnApproval)
  if ((turnOrigins?.length || twins || needsPulse) && !groups.some(group => group.kind === "frieze"))
    groups.push({ kind: "frieze", parts: [], isLive: isLiveBlock })
  const lastFrieze = groups.map(group => group.kind).lastIndexOf("frieze")
  const hasExitPlanMode = block.parts.some(p => p.type === "tool_use" && p.toolName === "ExitPlanMode")

  const askQuestionPart = block.parts.find(p => p.type === "tool_use" && p.toolName === "AskUserQuestion")
  const questionFrieze = askQuestionPart ? groups.findIndex(group => group.parts.includes(askQuestionPart)) : lastFrieze
  const questionCard = resolveQuestionCardContent(pendingQuestion, askQuestionPart)
  const questionResult = askQuestionPart ? findPairedResult(block.parts, askQuestionPart, toolResults) : undefined
  const turnOrigin = turnOriginOf(block)
  const approvals = approvalsOnParts(block.parts, permissionApprovals)
  const approvalCard = (approval: PermissionApproval) => (
    <PermissionApprovalCard
      key={approval.key}
      approval={approval}
      toolInput={block.parts.find(part => part.type === "tool_use"
        && (part.toolUseId ?? part.messageId) === approval.request.toolUseId)?.toolInput}
      onDecide={onPermissionDecision && approval.requestId
        ? decision => onPermissionDecision({ requestId: approval.requestId, toolUseId: approval.request.toolUseId ?? null, decision })
        : undefined}
    />
  )
  const friezeApprovals = (parts: readonly MessagePart[]) => approvals.size === 0 ? [] : parts.flatMap(part => {
    const id = part.type === "tool_use" ? part.toolUseId ?? part.messageId : undefined
    const approval = id ? approvals.get(id) : undefined
    return approval ? [approval] : []
  })

  // Leave room for the frieze's hover and focus paint outside its row.
  const contentOverflow = groups.some(group => group.kind === "frieze")
    ? "flow-root overflow-clip [overflow-clip-margin:8px]" : "overflow-hidden"

  return (
    <>
    <div ref={rowRef} className={`${compactAfter ? "mb-0" : "mb-4"} min-w-0 group/msg relative`} {...entranceRowProps} data-actions={actionsOpen || undefined} {...touchProps}>
      <div className={`relative max-w-full min-w-0 ${contentOverflow}`}>
        {portraitSender && portrait("left")}
        {senderName && !portraitSender && (
          <div className="flex items-center gap-1.5 mb-1.5">
            {senderAvatarUrl && <img src={senderAvatarUrl} alt="" className="w-4 h-4 rounded-full object-cover" />}
            <span className="text-xs text-text-muted font-medium">{senderName}</span>
          </div>
        )}
        {turnOrigin && <TurnOriginMarker origin={turnOrigin} />}
        <HostBlockScope messageKey={stableMessageKey(block.id)}>
        {groups.map((group, i) =>
          group.kind === "text" ? (
            <div key={i} data-chat-assistant-text className="text-sm leading-relaxed font-serif markdown-body msg-enter-ai">
              {group.parts[0].isPartial ? (
                <StreamingText content={group.parts[0].content} isLive resolveImageSrc={resolveImageSrc} resolveFileLink={resolveFileLink} />
              ) : (
                <MarkdownRenderer content={group.parts[0].content} resolveImageSrc={resolveImageSrc} resolveFileLink={resolveFileLink} />
              )}
            </div>
          ) : group.kind === "audio" ? (
            <div key={i} className="msg-enter-ai my-2">
              <AudioPlayerWidget src={group.parts[0].content} avatarSrc={assistantAvatar} />
            </div>
          ) : group.kind === "image" ? (
            <div key={i} className="msg-enter-ai my-2">
              <ImageThumbnail
                src={group.parts[0].url
                  ? group.parts[0].url
                  : group.parts[0].base64
                    ? `data:${group.parts[0].mediaType ?? "image/png"};base64,${group.parts[0].base64}`
                    : group.parts[0].payloadRef && getTranscriptPayloadMediaUrl
                      ? getTranscriptPayloadMediaUrl(group.parts[0].payloadRef)
                      : ""}
                alt={group.parts[0].content || uiText("generatedImage")}
                resolve={resolveImageSrc}
              />
            </div>
          ) : group.kind === "error" ? (
            <div
              key={i}
              role="alert"
              data-chat-turn-error=""
              className="msg-enter-ai my-1.5 flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive-a10 px-2.5 py-1.5 text-xs leading-relaxed text-red-400"
            >
              <i aria-hidden="true" className="ph-bold ph-warning mt-[3px] shrink-0" />
              <span className="min-w-0 whitespace-pre-wrap break-words">{group.parts[0].content}</span>
            </div>
          ) : (
            <div key={i} className="msg-enter-ai">
              <PartFrieze blockId={block.id} parts={group.parts} allParts={block.parts} toolResults={toolResults} turnOrigins={turnOrigins} isLive={group.isLive} awaitingApproval={approvals}
                density={friezeDensity} eventOnly={isCompactFrieze(friezeDensity) && isEventBlock(block)}
                workingPulse={workingPulse && i === lastFrieze}
                needsAttention={(!!pendingQuestion && i === questionFrieze) || (waitingOnApproval && i === lastFrieze)}
                {...(twins ? { rowJobs: twins, drawsJobs: i === lastFrieze, onStopJob } : {})} resolveFileLink={resolveFileLink} resolveImageSrc={resolveImageSrc} resolveEventLink={resolveEventLink} resolveAgentNote={resolveAgentNote} renderEventDetails={renderEventDetails} resolveEventQueueStatus={resolveEventQueueStatus} resolveAgentInfo={resolveAgentInfo} loadTranscriptPayload={loadTranscriptPayload} getTranscriptPayloadDownloadUrl={getTranscriptPayloadDownloadUrl}
                loadToolField={loadToolField} getToolFieldDownloadUrl={getToolFieldDownloadUrl} downloadToolField={downloadToolField} toolDetailScopeKey={toolDetailScopeKey} />
              {friezeApprovals(group.parts).map(approvalCard)}
            </div>
          )
        )}
        </HostBlockScope>
        {hasExitPlanMode && (
          <PlanCard
            onExecute={onExecutePlan}
            permissionMode={permissionMode}
            planText={planFileContent || block.parts.filter(p => p.type === "text").map(p => p.content).join("\n\n")}
            resolveImageSrc={resolveImageSrc}
          />
        )}
        {questionCard && (
          <QuestionCard
            key={pendingQuestion?.requestId ?? askQuestionPart?.toolUseId ?? askQuestionPart?.messageId}
            question={questionCard.question}
            questions={questionCard.questions}
            status={questionCardStatus(!!pendingQuestion, questionOutcome, questionResult)}
            onAnswer={onAnswerQuestion}
            declinable={!!pendingQuestion?.requestId}
            resolveImageSrc={resolveImageSrc}
            loadSettledAnswer={settledAnswerLoader(questionResult, loadTranscriptPayload)}
          />
        )}
        {unanchoredApprovals?.map(approvalCard)}
        {errorRewindTarget && onRewind && (
          <button
            type="button"
            data-chat-error-rewind=""
            onClick={() => onRewind(errorRewindTarget)}
            className="mt-1.5 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-text-muted hover:bg-overlay-10 hover:text-text transition-colors"
          >
            <i aria-hidden="true" className={REWIND_ICON} />
            {REWIND_LABEL}
          </button>
        )}
      </div>
      {/* `max-md:` rather than bare utilities -- see the user branch above. */}
      {showActions && (
        <div ref={actionsRef} className="hidden group-data-[actions]/msg:!flex [&:has([data-visible])]:!flex md:!flex max-md:flex-row items-center max-md:gap-1 max-md:mt-1 md:absolute md:right-full md:mr-1.5 md:top-0 md:flex-col md:items-center md:gap-0.5">
          {sideActionsNode}
          <div className="opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100 group-data-[actions]/msg:opacity-100 transition-opacity duration-150">
            {!isLiveBlock && <MessageMetadata block={block} inline open={infoOpen} onOpenChange={setInfoOpen} />}
          </div>
          {leafActionsMenu}
        </div>
      )}
      {leafMenu && !showActions && actionBlock && (
        <MessageMetadata block={actionBlock} trigger={false} open={infoOpen} onOpenChange={setInfoOpen} />
      )}
      {extraNode}
    </div>
    {portraitPreview && <ImageLightbox src={portraitPreview.src} alt={portraitPreview.alt} onClose={() => setPortraitPreview(null)} />}
    </>
  )
})

type PartGroup =
  | { kind: "text"; parts: [MessagePart] }
  | { kind: "audio"; parts: [MessagePart] }
  | { kind: "image"; parts: [MessagePart] }
  | { kind: "error"; parts: [MessagePart] }
  | { kind: "frieze"; parts: MessagePart[]; isLive?: boolean }

function groupParts(parts: MessagePart[], isLiveBlock: boolean): PartGroup[] {
  const groups: PartGroup[] = []
  let frieze: MessagePart[] = []

  const flushFrieze = () => {
    if (frieze.length > 0) {
      groups.push({ kind: "frieze", parts: frieze, isLive: isLiveBlock })
      frieze = []
    }
  }

  for (const part of parts) {
    if (part.type === "text" || part.type === "audio" || part.type === "image") {
      flushFrieze()
      groups.push({ kind: part.type === "audio" ? "audio" : part.type === "image" ? "image" : "text", parts: [part] })
    } else if (isVisibleErrorPart(part)) {
      flushFrieze()
      groups.push({ kind: "error", parts: [part] })
    } else {
      frieze.push(part)
    }
  }
  flushFrieze()
  return groups
}

function partLabel(part: MessagePart): string {
  switch (part.type) {
    case "provider_switch": return "Provider switched"
    case "thinking": return "Thinking"
    case "question_activity": return "Answered question"
    case "tool_use":
      if (part.toolName === TERMINAL_INPUT_TOOL_NAME) return "Terminal input"
      return part.toolName === CONTEXT_COMPACTION_TOOL_NAME
      ? "Context compaction"
      : part.toolName?.startsWith("event:") ? parseEventPart(part)?.label ?? part.toolName.slice(6) : getPartToolName(part) || "Tool"
    case "tool_result": return (part.toolInputRef || part.toolResultRef ? getPartToolName(part) : undefined) || "Result"
    case "error": return "Error"
    default: return part.type
  }
}


type FriezeSelection = { part?: MessagePart; result?: MessagePart; rowId: string; index: number; jobId?: string }

function PartFrieze({ blockId, parts, allParts, toolResults, turnOrigins, isLive, density = "detailed", eventOnly = false, awaitingApproval, needsAttention = false, workingPulse = false, rowJobs, drawsJobs = false, onStopJob, resolveFileLink, resolveImageSrc, resolveEventLink, resolveAgentNote, renderEventDetails, resolveEventQueueStatus, resolveAgentInfo, loadTranscriptPayload, getTranscriptPayloadDownloadUrl, ...toolDetails }: ToolDetailProps & {
  blockId: string
  parts: MessagePart[]
  allParts: MessagePart[]
  toolResults?: ReadonlyMap<MessagePart, MessagePart>
  density?: FriezeDensity
  eventOnly?: boolean
  needsAttention?: boolean
  workingPulse?: boolean
  /** Positions index `allParts`; an origin past the last part trails the frieze. */
  turnOrigins?: readonly ActivityTurnOrigin[]
  isLive?: boolean
  /**
   * Every job this row draws as a twin. A twin sits right after the square of
   * the tool call that launched its job, in whichever frieze draws that square.
   */
  rowJobs?: readonly ChatJob[]
  /** This frieze is the row's last: it also draws the twins no square launched, after its squares and trailing origins. */
  drawsJobs?: boolean
  onStopJob?: (job: ChatJob) => Promise<void> | void
  /** Approvals on this row's tool calls; a waiting one rings its square. */
  awaitingApproval?: ReadonlyMap<string, PermissionApproval>
  resolveFileLink?: (filePath: string, opts?: { line?: number }) => (() => void) | undefined
  resolveImageSrc?: (src: string) => string | undefined
  resolveEventLink?: (event: ParsedEvent) => (() => void) | undefined
  resolveAgentNote?: ResolveAgentNote
  renderEventDetails?: RenderEventDetails
  resolveEventQueueStatus?: ResolveEventQueueStatus
  resolveAgentInfo?: ResolveAgentInfo
  loadTranscriptPayload?: TranscriptPayloadLoader
  getTranscriptPayloadDownloadUrl?: (ref: TranscriptPayloadRef) => string
}) {
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<FriezeSelection | null>(null)
  const retainedSelection = useRef<typeof selected>(null)
  if (selected) retainedSelection.current = selected
  const savedSelection = selected ?? retainedSelection.current
  // A twin's job is read live, wherever its row is, so its summary follows it.
  const selectedJob = useLiveJob(savedSelection?.jobId, rowJobs)
  const jobsStore = useChatJobsStore()
  const stopJob = jobsStore ? jobsStore.stop : onStopJob
  // A job that leaves (setting off, a clear) closes its summary rather than reopening it on return.
  const jobGone = !!selected?.jobId && !selectedJob
  useEffect(() => { if (jobGone) setSelected(null) }, [jobGone])
  // The dialog is centred, so a shorter part would pull the arrows out from
  // under the pointer. Ratchet the height up while stepping; reset on reopen.
  const [minHeight, setMinHeight] = useState(0)

  // Stepping walks every square the panel renders, past commentary into the
  // neighbouring activity rows. This row always reads its own current parts.
  const getActivityRows = useContext(ActivityRowsContext)
  // Where each twin sits: after its launching call's square, or -1 for the end of the row.
  const launchAt = new Map((rowJobs ?? []).map(job => [job.id, jobLaunchIndex(job, allParts, toolResults)] as const))
  const ownRow = (): SquareRow => ({
    id: blockId, parts: allParts, toolResults,
    jobs: rowJobs?.map(job => ({ id: job.id, after: launchAt.get(job.id) ?? -1 })),
  })
  const squareRows = (): readonly SquareRow[] => {
    const rows = getActivityRows?.() ?? []
    return rows.some(row => row.id === blockId)
      ? rows.map(row => row.id === blockId ? ownRow() : row)
      : [ownRow()]
  }
  const rowFor = (rowId: string): SquareRow | undefined =>
    rowId === blockId ? ownRow() : getActivityRows?.().find(row => row.id === rowId)

  // Follow new durable references on the same square, including settlement
  // of a pending preview. Legacy tools keep their existing click snapshot.
  let modalSelection = savedSelection
  const savedPart = savedSelection?.part
  const isCompact = (part: MessagePart | undefined) => !!(part?.toolInputRef || part?.toolResultRef || part?.toolActivity)
  let detailGone = false
  if (savedSelection && savedPart) {
    const selectedRow = rowFor(savedSelection.rowId)
    const row = selectedRow?.parts ?? []
    const toolId = savedPart.toolUseId
    const recordId = savedPart.toolInputRef?.recordId ?? savedPart.toolResultRef?.recordId
    const atIndex = row[savedSelection.index]
    const matches = (candidate: MessagePart | undefined) => candidate?.type === savedPart.type &&
      (toolId ? candidate.toolUseId === toolId
        : recordId !== undefined && (candidate.toolInputRef?.recordId ?? candidate.toolResultRef?.recordId) === recordId)
    const current = (!toolId && recordId === undefined) || matches(atIndex) ? atIndex : row.find(matches)
    if (current?.type === "thinking" && savedPart.type === "thinking" && current.messageId === savedPart.messageId) {
      modalSelection = { ...savedSelection, part: current }
    } else if (current && (toolId || recordId !== undefined || current === savedPart) && (current.type === "tool_use" || current.type === "tool_result")) {
      const result = current.type === "tool_use" ? findPairedResult(row, current, selectedRow?.toolResults) : undefined
      if ((selectedRow?.toolResults && savedSelection.result !== result) || isCompact(savedPart) || isCompact(savedSelection.result) || isCompact(current) || isCompact(result)) {
        modalSelection = { ...savedSelection, part: current, result, index: row.indexOf(current) }
      }
    } else {
      detailGone = isCompact(savedPart) || isCompact(savedSelection.result)
    }
  }
  useEffect(() => { if (detailGone) setSelected(null) }, [detailGone])

  const select = ({ rowId, index, jobId }: SquareRef) => {
    if (jobId !== undefined) { setSelected({ rowId, index, jobId }); return }
    const row = rowFor(rowId)
    const part = row?.parts[index]
    if (!row || !part) return
    const result = part.type === "tool_use" ? findPairedResult(row.parts, part, row.toolResults) : undefined
    setSelected({ part, result, rowId, index })
  }
  const handleClick = (part: MessagePart) => {
    setMinHeight(0)
    select({ rowId: blockId, index: allParts.indexOf(part) })
  }
  const openJob = (job: ChatJob) => {
    setMinHeight(0)
    select({ rowId: blockId, index: allParts.length + (rowJobs?.indexOf(job) ?? 0), jobId: job.id })
  }

  const sequence = modalSelection ? squareSequence(squareRows()) : []
  const position = modalSelection ? squarePosition(sequence, modalSelection) : -1
  const step = (direction: -1 | 1, dialogHeight: number) => {
    if (!modalSelection) return
    const next = stepSquare(squareRows(), modalSelection, direction)
    if (!next) return
    setMinHeight(h => Math.max(h, dialogHeight))
    select(next)
  }
  const navigation: PartNavigation | undefined = position !== -1 && sequence.length > 1
    ? { position, total: sequence.length, onStep: step }
    : undefined

  // The background status line and turn-origin circles open a launching square
  // from outside the row. Only the frieze that renders that square answers.
  const { openRequest } = useBackgroundWork()
  const friezeRef = useRef<HTMLDivElement>(null)
  const handledOpen = useRef<number | null>(null)
  useEffect(() => {
    if (!openRequest || handledOpen.current === openRequest.nonce) return
    const target = parts.find(part => part.type === "tool_use" && part.toolUseId === openRequest.toolUseId)
    if (!target) return
    handledOpen.current = openRequest.nonce
    setMinHeight(0)
    select({ rowId: blockId, index: allParts.indexOf(target) })
    const marker = friezeRef.current?.querySelector(`[data-tool-use-id="${CSS.escape(openRequest.toolUseId)}"]`)
    const targetElement = marker ?? friezeRef.current
    targetElement?.scrollIntoView({ block: "center", behavior: "smooth" })
  })

  // Origins interleave by canonical position: each is drawn before the first
  // square at or after it, and any left over trail the row.
  const standalone = standaloneToolResults(allParts, toolResults)
  const squares = parts.filter(p => p.type !== "tool_result" || standalone.has(p))
  const positions = squares.map(part => allParts.indexOf(part))
  const quiet = density === "quiet"
  const pulse = density === "pulse"
  const compact = isCompactFrieze(density)
  const collapsed = compact && !expanded
  const twinOf = (job: ChatJob) => collapsed && job.state !== "needs-you" ? null
    : <JobTwin key={`job:${job.id}`} job={job} quiet={quiet} onOpen={() => openJob(job)} />
  const trailingJobs = drawsJobs ? rowJobs?.filter(job => (launchAt.get(job.id) ?? -1) === -1) ?? [] : []
  const markers = squares.map(part => {
    // Persisted history omits transient partial flags. An unresolved
    // compaction in an active turn still animates after reconnect.
    const compaction = part.type === "tool_use" && part.toolName === CONTEXT_COMPACTION_TOOL_NAME
    const result = part.type === "tool_use" ? findPairedResult(allParts, part, toolResults) : undefined
    const turnActive = !!isLive && (!!part.isPartial || (compaction && !result))
    const backgroundActive = isBackgroundRunning(part)
    const queueStatus = resolveEventQueueStatus?.(part)
    const approvalId = part.type === "tool_use" ? part.toolUseId ?? part.messageId : undefined
    const waitingApproval = !!approvalId && awaitingApproval?.get(approvalId)?.outcome === null
    const typedFailure = part.toolActivity?.outcome === "failed" || result?.toolActivity?.outcome === "failed"
    const color = queueStatus?.failed ? "var(--color-red-400)" : typedFailure ? PART_COLOR.error : getPartColor(part)
    const failed = density !== "detailed" && friezeMarkerFailed(part, result, color, queueStatus?.failed)
    const description = toolActivityDescription(part, result)
    return { part, turnActive, backgroundActive, queueStatus, waitingApproval, color, failed, description }
  })
  const visibleJobs = compact
    ? [...(rowJobs ?? []).filter(job => positions.includes(launchAt.get(job.id) ?? -1)), ...trailingJobs] : []
  const collapsedVisibleCount = markers.filter(({ part, queueStatus }) =>
    part.type === "provider_switch" || part.type === "question_activity" || queueStatus?.pending).length
  const count = markers.length - collapsedVisibleCount + visibleJobs.length
  const failed = compact
    ? markers.filter(marker => marker.failed).length + visibleJobs.filter(job => job.state === "failed").length : 0
  const foregroundLive = pulse ? workingPulse : isLive
  const activeMarker = compact
    ? markers.filter(marker => foregroundLive && marker.turnActive).at(-1) ?? markers.filter(marker => marker.backgroundActive).at(-1)
    : undefined
  const activeJob = visibleJobs.filter(job => job.state === "running").at(-1)
  const workingColor = activeMarker?.color ?? (activeJob ? jobTwinColor(activeJob)
    : compact && foregroundLive && !eventOnly ? PART_COLOR.readOnly : undefined)
  const pulseNeedsAttention = pulse && (needsAttention || markers.some(marker => marker.waitingApproval)
    || visibleJobs.some(job => job.state === "needs-you"))
  const showDisclosure = compact && (count > 0 || pulse && (!!workingColor || pulseNeedsAttention))
  const originsBefore = (i: number) => (turnOrigins ?? []).filter(entry =>
    entry.before <= positions[i]! && entry.before > (i > 0 ? positions[i - 1]! : -1))
  const trailingOrigins = (turnOrigins ?? []).filter(entry => entry.before > (positions.at(-1) ?? -1))

  // One target for the row: the pressed square picks the items; elsewhere the
  // message's own menu answers.
  useContextTarget(friezeRef, (ctx) => {
    const square = ctx.origin?.closest("[data-part-index]")
    if (!square || !friezeRef.current?.contains(square)) return null
    const index = Number(square.getAttribute("data-part-index"))
    const part = allParts[index]
    if (!part) return null
    const result = part.type === "tool_use" ? findPairedResult(allParts, part, toolResults) : undefined
    const file = resolveFileLink ? extractToolFile(part) ?? result?.toolActivity?.target : null
    return partActionEntries({
      labels: {
        details: translateUi("openDetails"), editor: translateUi("openEditor"), compute: translateUi("openJobInCompute"),
      },
      openDetails: () => { setMinHeight(0); select({ rowId: blockId, index }) },
      openFile: file ? resolveFileLink?.(file.path, { line: file.line }) : undefined,
      jobHref: part.type === "tool_use" ? getAgentJobHref(part.toolName, part.toolInput, part.toolActivity?.jobId ?? result?.toolActivity?.jobId) : undefined,
    })
  })

  return (
    <>
      {(!compact || showDisclosure || collapsedVisibleCount > 0 || !!turnOrigins?.length) && (
        <div ref={friezeRef} className="flex flex-wrap items-center gap-[3px] py-1.5 px-0.5"
          style={quiet ? { gap: 2.5 } : collapsed ? { columnGap: 8 } : undefined}>
          {showDisclosure && (
            <div className={expanded ? "basis-full" : undefined}>
              <FriezeDisclosure pulse={pulse} count={count} eventOnly={eventOnly} failed={failed}
                needsAttention={pulseNeedsAttention} workingColor={workingColor}
                expanded={expanded} onToggle={count > 0 ? () => setExpanded(value => !value) : undefined} />
            </div>
          )}
          {markers.flatMap(({ part, turnActive, backgroundActive, queueStatus, waitingApproval, color, failed, description }, i) => {
            const origins = originsBefore(i).map(entry => <TurnOriginDot key={`origin:${entry.turnKey}`} origin={entry.origin} />)
            const jobs = (rowJobs ?? []).filter(job => launchAt.get(job.id) === positions[i]).map(twinOf)
            const providerSwitch = part.type === "provider_switch"
            const answeredQuestion = part.type === "question_activity"
            if (collapsed && !waitingApproval && !providerSwitch && !answeredQuestion && !queueStatus?.pending) return [...origins, ...jobs]
            const inFlight = turnActive || backgroundActive
            const event = isEventPart(part)
            const squareEvent = usesSquareEventMarker(part)
            const parsed = event ? parseEventPart(part) : null
            const note = parsed ? resolveAgentNote?.(parsed) : undefined
            const time = note ? agentNoteTime(parsed?.timestamp) : undefined
            const label = providerSwitch ? `${partLabel(part)}: ${part.content}`
              : note ? [note.lead + " " + note.discussion, time].filter(Boolean).join(" · ") : partLabel(part)
            const inlineLabel = !queueStatus?.pending && parsed?.inlineLabel ? parsed.label : null
            const paint = friezeMarkerPaint(density, color, { active: inFlight, failed, needsAttention: waitingApproval })
            const marker = (
              <button
                type="button"
                onClick={() => handleClick(part)}
                className={`activity-marker w-2.5 h-2.5 ${event && (!squareEvent || queueStatus?.pending) ? "rounded-full" : "rounded-[2px]"} cursor-pointer${inFlight ? " square-jiggle" : " square-spawn"}${paint.highlight ? " quiet-frieze-marker" : ""}`}
                style={{ ...paint.highlight, ...(quiet ? { width: 8, height: 8 } : {}) }}
                title={note ? undefined : part.task ? `${label}: ${part.task.status}` : description ? `${label} · ${description}` : label}
                aria-label={queueStatus ? `${label}: ${queueStatus.label}` : part.task ? `${label}: ${part.task.status}` : label}
                aria-description={description || undefined}
                data-input-message-uid={event ? part.messageUid : undefined}
                data-slot={answeredQuestion ? "answered-question-marker" : providerSwitch ? "provider-switch-marker" : note ? "agent-note-marker" : undefined}
                data-direction={note ? (squareEvent ? "sent" : "received") : undefined}
                data-part-index={positions[i]}
                data-tool-use-id={part.toolUseId}
                data-task-status={part.task?.status}
                data-awaiting-approval={waitingApproval || undefined}
                data-pending={queueStatus?.pending || undefined}
              >
                <span
                  aria-hidden="true"
                  className={`activity-marker-visual${waitingApproval ? " ring-2 ring-amber-400 ring-offset-1 ring-offset-background" : ""}`}
                  style={queueStatus?.pending
                    ? { boxShadow: `inset 0 0 0 1.5px ${paint.color}` }
                    : { backgroundColor: paint.color }}
                />
              </button>
            )
            return [
              ...origins,
              note ? (
                <Tooltip key={`part:${i}`}>
                  <TooltipTrigger render={marker} />
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              ) : <button key={`part:${i}`} {...marker.props} />,
              ...(inlineLabel ? [
                <button
                  key={`label:${i}`}
                  type="button"
                  onClick={() => handleClick(part)}
                  data-slot="event-inline-label"
                  className="ml-0.5 mr-1.5 text-[11px] leading-none text-text-muted hover:text-muted-foreground cursor-pointer"
                >
                  {inlineLabel}
                </button>,
              ] : []),
              ...jobs,
            ]
          })}
          {trailingOrigins.map(entry =>
            <TurnOriginDot key={`origin:${entry.turnKey}`} origin={entry.origin} />)}
          {trailingJobs.map(twinOf)}
        </div>
      )}

      <PartModal part={modalSelection?.jobId ? undefined : modalSelection?.part} pairedResult={modalSelection?.jobId ? undefined : modalSelection?.result}
        {...toolDetails}
        job={modalSelection?.jobId ? selectedJob : undefined} onStopJob={stopJob}
        open={!!selected && !jobGone && !detailGone} onClose={() => setSelected(null)} navigation={navigation} minHeight={minHeight} resolveFileLink={resolveFileLink} resolveImageSrc={resolveImageSrc} resolveEventLink={resolveEventLink} resolveAgentNote={resolveAgentNote} renderEventDetails={renderEventDetails} resolveEventQueueStatus={resolveEventQueueStatus} resolveAgentInfo={resolveAgentInfo} loadTranscriptPayload={loadTranscriptPayload} getTranscriptPayloadDownloadUrl={getTranscriptPayloadDownloadUrl} />
    </>
  )
}

function toolCategory(part: MessagePart): string | null {
  if (part.type !== "tool_use" || !part.toolName) return null
  return getPartToolCategory(part)
}

// Grep/Glob `path` may be a directory — hosts are expected to handle both.
const fileTools = new Set(["read", "write", "edit", "multiedit", "notebookedit", "grep", "glob"])

/** File path (and line, when the tool input implies one) targeted by a file tool call. */
function extractToolFile(part: MessagePart): { path: string; line?: number } | null {
  if ((part.type === "tool_use" || part.type === "tool_result") && part.toolActivity?.target?.path) return part.toolActivity.target
  if (part.type !== "tool_use" || !part.toolName || !part.toolInput) return null
  if (!fileTools.has(part.toolName.toLowerCase())) return null
  try {
    const input = JSON.parse(part.toolInput) as Record<string, unknown>
    const path = input.file_path ?? input.notebook_path ?? input.path
    if (typeof path !== "string" || !path) return null
    // Read's offset is the 1-based line the read started from.
    const line = typeof input.offset === "number" && input.offset > 0 ? input.offset : undefined
    return { path, line }
  } catch {
    return null
  }
}

interface PartNavigation {
  position: number
  total: number
  /** `dialogHeight` is the open dialog's current height, held while stepping. */
  onStep: (direction: -1 | 1, dialogHeight: number) => void
}

function PartNavigationControls({ navigation }: { navigation: PartNavigation }) {
  const { t: uiText } = useUiText()
  const { position, total, onStep } = navigation
  // aria-disabled rather than disabled: a button that disables under focus
  // drops focus out of the dialog, and the arrow keys would stop working.
  const buttonClass = "inline-flex size-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-overlay-10 hover:text-contrast aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent aria-disabled:hover:text-text-muted"
  const atStart = position === 0
  const atEnd = position === total - 1
  return (
    <div role="group" aria-label={uiText("activityNavigation")} className="flex items-center gap-1">
      <button type="button" onClick={e => { if (!atStart) onStep(-1, dialogHeightOf(e.currentTarget)) }} aria-disabled={atStart || undefined} className={buttonClass} aria-label={uiText("previousActivity")} title={uiText("previous")}>
        <i className="ph-bold ph-caret-left text-xs" />
      </button>
      <span className="min-w-[3.25rem] text-center font-mono text-[10px] tabular-nums text-text-disabled">
        {position + 1} / {total}
      </span>
      <button type="button" onClick={e => { if (!atEnd) onStep(1, dialogHeightOf(e.currentTarget)) }} aria-disabled={atEnd || undefined} className={buttonClass} aria-label={uiText("nextActivity")} title={uiText("next")}>
        <i className="ph-bold ph-caret-right text-xs" />
      </button>
    </div>
  )
}

function dialogHeightOf(element: HTMLElement): number {
  return element.closest<HTMLElement>("[role=\"dialog\"]")?.offsetHeight ?? 0
}

function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
}

/** A menu opened from the dialog (a job summary's ⋯) owns its arrow keys; React bubbles them through its portal. */
function isInMenu(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("[role=\"menu\"]")
}

export interface PartModalProps extends ToolDetailProps {
  part?: MessagePart
  /** A job's twin: the dialog shows the job's summary instead of a part. */
  job?: ChatJob
  onStopJob?: (job: ChatJob) => Promise<void> | void
  pairedResult?: MessagePart
  open: boolean
  onClose: () => void
  navigation?: PartNavigation
  minHeight?: number
  resolveFileLink?: (filePath: string, opts?: { line?: number }) => (() => void) | undefined
  resolveImageSrc?: (src: string) => string | undefined
  resolveEventLink?: (event: ParsedEvent) => (() => void) | undefined
  resolveAgentNote?: ResolveAgentNote
  renderEventDetails?: RenderEventDetails
  resolveEventQueueStatus?: ResolveEventQueueStatus
  resolveAgentInfo?: ResolveAgentInfo
  loadTranscriptPayload?: TranscriptPayloadLoader
  getTranscriptPayloadDownloadUrl?: (ref: TranscriptPayloadRef) => string
}

function childKey(part: MessagePart, siblings: readonly MessagePart[]): string {
  return part.toolUseId ?? part.messageId ?? `#${siblings.indexOf(part)}`
}

/**
 * A launching square's details also hold the work it launched: the task's
 * state, and a mini-frieze of its children. Opening a child keeps the dialog
 * and shows an "Agent › Bash" breadcrumb; previous/next then walks the
 * children. The path is kept by identity, so live updates never reset it.
 */
export function PartModal(props: PartModalProps) {
  const { t: uiText } = useUiText()
  const { part, pairedResult, open, navigation } = props
  const [scope, setScope] = useState(props.toolDetailScopeKey)
  const [scopeChanged, setScopeChanged] = useState(false)
  if (scope !== props.toolDetailScopeKey) {
    setScope(props.toolDetailScopeKey)
    setScopeChanged(open)
  } else if (scopeChanged && !open) {
    setScopeChanged(false)
  }
  useEffect(() => { if (scopeChanged && open) props.onClose() }, [scopeChanged, open, props.onClose])
  const dialogOpen = open && !scopeChanged
  const [path, setPath] = useState<string[]>([])
  const rootKey = part ? part.toolUseId ?? part.messageId ?? null : null
  const [pathRoot, setPathRoot] = useState(rootKey)
  if (pathRoot !== rootKey) {
    setPathRoot(rootKey)
    setPath([])
  }
  useEffect(() => { if (!dialogOpen) setPath([]) }, [dialogOpen])
  if (props.job) return <PartModalView {...props} open={dialogOpen} />
  if (!part) return null

  const chain: MessagePart[] = [part]
  for (const key of path) {
    const children = chain[chain.length - 1].children ?? []
    const child = children.find(candidate => childKey(candidate, children) === key)
    if (!child) break
    chain.push(child)
  }
  const current = chain[chain.length - 1]
  const parent = chain.length > 1 ? chain[chain.length - 2] : undefined
  const depth = chain.length - 1
  const enter = (child: MessagePart) => setPath([...path.slice(0, depth), childKey(child, current.children ?? [])])

  let effectiveNavigation = navigation
  let effectiveResult = pairedResult
  if (parent) {
    const children = parent.children ?? []
    const standalone = standaloneToolResults(children)
    const siblings = children.filter(sibling => sibling.type !== "tool_result" || standalone.has(sibling))
    const position = siblings.indexOf(current)
    effectiveResult = current.type === "tool_use" ? findPairedResult(parent.children ?? [], current) : undefined
    effectiveNavigation = siblings.length > 1 ? {
      position,
      total: siblings.length,
      onStep: (direction) => {
        const next = siblings[position + direction]
        if (next) setPath([...path.slice(0, depth - 1), childKey(next, parent.children ?? [])])
      },
    } : undefined
  }

  const breadcrumb = parent ? (
    <nav aria-label={uiText("backgroundActivityPath")} className="flex items-center gap-1.5 min-w-0 text-sm">
      {chain.slice(0, -1).map((ancestor, index) => (
        <span key={index} className="flex items-center gap-1.5 min-w-0 max-w-[7rem]">
          <button type="button" onClick={() => setPath(path.slice(0, index))}
            className="truncate text-text-muted hover:text-contrast transition-colors cursor-pointer">
            {index === 0 ? partLabel(ancestor) : childLabel(ancestor)}
          </button>
          <i aria-hidden className="ph-bold ph-caret-right text-[9px] text-text-disabled" />
        </span>
      ))}
      <DialogTitle className="text-sm shrink-0">{childLabel(current)}</DialogTitle>
    </nav>
  ) : undefined

  const children = current.children ?? []
  const visibleChildren = children.filter(child => child.toolName !== TERMINAL_POLL_TOOL_NAME)
  const background = current.task || children.length ? (
    <>
      {current.task && <BackgroundTaskPanel part={current} />}
      {!!children.length && <TerminalPollDetails parts={children}
        loadToolField={props.loadToolField} getToolFieldDownloadUrl={props.getToolFieldDownloadUrl}
        downloadToolField={props.downloadToolField} />}
      {!!visibleChildren.length && <ChildFrieze parts={visibleChildren} onSelect={enter} />}
    </>
  ) : undefined

  return <PartModalView {...props} open={dialogOpen} part={current} pairedResult={effectiveResult}
    navigation={effectiveNavigation} breadcrumb={breadcrumb} background={background} />
}

/** The squares' dialog width, shared by a twin's summary while stepping. */
const SQUARE_DIALOG_MAX_WIDTH = "min(42rem, calc(100vw - 2rem))"
const EXCHANGE_DIALOG_MAX_HEIGHT = "min(70svh, 40rem)"

function PartModalView({ part, job, onStopJob, pairedResult, open, onClose, navigation, minHeight, resolveFileLink, resolveImageSrc, resolveEventLink, resolveAgentNote, renderEventDetails, resolveEventQueueStatus, resolveAgentInfo, loadTranscriptPayload, getTranscriptPayloadDownloadUrl, loadToolField, getToolFieldDownloadUrl, downloadToolField, breadcrumb, background }: PartModalProps & {
  breadcrumb?: React.ReactNode
  background?: React.ReactNode
}) {
  const { t: uiText } = useUiText()
  const onKeyDown = navigation ? (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isEditableTarget(e.target) || isInMenu(e.target)) return
    e.preventDefault()
    navigation.onStep(e.key === "ArrowLeft" ? -1 : 1, e.currentTarget.offsetHeight)
  } : undefined
  const heldHeight = (maxHeight: string) => minHeight ? `min(${minHeight}px, ${maxHeight})` : undefined

  // A twin: the job's summary, in the same Dialog and DialogContent as a
  // square's details, so stepping between them never closes or remounts it.
  if (job) {
    const content = jobSummaryContentProps(job)
    return (
      <Dialog open={open} onOpenChange={v => { if (!v) onClose() }}>
        <DialogContent motion="snappy" onKeyDown={onKeyDown} data-slot={content["data-slot"]} data-job-id={content["data-job-id"]}
          className={content.className}
          // A square's width, so the header's arrows and counter stay put when stepping onto or off a twin.
          style={{ ...content.style, maxWidth: SQUARE_DIALOG_MAX_WIDTH, minHeight: heldHeight("82vh") }}>
          <JobSummaryBody job={job} onStop={onStopJob} resolveImageSrc={resolveImageSrc} onClose={onClose}
            navigation={navigation ? <PartNavigationControls navigation={navigation} /> : undefined} />
        </DialogContent>
      </Dialog>
    )
  }

  if (!part) return null
  const event = parseEventPart(part)
  const category = toolCategory(part)
  const isToolUse = part.type === "tool_use"
  const agentJobHref = isToolUse ? getAgentJobHref(part.toolName, part.toolInput, part.toolActivity?.jobId ?? pairedResult?.toolActivity?.jobId) : undefined
  const resultContent = pairedResult?.content || (isToolUse ? undefined : part.content)
  const resultPayloadRef = pairedResult?.payloadRef || (isToolUse ? undefined : part.payloadRef)
  const typedFailure = part.toolActivity?.outcome === "failed" || pairedResult?.toolActivity?.outcome === "failed"
  const isError = part.type === "error" || typedFailure || isErrorResult(pairedResult)

  const toolFile = part.toolActivity?.target ?? pairedResult?.toolActivity?.target ?? (resolveFileLink ? extractToolFile(part) : null)
  const openFile = toolFile ? resolveFileLink?.(toolFile.path, { line: toolFile.line }) : undefined
  const resultRef = [pairedResult?.toolResultRef, part.toolResultRef].find(ref => ref?.field === "result")
  const fields: ToolFieldSection[] = []
  const addArguments = (ref: MessagePart["toolInputRef"], label: string) => {
    if (!ref || ref.field !== "arguments") return
    fields.push({
      label, ref,
      renderComplete: text => {
        if (part.toolName === TERMINAL_INPUT_TOOL_NAME) return <TerminalInputDetails input={text} onClose={onClose} />
        const file = toolFile ?? extractToolFile({ ...part, toolInput: text })
        const open = file ? resolveFileLink?.(file.path, { line: file.line }) : undefined
        return <ToolInputView toolName={part.toolName || "Unknown"} toolInput={text} boundedPreview
          onOpenFile={open ? () => { onClose(); open() } : undefined} resolveImageSrc={resolveImageSrc} />
      },
    })
  }
  addArguments(part.toolInputRef, "Arguments")
  if (resultRef?.field === "result") {
    fields.push({
      ref: resultRef, label: uiText("result"),
      renderComplete: (text, openedArguments) => {
        const input = part.toolInput || openedArguments || (toolFile ? JSON.stringify({ file_path: toolFile.path }) : undefined)
        return <ToolOutputView content={text} isError={isError} toolName={part.toolName} toolInput={input}
          resolveFileLink={resolveFileLink} resolveImageSrc={resolveImageSrc} onNavigate={onClose} />
      },
    })
  }
  if (pairedResult?.toolInputRef?.recordId !== part.toolInputRef?.recordId) {
    addArguments(pairedResult?.toolInputRef, "Result arguments")
  }
  const fieldKey = open && fields.length ? JSON.stringify([
    part.toolUseId ?? part.messageId,
    ...fields.map(({ ref }) => [ref.recordId, ref.field, ref.state, ref.length]),
  ]) : undefined
  const pendingDetail = isToolUse && part.toolActivity?.outcome === "pending" && !fields.length

  if (event) {
    const note = resolveAgentNote?.(event)
    if (note?.renderExchange || renderEventDetails) {
      const slot = {
        open, part, onClose,
        navigation: navigation ? <PartNavigationControls navigation={navigation} /> : null,
        queueStatus: <EventQueueStatusBar status={resolveEventQueueStatus?.(part)} />,
      }
      const details = note?.renderExchange?.(slot) ?? renderEventDetails?.(event, slot)
      if (details != null) {
        return (
          <Dialog open={open} onOpenChange={value => { if (!value) onClose() }}>
            <DialogContent motion="snappy" onKeyDown={onKeyDown} className="gap-0 p-0 sm:max-w-3xl"
              data-slot={note?.renderExchange ? "agent-note-exchange-dialog" : "event-details-dialog"}
              style={{ maxHeight: EXCHANGE_DIALOG_MAX_HEIGHT, minHeight: heldHeight(EXCHANGE_DIALOG_MAX_HEIGHT) }}>
              {details}
            </DialogContent>
          </Dialog>
        )
      }
    }
    if (note) {
      const avatar = resolveChatMediaSrc(note.avatarUrl ?? undefined, resolveImageSrc)
      const time = agentNoteTime(event.timestamp)
      const posted = agentNoteTime(event.postedAt)
      const failed = event.key === "agent-note-sent" && event.data?.failed === true
      const onOpenDiscussion: React.MouseEventHandler<HTMLAnchorElement> = e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !note.onOpenDiscussion) return
        e.preventDefault()
        onClose()
        note.onOpenDiscussion()
      }
      return (
        <Dialog open={open} onOpenChange={value => { if (!value) onClose() }}>
          <DialogContent motion="snappy" onKeyDown={onKeyDown} className="max-w-md sm:max-w-lg max-h-[70vh] flex flex-col p-0 gap-0" style={{ minHeight: heldHeight("70vh") }}>
            <DialogHeader className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 border-b border-border-subtle py-3 pl-4 pr-12" data-slot="agent-note-dialog-header">
              <div className="flex items-center gap-2.5">
                <span aria-hidden className={`size-3 shrink-0 ${usesSquareEventMarker(part) ? "rounded-[2px]" : "rounded-full"}`} style={{ backgroundColor: getPartColor(part) }} />
                {avatar && <img src={avatar} alt="" className="size-5 shrink-0 rounded-full object-cover" />}
              </div>
              <DialogTitle className="flex min-w-0 items-baseline gap-1 text-sm leading-5">
                <span className="max-w-[55%] shrink-0 truncate">{note.lead}</span>{" "}
                {note.discussionHref
                  ? <a href={note.discussionHref} onClick={onOpenDiscussion} title={note.discussion} className="min-w-0 truncate underline underline-offset-2 hover:text-contrast">{note.discussion}</a>
                  : <span title={note.discussion} className="min-w-0 truncate">{note.discussion}</span>}
              </DialogTitle>
              {(time || navigation) && (
                <div className="col-start-2 flex min-w-0 items-center justify-between gap-2">
                  {time && <p className="min-w-0 truncate font-mono text-[10px] text-text-muted">{time}{posted && posted !== time && uiText("posted", { v0: posted })}</p>}
                  {navigation && <div className="ml-auto shrink-0"><PartNavigationControls navigation={navigation} /></div>}
                </div>
              )}
            </DialogHeader>
            <EventQueueStatusBar status={resolveEventQueueStatus?.(part)} />
            <div data-slot="agent-note-body" className="overflow-y-auto p-4 flex-1 min-h-0 break-words font-serif text-sm leading-relaxed markdown-body">
              {failed && <p className="font-sans text-xs text-red-400">{uiText("notDelivered")}</p>}
              <MarkdownRenderer content={event.text} resolveImageSrc={resolveImageSrc} resolveFileLink={resolveFileLink} />
            </div>
            {note.discussionHref && (
              <div className="border-t border-border-subtle px-4 py-3 text-sm">
                <a href={note.discussionHref} onClick={onOpenDiscussion} className="underline underline-offset-2 hover:brightness-125" style={{ color: PART_COLOR.delegation }}>{uiText("openThatDiscussion")}</a>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )
    }

    const sender = eventSender(event, resolveAgentInfo)
    const senderAvatar = sender ? resolveChatMediaSrc(sender.avatarUrl, resolveImageSrc) : undefined
    const senderDiscussion = typeof event.data?.discussionId === "string" ? event.data.discussionId : null
    const title = sender ? [sender.name, senderDiscussion].filter(Boolean).join(" · ") : event.label ?? event.key
    return (
      <Dialog open={open} onOpenChange={v => { if (!v) onClose() }}>
        <DialogContent motion="snappy" onKeyDown={onKeyDown} className="max-w-md sm:max-w-lg max-h-[70vh] flex flex-col p-0 gap-0" style={{ minHeight: heldHeight("70vh") }}>
          <DialogHeader className="flex-row items-center gap-2.5 px-4 py-3 border-b border-border-subtle shrink-0">
            {senderAvatar ? (
              // The sender's portrait stands in for the dot and icon, ringed in the event colour.
              <img
                src={senderAvatar}
                alt={sender!.name}
                className="size-8 rounded-full object-cover shrink-0"
                style={{ boxShadow: `0 0 0 2px ${getPartColor(part)}` }}
              />
            ) : (
              <>
                <div
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: getPartColor(part) }}
                />
                {event.icon && <i className={`${event.icon} text-sm shrink-0`} style={{ color: event.color ?? undefined }} />}
              </>
            )}
            {/* Title and time stack so neither wraps beside the pager on a phone. */}
            <div className={`min-w-0 flex-1 space-y-0.5${navigation ? "" : " mr-7"}`}>
              <DialogTitle className={`text-sm truncate${sender || event.label ? "" : " capitalize"}`}>{title}</DialogTitle>
              {event.timestamp && (
                <p className="text-[10px] font-mono text-text-disabled truncate">
                  {formatEventTime(event.timestamp)}
                  {event.postedAt && uiText("posted", { v0: formatEventTime(event.postedAt) })}
                </p>
              )}
            </div>
            {navigation && (
              <div className="mr-7 shrink-0">
                <PartNavigationControls navigation={navigation} />
              </div>
            )}
          </DialogHeader>

          <EventQueueStatusBar status={resolveEventQueueStatus?.(part)} />
          <div className="overflow-y-auto p-4 flex-1 min-h-0">
            <EventView
              event={event}
              resolveImageSrc={resolveImageSrc}
              resolveEventLink={resolveEventLink}
              onNavigate={onClose}
            />
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose() }}>
      <DialogContent
        motion="snappy"
        onKeyDown={onKeyDown}
        className="flex flex-col p-0 gap-0"
        style={{ maxWidth: SQUARE_DIALOG_MAX_WIDTH, maxHeight: "82vh", minHeight: heldHeight("82vh") }}
      >
        <DialogHeader className="flex-row items-center gap-2.5 px-4 py-3 border-b border-border-subtle shrink-0">
          <div
            className="w-3 h-3 rounded-[2px]"
            style={{ backgroundColor: typedFailure ? PART_COLOR.error : getPartColor(part) }}
          />
          {breadcrumb ?? <DialogTitle className="text-sm">{partLabel(part)}</DialogTitle>}
          {category && !breadcrumb && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-overlay-6 text-text-disabled">
              {category}
            </span>
          )}
          {(openFile || agentJobHref || navigation) && (
            <div className="ml-auto mr-7 flex items-center gap-2">
              {openFile && (
                <button
                  onClick={() => { onClose(); openFile() }}
                  className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-overlay-6 text-text-muted hover:bg-overlay-10 hover:text-contrast transition-colors"
                  title={uiText("openInTheEditor", { v0: toolFile!.path })}
                >
                  <i className="ph ph-code text-[11px]" />
                  {uiText("open2")}
                </button>
              )}
              {agentJobHref && (
                <a
                  href={agentJobHref}
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-md bg-overlay-6 px-2.5 py-1 text-xs text-text-muted transition-colors hover:bg-overlay-10 hover:text-contrast"
                  aria-label={uiText("openJobInCompute")}
                  title={uiText("openJobInCompute")}
                >
                  <i className="ph ph-arrow-square-out text-[11px]" />
                  {uiText("compute")}
                </a>
              )}
              {navigation && <PartNavigationControls navigation={navigation} />}
            </div>
          )}
        </DialogHeader>

        <div className="overflow-y-auto p-4 flex-1 min-h-0">
          {background}
          {part.toolActivity?.target?.path && (
            <p className="mb-2 break-all font-mono text-xs text-text-muted">{part.toolActivity.target.path}</p>
          )}
          {fieldKey && <ToolFieldDetails key={fieldKey} sections={fields} loadToolField={loadToolField}
            getToolFieldDownloadUrl={getToolFieldDownloadUrl} downloadToolField={downloadToolField} />}
          {part.questionAnswers && (
            <dl className="space-y-4 text-sm" data-slot="answered-question-details">
              {part.questionAnswers.map((entry, index) => (
                <div key={index}>
                  <dt className="font-medium whitespace-pre-wrap">{entry.question}</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-text-muted">
                    {entry.secret ? uiText("secretAnswerHidden") : entry.answers?.join("\n") || uiText("answerUnavailableForThisQuestion")}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {isToolUse && part.toolName === TERMINAL_INPUT_TOOL_NAME && part.toolInput && !part.toolInputRef &&
            <TerminalInputDetails input={part.toolInput} onClose={onClose} />}
          {isToolUse && part.toolName !== TERMINAL_INPUT_TOOL_NAME && part.toolInput && !part.toolInputRef && (
            <div className="mb-3">
              <div className="text-[10px] uppercase text-text-muted mb-1.5 font-semibold">{uiText("input")}</div>
              <ToolInputView
                toolName={part.toolName || "Unknown"}
                toolInput={part.toolInput}
                onOpenFile={openFile ? () => { onClose(); openFile() } : undefined}
                resolveImageSrc={resolveImageSrc}
              />
            </div>
          )}

          {isToolUse && !resultRef && (resultContent || resultPayloadRef) && (
            <>
              <div className="border-t border-border-subtle my-3" />
              <div className="text-[10px] uppercase text-text-muted mb-1.5 font-semibold">{uiText("output")}</div>
              {resultPayloadRef && loadTranscriptPayload ? (
                <LazyToolOutput
                  payloadRef={resultPayloadRef}
                  load={loadTranscriptPayload}
                  downloadUrl={getTranscriptPayloadDownloadUrl?.(resultPayloadRef)}
                  isError={isError}
                  toolName={part.toolName}
                  toolInput={part.toolInput}
                  resolveFileLink={resolveFileLink}
                  resolveImageSrc={resolveImageSrc}
                  onNavigate={onClose}
                />
              ) : resultContent ? (
                <ToolOutputView
                  content={resultContent}
                  isError={isError}
                  toolName={part.toolName}
                  toolInput={part.toolInput}
                  resolveFileLink={resolveFileLink}
                  resolveImageSrc={resolveImageSrc}
                  onNavigate={onClose}
                />
              ) : (
                <p className="text-xs text-text-disabled italic">{uiText("outputLoaderUnavailable")}</p>
              )}
            </>
          )}

          {pendingDetail ? <p role="status" className="text-xs text-text-muted">{uiText("toolDetailIsPending")}</p>
            : isToolUse && !resultContent && !resultRef && part.isPartial && (
            <>
              <div className="border-t border-border-subtle my-3" />
              <p className="text-xs text-text-disabled italic">{uiText("running")}</p>
            </>
          )}

          {!isToolUse && part.type === "tool_result" && !resultRef && part.content && (
            <ToolOutputView content={part.content} isError={isError} resolveFileLink={resolveFileLink} resolveImageSrc={resolveImageSrc} onNavigate={onClose} />
          )}

          {!isToolUse && part.type === "tool_result" && !resultRef && part.payloadRef && loadTranscriptPayload && (
            <LazyToolOutput
              payloadRef={part.payloadRef}
              load={loadTranscriptPayload}
              downloadUrl={getTranscriptPayloadDownloadUrl?.(part.payloadRef)}
              isError={isError}
              resolveFileLink={resolveFileLink}
              resolveImageSrc={resolveImageSrc}
              onNavigate={onClose}
            />
          )}

          {!isToolUse && part.type === "error" && part.content && (
            <ToolOutputView content={part.content} isError />
          )}

          {!isToolUse && part.type !== "tool_result" && part.type !== "error" && part.content && (
            part.type === "thinking" ? (
              <div className="text-sm leading-relaxed font-serif markdown-body">
                <MarkdownRenderer content={part.content} />
              </div>
            ) : (
              <pre className="text-xs font-mono whitespace-pre-wrap break-all">
                {part.content.slice(0, 5000)}{part.content.length > 5000 ? "\n..." : ""}
              </pre>
            )
          )}

          {!part.content && !part.toolInput && !part.payloadRef && !fields.length && !pendingDetail && (
            <p className="text-sm text-text-muted italic">{part.type === "thinking" && part.thinkingState === "active" ? uiText("thinking") : uiText("noContent")}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PlanCard({ onExecute, permissionMode, planText, resolveImageSrc }: {
  onExecute?: () => void
  permissionMode?: string
  planText?: string
  resolveImageSrc?: (src: string) => string | undefined
}) {
  const { t: uiText } = useUiText()
  const alreadyExecuting = permissionMode === "bypassPermissions"
  const [showPlan, setShowPlan] = useState(false)

  const mdComponents = {
    img: ({ src, alt }: React.ImgHTMLAttributes<HTMLImageElement>) => {
      const resolved = resolveChatMediaSrc(src?.toString(), resolveImageSrc)
      return <img src={resolved} alt={alt?.toString() || ""} className="max-w-full rounded" />
    },
  }

  return (
    <>
      <div className="my-3 rounded-lg border border-violet-500-a30 bg-violet-500-a8 p-3">
        <div className="flex items-center gap-2 mb-2">
          <i className="ph-bold ph-compass-tool text-sm text-violet-400" />
          <span className="text-sm font-medium text-violet-300">{uiText("planReadyForReview")}</span>
        </div>
        <p className="text-xs text-text-muted mb-3">
          {uiText("executeThePlanOrSendAMessage")}
        </p>
        <div className="flex items-center gap-2">
          {onExecute && !alreadyExecuting && (
            <button
              onClick={onExecute}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-500-a25 hover:bg-violet-500-a40 text-violet-200 text-xs font-medium transition-colors"
            >
              <i className="ph-bold ph-play" />
              {uiText("executePlan")}
            </button>
          )}
          {planText && (
            <button
              onClick={() => setShowPlan(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-500-a15 hover:bg-violet-500-a30 text-violet-300 text-xs font-medium transition-colors"
            >
              <i className="ph-bold ph-eye" />
              {uiText("viewPlan")}
            </button>
          )}
          {alreadyExecuting && (
            <span className="flex items-center gap-1.5 text-xs text-text-muted italic">
              <i className="ph-bold ph-check text-xs text-green-400" />
              {uiText("planAcceptedExecuting")}
            </span>
          )}
        </div>
      </div>

      <Dialog open={showPlan && !!planText} onOpenChange={v => { if (!v) setShowPlan(false) }}>
        <DialogContent className="max-w-md sm:max-w-lg max-h-[70vh] flex flex-col p-0 gap-0">
          <DialogHeader className="flex-row items-center gap-2.5 px-4 py-3 border-b border-border-subtle shrink-0">
            <i className="ph-bold ph-compass-tool text-sm text-violet-400" />
            <DialogTitle className="text-sm text-violet-300">{uiText("plan")}</DialogTitle>
          </DialogHeader>

          <div className="overflow-y-auto p-5 flex-1 min-h-0 text-sm leading-relaxed font-serif markdown-body">
            <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeHighlight, rehypeOrderedListMarkers]} components={mdComponents} urlTransform={(u: string) => u}>
              {planText}
            </Markdown>
          </div>

          {!alreadyExecuting && onExecute && (
            <div className="px-4 py-3 border-t border-border-subtle shrink-0">
              <button
                onClick={() => { onExecute(); setShowPlan(false) }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-violet-500-a25 hover:bg-violet-500-a40 text-violet-200 text-sm font-medium transition-colors"
              >
                <i className="ph-bold ph-play" />
                {uiText("executePlan")}
              </button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * What the card should say about a question that is no longer live.
 *
 * `questionOutcome` is authoritative and comes from the backend's
 * `question_resolved` event, but it only exists for a question that resolved
 * while this client was watching — a card rebuilt from history has none.
 *
 * There the tool result is the only evidence, and it is weak: the stream
 * carries the result text but not its is_error flag, so all we can do is spot
 * a wrapped error ("<error>Answer questions?</error>" — the rejection this card
 * was born from). A rejection phrased some other way still reads as answered on
 * a reloaded conversation. Live sessions don't rely on this.
 */
function questionCardStatus(
  isPending: boolean,
  outcome: QuestionOutcome | null | undefined,
  result: MessagePart | undefined,
): QuestionCardStatus {
  if (isPending) return "pending"
  if (outcome) return outcome
  if (!result) return "unresolved"
  return /^\s*<error>/.test(result.content) ? "unresolved" : "answered"
}

interface NovaContextMeta {
  attrs: Record<string, string>
  body: string
}

function parseNovaContextMeta(content: string): NovaContextMeta | null {
  const match = content.match(/<nova-context\s+([^>]*)>([\s\S]*?)<\/nova-context>/)
  if (!match) return null
  if (/source="/.test(match[1])) return null

  const attrs: Record<string, string> = {}
  const attrPattern = /(\w+)="([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = attrPattern.exec(match[1])) !== null) {
    attrs[m[1]] = m[2]
  }

  return { attrs, body: match[2].trim() }
}

const novaContextLabels: Record<string, string> = {
  timestamp: "Context time",
  day: "Day",
  device: "Device",
  deviceType: "Device type",
  devicePlatform: "Platform",
  deviceRoom: "Room",
  input: "Input method",
  discussion: "Discussion",
  agent: "Agent",
  extensionContextCount: "Extension contexts",
}

const metadataLabels: Record<string, string> = {
  model: "Model",
  inputTokens: "Input tokens",
  outputTokens: "Output tokens",
  totalTokens: "Total tokens",
  cacheRead: "Cache read",
  cacheCreation: "Cache creation",
  duration: "Duration",
  stopReason: "Stop reason",
  provider: "Provider",
}

function formatMetaValue(key: string, value: unknown): string {
  if (value == null) return "—"
  if (typeof value === "number") {
    if (key === "duration") return value < 1000 ? `${value}ms` : `${(value / 1000).toFixed(1)}s`
    if (key.toLowerCase().includes("token") || key.toLowerCase().includes("cache")) return getLocaleFormatter().number(value)
  }
  return String(value)
}

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso)
    return getLocaleFormatter().date(d, {
      month: "short", day: "numeric", year: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    })
  } catch { return iso }
}

/** The Agent that sent an event, when the event names one and the host knows it. */
function eventSender(event: ParsedEvent, resolveAgentInfo?: ResolveAgentInfo): AgentDisplayInfo | undefined {
  if (event.key !== "agent-note" || !resolveAgentInfo) return undefined
  const ref = event.data?.agent
  const sender = typeof ref === "string" && ref ? resolveAgentInfo(ref) : undefined
  return sender?.avatarUrl ? sender : undefined
}

/** Event header subtitle: the year only when it isn't this one, so it fits beside the pager on a phone. */
function formatEventTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return getLocaleFormatter().date(d, {
    month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  })
}

const novaContextKeys = new Set(["timestamp", "day", "device", "deviceType", "devicePlatform", "deviceRoom", "input", "discussion", "agent", "outfit", "activeDiscussionCount", "archivedDiscussionCount", "otherAgentDiscussionCount", "extensionContextCount"])

// Structured payloads rendered elsewhere (event modals, the stored context view) — not rows.
const hiddenMetaKeys = new Set(["eventData", MESSAGE_CONTEXT_BLOCK_KEY])

function MessageMetadata({ block, inline, trigger = true, open: openProp, onOpenChange }: {
  block: MessageBlock
  inline?: boolean
  /** False renders the dialog alone, for a segment row with no rail of its own. */
  trigger?: boolean
  /** Controlled open state, so the message's menu can open the same dialog. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const { t: uiText } = useUiText()
  const [ownOpen, setOwnOpen] = useState(false)
  const open = openProp ?? ownOpen
  const setOpen = onOpenChange ?? setOwnOpen
  const [showRaw, setShowRaw] = useState(false)
  const meta = block.metadata
  const novaMetaEntries = meta ? Object.entries(meta).filter(([k, v]) => novaContextKeys.has(k) && v != null) : []
  const otherEntries = meta ? Object.entries(meta).filter(([k, v]) => !novaContextKeys.has(k) && !hiddenMetaKeys.has(k) && v != null) : []
  const toolUseCount = block.parts.filter(p => p.type === "tool_use").length
  const imageCount = block.parts.reduce((n, p) => n + (p.images?.length ?? 0), 0)
  const hasAudio = block.parts.some(p => p.type === "audio")

  // The exact context a host stored with this message; null when it keeps them but this one predates that.
  const storedContext = meta?.[MESSAGE_CONTEXT_BLOCK_KEY]
  const storedContextText = typeof storedContext === "string" && storedContext ? storedContext : null
  const contextNotRecorded = !storedContextText && block.role === "user"
    && !!meta && MESSAGE_CONTEXT_BLOCK_KEY in meta && storedContext == null

  const rawContent = block.parts[0]?.content || ""
  // Other products keep the context inside the message text: parse it out there.
  const novaCtxFromXml = novaMetaEntries.length === 0 && !storedContextText ? parseNovaContextMeta(rawContent) : null
  const hasNovaCtx = novaMetaEntries.length > 0 || novaCtxFromXml != null || !!storedContextText || contextNotRecorded

  return (
    <>
      {trigger && <button
        onClick={() => setOpen(true)}
        className={inline
          ? "w-6 h-6 flex items-center justify-center rounded-full bg-overlay-4 hover:bg-overlay-8 text-text-disabled hover:text-text-muted transition-colors cursor-pointer"
          : "absolute top-1 right-1 opacity-20 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-40 hover:!opacity-100 transition-opacity duration-150 p-1 cursor-pointer z-10"
        }
        title={uiText("messageInfo")}
      >
        <i className={inline ? "ph-light ph-info text-[11px]" : "ph-bold ph-info text-[10px] text-text-muted"} />
      </button>}

      <Dialog open={open} onOpenChange={v => { if (!v) setOpen(false) }}>
        <DialogContent
          motion="snappy"
          className={storedContextText
            ? "max-w-sm sm:max-w-2xl max-h-[85svh] flex flex-col p-0 gap-0"
            : "max-w-sm max-h-[70vh] flex flex-col p-0 gap-0"}
        >
          <DialogHeader className="flex-row items-center gap-2.5 px-4 py-3 border-b border-border-subtle shrink-0">
            <i className="ph-bold ph-info text-sm text-text-muted" />
            <DialogTitle className="text-sm">{uiText("messageInfo2")}</DialogTitle>
          </DialogHeader>

          <div className="overflow-y-auto p-4 flex-1 min-h-0 space-y-2">
            <MetaRow label={uiText("timestamp")} value={formatTimestamp(block.timestamp)} />
            <MetaRow label={uiText("messageId")} value={block.id} mono />
            <MetaRow label={uiText("role")} value={block.role} />
            {block.provider && <MetaRow label={uiText("provider")} value={messageProviderName(block.provider)} />}
            {block.senderAgentId && <MetaRow label={uiText("senderAgent")} value={block.senderAgentId} mono />}
            {toolUseCount > 0 && <MetaRow label={uiText("toolCalls")} value={String(toolUseCount)} />}
            {imageCount > 0 && <MetaRow label={uiText("images")} value={String(imageCount)} />}
            {hasAudio && <MetaRow label={uiText("audio")} value="Yes" />}
            {otherEntries.length > 0 && (
              <div className="border-t border-border-subtle my-1 pt-1">
                {otherEntries.map(([key, value]) => (
                  <MetaRow
                    key={key}
                    label={metadataLabels[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())}
                    value={formatMetaValue(key, value)}
                    mono={key === "model" || key === "provider"}
                  />
                ))}
              </div>
            )}
            {novaMetaEntries.length > 0 && (
              <div className="border-t border-border-subtle my-1 pt-1">
                <p className="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">{uiText("novaContext")}</p>
                {novaMetaEntries.map(([key, value]) => key === "outfit"
                  ? <FoldedMetaRow key={key} label={uiText("outfit")} value={String(value)} />
                  : (
                    <MetaRow
                      key={key}
                      label={novaContextLabels[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, s => s.toUpperCase())}
                      value={key === "timestamp" ? formatTimestamp(String(value)) : String(value)}
                      mono={key === "discussion"}
                    />
                  ))}
              </div>
            )}
            {storedContextText && <StoredMessageContext text={storedContextText} />}
            {contextNotRecorded && (
              <p data-slot="message-context-missing" className="text-xs text-text-disabled italic pt-1">
                {uiText("contextWasntRecordedForThisMessage")}
              </p>
            )}
            {novaCtxFromXml && (
              <div className="border-t border-border-subtle my-1 pt-1">
                <p className="text-[10px] text-text-muted uppercase tracking-wider mb-1.5">{uiText("novaContext")}</p>
                {Object.entries(novaCtxFromXml.attrs).map(([key, value]) => (
                  <MetaRow
                    key={key}
                    label={novaContextLabels[key] || key}
                    value={key === "timestamp" ? formatTimestamp(value) : value}
                    mono={key === "discussion"}
                  />
                ))}
                <button
                  onClick={() => setShowRaw(!showRaw)}
                  className="text-[10px] text-accent hover:text-primary mt-2 cursor-pointer flex items-center gap-1"
                >
                  <i className={`${showRaw ? "ph-bold ph-caret-down" : "ph-bold ph-caret-right"} text-[8px]`} />
                  {showRaw ? uiText("hide") : uiText("show")} {uiText("rawContext")}
                </button>
                {showRaw && (
                  <pre className="text-[10px] font-mono whitespace-pre-wrap break-all text-muted-foreground bg-overlay-4 rounded-md px-2.5 py-2 mt-1.5 leading-relaxed max-h-48 overflow-y-auto">
                    {novaCtxFromXml.body}
                  </pre>
                )}
              </div>
            )}
            {otherEntries.length === 0 && !block.senderAgentId && toolUseCount === 0 && imageCount === 0 && !hasAudio && !hasNovaCtx && (
              <p className="text-xs text-text-disabled italic pt-1">{uiText("noAdditionalMetadataAvailable")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Audio and video files are media to the Leaf menu (Open, Save, Copy address). */
function attachmentMediaKind(mediaType: string): "audio" | "video" | undefined {
  return mediaType.startsWith("audio/") ? "audio" : mediaType.startsWith("video/") ? "video" : undefined
}

/**
 * The text a message shows, as rendered (what selecting all of it would copy),
 * across every row its segments render in.
 */
function visibleMessageText(row: HTMLElement | null, messageId: string): string {
  if (!row) return ""
  const rows = Array.from(row.parentElement?.children ?? [row])
    .filter(candidate => candidate.getAttribute("data-message-uid") === messageId)
  return rows
    .flatMap(candidate => Array.from(candidate.querySelectorAll<HTMLElement>("[data-chat-user-text], [data-chat-assistant-text]")))
    .map(element => element.innerText.trim())
    .filter(Boolean)
    .join("\n\n")
}

/** The message's ⋮ in its hover rail: the same items as its context menu. */
function MessageActionsMenu({ getEntries }: { getEntries: () => ContextMenuEntry[] }) {
  const { t: uiText } = useUiText()
  const [entries, setEntries] = useState<ContextMenuEntry[] | null>(null)
  return (
    <DropdownMenu onOpenChange={next => { if (next) setEntries(getEntries()) }}>
      <DropdownMenuTrigger
        className="w-6 h-6 flex items-center justify-center rounded-full bg-overlay-4 hover:bg-overlay-8 text-text-disabled hover:text-text-muted transition-colors cursor-pointer"
        aria-label={uiText("messageActions")}
        title={uiText("messageActions")}
      >
        <i aria-hidden="true" className="ph-bold ph-dots-three text-[11px]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} data-slot="chat-message-actions">
        {entries && <ActionMenuItems entries={entries} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A long value (an outfit description) folded to one line until asked for. */
function FoldedMetaRow({ label, value }: { label: string; value: string }) {
  const { t: uiText } = useUiText()
  const [open, setOpen] = useState(false)
  return (
    <div data-slot="message-info-folded-row" className="flex justify-between items-baseline gap-4 text-xs">
      <span className="text-text-muted shrink-0">{label}</span>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={open ? uiText("showLess") : uiText("showAll")}
        className={`min-w-0 text-muted-foreground text-right cursor-pointer hover:text-text-primary ${open ? "whitespace-pre-wrap break-words" : "truncate"}`}
      >
        {value}
      </button>
    </div>
  )
}

function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between items-baseline gap-4 text-xs">
      <span className="text-text-muted shrink-0">{label}</span>
      <span className={`text-muted-foreground text-right break-all ${mono ? "font-mono text-[11px]" : ""}`}>{value}</span>
    </div>
  )
}

function TaskNotificationSquare({ notification }: { notification: TaskNotification }) {
  const { t: uiText } = useUiText()
  const [open, setOpen] = useState(false)
  const failed = notification.status !== "completed"

  return (
    <div className="py-1.5 px-0.5">
      <button
        onClick={() => setOpen(true)}
        className="w-2.5 h-2.5 rounded-[2px] transition-all duration-100 hover:brightness-125 hover:scale-[1.5] cursor-pointer square-spawn"
        style={{ backgroundColor: PART_COLOR.fallback }}
        title={notification.summary}
      />

      <Dialog open={open} onOpenChange={v => { if (!v) setOpen(false) }}>
        <DialogContent motion="snappy" className="max-w-md sm:max-w-lg max-h-[70vh] flex flex-col p-0 gap-0">
          <DialogHeader className="flex-row items-center gap-2.5 px-4 py-3 border-b border-border-subtle shrink-0">
            <div className="w-3 h-3 rounded-[2px]" style={{ backgroundColor: PART_COLOR.fallback }} />
            <DialogTitle className="text-sm">{uiText("backgroundTask")}</DialogTitle>
            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${failed ? "bg-accent-red-a10 text-accent-red" : "bg-overlay-6 text-text-disabled"}`}>
              {notification.status}
            </span>
          </DialogHeader>

          <div className="overflow-y-auto p-4 flex-1 min-h-0 space-y-3">
            <p className="text-sm text-text-primary">{notification.summary}</p>
            {notification.taskId && (
              <div className="flex justify-between text-xs">
                <span className="text-text-muted">{uiText("taskId")}</span>
                <span className="font-mono text-text-disabled">{notification.taskId}</span>
              </div>
            )}
            {notification.outputFile && (
              <div className="text-xs">
                <span className="text-text-muted">{uiText("output")}</span>
                <pre className="mt-1 font-mono text-text-disabled bg-overlay-4 rounded px-2 py-1.5 break-all whitespace-pre-wrap">{notification.outputFile}</pre>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
