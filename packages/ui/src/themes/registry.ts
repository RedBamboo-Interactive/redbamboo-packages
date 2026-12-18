import { useEffect, useState } from "react"

/**
 * Appearance themes: how the shell is drawn, on top of mode (light/dark) and contrast.
 * Hosts set `<html data-theme="…">`; each theme's tokens and slot rules live in
 * `./<id>.css` (Flat is the contract's defaults, `./contract.css`). See ./README.md.
 */
export const APPEARANCE_THEMES = [
  { id: "flat", labelKey: "themeFlat", wallpaper: "tint", statusLine: false },
  { id: "cozy", labelKey: "themeCozy", wallpaper: "scene", statusLine: false },
  { id: "terminal", labelKey: "themeTerminal", wallpaper: "none", statusLine: true },
] as const satisfies readonly {
  id: string
  /** Key in the `ui` message catalogue. */
  labelKey: string
  /** What Ambience draws: the wallpaper as a scene, as a faint tint behind panels, or nothing. */
  wallpaper: "scene" | "tint" | "none"
  /** The shell draws its status line under the panes. */
  statusLine: boolean
}[]

export type AppearanceTheme = (typeof APPEARANCE_THEMES)[number]
export type AppearanceThemeId = AppearanceTheme["id"]

export function isAppearanceThemeId(value: unknown): value is AppearanceThemeId {
  return APPEARANCE_THEMES.some((theme) => theme.id === value)
}

/** The registered theme, or Flat for a document that sets none (or one this build does not know). */
export function getAppearanceTheme(id: unknown): AppearanceTheme {
  return APPEARANCE_THEMES.find((theme) => theme.id === id) ?? APPEARANCE_THEMES[0]
}

/**
 * The attributes a theme root carries: `data-theme`, plus the deprecated `data-cozy`
 * alias while plugins built before `data-theme` still answer to it.
 */
export function appearanceThemeAttributes(id: AppearanceThemeId | undefined): {
  "data-theme": AppearanceThemeId | undefined
  "data-cozy": "" | undefined
} {
  return { "data-theme": id, "data-cozy": id === "cozy" ? "" : undefined }
}

/** Write {@link appearanceThemeAttributes} onto an element (the document root, a plugin boundary, a portal root). */
export function applyAppearanceTheme(element: Element, id: AppearanceThemeId | undefined): void {
  for (const [name, value] of Object.entries(appearanceThemeAttributes(id))) {
    if (value === undefined) element.removeAttribute(name)
    else element.setAttribute(name, value)
  }
}

/** The theme on a document's root, following changes. Pass the owner document of a foreign window. */
export function useAppearanceTheme(ownerDocument: Document = document): AppearanceTheme {
  const root = ownerDocument.documentElement
  const [id, setId] = useState(() => root.dataset.theme)
  useEffect(() => {
    const sync = () => setId(root.dataset.theme)
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] })
    sync()
    return () => observer.disconnect()
  }, [root])
  return getAppearanceTheme(id)
}
