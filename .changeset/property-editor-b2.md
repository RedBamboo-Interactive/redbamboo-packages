---
"@redbamboo/ui": minor
---

Property editor, B2 look: value fields are filled and borderless (`bg-overlay-6`), with an outline only under keyboard focus. Filled means editable: vectors are one filled cell per editable channel, and read-only channels are plain muted text on the same grid with a dimmed axis letter. `PropertyRange` is now a scrub field, so the field itself is the slider (same props; `onCommit` still fires on every change, the value input appears when you click or press Enter, and `sliderPath` moves to the `property-range` wrapper). `PropertyColor` is a filled field with a round swatch.

New:

- `PropertyScrub`: drag sideways to change (pointer capture; a press that moves less than 3 px, 6 px on touch, starts typing), arrow keys step, Shift for a tenth, Page keys for ten steps, Home and End, Enter or a digit to type, Enter commits, Escape cancels (also mid-drag). Clamps to `min`/`max`, rounds to `digits`, keeps the value and unit readable over a primary fill. `role="slider"` with `aria-valuemin/max/now/valuetext`; 32 px tall on coarse pointers; no motion under reduced motion. Optional `scale` for a non-linear track. The value rules live in `property-scrub-core.ts`.
- `PropertySegmented`: two or three short choices as a radio group with a neutral raised selection (the panel surface in light mode, a lighter overlay than the track in dark mode); arrow keys, Home and End move the choice.
- `PropertyRow` `changed`: a gold dot before the label and a visually hidden, localized "Unsaved change".
- The read-only lock's name and the colour trigger's name ("Edit {label}", now keeping the label's capitalisation) are localized.
- Token `--color-status-unsaved` (`bg-status-unsaved`): accent gold in dark mode, `#9C7522` in light mode so the dot reaches 3:1 on light panels. `--color-accent-gold` is unchanged.
