---
"@redbamboo/ui": minor
---

Add appearance themes: Flat, Cozy and Terminal. `src/themes/` holds the theme contract (shell, panel, header and floating-surface tokens), the Cozy and Terminal CSS, and a registry (`APPEARANCE_THEMES`, `useAppearanceTheme`, `applyAppearanceTheme`, `appearanceThemeAttributes`) that is the one source of theme ids, labels, wallpaper policy, panes and status line. Themes key on `data-theme` on `<html>`; a theme drawn as panes also gets `data-panes`, which the shared pane rules key on. `data-cozy` stays as a deprecated alias for Cozy, as do the `--cozy-*` tokens plugins read. The dock mirrors the appearance attributes onto docked plugin content. Flat and Cozy look as before. Nav tabs gain `data-slot="nav-tab"` and `data-active`.
