---
"@redbamboo/utility": minor
---

Dropdown app switcher: apps list under folding groups (`SwitcherApp.group`: core, create, life, run, else More), a search field that finds apps and their sections (`SwitcherApp.sections`) with ↑/↓, Enter and Esc, and pinned apps as an icon row in the menu and as `AppHeaderPins` on the header bar. `AppShell` gains `pinnedAppIds`, `onPinnedAppsChange`, `collapsedAppGroups`, `onCollapsedAppGroupsChange` and `headerPins`; drag reorder now stays within a group. The menu is a popover now, not a menu.
