---
"@redbamboo/ui": minor
---

Add appearance themes: Flat, Cozy and Terminal. `src/themes/` holds the theme contract (shell, panel, header and floating-surface tokens), the Cozy and Terminal CSS, and a registry (`APPEARANCE_THEMES`, `useAppearanceTheme`, `applyAppearanceTheme`, `appearanceThemeAttributes`) that is the one source of theme ids, labels, wallpaper policy and status line. Themes key on `data-theme` on `<html>`; `data-cozy` stays as a deprecated alias for Cozy, as do the `--cozy-*` tokens plugins read. Flat and Cozy look as before. Nav tabs gain `data-slot="nav-tab"` and `data-active`.
