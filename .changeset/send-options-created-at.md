---
"@redbamboo/chat": patch
---

`SendOptions.createdAt` carries when the person sent the message, unchanged on a retry or a re-send from the store, so a host can look for an earlier copy only among what it recorded since then.
