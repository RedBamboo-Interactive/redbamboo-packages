---
"@redbamboo/chat": patch
---

A streamed text delta re-renders only the message it changes. The activity-timeline projection rebuilt every row's block and tool-result map on each render, which defeated the memo on every visible `ChatMessage`; `ChatPanel` now keeps a row's identity while what it draws is unchanged (`reuseTimelineRows`, also exported for hosts that project the timeline themselves). Transcript content, ordering and reconciliation are untouched.
