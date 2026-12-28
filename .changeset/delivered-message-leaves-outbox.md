---
"@redbamboo/chat": patch
---

A message the server has leaves the browser's store even when the answer to its send was lost, so it is not sent again the next time the conversation opens. A re-send from that store carries `recovered: true` in `SendOptions`, so a host can keep it from doing what only a person's send may do.
