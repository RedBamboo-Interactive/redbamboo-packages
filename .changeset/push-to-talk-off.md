---
"@redbamboo/chat": minor
---

`ChatPanel`'s `pushToTalkKey` accepts `null`: push-to-talk is off for that panel, and it installs no window key listeners (nor the global push-to-talk listener), so another chat on the page owns the key. Omitted `pushToTalkKey` still means F13.
