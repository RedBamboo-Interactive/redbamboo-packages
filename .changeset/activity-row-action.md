---
"@redbamboo/chat": patch
---

Host activity can put one control at the end of the activity row: `ActivityStatusGroup.action`. It shows right-aligned on the same line while the group's words are the row's text (never while the session's own line leads); the words keep truncating and the control never shrinks. `ChatStatusLine` takes an optional `trailing` node for it. Without `action`, rows render as before.
