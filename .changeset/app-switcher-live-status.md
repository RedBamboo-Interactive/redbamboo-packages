---
"@redbamboo/utility": minor
---

Dropdown app switcher rows show the app's live status at the right edge (`SwitcherApp.liveStatus`: `{ text, tone? }`, e.g. "2 running"): muted text, a live dot before it for `active`, the warning colour for `attention`, nothing when absent. Header pins carry it in their tooltip. The dropdown is 21rem wide (was 20rem) so a status fits beside a long app name and the pin toggle. `AppShell` gains `onAppMenuOpenChange`, so a host fetches statuses only while the dropdown is open. The section hint on rows is gone; search results keep the group on the right and the description stays the row tooltip.
