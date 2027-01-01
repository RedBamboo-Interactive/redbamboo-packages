import "./chat.css"
import "./localization"

export type {
  ConversationRollback,
  FocusMessageRequest,
  FocusMessageResult,
  ReadingWindow,
  MessageBlock,
  MessagePart,
  MessagePhase,
  FriezeDensity,
  BackgroundTaskState,
  BackgroundTaskInfo,
  BackgroundTaskStatus,
  BackgroundTaskKind,
  ActivityStatusGroup,
  ActivityStatusItem,
  TurnOrigin,
  TranscriptPayloadRef,
  TranscriptPayloadRange,
  TranscriptPayloadChunk,
  TranscriptPayloadLoader,
  ToolActivity,
  ToolFieldRef,
  ToolFieldLoader,
  ToolDetailProps,
  ImageAttachment,
  ChatInputPart,
  UploadedAttachment,
  DraftAttachment,
  AttachmentTransport,
  SendOptions,
  ChatQueueError,
  ChatQueuedItem,
  ChatQueueSummary,
  ChatQueueSnapshot,
  ChatQueueTransport,
  ChatEvent,
  ChatBackend,
  ChatPanelProps,
  ChatMaintenanceStatus,
  OutgoingMessageDraft,
  QuestionOption,
  StructuredQuestion,
  PendingQuestion,
  QuestionOutcome,
  QuestionAnswerPayload,
  QuestionState,
  PendingQuestionKind,
  PermissionDecision,
  PermissionRequest,
  PermissionOutcome,
  PermissionApproval,
  PermissionApprovals,
  PermissionDecisionPayload,
  ProcessEventResult,
  SpeechBackend,
  SpeakOptions,
  ConversationEntry,
  VoiceInputState,
  VoiceInputHandle,
  SessionStats,
  SessionHealthProps,
  PromptCacheUsage,
  PromptCacheCounts,
  PromptCacheInvalidation,
  PromptCacheKeepWarm,
  ProviderKeepWarmUsage,
  KeepWarmTotals,
  SessionConfigChange,
  SessionInferenceSettingsClient,
  SessionNodeSettingsClient,
  SessionNodeSettings,
  SessionNodeDestination,
  SessionNodeMoveReceipt,
  SessionInferenceOptions,
  SessionInferenceChange,
  AccessLevel,
  SessionConfigOption,
  SessionAgentInfo,
  AgentDisplayInfo,
  EventRowRenderer,
  ResolveAgentInfo,
  ProviderUsageWindow,
  ProviderUsageCredits,
  ProviderUsageBucket,
  ProviderUsageSnapshot,
  ProviderUsageLoader,
  ProviderUsageReset,
  ProviderResetOutcome,
  ContextIndicatorProps,
  SessionInfoButtonProps,
  SessionInfoAttachment,
  SessionInfoCapabilityKind,
  SessionInfoCapabilityRequest,
  SessionInfoSkill,
  SessionInfoSkills,
  SessionInfoNode,
  SessionInfoWorkspace,
  SessionInfoMood,
  SessionInfoMemory,
  SessionInfoInstructions,
  SessionInfoWorkingOn,
  SessionInfoGroup,
  ModelDigest,
  ModelDigestEntry,
  ModelDigestClient,
  ModelDigestBenchmark,
  ModelDigestCategoryScore,
  ModelDigestPlan,
  ModelDigestPace,
  ModelDigestPrice,
  ModelDigestSource,
  UsageSessionCost,
  DiscussionUsage,
} from "./types"

export { ChatPanel } from "./components/chat-panel"
export { fetchTranscriptPayload, fetchToolField, ToolFieldHttpError, TOOL_FIELD_PREVIEW_BYTES } from "./lib/http-transcript-payload"
export { ChatMessage, PartModal, getPartColor, getSpinnerColor, extractPlanFileContent, type PartModalProps } from "./components/chat-message"
export { ContextSquare, PendingContextAttachment, PendingContextBanner, parseContextFromMessage, extractRawContextXml } from "./components/context-card"
export type { ContextCardData, ContextSquareProps, PendingContextAttachmentProps, PendingContextBannerProps } from "./components/context-card"
export { Composer } from "./components/composer"
export { OfflineSessionNodeIcon } from "./components/offline-session-node"
export { useOfflineSessionNodes, type OfflineSessionNode } from "./hooks/use-offline-session-nodes"
export { StreamingText, MarkdownRenderer, MediaLightbox } from "./components/streaming-text"
export { ChatBlockRenderersProvider, HostBlockScope } from "./components/host-blocks"
export type { ChatBlockProps, ChatBlockRenderers } from "./components/host-blocks"
export { hostBlockKey, stableMessageKey } from "./lib/host-blocks"
export * from "./cards"
export { MorphSpinner } from "./components/morph-spinner"
export { ToolInputView } from "./components/tool-input-view"
export { ToolOutputView } from "./components/tool-output"
export { EventView, parseEventPart } from "./components/event-view"
export type { EventQueueStatus, ResolveEventQueueStatus } from "./components/event-queue-status"
export type { AgentNoteExchangeSlot, AgentNotePresentation, ResolveAgentNote, EventDetailsSlot, RenderEventDetails, ParsedEvent, EventViewProps } from "./components/event-view"
export { USER_BUBBLE_SHAPE_STYLE } from "./components/user-bubble-shape"
export { PART_COLOR } from "./lib/part-colors"
export { ToolCallCard } from "./components/tool-call-card"
export { ContextIndicator, SessionInfoButton } from "./components/context-indicator"
export { SessionStatsModal, getContextPercent, getMaxContext } from "./components/session-stats-modal"
export { deriveOpenedMemory, deriveUsedMcpServers, deriveUsedSkills, skillKey } from "./lib/session-info-usage"
export type { MemoryAccess, OpenedMemoryFile, UsedSkill } from "./lib/session-info-usage"
export { sessionInfoNodeFrom } from "./lib/session-info-sources"
export {
  claimProviderUsageAlerts,
  createProviderUsageReset,
  formatProviderUsageWindow,
  remainingProviderUsage,
  usageToneColor,
} from "./lib/provider-usage"
export type { ProviderUsageThresholdAlert } from "./lib/provider-usage"
export { ModelDigestMenu, DigestSourceLinks } from "./components/model-digest-menu"
export type { ModelDigestMenuProps } from "./components/model-digest-menu"
export { useModelDigest } from "./components/model-digest-section"
export {
  DIGEST_NONE,
  deriveModelDigestRows,
  digestCoversMenu,
  providerTierModels,
  findCurrentDigestEntry,
  formatDigestInterval,
  formatDigestPrice,
  formatDigestRank,
  formatDigestScore,
} from "./lib/model-digest"
export type { ModelDigestMenuMode, ModelDigestRow } from "./lib/model-digest"
export {
  computeDiscussionUsageShares,
  currentSessionUsage,
  findSessionPlan,
  formatUsageCost,
  formatUsagePercent,
  formatUsageWholeCost,
  groupUsagePercent,
} from "./lib/discussion-usage"
export type { DigestSlugOptions, DiscussionUsageShares, UsagePlanShare, UsageSessionShare } from "./lib/discussion-usage"
export { SessionHealthPill, SessionStatusBadge, sessionHealthLabel, useSessionHealth } from "./components/session-health-pill"
export type { SessionStatusBadgeProps, SessionStatusInput } from "./components/session-health-pill"
export {
  deriveSessionHealth,
  formatTokenCount,
  formatTtl,
  SESSION_HEALTH_PRIORITY,
  CACHE_MIN_CONTEXT_TOKENS,
  CACHE_COLD_WARNING_TOKENS,
  CACHE_EXPIRING_MAX_WINDOW_MS,
  CACHE_EXPIRING_TTL_FRACTION,
  cacheExpiringWindowMs,
  COMPACTION_WARNING_COUNT,
  USAGE_NOTICE_PERCENT,
  USAGE_WARNING_PERCENT,
  USAGE_BLOCKED_PERCENT,
  CONTEXT_NOTICE_RATIO,
  CONTEXT_WARNING_RATIO,
} from "./lib/session-health"
export type {
  SessionHealth,
  SessionHealthAction,
  SessionHealthInput,
  SessionHealthMaintenanceInput,
  SessionHealthOfflineNodeInput,
  SessionHealthSignal,
  SessionHealthSignalKind,
  SessionHealthTone,
} from "./lib/session-health"
export { ChatStatusLine, ProviderRetryStatusLine, StreamingStatusLine, useSecondClock } from "./components/streaming-status-line"
export { formatProviderRetry, readProviderRetry, PROVIDER_RETRY_COLOR, PROVIDER_RETRY_ICON } from "./lib/provider-retry"
export type { ProviderRetryPresentation, ProviderRetryStatus } from "./lib/provider-retry"
export { CONTEXT_COMPACTION_TOOL_NAME, isContextCompactionActive } from "./lib/chat-status"
export { ProviderAuthenticationRecovery } from "./components/provider-authentication-recovery"
export { projectProviderAuthenticationRecovery } from "./lib/provider-authentication-recovery"
export type {
  ProviderAuthenticationAction,
  ProviderAuthenticationRecoveryPresentation,
  ProviderAuthenticationRecoveryProps,
} from "./lib/provider-authentication-recovery"
export { PendingQuestionLine } from "./components/pending-question-line"
export { ApprovalCard } from "./components/approval-card"
export type { ApprovalCardOutcome } from "./components/approval-card"
export { PermissionApprovalCard } from "./components/permission-approval-card"
export {
  PERMISSION_DECISIONS,
  abandonPermissions,
  answerableQuestion,
  closePermission,
  isPermissionQuestion,
  permissionOutcome,
  permissionPendingQuestion,
  readPermissionRequest,
  summarizeToolInput,
  visibleApprovals,
} from "./lib/permission-approval"
export { ACCESS_LEVELS, ACCESS_LEVEL_DESCRIPTIONS, ACCESS_LEVEL_LABELS, accessLevelChoices, isAccessLevel } from "./lib/access-level"
export type { AccessLevelChoice } from "./lib/access-level"
export { VoiceInputButton } from "./components/voice-input-button"
export { useChatStream } from "./hooks/use-chat-stream"
export { useVoiceInput } from "./hooks/use-voice-input"
export type { VoiceInputParams } from "./hooks/use-voice-input"
export { AudioRecorder } from "./lib/audio-recorder"
export { AudioPlayer } from "./lib/audio-player"
export {
  dispatchGlobalPushToTalk,
  GLOBAL_PUSH_TO_TALK_EVENT,
  parseGlobalPushToTalkDetail,
} from "./lib/global-push-to-talk"
export type { GlobalPushToTalkDetail } from "./lib/global-push-to-talk"
export {
  DEFAULT_PUSH_TO_TALK_KEY,
  PUSH_TO_TALK_SETTINGS_STORAGE_KEY,
  normalizePushToTalkKey,
  pushToTalkSettingsStore,
  usePushToTalkSettings,
} from "./lib/push-to-talk-settings"
export type { PushToTalkSettings } from "./lib/push-to-talk-settings"
export {
  COMPOSER_FOCUS_SETTINGS_STORAGE_KEY,
  DEFAULT_COMPOSER_AUTO_FOCUS_MODE,
  composerFocusSettingsStore,
  useComposerFocusSettings,
} from "./lib/composer-focus-settings"
export type { ComposerFocusSettings } from "./lib/composer-focus-settings"
export { shouldAutoFocusComposer } from "./lib/composer-focus"
export type { ComposerAutoFocusMode } from "./lib/composer-focus"
export { filterConversation } from "./lib/conversation-filter"
export { createSpeechBackend, createProxySpeechTransport, DEFAULT_REFORMULATE_PROMPT, DEFAULT_SUMMARIZE_PROMPT } from "./lib/speech-backend"
export type { SpeechTransport, PromptRequest, CreateSpeechBackendOptions } from "./lib/speech-backend"
export { processStreamEvent, parseStructuredQuestions, applyBackgroundEvents } from "./lib/process-stream-event"
export {
  isBackgroundEvent,
  isBackgroundRecord,
  attachBackground,
  attachBackgroundRecords,
  resolveBackgroundOrphans,
  findPairedResult,
  findPartByToolUseId,
  findLaunchingSquare,
  indexBackgroundTasks,
  describeBackgroundCount,
  orderBackgroundActivity,
  runningBackgroundTasks,
  summarizeBackgroundActivity,
  describeAlsoRunning,
  taskKindWord,
  backgroundStopWarning,
  turnOriginOf,
} from "./lib/background-work"
export { BackgroundTaskPanel } from "./components/background-task-view"
export { EVENT_TOOL_PREFIX, isEventPart, isEventBlock, streamTargetIndex, eventInputMessageUid } from "./lib/event-parts"
export { FRIEZE_TOOL_CATEGORIES, filterFriezeParts, friezeMarkerKey, friezeMarkerNeedsAttention } from "./lib/frieze-markers"
export type { FriezeMarkerKey, FriezeMarkerVisibility, FriezeToolCategory } from "./lib/frieze-markers"
export { getEffectiveToolName } from "./lib/tool-semantics"
export { rebuildBlocks } from "./lib/rebuild-blocks"
export { MESSAGE_CONTEXT_BLOCK_KEY, parseMessageContextBlock, formatContextSize } from "./lib/message-context"
export type { MessageContextSection, MessageContextSectionKind, MessageContextView } from "./lib/message-context"
export { projectActivityTimeline, reuseTimelineRows } from "./lib/activity-timeline"
export type { ActivityTimelineRow } from "./lib/activity-timeline"
export { isInspectablePart, isVisibleErrorPart, squarePosition, squareSequence, stepSquare } from "./lib/part-navigation"
export type { SquareRef, SquareRow } from "./lib/part-navigation"
export { canonicalUserMessageUids } from "./lib/message-queue"
export { DeferredInvalidationCoordinator } from "./lib/deferred-invalidation-coordinator"
export type { PersistedMessage } from "./lib/rebuild-blocks"
export { TranscriptAccumulator } from "./lib/transcript-accumulator"
export { TRANSCRIPT_RESET_EVENT } from "./lib/conversation-rollback"
export type {
  TranscriptAccumulatorResult,
  TranscriptCursor,
  TranscriptEventProjector,
} from "./lib/transcript-accumulator"
export { DurableTranscriptPager } from "./lib/durable-transcript-pager"
export type {
  DurableTranscriptPageRejection,
  DurableTranscriptPagerResult,
  DurableTranscriptPagerState,
  DurableTranscriptRequestId,
  PersistedTranscriptPage,
} from "./lib/durable-transcript-pager"
export { buildSharePayload } from "./lib/share-payload"
export type { SharePayload, ShareMessage, ShareMetadata } from "./lib/share-payload"
export { canonicalizeChatMediaSrc, resolveChatMediaSrc } from "./lib/media-url"
export type { MediaSrcResolver } from "./lib/media-url"
export { hasUnreadConversation } from "./lib/conversation-read-state"
export type { ConversationReadState } from "./lib/conversation-read-state"
export { ShareDialog } from "./components/share-dialog"
export type { ShareDialogProps } from "./components/share-dialog"

export { parseMaintenanceStatus } from "./lib/maintenance-status"

export { ArtifactsPanel } from "./components/artifacts-panel"
export type { ArtifactsPanelProps } from "./components/artifacts-panel"
export { useArtifacts } from "./hooks/use-artifacts"

export { useChatJobs } from "./hooks/use-chat-jobs"
export type { UseChatJobsOptions } from "./hooks/use-chat-jobs"
export {
  JOB_CARD_RULES, anchorChatJob, anchorChatJobs, capabilityLabel, describeJobActivity, foldJobRecord, formatJobDuration,
  groupChatJobs, isActiveJob, isExcludedJob, isTerminalJobStatus, isVoiceJob, jobCapability, jobKind, jobProgress,
  jobState, jobsByTimelineRow, normalizeChatJob, realProgress, stoppedProgress, turnKeyOf,
} from "./lib/chat-jobs"
export type { AnchoredChatJobs, ChatJob, ChatJobAnchor, ChatJobKind, ChatJobState, ComputeJobOutput, ComputeJobRecord, NormalizeJobOptions } from "./lib/chat-jobs"
export { ChatJobsSync } from "./lib/chat-jobs-sync"
export type { ChatJobsSyncOptions, ChatJobsTransport } from "./lib/chat-jobs-sync"
export type { ArtifactsState, UseArtifactsOptions } from "./hooks/use-artifacts"
export { ArtifactsStore } from "./lib/artifacts-store"
export type { ArtifactsSnapshot, ArtifactsStatus } from "./lib/artifacts-store"
export {
  ARTIFACT_KINDS,
  ARTIFACT_ORIGINS,
  ARTIFACT_TABS,
  artifactDisplayName,
  artifactOriginLabel,
  compareArtifacts,
  defaultResolveArtifactTarget,
  groupArtifacts,
  mergeArtifacts,
  sortArtifacts,
  visibleArtifacts,
} from "./lib/artifacts"
export type {
  Artifact,
  ArtifactEntityRef,
  ArtifactFileRef,
  ArtifactGroups,
  ArtifactKind,
  ArtifactLoadParams,
  ArtifactLoader,
  ArtifactOccurrence,
  ArtifactOrigin,
  ArtifactPage,
  ArtifactTab,
} from "./lib/artifacts"

// Conversation actions, shared by Nova and Code: one descriptor builder, one shortcut map, one hook.
export { CONVERSATION_SHORTCUTS, conversationActionEntries, conversationShortcut } from "./lib/conversation-actions"
export type { ConversationActionHandlers, ConversationShortcutKey } from "./lib/conversation-actions"
export { conversationCommandSpecs } from "./lib/conversation-commands"
export type { ConversationCommandSpec } from "./lib/conversation-commands"
export { useConversationShortcuts } from "./hooks/use-conversation-shortcuts"
export type { ConversationCommandOptions, ConversationShortcutsOptions } from "./hooks/use-conversation-shortcuts"
export { ConversationActionsMenu } from "./components/conversation-actions-menu"
export type { ConversationActionsMenuProps } from "./components/conversation-actions-menu"
export { EditableTitle } from "./components/editable-title"
export type { EditableTitleProps } from "./components/editable-title"
export { useTitleUpdate } from "./hooks/use-title-update"

// Sharing, whatever the conversation is.
export { SHARE_SCOPE_NOTE } from "./components/share-dialog"
export { useShare } from "./hooks/use-share"
export type { ShareState } from "./hooks/use-share"
export { discussionShareSource, sessionShareSource, shareErrorMessage } from "./lib/share-sources"
export type { CreatedShare, ShareHttp, ShareInfo, ShareSource } from "./lib/share-sources"

// Maintenance banner.
export { useMaintenanceStatus } from "./hooks/use-maintenance-status"
export type { UseMaintenanceStatusOptions } from "./hooks/use-maintenance-status"
export { MaintenanceStatusReader } from "./lib/maintenance-status-reader"
export type { MaintenanceStatusLoader, MaintenanceStatusSnapshot } from "./lib/maintenance-status-reader"
export { LatestTaskCoordinator } from "./lib/latest-task-coordinator"

// History paging and go to message.
export { isTranscriptPageMetadata, isTranscriptPageResponse, toPersistedTranscriptPage } from "./lib/transcript-page"
export type { TranscriptPageDirection, TranscriptPageMetadata, TranscriptPageResponse } from "./lib/transcript-page"
export { SessionTranscriptPaging, TranscriptPagingError, isTranscriptCursorRejected } from "./lib/session-transcript-paging"
export type { SessionTranscriptPagingOptions, TranscriptPageRequest, TranscriptPagingResult, TranscriptWindow } from "./lib/session-transcript-paging"
export { findFocusBlockIndex } from "./lib/focus-message"
export { GoToMessageController, GO_TO_MESSAGE_MAX_PAGES } from "./lib/go-to-message"
export type { GoToMessageOptions, GoToMessageView } from "./lib/go-to-message"
export { useGoToMessage } from "./hooks/use-go-to-message"
export type { TimelineItem } from "./lib/conversation-timeline"
export type { ConversationTimelineOptions } from "./types"
export type { GoToMessage, UseGoToMessageOptions } from "./hooks/use-go-to-message"
export { MESSAGE_PARAM, messageDeepLinkStep, withoutMessageParam } from "./lib/message-deep-link"
export type { MessageDeepLinkState, MessageDeepLinkStep } from "./lib/message-deep-link"

// Search.
export { ConversationSearchDialog } from "./components/conversation-search"
export type { ConversationSearchDialogProps, ConversationSearchResult, ConversationSearchSource } from "./components/conversation-search"
export { sessionSearchPath, sessionSearchSource, toSessionSearchResults } from "./lib/session-search-source"
export type { SessionSearchHttp, SessionSearchItem, SessionSearchResult } from "./lib/session-search-source"
export { createSessionNodeSettingsClient } from "./lib/session-node-settings-client"
