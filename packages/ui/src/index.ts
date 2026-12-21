// Utilities
export { cn } from "./utils"
export { normalizeIcon } from "./icons"
export { ICON_MAP } from "./data/icon-map"
export { DOMAIN_COLORS } from "./domain-colors"
export type { DomainColor } from "./domain-colors"
export { UiEnvironmentProvider, useUiEnvironment } from "./ui-environment"
export type { UiEnvironment } from "./ui-environment"
export {
  APPEARANCE_THEMES,
  appearanceThemeAttributes,
  applyAppearanceTheme,
  getAppearanceTheme,
  isAppearanceThemeId,
  useAppearanceTheme
} from "./themes/registry"
export type { AppearanceTheme, AppearanceThemeId } from "./themes/registry"

export {
  detectUiLanguage,
  enablePseudoLocale,
  getAvailableUiLanguages,
  getLocaleFormatter,
  getUiLanguage,
  getUiLanguageChoice,
  isUiLanguage,
  registerMessages,
  setUiLanguage,
  translate,
  useUiTranslation
} from "./localization"
export type { LocaleFormatter, MessageValues, UiLanguage } from "./localization"

export { MobileBackProvider, MobileBack } from "./mobile-back"
export type { MobileBackTarget } from "./mobile-back"

// Components
export { Icon } from "./components/icon"
export { LanguageFlag } from "./components/language-flag"
export { Button, buttonVariants } from "./components/button"

export {
  Badge,
  badgeVariants
} from "./components/badge"

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent
} from "./components/card"

export { EntityCard, EntityIdentity, queryEntityCards } from "./components/entity-card"
export type {
  EntityCardAction,
  EntityCardDescriptor,
  EntityCardDetail,
  EntityCardEntity,
  EntityCardProps,
  EntityCardVisual,
  EntityCardWidth,
  EntityIdentityProps
} from "./components/entity-card"
export {
  EntityInteractionProvider,
  isPlainEntityActivation,
  useEntityInteraction
} from "./components/entity-interaction"
export type {
  EntityActivationEvent,
  EntityInspectRequest,
  EntityInteractionProviderProps,
  EntityInteractionValue
} from "./components/entity-interaction"
export {
  EntityPresentationProvider,
  useEntityCardPresentation
} from "./components/entity-presentation"
export type {
  EntityCardPresentation,
  EntityPresentationProviderProps,
  EntityPresentationRequest,
  EntityPresentationResolver
} from "./components/entity-presentation"

export {
  EntityPickerProvider,
  entityPickerItemMatches,
  useEntityPickerResolution,
  useEntityPickerSearch,
  useEntityPickerSource
} from "./components/entity-picker-source"
export type {
  EntityPickerItem,
  EntityPickerProviderProps,
  EntityPickerResolution,
  EntityPickerResolutionState,
  EntityPickerResolveRequest,
  EntityPickerSearchRequest,
  EntityPickerSearchState,
  EntityPickerSearchStatus,
  EntityPickerSource,
  EntityPickerSourceOverride
} from "./components/entity-picker-source"
export { EntityPickerDialog, EntityRefField, EntityRefListField } from "./components/entity-picker"
export type {
  EntityPickerDialogProps,
  EntityPickerMultipleDialogProps,
  EntityPickerSingleDialogProps,
  EntityRefFieldProps,
  EntityRefListFieldProps
} from "./components/entity-picker"

export { findUiComponents, UI_COMPONENT_CATALOG } from "./component-catalog"
export type { UiComponentDescriptor } from "./component-catalog"

export { Input } from "./components/input"
export { Label } from "./components/label"
export { ProtectedValueField } from "./components/protected-value-field"
export { fetchRunOnNodes, NodeIcon, RunOnChoice } from "./components/run-on-choice"
export type { NodeIconProps, RunOnChoiceProps } from "./components/run-on-choice"
export {
  isNodeIcon,
  NODE_AUTOMATIC_ICON,
  NODE_COLORS,
  NODE_ICONS,
  nodeColor,
  nodeIconClass,
  nodeIdentity,
  platformNodeIcon
} from "./components/node-identity"
export type { NodeColorChoice, NodeIconChoice, NodeIdentity, NodeLook } from "./components/node-identity"
export {
  parseRunOnNodes,
  RUN_ON_AUTOMATIC,
  RUN_ON_NODES_PATH,
  RUN_ON_SINGLE_HINT,
  runOnCompactLabel,
  RUN_ON_AI_SESSION,
  runOnSessionDefaultNodeId,
  runOnStatusWords,
  runOnUnavailableReason,
  runOnView
} from "./components/run-on-choice-core"
export type { RunOnCapability, RunOnNode, RunOnOption, RunOnView } from "./components/run-on-choice-core"
export type {
  ProtectedValueCopyState,
  ProtectedValueFieldProps,
  ProtectedValueKind,
  ProtectedValueStatus,
  ProtectedValueProtection,
  ProtectedValueVerification
} from "./components/protected-value-field"

export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  tabsListVariants
} from "./components/tabs"

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from "./components/select"

export { Separator } from "./components/separator"
export { Switch } from "./components/switch"
export { Slider } from "./components/slider"
export { PropertyRow, PropertyNumberInput, PropertyVector, PropertyRange, PropertyColor, PropertyScrub, PropertySegmented } from "./components/property-editor"
export type { PropertyScrubProps, PropertySegmentedOption, ScrubScale } from "./components/property-editor"

export {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from "./components/popover"

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
} from "./components/dropdown-menu"

export { ContextMenu, ContextMenuTrigger, ContextMenuContent } from "./components/context-menu"

// Leaf context menu: one descriptor array renders the ⋮ row menu and the right-click menu.
export {
  ActionMenuItems,
  RowActionsMenu,
  useContextMenuConfig,
  useContextMenuEnabled,
  useContextTarget
} from "./components/action-menu"
export type { ActionMenuItemsProps, RowActionsMenuProps } from "./components/action-menu"
export { ContextMenuHost } from "./components/context-menu-host"
export type { ContextMenuHostProps } from "./components/context-menu-host"
export {
  BUILTIN_CONTEXT_MENU_PROVIDERS,
  CONTRIBUTION_CAP,
  buildContextMenuSections,
  classifyContextMenuEvent,
  configureContextMenu,
  copyImageToClipboard,
  copyTextToClipboard,
  createContextMenuRunContext,
  getContextMenuConfig,
  getContextMenuProviders,
  isContextMenuSeparator,
  LONG_PRESS_MOVE_TOLERANCE,
  LONG_PRESS_MS,
  normalizeContextMenuEntries,
  registerBuiltinContextMenuProviders,
  registerContextMenuProvider,
  registerContextTarget
} from "./context-menu-core"
export type {
  ContextMenuCommandInfo,
  ContextMenuConfig,
  ContextMenuDecision,
  ContextMenuEntries,
  ContextMenuEntry,
  ContextMenuItem,
  ContextMenuProvider,
  ContextMenuRunContext,
  ContextMenuSection,
  ContextMenuSeparator,
  ContextTargetRegistration,
  FileSubject,
  LinkSubject,
  MediaSubject,
  SelectionSubject
} from "./context-menu-core"

export {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent
} from "./components/collapsible"

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption
} from "./components/table"

export {
  ModalBase,
  ModalHeader,
  ModalSection,
  ModalFooter
} from "./components/modal"

export type {
  ModalSize,
  ModalBaseProps,
  ModalHeaderProps,
  ModalSectionProps,
  ModalFooterProps
} from "./components/modal"

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider
} from "./components/tooltip"

export {
  ScrollArea,
  ScrollBar
} from "./components/scroll-area"

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSearchField,
  DialogTitle,
  DialogTrigger
} from "./components/dialog"

export type { DialogMotion } from "./components/dialog"

export {
  Toaster,
  ToastProvider,
  dismissToast,
  toast,
  updateToast,
  useToast
} from "./components/toast"

export type {
  Toast,
  ToastAction,
  ToastApi,
  ToastInput,
  ToastOptions,
  ToastUpdate,
  ToastVariant
} from "./components/toast"

export { NavTabs, NavTab, navTabClass } from "./components/nav-tabs"
export type { NavTabsProps, NavTabProps } from "./components/nav-tabs"

export { AudioPlayer } from "./components/audio-player"
export type { AudioPlayerProps } from "./components/audio-player"

export { ImageLightbox } from "./components/image-lightbox"
export type { ImageLightboxProps } from "./components/image-lightbox"

export { Sheet, sheetVariants } from "./components/sheet"
export type { SheetProps, SheetSide } from "./components/sheet"

export { MediaViewer } from "./components/media-viewer"
export type {
  MediaViewerContext,
  MediaViewerItem,
  MediaViewerProps,
  MediaViewerSlot
} from "./components/media-viewer"
export type { MediaViewerZoom } from "./components/media-viewer-gestures"

export { ItemList, ItemListRow } from "./components/item-list"
export type { ItemListProps, ItemListRowProps } from "./components/item-list"

export { MasterDetailLayout, MASTER_DETAIL_DOCK_PANEL_ID } from "./components/master-detail"
export type { MasterDetailLayoutProps } from "./components/master-detail"

export {
  DockFrame,
  DockHost,
  DockPanel,
  DockTransferGrip,
  useDockController,
  useDockDragSource,
  useDockPanel,
  useDockPanelReceiver,
  useDockWindowClaimPending,
  useIsInDockOverlay,
  useIsInDockPanel
} from "./components/dock/dock"
export type {
  DockController,
  DockDragSource,
  DockDragSourceOptions,
  DockFrameProps,
  DockHostProps,
  DockPanelHandle,
  DockPanelInfo,
  DockPanelOptions,
  DockPanelProps,
  DockTransferGripProps
} from "./components/dock/dock"
export {
  DOCK_CENTER_FLOOR,
  DOCK_LAYOUT_VERSION,
  DOCK_ZONES,
  dockStorageKey,
  parseLayout as parseDockLayout,
  sanitizeLayout as sanitizeDockLayout
} from "./components/dock/layout"
export type { DockAffinity, DockGroup, DockLane, DockLayout, DockTarget, DockZone } from "./components/dock/layout"
export { DockDropIndicator } from "./components/dock/drop-indicator"
export { findDockDropCandidate } from "./components/dock/drop-target"
export type { DockDropCandidate } from "./components/dock/drop-target"
export type { DockFloatOptions } from "./components/dock/float-layout"
export type { DockPanelReceiver, DockPanelTravel, DockSize, DockSurface } from "./components/dock/store"
export { DOCK_TRANSFER_PARAM, takeDockTransferClaim, withDockTransferClaim } from "./components/dock/panel-transfer"
export { dockOverlaySupport } from "./components/dock/overlay"
export type { DockOverlayCloseReason, DockOverlayFailure, DockOverlaySize, DockOverlaySupport, DockOverlayUnsupportedReason } from "./components/dock/overlay"

export { FilterBar, FilterPillGroup } from "./components/filter-bar"
export type {
  FilterBarProps,
  FilterPillGroupProps,
  FilterPillOption
} from "./components/filter-bar"

export {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle
} from "./components/resizable"

export { PanelHeader, panelHeaderVariants } from "./components/panel-header"
export type { PanelHeaderProps } from "./components/panel-header"

export { KeyCaptureInput, SettingRow, SectionHeader } from "./components/settings"

export { Breadcrumb } from "./components/breadcrumb"
export type { BreadcrumbItem, BreadcrumbProps } from "./components/breadcrumb"

export {
  ChartCard,
  ChartTooltip,
  RbBarChart,
  RbAreaChart,
  RbDonutChart,
  CHART_PALETTE
} from "./components/charts"

export type {
  BarChartSeries,
  AreaChartSeries,
  DonutSegment
} from "./components/charts"
