# Appearance themes

A theme is how the shell is drawn (Flat, Cozy, Terminal), independent of mode (`.dark`) and contrast
(`data-contrast`). The host sets `<html data-theme="…">` and mirrors it onto plugin boundaries and
portal roots; `data-cozy` is set alongside `data-theme="cozy"` as a deprecated alias for one release.

- `registry.ts`: the theme ids, their label keys, Ambience's wallpaper policy and whether the shell
  draws a status line. Its `AppearanceThemeId` type is the one source of theme ids for hosts and plugins.
  `useAppearanceTheme(ownerDocument?)` follows `data-theme`; `applyAppearanceTheme(element, id)` writes
  the attributes (alias included).
- `contract.css`: every token a theme sets, with Flat's values, and the slot rules shared by every
  theme that draws the shell itself. It also states the one specificity strategy all theme files follow.
- `cozy.css`, `terminal.css`: each theme's token values and the slot rules no token can express.

Plugins answer a theme with `:scope[data-theme="terminal"] …` and read the contract tokens
(`--panel-bg`, `--panel-edge`, `--panel-radius`, …), which already hold Flat's values in Flat.

## Adding a theme

1. `src/themes/<id>.css`: set every token in contract.css's `:root` block, using the selector strategy
   described there, then any slot rules of its own.
2. Import it in `tokens.css` after `cozy.css`/`terminal.css`.
3. Add `{ id, labelKey, wallpaper, statusLine }` to `APPEARANCE_THEMES`.
4. Add the label to `src/locales/en.json` and `context.json`, translate it, then `pnpm locales:sync`.

`contract.test.mjs` fails if a theme misses a token, a stylesheet has no registry entry or import, or a
label is missing.
