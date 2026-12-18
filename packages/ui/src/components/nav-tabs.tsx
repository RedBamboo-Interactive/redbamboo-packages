import { cn } from "../utils"

interface NavTabsProps {
  children: React.ReactNode
  className?: string
}

function NavTabs({ children, className }: NavTabsProps) {
  return (
    <nav className={cn("flex items-center gap-3", className)}>
      {children}
    </nav>
  )
}

interface NavTabProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean
  icon?: string
  shortcut?: string
  /** Command-palette help text when this tab exposes a shortcut. */
  commandDescription?: string
  /** App or extension shown as the command's source badge. */
  commandSource?: { id: string; label: string; icon?: string; color?: string }
  /** Override the active-state accent (defaults to var(--color-primary)). */
  accentColor?: string
}

function NavTab({ active, icon, shortcut, commandDescription, commandSource, accentColor, children, className, style, ...props }: NavTabProps) {
  const label = typeof children === "string" ? children : undefined
  const activeStyle = active && accentColor
    ? { color: accentColor, background: `color-mix(in srgb, ${accentColor} 15%, transparent)`, ...style }
    : style
  return (
    <button
      data-slot="nav-tab"
      data-active={active || undefined}
      className={navTabClass(active ?? false, !accentColor, className)}
      style={activeStyle}
      data-command={shortcut && label ? label : undefined}
      data-command-description={shortcut && label ? (commandDescription ?? `Open the ${label} section.`) : undefined}
      data-command-shortcut={shortcut}
      data-command-group={shortcut ? "Navigate" : undefined}
      data-command-source={shortcut ? commandSource?.label : undefined}
      data-command-source-id={shortcut ? commandSource?.id : undefined}
      data-command-source-icon={shortcut ? commandSource?.icon : undefined}
      data-command-source-color={shortcut ? commandSource?.color : undefined}
      {...props}
    >
      {icon && <i className={cn(icon, "text-xs")} />}
      {typeof children === "string" ? (
        <span className={icon ? "max-sm:hidden" : undefined}>{children}</span>
      ) : children}
    </button>
  )
}

function navTabClass(active: boolean, useThemeColor: boolean, className?: string) {
  return cn(
    "flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors",
    active
      ? useThemeColor ? "text-primary bg-primary-a15" : ""
      : "text-text-muted hover:text-contrast hover:bg-overlay-10",
    className,
  )
}

export { NavTabs, NavTab, navTabClass }
export type { NavTabsProps, NavTabProps }
