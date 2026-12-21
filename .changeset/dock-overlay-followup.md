---
"@redbamboo/ui": minor
---

Dock overlay follow-up. Each panel keeps its own overlay size, saved under `<prefix>:<layoutId>:overlay-size:<panelId>` (the old size saved once per layout is ignored). New `DockPanelOptions.overlaySize?: { width, height }` is the size the first time a panel pops out. A size saved for that panel wins over it, and without either the panel's own size on the page, then 420 x 600, is used. When an open overlay window changes panel inside a click, the dock asks the browser to resize it to the new panel's size, best effort. Chromium allows `resizeTo` on a Document Picture-in-Picture window only with the user's activation and consumes it, as `requestWindow` does.

A locked layout now allows "Pop out as overlay" and Dock back: the overlay never changes or saves the layout, so the item is enabled in the locked grip menu too.

`DockController.popOutToOverlay(panelId)` accepts a panel that its owner starts rendering in the same click. The window is requested at once and the panel goes there as it registers. If it has not registered within `DOCK_OVERLAY_ARRIVAL_LIMIT` (1 s), the window closes and the new `DockHostProps.onOverlayFailed(reason, panelId)` hears `"timeout"`. The same hook hears `"denied"` when the browser refuses the window, and `"refused"` when the panel opts out or docking turns off. A request that ends with nothing held now tells the app's other windows the overlay is free.

New `DockTransferGripProps.overlay?: boolean` adds "Pop out as overlay" to a transfer grip's menu, for content that is not a dock panel, such as a page's centre. In one click, this window's receiver `match` names the panel and the window is requested inside the click. Then `accept` renders the panel in its default place, it moves into the overlay as it registers, and `onMoved` runs at that point. The item shows only where the overlay can open and a receiver here would make a new panel, and it is disabled while the layout is locked. A refusing `accept` gives the window up and never calls `onMoved`.
