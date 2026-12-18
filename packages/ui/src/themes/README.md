# Appearance themes

A theme is how the shell is drawn (Flat, Cozy, Terminal), independent of mode (`.dark`) and contrast
(`data-contrast`). The host sets `<html data-theme="…">` with `applyAppearanceTheme` and mirrors the
same attributes onto plugin boundaries, portal roots and docked plugin content: `data-panes` when the
theme draws panes, and `data-cozy` alongside `data-theme="cozy"` as a deprecated alias for one release.

- `registry.ts`: the theme ids, their label keys, Ambience's wallpaper policy, whether the shell is
  drawn as panes and whether it draws a status line. Its `AppearanceThemeId` type is the one source of theme ids for hosts and plugins.
  `useAppearanceTheme(ownerDocument?)` follows `data-theme`; `applyAppearanceTheme(element, id)` writes
  the attributes (alias included).
- `contract.css`: every token a theme sets, with Flat's values, and the slot rules shared by every
  theme that draws panes (`:root[data-panes]`). It also states the one specificity strategy all theme files follow.
- `cozy.css`, `terminal.css`: each theme's token values and the slot rules no token can express.

Plugins answer a theme with `:scope[data-theme="terminal"] …`, or any theme drawn as panes with
`:scope[data-panes] …`, and read the contract tokens (`--panel-bg`, `--panel-edge`, `--panel-radius`, …),
which already hold Flat's values in Flat.

`tokens.css` pulls the theme files in with `@import` in the middle of the file, where the cascade needs
them (after the palette). That relies on Tailwind v4 inlining every `@import` in place; a plain CSS
pipeline would drop a mid-file `@import`. Hosts importing `tokens.css` through Tailwind need nothing more.

## Adding a theme

1. `src/themes/<id>.css`: set every token in contract.css's `:root` block, using the selector strategy
   described there, then any slot rules of its own.
2. Import it in `tokens.css` after `cozy.css`/`terminal.css`.
3. Add `{ id, labelKey, wallpaper, panes, statusLine }` to `APPEARANCE_THEMES`. With `panes: true`
   it gets the shared pane rules without touching a selector anywhere.
4. Add the label to `src/locales/en.json` and `context.json`. Theme names are names: every locale
   keeps the English one. Then `pnpm locales:sync`.
5. Discussion prose reads `--leaf-discussion-font`. Set it in the theme's token block if the theme
   changes it (Terminal does); a host's own override, such as RedLeaf's sans-serif setting, must come
   after its `tokens.css` import at the same weight so it still wins.

`contract.test.mjs` fails if a theme misses a token or its `panes` flag, a stylesheet has no registry
entry or import, a shared rule lists theme ids instead of using `data-panes`, or a label is missing.
