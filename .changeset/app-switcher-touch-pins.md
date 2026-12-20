---
"@redbamboo/utility": patch
"@redbamboo/ui": patch
---

App switcher on touch: rows no longer show a pin toggle; long-press a row to pin or unpin it from the context sheet ("Pin to header" / "Unpin from header" are now localized). In the dropdown's pinned row, hold a pin briefly and move it to reorder; holding still still opens its sheet and a tap still opens the app. Pinned apps' context menus gain "Move left" / "Move right" (dropdown row and header bar). Desktop rows keep the hover pin toggle. `@redbamboo/ui` exports `LONG_PRESS_MS` and `LONG_PRESS_MOVE_TOLERANCE` so touch gestures can time themselves against the context menu's long-press.
