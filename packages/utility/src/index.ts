import "./localization"

export type { Command, CommandPaletteProps, CommandSource } from "./types"
export type { CommandProviderProps } from "./command-provider"
export type {
  AppShellConfig,
  AppShellBrand,
  AppShellShare,
  AppShellLink,
  AppShellProps,
} from "./app-shell-types"
export type { ShareDialogProps } from "./share-dialog"

export { CommandProvider, CommandScope, useCommandStore, useCommandList } from "./command-provider"
export { useCommand } from "./use-command"
export {
  getUiSurface,
  listUiSurfaces,
  notifyUiSurfaceChanged,
  registerUiSurface,
  runUiSurfaceAction,
  useUiSurface,
  useUiSurfaces,
} from "./ui-surface"
export type {
  UiSurfaceActionError,
  UiSurfaceActionResult,
  UiSurfaceInputCapability,
  UiSurfaceRegistration,
  UiSurfaceSnapshot,
  UiSurfaceState,
} from "./ui-surface"
export { CommandPalette, openCommandPalette } from "./command-palette"
export { ShellLayerOutlet, ShellLayerProvider, useShellLayerTargetApp } from "./shell-layer"
export type { ShellLayerRenderer } from "./shell-layer"
export { AppShell } from "./app-shell"
export { AppSwitcher } from "./app-switcher"
export type {
  AppSwitcherProps,
  SwitcherApp,
  SwitcherAppLiveStatus,
  SwitcherAppLiveStatusTone,
  SwitcherAppSection,
  SwitcherAppStatus,
} from "./app-switcher"
export { AppMenu, AppHeaderPins } from "./app-menu"
export type { AppMenuProps, AppHeaderPinsProps } from "./app-menu"
export { APP_GROUPS, FALLBACK_APP_GROUP, appGroupId, groupApps } from "./app-menu-model"
export type { AppGroup, AppGroupDefinition } from "./app-menu-model"

export type {
  LeafAppPlugin,
  LeafPluginCommand,
  LeafPluginCommandContext,
  LeafPluginExtensionProps,
  LeafPluginSettingsPanel,
  LeafPluginContextMenu,
} from "./leaf-plugin"
export { PluginExtensionSlot, registerPluginExtension } from "./plugin-extension"
export type {
  LeafPluginExtensionRegistration,
  PluginExtensionSlotProps,
} from "./plugin-extension"
export { ShareDialog } from "./share-dialog"
export { useInstallPrompt } from "./use-install-prompt"

export { AboutDialog } from "./about-dialog"
export type { AboutApp, AboutDialogProps } from "./about-dialog"

export {
  FeedbackDialog,
  collectSystemInfo,
} from "./feedback-dialog"
export type {
  FeedbackCategory,
  FeedbackContext,
  FeedbackDestination,
  FeedbackSubmission,
  FeedbackResult,
  SystemInfo,
} from "./feedback-types"
export type { FeedbackDialogProps } from "./feedback-dialog"

export { submitExternalFeedback } from "./submit-feedback"

export { AppHeader, AppHeaderBrand } from "./app-header"
export type { AppHeaderProps, AppHeaderBrandProps } from "./app-header"

export { JsonHighlight } from "./json-highlight"

export { createLocalStore, useLocalStore } from "./local-store"
export type { LocalStore } from "./local-store"

export {
  getEntityEmbedHref,
  getEntityHref,
  parseEntityEmbedHref,
  parseEntityHref,
} from "./entity-links"
export type {
  EntityEmbedDisplay,
  EntityEmbedHrefOptions,
  EntityEmbedHrefParts,
  EntityHrefParts,
} from "./entity-links"

export { createRemoteConnection, applyConnectionParams, autoConnect } from "./remote-connection"
export type { ConnectionConfig, RemoteConnectionStore } from "./remote-connection"

export { ConnectPrompt } from "./connect-prompt"
export type { ConnectPromptProps } from "./connect-prompt"

export { RemoteAccessProvider, useRemoteAccess } from "./remote-access-provider"
export type { RemoteAccessStatus, RemoteAccessContextValue } from "./remote-access-provider"
export { buildAppReloadUrl, reloadApp } from "./reload-app"

export { AuthProvider, useAuth } from "./auth-provider"
export type { AuthDevice, AuthUser, AuthContextValue } from "./auth-types"

export {
  createSessionRenewal,
  renewSession,
  renewSessionForUpgrade,
  prepareSocketReconnect,
  isKernelRoute,
  startSessionRenewal,
  stopSessionRenewal,
  ensureFreshSession,
  reportSessionRevoked,
  announceSignedIn,
  installSessionFetchInterceptor,
  uninstallSessionFetchInterceptor,
  SIGNED_OUT_EVENT,
  SIGNED_IN_EVENT,
  SESSION_REVOKED_ERROR,
  SESSION_UPGRADE_REQUIRED_ERROR,
} from "./session-renewal"
export type { RenewalResult, RenewOptions, SessionLostReason, SessionRenewal, SessionRenewalDeps } from "./session-renewal"

export { useServiceDiscovery } from "./use-service-discovery"
export type { ServiceManifest, CapabilityInfo, EndpointInfo, ParameterInfo, ProxyInfo } from "./use-service-discovery"

export { SUITE_APPS, SUITE_PORTS, NOVA_PORT, getSuiteApp, currentSuiteApp } from "./suite-registry"
export type { SuiteApp } from "./suite-registry"

export { apiFetch, ApiFetchError } from "./api-fetch"
export type { ApiFetchOptions, ApiErrorBody } from "./api-fetch"
export { createExecutionTokenClient } from "./execution-token"
export type {
  ExecutionActorIdentity,
  ExecutionAppIdentity,
  ExecutionBeneficiaryIdentity,
  ExecutionContextReference,
  ExecutionContextResponse,
  ExecutionIdentity,
  ExecutionTokenClient,
  ExecutionTokenResponse,
  ExecutionTrace,
} from "./execution-token"

export { TunnelSettingsPanel } from "./tunnel-settings-panel"
export type { TunnelSettingsPanelProps, TunnelStatus } from "./tunnel-settings-panel"

export { createMediaStore, useMediaQuery } from "./media-store"
export type { MediaStore } from "./media-store"

export type {
  LogLevel,
  LogEntry,
  LogFilter,
  LogsResponse,
  LogSummaryResponse,
  LogStreamEvent,
} from "./log-types"
export { LOG_LEVELS, LOG_LEVEL_SEVERITY, LOG_LEVEL_COLORS } from "./log-types"

export { useLogStream } from "./use-log-stream"
export type { UseLogStreamOptions, UseLogStreamReturn } from "./use-log-stream"

export { LogPanel } from "./log-panel"
export type { LogPanelProps } from "./log-panel"

export { createWebSocket, reconnectDelay, MAX_RECONNECT_MS, SESSION_REVOKED_CLOSE_CODE } from "./create-websocket"
export type {
  WsEvent,
  CreateWebSocketOptions,
  WebSocketHandle,
} from "./create-websocket"

export { WsEventContext, useWsSubscribe, useWsSubscribeByType } from "./ws-events"
export type { WsEventContextValue } from "./ws-events"

export { WsEventProvider } from "./ws-event-provider"
export type { WsEventProviderProps } from "./ws-event-provider"

export { useLayoutPersistence } from "./use-layout-persistence"
export type { UseLayoutPersistenceReturn } from "./use-layout-persistence"

export { buildBreadcrumbs, useBreadcrumbLabelsContext, usePluginBreadcrumbs } from "./use-breadcrumbs"
export type { RouteHandle, RouteMatch, PluginRoute } from "./use-breadcrumbs"

export { BreadcrumbLabelProvider, useBreadcrumbLabel, useBreadcrumbLabels } from "./breadcrumb-labels"
export type { PluginCrumb } from "./breadcrumb-labels"

export { useNavigateUp } from "./use-navigate-up"
export type { NavigateUpOptions } from "./use-navigate-up"

export {
  captureVisibleAppContext,
  formatContextMessage,
  resolveActiveAppIdentity,
  scrapeDOMContext,
  VisibleAppContextCaptureError,
} from "./nova-context"
export type {
  ActiveAppIdentity,
  CaptureVisibleAppContextOptions,
  ContextImageAttachment,
  VisibleAppContext,
  VisibleAppContextCaptureResult,
} from "./nova-context"
