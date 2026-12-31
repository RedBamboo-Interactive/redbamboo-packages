import type { ContextMenuEntry } from "@redbamboo/ui"
import type { EventQueueStatus } from "./components/event-queue-status"
import type { TimelineItem } from "./lib/conversation-timeline"

export interface FocusMessageRequest {
  uid: string
  nonce: number
  /** Where the message lands in the view: its middle (default), or its top to read on from there. */
  align?: "center" | "start"
}

export interface FocusMessageResult extends Omit<FocusMessageRequest, "align"> {
  found: boolean
}

export interface MessageBlock {
  id: string
  role: "user" | "assistant"
  provider?: string
  parts: MessagePart[]
  timestamp: string
  metadata?: Record<string, unknown>
  /** Original queued inputs represented by this canonical user turn. */
  inputMessageUids?: string[]
  senderAgentId?: string
}

export type MessagePhase = "commentary" | "final_answer"

export type BackgroundTaskStatus = "running" | "completed" | "failed" | "stopped" | "lost"
export type BackgroundTaskKind = "agent" | "shell" | "other"

/**
 * The state of one background task (a subagent or background shell) as its
 * durable `task` records report it. It belongs to the tool call that launched
 * the task, never to the timeline.
 */
export interface BackgroundTaskState {
  taskId: string
  kind: BackgroundTaskKind | string
  status: BackgroundTaskStatus | string
  description?: string | null
  agentType?: string | null
  summary?: string | null
  usage?: { toolUses?: number | null; tokens?: number | null; durationMs?: number | null } | null
  startedAt?: string | null
  endedAt?: string | null
  parentTaskId?: string | null
}

/** A running background task as the session reports it live (`session.backgroundTasks`). */
export interface BackgroundTaskInfo extends BackgroundTaskState {
  /** The provider's latest progress line, e.g. "Running Echo alpha". */
  lastActivity?: string | null
  lastToolName?: string | null
  /** The tool call that launched the task. */
  parentToolUseId?: string | null
  messageUid?: string | null
}

/** Why a turn started without user input (a background task finished). */
export interface TurnOrigin {
  kind: "background-task" | string
  taskId?: string | null
}

export type FriezeDensity = "detailed" | "quiet" | "minimal" | "pulse"

export interface MessagePart {
  /** Native tool-call identity of a tool_use and of the tool_result answering it. */
  toolUseId?: string
  /** Set on background parts: the tool call that launched the work they belong to. */
  parentToolUseId?: string
  /**
   * Background work launched by this tool call (a subagent's own tool calls,
   * results and commentary), in order. Never part of the block's own parts:
   * lifecycle helpers that read a turn's parts never see background work.
   */
  children?: MessagePart[]
  /** State of the background task this tool call launched, folded from `task` records. */
  task?: BackgroundTaskState
  /**
   * When a tool call was made (its record's or event's timestamp). Display
   * only: a job's twin sits after the last call made by the time it was queued.
   */
  startedAt?: string
  /** Native reasoning identity, distinct from the logical turn uid. */
  messageId?: string
  /** Survives visual segment finalization around ambient events. */
  thinkingState?: "active" | "completed"
  /** Existing logical input identity retained by a projected host-event part. */
  messageUid?: string
  /** A host event part the host put where the turn received it, from its canonical input record. */
  inputPlaced?: boolean
  /** Read-only projection of an answered native question, keyed by messageId. */
  questionAnswers?: QuestionActivityAnswer[]
  type: "text" | "thinking" | "tool_use" | "tool_result" | "error" | "audio" | "image" | "task" | "provider_switch" | "question_activity"
  content: string
  toolName?: string
  toolInput?: string
  images?: ImageAttachment[]
  attachments?: UploadedAttachment[]
  isPartial?: boolean
  url?: string
  mediaType?: string
  base64?: string
  payloadRef?: TranscriptPayloadRef
  toolInputRef?: ToolFieldRef
  toolResultRef?: ToolFieldRef
  toolActivity?: ToolActivity
  /** Codex distinguishes transient working commentary from the settled reply. */
  phase?: MessagePhase
}

export interface TranscriptPayloadRef {
  recordId: number
  kind: string
  length: number
  contentType: string
  encoding: string
  sha256: string
  available: boolean
}

/** A durable record field, resolved within the host's current transcript scope. */
export interface ToolFieldRef {
  recordId: number
  field: "arguments" | "result"
  length?: number
  state: "available" | "expired" | "pending" | "unknown"
}

export interface ToolActivity {
  category?: import("./lib/tool-semantics").ToolActivityCategory
  effectiveName?: string
  target?: { path: string; line?: number }
  outcome?: "success" | "failed" | "unknown" | "pending"
  jobId?: string
  skillName?: string
}

export interface TranscriptPayloadRange {
  start: number
  /** Exclusive byte offset. */
  end: number
}

export interface TranscriptPayloadChunk {
  bytes: Uint8Array
  start: number
  /** Exclusive byte offset. */
  end: number
  total: number
}

export type TranscriptPayloadLoader = (
  ref: TranscriptPayloadRef,
  range: TranscriptPayloadRange,
  signal: AbortSignal,
) => Promise<TranscriptPayloadChunk>

export type ToolFieldLoader = (
  ref: ToolFieldRef,
  range: TranscriptPayloadRange,
  signal: AbortSignal,
) => Promise<TranscriptPayloadChunk>

export interface ToolDetailProps {
  /** Fetch only the requested byte range, with an exclusive end and an abort signal. */
  loadToolField?: ToolFieldLoader
  /** An authorized browser URL that serves the entire field as a streamed attachment. */
  getToolFieldDownloadUrl?: (ref: ToolFieldRef) => string | undefined
  /** Save the complete field through the host's signed browser transport. */
  downloadToolField?: (ref: ToolFieldRef) => Promise<void>
  /** Change this when the active discussion, session, or transcript epoch changes. */
  toolDetailScopeKey?: string
}

export interface ImageAttachment {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  base64: string
}

export type ChatInputPart =
  | { type: "text"; text: string }
  | { type: "attachment"; attachmentId: string }

export interface UploadedAttachment {
  id: string
  kind: "image" | "file"
  name: string
  mediaType: string
  size: number
  sha256?: string
  downloadUrl: string
  expiresAt?: string | null
}

export interface DraftAttachment extends UploadedAttachment {
  clientId: string
  state: "uploading" | "ready" | "error"
  error?: string
  previewUrl?: string
  /** In-memory only, retained so a failed upload can be retried. */
  file?: File
}

export interface AttachmentTransport {
  upload(file: File, signal?: AbortSignal): Promise<UploadedAttachment>
  delete(attachmentId: string): Promise<void>
  getDownloadUrl?(attachment: UploadedAttachment): string
}

export interface SendOptions {
  inputMethod?: "typed" | "voice"
  /** Durable session-input policy. Defaults to after-current. */
  delivery?: "after-current" | "steer-current" | "interrupt-current"
  /** Retry-safe client identity forwarded as X-Idempotency-Key. */
  idempotencyKey?: string
  /** Canonical logical-message identity chosen before optimistic rendering. */
  messageUid?: string
  /** Human draft shown by queue UIs when content contains an enriched model envelope. */
  displayContent?: string
  /**
   * The page found this message in its own store and sends it again under the same key; nobody pressed
   * send just now. The host must not do for it what only a person's send may do, such as resume a stopped session.
   */
  recovered?: boolean
  /** When the person sent this message, by this browser's clock; the same on every later send of it. */
  createdAt?: string
}

export interface ChatQueueError {
  code: string
  message: string
  retryable: boolean
}

export interface ChatQueuedItem {
  kind?: "message" | "inference-settings" | "execution-binding"
  id: string
  clientId?: string | null
  sessionId: string
  sequence: number
  state: "pending" | "delivering" | "failed" | "delivered" | "cancelled"
  delivery: "after-current" | "steer-current" | "interrupt-current"
  displayContent: string
  messageUid: string
  attachments?: UploadedAttachment[]
  attachmentIds?: string[]
  createdAt: string
  updatedAt: string
  attemptCount: number
  nextAttemptAt?: string | null
  error?: ChatQueueError | null
  deliveredMessageUid?: string | null
  completedAt?: string | null
}

export interface ChatQueueSummary {
  depth: number
  state: "empty" | "ready" | "delivering" | "waiting_for_session" | "failed"
  blockedReason?: string | null
  headItemId?: string | null
  errorCode?: string | null
}

export interface ChatQueueSnapshot {
  items: ChatQueuedItem[]
  queue: ChatQueueSummary
}

/** Remote control plane for a RedCompute-owned durable session input queue. */
export interface ChatQueueTransport {
  list(): Promise<ChatQueueSnapshot>
  cancel(itemId: string): Promise<ChatQueuedItem>
  retry(itemId: string): Promise<ChatQueuedItem>
  sendNow(): Promise<void>
  /** Ask one pending input to join the running turn, without interrupting it. Optional: without it a queued event's send button interrupts, as `sendNow` does. */
  steer?(itemId: string): Promise<unknown>
  /** Subscribe to queue invalidations, normally sourced from session.input-queue.updated. */
  subscribe?(listener: () => void): () => void
}

export interface ChatEvent {
  provider?: string
  /** Thinking starts/deltas are partial; a completed item settles its square. */
  isPartial?: boolean
  /**
   * `question` / `question_resolved` are control events, not conversation:
   * they open and close a pending question. A Codex answer receipt projects
   * to a read-only activity part without changing the pending control.
   * See process-stream-event.ts for why the pending question can't be inferred
   * from the parts alone.
   */
  type: "text" | "thinking" | "tool_use" | "tool_result" | "error" | "status" | "question" | "question_resolved" | "image" | "task" | "transcript_reset"
  content?: string | null
  toolName?: string | null
  toolInput?: string | null
  toolResult?: string | null
  payloadRef?: TranscriptPayloadRef | null
  toolInputRef?: ToolFieldRef | null
  toolResultRef?: ToolFieldRef | null
  toolActivity?: ToolActivity | null
  messageId?: string | null
  /**
   * Server observation time for this stream event. Hosts that merge the model
   * stream with ambient events should provide it so both sources share one
   * chronological axis. Falls back to client receipt time for older backends.
   */
  timestamp?: string | null
  /**
   * Provider-neutral message identity minted server-side. All events of one
   * assistant turn share it, and the persisted records carry the same value —
   * so a block built from the stream and the same block rebuilt from history
   * get the same id. Absent on events from older backends.
   */
  messageUid?: string | null
  /** Optional provider message phase. Older providers and records omit it. */
  phase?: MessagePhase | null
  /**
   * Correlation id for the tool call the backend is parked on, carried by
   * `question` and echoed by `question_resolved`. Clients send it back when
   * submitting an answer. It is live-only — a reload cannot replay it, which
   * is why those events are deliberately not persisted.
   */
  requestId?: string | null
  /** On `question`: what is being asked. Absent means `"question"`. */
  kind?: PendingQuestionKind | null
  /**
   * On a `question` of kind `"permission"`: the request. When absent the
   * request is read from `toolName`, `toolInput` and `messageId`.
   */
  permission?: PermissionRequest | null
  /**
   * On `question_resolved` for a permission request: the decision, when the
   * server names it here rather than in `content`.
   */
  decision?: PermissionDecision | null
  /** Native tool-call identity. Defaults to `messageId` for tool_use/tool_result events. */
  toolUseId?: string | null
  /**
   * Set when the event belongs to background work (a subagent): the tool call
   * that launched it. Such events never extend, open or close a turn and say
   * nothing about whether the main turn is busy. See `isBackgroundEvent`.
   */
  parentToolUseId?: string | null
  /** On the first event (and closing status) of a turn the provider started by itself. */
  turnOrigin?: TurnOrigin | null
  /** Stable transcript lineage assigned by RedCompute. */
  epoch?: string | null
  /** Strictly increasing inside one session epoch. */
  sequence?: number | null
}

export interface ChatBackend {
  sendMessage(text: string, images?: ImageAttachment[]): Promise<{ sessionId: string }>
  sendInput?(input: ChatInputPart[], attachments: UploadedAttachment[]): Promise<{ sessionId: string }>
  subscribe(sessionId: string, onEvent: (event: ChatEvent) => void): () => void
  getHistory?(limit?: number): Promise<MessageBlock[]>
  interrupt?(sessionId: string): Promise<void>
  reset?(): Promise<void>
  /**
   * Unblock a tool call the session is parked on (Claude Code's
   * AskUserQuestion). Not a conversation turn — backends that route answers
   * back through `sendMessage` simply omit it.
   */
  answerQuestion?(sessionId: string, payload: QuestionAnswerPayload): Promise<void>
}

// --- Speech / voice types ---

export interface SpeechBackend {
  transcribe(audio: Blob, signal?: AbortSignal): Promise<string>
  speak(text: string, options?: SpeakOptions, signal?: AbortSignal): Promise<ArrayBuffer>
  reformulate?(rawText: string, context: ConversationEntry[], signal?: AbortSignal): Promise<string>
  summarize?(context: ConversationEntry[], sessionName: string, signal?: AbortSignal): Promise<string>
}

export interface SpeakOptions {
  voice?: string
  instructions?: string
}

export interface ConversationEntry {
  role: "user" | "assistant"
  content: string
}

export type VoiceInputState = "idle" | "recording" | "processing" | "error"

export interface VoiceInputHandle {
  state: VoiceInputState
  error: string | null
  transcript: string | null
  interimTranscript: string | null
  startRecording: () => Promise<void>
  stopRecording: () => Promise<void>
  cancelRecording: () => void
}

// --- Session stats / context indicator ---

export interface PromptCacheCounts {
  inputTokens: number
  cachedInputTokens: number
}

export interface PromptCacheUsage {
  session?: PromptCacheCounts | null
  /** Session counts cover only requests with comparable measurements. */
  partial?: boolean
  /** One provider request, which may be part of a user turn. */
  latestRequest?: PromptCacheCounts | null
  /** ISO time of the latest provider request, which refreshes the cache. */
  lastRequestAt?: string | null
  /** How long the provider keeps an idle cache. Null when the provider does not say. */
  ttlSeconds?: number | null
  /**
   * The least time the provider documents an idle cache survives, when it reports no exact lifetime
   * (`ttlSeconds` is null then). Past it the cache may be cold, or may not.
   */
  guaranteedSeconds?: number | null
  /** Set when something has already discarded the cache, whatever the time. */
  invalidatedBy?: PromptCacheInvalidation | null
  /** Refreshes sent to keep an idle cache alive. Null when none was recorded or is planned; absent from an older RedCompute. */
  keepWarm?: PromptCacheKeepWarm | null
}

/**
 * What refreshing idle prompt caches cost and saved. Amounts are US dollars at API list prices, an
 * estimate; null when unknown, never 0.
 */
export interface KeepWarmTotals {
  /** Successful refreshes. */
  refreshes: number
  refreshCostUsd: number | null
  /** Real requests that found a cache only a refresh had kept alive. */
  rewritesAvoided: number
  /** Tokens read from the cache that would have been written again. */
  tokensSaved: number
  grossSavedUsd: number | null
  /** `grossSavedUsd` minus `refreshCostUsd`; negative while the refreshes cost more than they saved. */
  netSavedUsd: number | null
}

/** One session's totals since it started, and how long its last refresh keeps the cache. */
export interface PromptCacheKeepWarm extends KeepWarmTotals {
  /** ISO time of the last successful refresh. */
  lastRefreshedAt: string | null
  /** ISO time the last refresh keeps the cache until; null when unknown. */
  warmUntil: string | null
  /** ISO time the next automatic refresh is planned; null when none will happen. */
  nextRefreshAt?: string | null
}

/** One provider's totals on this installation over the last `days` days. */
export interface ProviderKeepWarmUsage extends KeepWarmTotals {
  enabled: boolean
  days: number
}

export type PromptCacheInvalidation = "model-changed" | "tools-changed" | "system-prompt-changed" | "compacted"

export interface SessionStats {
  name?: string | null
  jobHash?: string | null
  sessionId?: string | null
  discussionId?: string | null
  model?: string | null
  status?: string
  startedAt?: string
  costUsd?: number | null
  costEstimated?: boolean
  messageCount?: number
  outputTokens?: number | null
  cachedInputTokens?: number | null
  promptCache?: PromptCacheUsage | null
  contextTokens?: number | null
  contextWindow?: number | null
  /** How many times the conversation has been compacted. */
  compactionCount?: number | null
  effort?: string | null
  qualityTier?: string | null
  provider?: string | null
  providerEntity?: string | null
  /** The session's current access level. */
  accessLevel?: AccessLevel | null
  /** Levels this session's provider can run at, in order. Absent: the Permissions row is hidden. */
  supportedAccessLevels?: AccessLevel[] | null
  /** Hard cap set when the session started; levels above it cannot be chosen. */
  maxAccessLevel?: AccessLevel | null
}

/**
 * What the composer's session health pill reads, and what its popover can do. Each callback
 * enables its control; without one the control is not shown.
 */
export interface SessionHealthProps {
  stats: SessionStats | null
  providerUsage?: ProviderUsageSnapshot | null
  /** The popover footer's "Session details". Hosts open their session stats modal. */
  onOpenDetails?: () => void
  /** "Start fresh with handoff" on the compaction row. */
  onStartFresh?: () => void
  /** "Compact now" on the context row. */
  onCompact?: () => void
}

/**
 * How much an agent may do without asking, lowest first. See
 * `ACCESS_LEVELS` for the order the cap compares against.
 */
export type AccessLevel = "plan" | "ask" | "auto" | "full"

export interface ProviderUsageWindow {
  id: string
  usedPercent: number
  windowDurationMinutes: number
  resetsAt?: string | null
}

export interface ProviderUsageCredits {
  hasCredits?: boolean | null
  unlimited?: boolean | null
  balance?: string | null
}

export interface ProviderUsageBucket {
  id: string
  name: string
  windows: ProviderUsageWindow[]
  credits?: ProviderUsageCredits | null
  limitReachedType?: string | null
}

export interface ProviderUsageSnapshot {
  provider: string
  displayName: string
  planType?: string | null
  fetchedAt: string
  buckets: ProviderUsageBucket[]
  resetCreditsAvailable?: number | null
  /** Earliest first. Null entries never expire. The provider may return fewer details than credits. */
  resetCreditExpirations?: (string | null)[] | null
  /** Confirms only the first listed credit, available to interactive administrators. */
  resetOffer?: string | null
  /** What keeping idle conversations warm saved. Null when the provider has no keep-warm; absent from an older RedCompute. */
  keepWarm?: ProviderKeepWarmUsage | null
}

export type ProviderResetOutcome = "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed" | "offerChanged"
export type ProviderUsageReset = (provider: string, offer: string, attempt: string) => Promise<ProviderResetOutcome>

export type ProviderUsageLoader = (
  provider: string,
  forceRefresh?: boolean,
) => Promise<ProviderUsageSnapshot | null>

export interface SessionConfigOption {
  value: string
  label: string
  color?: string
  icon?: string
  iconSvgPath?: string
  aliases?: string[]
  /**
   * On a provider option: the model each quality tier runs on it (tier slug to model label), as the
   * provider list has it. A digest menu offers these even when the digest has no entry for them.
   */
  tierModels?: Readonly<Record<string, string>>
}

/** Display identity of an Agent that sent a message or event. */
export interface AgentDisplayInfo {
  name: string
  avatarUrl: string
}

/**
 * Resolve an Agent for display. Message senders pass the Agent id; an Agent
 * note event passes the sender reference from its data (`agent`), which a host
 * may carry as an id or a slug.
 */
export type ResolveAgentInfo = (agentRef: string) => AgentDisplayInfo | undefined

/**
 * Lets a host lift chosen event parts out of the activity frieze into a row it
 * draws itself, in the same chronological place with the same identity. Leave
 * it unset and every event stays a frieze marker.
 */
export interface EventRowRenderer {
  isRow: (part: MessagePart) => boolean
  /** `waiting`: still in the queue. A row draws its own shape, so it draws this state too. */
  render: (part: MessagePart, context: { queueStatus?: EventQueueStatus; waiting?: boolean }) => React.ReactNode
}

export interface SessionAgentInfo {
  id: string
  name: string
  avatarUrl?: string | null
  /** Canonical entity route. When present, the agent card is directly navigable. */
  href?: string | null
}

/** One skill the agent has, for the Info modal's Skills tab. */
export interface SessionInfoSkill {
  id: string
  name: string
  /** What the conversation calls it (a `Skill` call's `skill`, the folder of its SKILL.md). Defaults to the name. */
  slug?: string
  /** A Phosphor class, for example `ph-bold ph-waveform`. */
  icon?: string | null
  description?: string | null
  /** Sources in the Agent's default selection, when the host supplies them. */
  direct?: boolean
  collectionIds?: readonly string[]
  /** `mcp` for an MCP server the agent always has. A Skill when absent. */
  kind?: SessionInfoCapabilityKind
}

export type SessionInfoCapabilityKind = "skill" | "mcp"

/** A Skill or an MCP server attached to this conversation only, beside the agent's own. */
export interface SessionInfoAttachment {
  id: string
  kind: SessionInfoCapabilityKind
  name: string
  /** What the conversation calls it: a `Skill` call's `skill`, or an MCP server's slug in its tool names. */
  slug?: string
  description?: string | null
  /** Who put it here, as a phrase: "You attached it", "Nova attached it", "Nova asked, you approved". */
  origin: string
  /** Shown after the origin, for example an MCP server's host. */
  detail?: string | null
}

/** The agent asking to attach a Skill or an MCP server here, waiting on the person. */
export interface SessionInfoCapabilityRequest {
  id: string
  /** Drawn by `PermissionApprovalCard`, as the conversation draws it. */
  approval: PermissionApproval
}

export interface SessionInfoSkills {
  /** The agent's own Skills (and MCP servers, kind `mcp`), on every conversation. */
  items: SessionInfoSkill[]
  /** Where the host manages the skills (the agent entity). The "Manage" link shows only with it. */
  manageHref?: string | null
  manageLabel?: string
  collections?: readonly { id: string; name: string; href: string }[]
  /** Attached to this conversation only. Absent: the host has no per-conversation attachments. */
  attached?: SessionInfoAttachment[]
  /** The agent's pending requests. Drawn only with `onDecide`. */
  requests?: SessionInfoCapabilityRequest[]
  /** Opens the host's picker. Absent: no Attach button (the panel is read-only). */
  onAttach?: (kind: SessionInfoCapabilityKind) => void
  /** Detaches one attachment. Absent: no detach button. */
  onDetach?: (attachment: SessionInfoAttachment) => Promise<void>
  /** Decides one request. Absent: requests are not drawn here. */
  onDecide?: (request: SessionInfoCapabilityRequest, decision: PermissionDecision) => Promise<void>
}

/** The node a session runs on. Every field is optional but the name: what the host does not know is not shown. */
export interface SessionInfoNode {
  id?: string | null
  name: string
  /** A node icon name and colour token, drawn by NodeIcon. */
  icon?: string | null
  color?: string | null
  os?: string | null
  /** For example `desktop`, `laptop`. */
  chassis?: string | null
  /** Human text for the platform, for example "Windows 11 · x64 desktop". */
  platformLabel?: string | null
  online?: boolean | null
  agentVersion?: string | null
  /** The folder the session works in on this node. */
  folder?: string | null
  /** True when this is the only node, so every session runs on it. */
  onlyNode?: boolean
}

/** The workspace (an agent's) or repository (a code session's) the conversation works in. */
export interface SessionInfoWorkspace {
  kind: "workspace" | "repository"
  entity: { id: string; typeSlug: string; name: string; href?: string | null }
  /** A Phosphor class for the card and the Overview tile. */
  icon?: string | null
  subtitle?: string | null
  /** Overview tile value, for example "Nova Workspace" or "codered · main". */
  summary: string
  /** Label-value rows under the card (branch, checkout, worktree, folder). */
  rows?: { label: string; value: string; mono?: boolean }[]
}

export interface SessionInfoMood {
  energy?: string | null
  vibe?: string | null
  /** The colour's name. */
  colorName?: string | null
  /** A real CSS colour for the swatch; none is drawn without it. */
  colorValue?: string | null
  note?: string | null
}

export interface SessionInfoMemory {
  mood?: SessionInfoMood | null
  /** Notes the agent reads at the start of a conversation, from its own protocol. */
  readAtStart: { path: string; label?: string | null; meta?: string | null }[]
  /** Folder whose files count as memory when working out what the conversation opened. Default `memory/`. */
  root?: string
  /** Opens the memory in the workspace. */
  workspaceHref?: string | null
  workspaceLabel?: string
}

export interface SessionInfoInstructions {
  files: { path: string; meta?: string | null }[]
  skillsFolder?: { path: string; count?: number | null } | null
}

/** A named group, shown as the hero's eyebrow. `icon` is a full Phosphor class, for example `ph ph-leaf`. */
export interface SessionInfoGroup {
  name: string
  icon?: string | null
}

/** A one-line "Working on" summary for the Overview, only when the host has the data. */
export interface SessionInfoWorkingOn {
  summary: string
}

/** One change from the Info modal. Exactly one field is set per call. */
export interface SessionConfigChange {
  model?: string
  effort?: string
  qualityTier?: string
  accessLevel?: AccessLevel
}

export interface SessionInferenceOperation {
  id: string
  provider?: string | null
  model?: string | null
  effort?: string | null
  state: ChatQueuedItem["state"]
  error?: ChatQueueError | null
}

export interface SessionInferenceOptions {
  credentialLabel?: string | null
  pendingChanges?: SessionInferenceOperation[]
  provider?: string | null
  providers?: { id: string; name: string }[]
  model?: string | null
  effort?: string | null
  models: { id: string; name: string; defaultEffort?: string | null; supportedEfforts: string[] }[]
}

export interface SessionInferenceChange {
  provider?: string
  model?: string
  effort?: string
}

export interface SessionInferenceSettingsClient {
  load: (sessionId: string) => Promise<SessionInferenceOptions>
  set: (sessionId: string, change: SessionInferenceChange) => Promise<SessionInferenceOptions>
}

/** A price per million tokens, input and output, in US dollars. */
export interface ModelDigestPrice {
  inputPerM: number
  outputPerM: number
}

/** A source the digest draws on. Each needs crediting with a link wherever its numbers show. */
export interface ModelDigestSource {
  id: string
  name: string
  url: string
  license?: string | null
  /** False when the last fetch failed: the fields it feeds are null. */
  ok: boolean
  fetchedAt?: string | null
}

export interface ModelDigestCategoryScore {
  score: number
  rank: number
}

/** The model's BenchLM standing. Present only for a model explicitly mapped to a BenchLM slug. */
export interface ModelDigestBenchmark {
  /** When present, all benchmark figures describe this base model, not the running variant. */
  baseModel?: string
  slug: string
  url: string
  rank: number
  score: number
  interval?: { lower: number; upper: number } | null
  evidence: "supported" | "estimated"
  /** Keyed by BenchLM category: `coding`, `agentic`, `reasoning`. */
  categories?: Partial<Record<string, ModelDigestCategoryScore>> | null
}

/** The effective price projected from this week's usage so far. */
export interface ModelDigestPace {
  usedPercent: number
  elapsedFraction: number
  /** min(100, usedPercent / elapsedFraction) */
  projectedPercent: number
  resetsAt?: string | null
  /** The plan's full-week price divided by projectedPercent / 100. */
  effective: ModelDigestPrice | null
}

/** The subscription plan set for the provider, measured against Wokey's weekly API value. */
export interface ModelDigestPlan {
  slug: string
  label: string
  monthlyUsd: number
  weeklyApiValueUsd: number
  ratio: number
  /** List price times ratio: what a token costs when the whole week is used. */
  effective: ModelDigestPrice | null
  measured?: { periodStart: string; periodEnd: string; accounts: number } | null
  pace: ModelDigestPace | null
}

/** One configured provider at one quality tier: the model it runs and what that model is worth. */
export interface ModelDigestEntry {
  /** Provider slug, as in /ai-session/providers/configured. */
  provider: string
  /** Tier slug, as in /ai-session/quality-modes. */
  qualityTier: string
  qualityMode: string
  model: string
  modelLabel: string
  /** A local runtime: shown as Free. */
  local: boolean
  benchmark: ModelDigestBenchmark | null
  /** API list price, null when unknown. */
  price: ModelDigestPrice | null
  plan: ModelDigestPlan | null
}

/** GET /ai-session/model-digest. Everything in it is an approximation, fetched live. */
export interface ModelDigest {
  generatedAt: string
  /** Size of BenchLM's overall leaderboard, or null. */
  totalRanked: number | null
  sources: ModelDigestSource[]
  entries: ModelDigestEntry[]
}

export interface ModelDigestClient {
  load: (signal?: AbortSignal) => Promise<ModelDigest>
}

/** One session's API-equivalent cost, for the Usage tab's share of the subscription. */
export interface UsageSessionCost {
  sessionId: string | null
  title?: string | null
  /** The host's link to a delegated session. */
  href?: string | null
  role: "current" | "delegated"
  /** RedCompute provider entity slug: the same value space as `ModelDigestEntry.provider`. */
  provider?: string | null
  qualityTier?: string | null
  model?: string | null
  /** API-equivalent cost in US dollars; null when it isn't known. */
  costUsd: number | null
  costEstimated: boolean
}

/** The current session and the sessions it delegated to. */
export interface DiscussionUsage {
  sessions: UsageSessionCost[]
  /** Sessions the host knows of but could not list. Listed sessions with a null cost are already counted as unavailable; do not count them here too. */
  unavailableCount: number
}

export interface SessionNodeDestination {
  nodeId: string
  name: string
  sessionRuntime?: { id: string; workspace: string; revision: string; providerInstanceId: string } | null
}

export interface SessionNodeSettings {
  generation: number
  active: SessionNodeDestination
  state: "idle" | "busy" | "held"
  reason?: string | null
  canMove: boolean
  destinations: SessionNodeDestination[]
}

export interface SessionNodeMoveReceipt {
  id: string
  state: ChatQueuedItem["state"]
  error?: ChatQueueError | null
}

export interface SessionNodeSettingsClient {
  load: (sessionId: string) => Promise<SessionNodeSettings>
  preview: (sessionId: string, generation: number, destination: SessionNodeDestination, key: string) => Promise<void>
  move: (sessionId: string, generation: number, destination: SessionNodeDestination, key: string) => Promise<SessionNodeMoveReceipt>
  receipt: (sessionId: string, operationId: string) => Promise<SessionNodeMoveReceipt>
}

export type SessionInfoTab = "overview" | "skills" | "memory" | "workspace" | "settings" | "usage"

export interface SessionInfoButtonProps {
  stats: SessionStats | null
  messages: MessageBlock[]
  agent?: SessionAgentInfo | null
  modelOptions?: SessionConfigOption[]
  effortOptions?: SessionConfigOption[]
  qualityTierOptions?: SessionConfigOption[]
  providerOptions?: SessionConfigOption[]
  loadProviderUsage?: ProviderUsageLoader
  resetProviderUsage?: ProviderUsageReset
  /**
   * The discussion's sessions and their cost: the current one and its delegations. The Usage tab
   * shows each one's share of its subscription week. `undefined` while loading, `null` when it
   * failed. Omit the prop altogether when the host has none: the modal then uses the session's own
   * cost from `stats`.
   */
  discussionUsage?: DiscussionUsage | null
  /**
   * @deprecated Pass `discussionUsage`. Still rendered, in place of the cost card, while
   * `discussionUsage` is omitted.
   */
  usageCost?: React.ReactNode
  /**
   * @deprecated Pass `discussionUsage`. Still rendered on the Usage overview tile, with the
   * session's own cost as its value, while `discussionUsage` is omitted.
   */
  overviewUsageCost?: React.ReactNode
  inferenceSettingsClient?: SessionInferenceSettingsClient
  nodeSettingsClient?: SessionNodeSettingsClient
  /**
   * Rank, score and price of the session's model and of the same tier on the
   * other configured providers. Loaded once each time the modal opens. Without
   * it, or when loading fails, the modal shows none of it.
   */
  modelDigestClient?: ModelDigestClient
  subscribeInferenceSettings?: ChatQueueTransport["subscribe"]
  /**
   * Rejecting keeps the previous selection. For `accessLevel`, the rejection's
   * Error message is shown under the Permissions row, so pass the server's words.
   */
  onConfigChange?: (config: SessionConfigChange) => Promise<void>
  /**
   * Change only the access level. Takes precedence over `onConfigChange` for
   * the Permissions row, so a host that cannot change model or quality on a
   * running session can offer the level alone and keep the other rows
   * read-only. Rejecting shows the Error's message under the row.
   */
  onAccessLevelChange?: (level: AccessLevel) => Promise<void>
  /** Raise this session's cap using the host's signed person action. */
  onAccessCapRaise?: (cap: AccessLevel) => Promise<void>
  /**
   * Whether Full access is turned on for this install. Only `false` disables
   * the Full option; absent leaves it to `supportedAccessLevels` and the cap.
   */
  fullAccessEnabled?: boolean
  /** Where Full access is turned on, linked from the disabled Full option. */
  fullAccessSettingsHref?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Tab selected on open. Defaults to Overview if omitted or unavailable. */
  initialTab?: SessionInfoTab
  /** Settings tab, below the session choices: the host's discussion toggles. */
  children?: React.ReactNode
  /** States shown in the Overview card that opens the Behaviour settings. */
  behaviourSummary?: readonly { key: string; title: string; icon: string; checked: boolean; accent?: string }[]
  /** Second line of the hero. Default: the session name when an agent is shown. */
  subtitle?: React.ReactNode
  skills?: SessionInfoSkills | null
  node?: SessionInfoNode | null
  workspace?: SessionInfoWorkspace | null
  /** Memory tab. A host without it hides the tab and its Overview tile. */
  memory?: SessionInfoMemory | null
  /** Instructions tab (a code session's rule files). Used when `memory` is absent. */
  instructions?: SessionInfoInstructions | null
  workingOn?: SessionInfoWorkingOn | null
  /** In the Node section, after the node tile: the host's "run on" choice. */
  nodeExtra?: React.ReactNode
  /** In the Workspace tab, after the workspace: worktrees, delegations. */
  workspaceExtra?: React.ReactNode
  /** A small visual (about 20 px) leading the second hero line, drawn inside a rounded tile. It must fill its parent (absolute inset-0). */
  titleLeading?: React.ReactNode
  /** A quiet eyebrow above the hero's name: the group the conversation belongs to. */
  group?: SessionInfoGroup | null
  /** Footer link on the right. Default: the agent's `href` as "Open <name>". */
  primaryLink?: { href: string; label: string } | null
  /** True when earlier messages are not loaded, so "used in this discussion" lists are partial. */
  historyPartial?: boolean
}

/** @deprecated Use SessionInfoButtonProps. */
export type ContextIndicatorProps = SessionInfoButtonProps

// --- Stream event processing ---

export interface QuestionOption {
  label: string
  description?: string
  /**
   * The provider's preview for this option (Claude's AskUserQuestion `preview`): a mockup, a code snippet, or a
   * single Markdown image, which makes the option an image tile. Agent-written; shown as text, never executed.
   */
  preview?: string
}

export interface StructuredQuestion {
  question: string
  header?: string
  multiSelect: boolean
  options: QuestionOption[]
}

export interface QuestionActivityAnswer {
  question: string
  answers?: string[]
  secret: boolean
}

export interface PendingQuestion {
  question: string
  questions?: StructuredQuestion[]
  /**
   * Correlation id from the backend's `question` event. Present only when the
   * question is *authoritative* — i.e. the backend told us it is parked and is
   * waiting for this exact id back. Null when the question was inferred from
   * the message parts (the fallback path for backends that don't emit
   * `question` events); such a question can only be answered as a plain turn.
   */
  requestId?: string | null
  /**
   * `"permission"`: the provider wants approval to run a tool, and `permission`
   * says what. Absent means `"question"`: an AskUserQuestion-style question.
   */
  kind?: PendingQuestionKind | null
  /** Present when `kind` is `"permission"`. */
  permission?: PermissionRequest | null
}

export type PendingQuestionKind = "question" | "permission"

/** What the person can answer to a permission request. */
export type PermissionDecision = "allow_once" | "allow_session" | "deny"

/** A tool call the provider wants approved before it runs. */
export interface PermissionRequest {
  toolName: string
  /** The transcript tool_use the approval belongs to; the card is drawn on it. */
  toolUseId?: string | null
  /** A provider preview of the proposed command or action. */
  summary?: string | null
  /** The agent's stated intent, supplied separately from the actual input. */
  description?: string | null
  /** The tool's input, verbatim. */
  input?: unknown
  cwd?: string | null
  /** Offered decisions, in order. Defaults to all three. */
  options?: PermissionDecision[] | null
  /** The host's own wording for a request it makes itself, e.g. attaching a Skill. Never read from a provider event. */
  presentation?: { icon: string; kind: string; title: string; reason?: string | null } | null
}

/**
 * How an approval ended. A decision when the person made one (or the server
 * reports one, e.g. an expiry that denies); `answered` when the server
 * resolved it without saying which; the rest as for `QuestionOutcome`.
 */
export type PermissionOutcome =
  | PermissionDecision
  | "answered"
  | "timeout"
  | "cancelled"
  | "session_ended"
  | "unresolved"

/**
 * One approval this client has seen open, live or resolved. Client-side
 * control state, like the pending question: never part of the transcript, so a
 * reload shows the settled tool call alone.
 */
export interface PermissionApproval {
  /** `request.toolUseId` when the provider names one, else the requestId. */
  key: string
  requestId: string | null
  request: PermissionRequest
  /** Null while it waits for the person. */
  outcome: PermissionOutcome | null
}

/** Approvals by `PermissionApproval.key`. */
export type PermissionApprovals = Record<string, PermissionApproval>

/** What a client sends to decide on a permission request. */
export interface PermissionDecisionPayload {
  requestId: string | null
  toolUseId: string | null
  decision: PermissionDecision
}

/**
 * How a question stopped being pending. The first five come verbatim from the
 * backend's `question_resolved` event; `unresolved` is minted client-side when
 * the pending question was torn down without one — e.g. the tool errored out.
 * Only `answered`/`declined` mean the user actually replied.
 */
export type QuestionOutcome =
  | "answered"
  | "declined"
  | "timeout"
  | "cancelled"
  | "session_ended"
  | "unresolved"

/** What a client sends to unblock a parked question. */
export interface QuestionAnswerPayload {
  /** Echoed from the `question` event. Absent for an inferred question. */
  requestId?: string | null
  /**
   * Chosen option labels, in question order. Multi-select is ONE
   * comma-separated string per question. Positional so the server (which holds
   * the authoritative question text) can zip them without a client mis-keying.
   */
  answers?: string[]
  /**
   * Freeform text the user typed instead of picking. It OUTRANKS `answers` at
   * the CLI level — when set, selections are dropped — so send one or the
   * other, never both. Free text accompanying a choice belongs comma-joined
   * inside that choice's `answers` value.
   */
  response?: string
  /** Dismiss the question without answering it. */
  decline?: boolean
  /** Message shown to the model when `decline` is true. */
  reason?: string
  /** For a permission request: the person's decision. Sent with `requestId` and nothing else. */
  decision?: PermissionDecision
}

/**
 * Question lifecycle carried across events. `processStreamEvent` is pure, so
 * the caller owns this and threads the previous value back in — same contract
 * as `resumePending`.
 */
export interface QuestionState {
  pending: PendingQuestion | null
  /**
   * Outcome of the most recently resolved question, or null if none has.
   * Permission requests leave it alone: their outcomes are in `permissions`.
   */
  outcome: QuestionOutcome | null
  /**
   * Every permission request seen in this stream, open or resolved, so each
   * approval card keeps its outcome after the tool result lands. Absent until
   * the first one opens.
   */
  permissions?: PermissionApprovals
}

export interface ProcessEventResult {
  messages: MessageBlock[]
  isStreaming: boolean
  /** Convenience alias for `question.pending`. */
  pendingQuestion: PendingQuestion | null
  /** Thread this back into the next `processStreamEvent` call. */
  question: QuestionState
  /**
   * True only for the transitional window between an interrupt being
   * requested and the turn actually unwinding (backend status "interrupting").
   * `isStreaming` stays true through this window — this flag exists so the UI
   * can say so instead of implying normal generation is still running.
   */
  interrupting: boolean
  /**
   * True after the backend reports its CLI process was force-killed and is
   * being replaced (status "killed"), until the follow-up status or error
   * lands. `isStreaming` is false here, but writing new input would race the
   * resume — callers must not treat this as safe-to-send.
   */
  resumePending: boolean
  /**
   * The event belonged to background work: only `messages` changed. Hosts must
   * not let it latch streaming, steering or the Stop button.
   */
  background?: boolean
}

// --- ChatPanel types ---

export interface OutgoingMessageDraft {
  content: string
  images?: ImageAttachment[]
  attachments?: UploadedAttachment[]
}

/** Authenticated aggregate deployment progress. No session names or private identifiers. */
export interface ChatMaintenanceStatus {
  state: "idle" | "draining" | "launching" | "failed"
  paused: boolean
  runId: string | null
  startedAt: string | null
  changedAt: string
  activeTurnCount: number | null
}

/** A session that can be rewound. Absent, or `supported: false`, offers nothing. */
export interface ConversationRollback {
  /** The session's `supportsRollback`. */
  supported: boolean
  /**
   * Asks the server to rewind to just before this message. Rejects with an Error whose message is
   * the server's own explanation. Resolves with the removed text for the composer.
   */
  request: (messageUid: string) => Promise<{ restoredText?: string | null }>
}

export interface ConversationTimelineOptions {
  /** The whole conversation as the server knows it; without it the timeline covers the loaded messages. */
  outline?: readonly TimelineItem[] | null
  /** Draw the marks. The keys work either way. */
  visible: boolean
  /** Command palette group; the keys belong to one chat at a time, so pass it for the active one only. */
  shortcutGroup?: string
  /** Bring this message to the top of the view, reading earlier history when it is not loaded. */
  onGoToMessage: (uid: string) => void
}

/**
 * A stretch of the conversation opened at a message, apart from the live tail: messages between the two aren't
 * loaded. `ChatPanelProps.messages` stays the live tail and keeps feeding everything that follows the
 * conversation (the queue, voice, the outline's newest items). The host drops the window once it reaches the
 * tail and the two are one list, and the reader's place holds.
 */
export interface ReadingWindow {
  /** One per opening, so the panel knows another stretch from a grown one. */
  key: string
  messages: MessageBlock[]
  hasEarlier: boolean
  isLoadingEarlier: boolean
  onLoadEarlier: () => void | Promise<void>
  isLoadingLater: boolean
  onLoadLater: () => void | Promise<void>
  /** Back to the live tail: the arrow, the end key, and sending a message. */
  onReturnToLatest: () => void
}

export interface ChatPanelProps extends ToolDetailProps {
  /** The active execution node, only while Compute reports it offline. */
  offlineSessionNode?: import("./hooks/use-offline-session-nodes").OfflineSessionNode | null
  // Uncontrolled mode: ChatPanel manages state via useChatStream
  backend?: ChatBackend

  // Controlled mode: consumer provides state + callbacks
  messages?: MessageBlock[]
  isStreaming?: boolean
  /** Whether this session's provider can inject input into an active turn without interruption. */
  supportsSteering?: boolean
  /**
   * Adds "Rewind to before this message" to a person's messages (through the message menu) and to
   * refusal and error rows (always visible, whatever the Leaf menu preference). Only ever acts on
   * the person's explicit confirmation.
   */
  rollback?: ConversationRollback
  /**
   * Running background work as the session reports it (`session.backgroundTasks`).
   * Drives the background status line and the Stop affordance's warning; it never
   * makes the panel streaming.
   */
  backgroundTasks?: BackgroundTaskInfo[]
  /** Stop one background task. Its presence is the capability: the Stop button only shows with it. */
  onStopBackgroundTask?: (taskId: string) => Promise<void> | void
  /**
   * Host-owned work shown in the activity row after background tasks, e.g.
   * Nova's delegations: one shape per item, and the row's text when nothing
   * of higher priority runs.
   */
  hostActivity?: ActivityStatusGroup | null
  /**
   * Async jobs this conversation started (images, video, music, workflows), from
   * `useChatJobs`. Each is a twin (two squares and their gap) at the end of the
   * frieze row of the agent message active when it was queued, and running ones
   * join the activity row after `hostActivity`. Display only: the transcript, unread, delivery,
   * streaming and turn state never depend on it. Absent (the viewer's setting is
   * off, or the host has none), the panel renders exactly as it does without it.
   */
  jobs?: readonly import("./lib/chat-jobs").ChatJob[]
  /** Stop a running job. Its presence is the capability: the summary's Stop only shows with it. */
  onStopJob?: (job: import("./lib/chat-jobs").ChatJob) => Promise<void> | void
  /** The upstream AI event connection is temporarily unavailable and retrying. */
  isReconnecting?: boolean
  /**
   * The session's provider is waiting to retry a failed model request (RedCompute `providerRetry`).
   * While the session streams it replaces "Responding..." with the reason and the countdown.
   */
  providerRetry?: import("./lib/provider-retry").ProviderRetryStatus | null
  maintenanceStatus?: ChatMaintenanceStatus | null
  maintenanceStatusUnavailable?: boolean
  /** Separate from the product discussion ID used as the browser outbox key. */
  hasServerSession?: boolean
  onSend?: (content: string, images?: ImageAttachment[], options?: SendOptions) => void | Promise<unknown>
  onSendInput?: (input: ChatInputPart[], attachments: UploadedAttachment[], options?: SendOptions) => void | Promise<unknown>
  onInterrupt?: () => void
  /**
   * True during the transitional window after an interrupt is requested but
   * before the turn has unwound. Optional: controlled-mode consumers that
   * don't track their backend's status vocabulary this granularly can omit
   * it and lose only the more specific "interrupting" placeholder copy.
   */
  interrupting?: boolean
  /**
   * True when the backend's process was just force-killed and is being
   * replaced — not safe to send queued messages into yet. Optional for the
   * same reason as `interrupting`, but omitting it means the queue may drain
   * into a session mid-resume; see process-stream-event.ts's "killed"
   * handling for why that's unsafe.
   */
  resumePending?: boolean

  // Shared props
  sessionId?: string | null
  /** Passive composer focus on initial load and session switches. */
  autoFocusMode?: import("./lib/composer-focus").ComposerAutoFocusMode
  /** Enables RedCompute-owned durable queue state. Omit for the legacy in-browser fallback. */
  queueTransport?: ChatQueueTransport
  /** Disable browser outbox persistence and cleanup for isolated controlled previews. */
  persistQueue?: boolean
  disabled?: boolean
  /** Read-only surfaces (e.g. Nova's heartbeat discussion): render the message
   * list without mounting the composer at all. */
  hideComposer?: boolean
  pendingQuestion?: PendingQuestion | null
  /**
   * How the last question ended, so a resolved card can say *how* rather than
   * defaulting to "Answered" — a timeout or a cancellation is not an answer.
   * Omit it and a resolved card falls back to the generic answered state.
   */
  questionOutcome?: QuestionOutcome | null
  /**
   * `answer` is the human-readable form (echoed in the UI, spoken by voice);
   * `payload` is what to send the backend. The payload is absent only from
   * call sites that have nothing structured to say — treat it as
   * `{ response: answer }` there.
   */
  onAnswerQuestion?: (answer: string, payload?: QuestionAnswerPayload) => void
  /**
   * Approvals seen in this stream, from `ProcessEventResult.question.permissions`,
   * so a resolved card keeps its outcome. Omit it and only the pending one
   * (from `pendingQuestion`) is drawn.
   */
  permissionApprovals?: PermissionApprovals | null
  /**
   * Send the person's decision on a permission request. Rejecting keeps the
   * buttons and shows the Error's message on the card. Without it (and without
   * a `backend` that answers questions) the card shows no buttons.
   */
  onPermissionDecision?: (payload: PermissionDecisionPayload) => void | Promise<void>
  onResume?: () => void | Promise<void>
  /** Whether older history exists beyond the currently loaded tail. */
  hasEarlierMessages?: boolean
  /** Load the next older history page while preserving the current viewport. */
  onLoadEarlier?: () => void | Promise<void>
  /** True while an older history page is being fetched. */
  isLoadingEarlier?: boolean
  /** Shown instead of `messages` while the reader is somewhere the loaded tail doesn't reach. */
  readingWindow?: ReadingWindow | null
  /**
   * Controlled "go to message" request. Each distinct `nonce` is handled once:
   * the block whose `id` (or one of whose `inputMessageUids`) equals `uid` is
   * rendered, scrolled to the vertical centre and briefly highlighted, and
   * bottom pinning is released. An unloaded uid is reported through
   * `onFocusMessageResult` with `found: false` so the host can page earlier
   * history and request again with a new nonce.
   */
  focusMessageRequest?: FocusMessageRequest | null
  onFocusMessageResult?: (result: FocusMessageResult) => void
  /** The person's own messages in the right margin, and the keys that step through them. */
  timeline?: ConversationTimelineOptions
  placeholder?: string
  className?: string
  header?: React.ReactNode
  footer?: React.ReactNode
  resolveImageSrc?: (src: string) => string | undefined
  /**
   * Resolve a file path from a tool call (Read/Write/Edit…) to an action that
   * opens it (e.g. in an editor tab). Return undefined when the file can't be
   * opened — the jump button is hidden in that case.
   */
  resolveFileLink?: (filePath: string, opts?: { line?: number }) => (() => void) | undefined
  /**
   * Resolve a frieze event to a navigation action (e.g. open the discussion a
   * discussion-activity event points at). Return undefined when the event
   * isn't linkable — the affordance is hidden in that case.
   */
  resolveEventLink?: (event: import("./components/event-view").ParsedEvent) => (() => void) | undefined
  resolveAgentNote?: import("./components/event-view").ResolveAgentNote
  renderEventDetails?: import("./components/event-view").RenderEventDetails
  /**
   * The host's own status for an event the session input queue knows nothing about (e.g. an event
   * the host holds for the next turn). It shows exactly like a queued event's status: the marker's
   * label, the status bar in its dialog, and attention visibility. The input queue's status wins.
   */
  resolveHostEventStatus?: import("./components/event-queue-status").ResolveEventQueueStatus
  /** Fetch transcript bytes on demand. Closed tool modals never call it. */
  loadTranscriptPayload?: TranscriptPayloadLoader
  /** Browser-displayable URL for binary transcript media such as generated images. */
  getTranscriptPayloadMediaUrl?: (ref: TranscriptPayloadRef) => string
  /** Optional full-output download URL for payload-backed transcript parts. */
  getTranscriptPayloadDownloadUrl?: (ref: TranscriptPayloadRef) => string
  permissionMode?: string
  onTogglePlanMode?: () => void
  onExecutePlan?: () => void
  enableImageAttachments?: boolean
  enableFileAttachments?: boolean
  attachmentTransport?: AttachmentTransport
  draftStorageKey?: string
  /**
   * Synchronously enrich one submitted turn before it enters the durable
   * message queue. Runs once for typed, attached, and voice turns so callers
   * can bind contextual data to the exact turn the user submitted.
   */
  prepareOutgoingMessage?: (message: OutgoingMessageDraft) => OutgoingMessageDraft

  // Voice integration
  speechBackend?: SpeechBackend
  /**
   * Key held to talk (default F13). `null` turns push-to-talk off for this
   * panel: it installs no key listeners, so another chat on the page owns the key.
   */
  pushToTalkKey?: string | null
  /** Accept leased native press/release signals dispatched into this UI document. */
  globalPushToTalk?: boolean

  // Avatar
  assistantAvatar?: string
  resolveAgentInfo?: ResolveAgentInfo
  eventRows?: EventRowRenderer
  /**
   * Viewer preference over frieze markers (event dots, tool and thinking squares):
   * return false to hide one. Display only; classify with `friezeMarkerKey`.
   * Absent, every marker shows. A marker that needs attention (an error,
   * anything in flight, a failed or pending queued input, an approval, a
   * question or plan card) shows regardless, and a row left with nothing to
   * draw is not rendered. Keep the reference stable.
   */
  isFriezeMarkerVisible?: (part: MessagePart) => boolean
  /** Display density of the work-step markers. Defaults to Detailed. */
  friezeDensity?: FriezeDensity
  /** Hide settled job squares in the timeline. Active and failed job squares still show. */
  hideJobMarkers?: boolean
  /**
   * A queued host event behaves like a queued message: it waits below the running turn and enters
   * the conversation where it was processed. Only for a host that sets `inputPlaced` on the event
   * parts it placed from their canonical input records.
   */
  queuedEventsWait?: boolean
  /** Opt-in sender treatment for prose-led experiences such as roleplay. */
  senderPresentation?: "compact" | "portrait"
  /**
   * Session stats behind the composer's top-right status badge: prompt cache, compaction, usage
   * limits and context. Maintenance, an offline node and provider sign-in show there too, from
   * their own props, with or without this.
   */
  sessionHealth?: SessionHealthProps
  /**
   * The provider needs signing in again after the latest turn: the props `ProviderAuthenticationRecovery`
   * takes. Shown as a red row in the composer's status badge, with its Reconnect / Replace API key link.
   */
  providerAuthenticationRecovery?: import("./lib/provider-authentication-recovery").ProviderAuthenticationRecoveryProps | null

  // Render props
  /**
   * The main session's status while it streams or reconnects. Build it from
   * ChatStatusLine or StreamingStatusLine so the activity row's shapes appear
   * inside it; when the session is not working the panel renders the row itself.
   */
  renderStatusLine?: (state: {
    isStreaming: boolean
    isReconnecting: boolean
    messages: MessageBlock[]
    pendingQuestion: PendingQuestion | null
    providerRetry: import("./lib/provider-retry").ProviderRetryStatus | null
  }) => React.ReactNode
  renderComposerInlineAction?: (state: {
    value: string
    isStreaming: boolean
    disabled: boolean
    hasImages: boolean
    hasAttachments: boolean
  }) => React.ReactNode
  /** Additional pending items rendered in the composer's attachment preview strip. */
  renderComposerAttachments?: (state: {
    disabled: boolean
    isStreaming: boolean
    hasImages: boolean
    hasAttachments: boolean
  }) => React.ReactNode
  /** Additional attachment controls rendered beside the built-in image/file buttons. */
  renderAttachmentActions?: (state: {
    disabled: boolean
    isStreaming: boolean
    hasImages: boolean
    hasAttachments: boolean
  }) => React.ReactNode
  renderMessageExtra?: (block: MessageBlock, index: number) => React.ReactNode
  /** Host-owned actions with their own durable state, within the transcript scroll area. */
  transcriptTail?: React.ReactNode
  /** A host action can be anchored after a visual row, including a tool-only row. */
  renderTranscriptAnchor?: (block: MessageBlock, sourceIndices: readonly number[]) => React.ReactNode
  renderSideActions?: (block: MessageBlock, index: number) => React.ReactNode
  /**
   * Host items for a message's Leaf menu (Nova's React), shown after Copy in
   * its context menu, its hover ⋮ and its touch sheet. Passing it says the side
   * actions are reachable there, so the menu takes over the touch long-press.
   */
  getMessageActions?: (block: MessageBlock, index: number) => ContextMenuEntry[]
}

/** One piece of host-owned work in the activity row, e.g. a Nova delegation. */
export interface ActivityStatusItem {
  key: string
  /** Accessible name and tooltip of its shape. */
  label: string
  /** Title of its details dialog. */
  title: string
  color: string
  /**
   * Circles read as events (a delegation is one); squares as tool work; a twin is a job. A first item that asks for
   * "square" in the row spinner's colour leads the row in its place while the session is not working.
   * "check" is the Phosphor `ph-bold ph-check` glyph in the item's colour, in a square's box, and leads the same way.
   */
  shape?: "square" | "circle" | "twin" | "check"
  /** Moves while true; waiting, blocked or unknown work stays still. */
  running: boolean
  /** Phosphor classes of the glyph its details dialog shows beside its shape, as the row shows its group's icon. */
  icon?: string
  /** Body of the details dialog; `close` dismisses it, e.g. before navigating away. */
  renderDetails: (close: () => void) => React.ReactNode
}

/** Host-owned work for the activity row, lowest in its text priority. */
export interface ActivityStatusGroup {
  items: ActivityStatusItem[]
  /** The row's text when this is the highest-priority work, e.g. "1 delegation running…". */
  label: string
  /** Icon beside that text, like the session's own status icons. */
  icon?: string
  title?: string
  /**
   * The key of one of `items` whose details the row's text opens while this group's words are the row's text,
   * in the same dialog its shape opens. Without it, the text is not a control.
   */
  openKey?: string
  /** One host control shown at the end of the row while this group's words are the row's text (never while the session's own line leads). */
  action?: React.ReactNode
}
