import type { ReactNode } from "react"
import type {
  FeedbackDestination,
  FeedbackSubmission,
  FeedbackResult,
} from "./feedback-types"
import type { SwitcherApp } from "./app-switcher"

export interface AppShellBrand {
  icon: string
  nameParts: [string, string]
  accentClass?: string
}

export interface AppShellShare {
  url: () => string | undefined
  title?: string
  description?: string
}

/** An external resource (documentation, guides) opened in a new browser tab. */
export interface AppShellLink {
  /** Stable id, used for the command palette entry `app-shell:link-<id>`. */
  id: string
  label: string
  url: string
  /** Phosphor class, e.g. "ph-bold ph-book-open". */
  icon?: string
  description?: string
}

export interface AppShellConfig {
  name: string
  version: string
  description?: string
  icon?: string

  brand: AppShellBrand

  github?: {
    app?: string
    company?: string
  }

  /** Optional community invite shown as a pill in the About dialog. */
  discordInvite?: string

  latestVersion?: string

  /** External help resources listed in the shell menu and the command palette. */
  links?: AppShellLink[]

  share?: AppShellShare

  /** Publisher-owned public inbox used for external product feedback. */
  feedback?: FeedbackDestination
  onFeedbackSubmit?: (submission: FeedbackSubmission) => Promise<FeedbackResult>
  feedbackMetadata?: Record<string, string>
}

export interface AppShellProps {
  config: AppShellConfig
  /** Hide the global header while keeping the shell providers and commands. */
  hideHeader?: boolean
  headerContent?: ReactNode
  breadcrumb?: ReactNode
  /** Content rendered after the breadcrumb and before the global menu. */
  headerActions?: ReactNode
  menuItems?: ReactNode
  children: ReactNode
  className?: string
  /**
   * Host-supplied app list for the switcher (and its "Open …" commands).
   * Replaces Red Suite port discovery — used by Leaf, where apps are
   * plugin routes on the same origin. An explicitly empty list disables
   * app switching for single-purpose surfaces.
   */
  switcherApps?: SwitcherApp[]
  /**
   * When set, the header brand renders this app (icon/nameParts/color)
   * instead of config.brand — the shell shows "you are here".
   */
  activeApp?: SwitcherApp
  /**
   * "modal" (default): brand click opens the AppSwitcher dialog.
   * "dropdown": brand becomes an AppMenu trigger with a caret, listing
   * switcherApps in place.
   */
  appSwitcherStyle?: "modal" | "dropdown"
  /** Called when the user reorders apps via drag-and-drop in the dropdown switcher (within a group). */
  onReorder?: (ids: string[]) => void
  /** Pinned app ids, in pin order: an icon row in the dropdown switcher and icon buttons on the header bar. */
  pinnedAppIds?: string[]
  /** Enables pinning in the dropdown switcher; receives the new pin list. */
  onPinnedAppsChange?: (ids: string[]) => void
  /** Dropdown switcher group ids the user folded. */
  collapsedAppGroups?: string[]
  /** Enables folding dropdown switcher groups; receives the folded group ids. */
  onCollapsedAppGroupsChange?: (ids: string[]) => void
  /** Show pinned apps on the header bar (default true). Hosts turn it off on narrow layouts, where pins stay in the dropdown. */
  headerPins?: boolean
  /**
   * Called when the dropdown switcher opens or closes, however it was opened (brand click or the
   * switch-app command). Hosts fetch live app statuses (`SwitcherApp.liveStatus`) while it is open.
   */
  onAppMenuOpenChange?: (open: boolean) => void
  /** Custom banner rendered at the top of the About dialog (e.g. animated hero). */
  aboutBanner?: ReactNode
}
