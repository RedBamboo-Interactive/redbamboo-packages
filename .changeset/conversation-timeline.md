---
"@redbamboo/chat": minor
---

`ChatPanel` can draw a conversation timeline in the free margin right of the text (`timeline`): one mark per message the person wrote, thicker when more work and text followed. Hover previews a message, a click brings it to the top of the view, touch and the keyboard open a list, and Alt+Shift+Up/Down step through them. Focus requests take `align: "start"`, and `useGoToMessage().go` an alignment and a page limit. The scroll-to-bottom button is now a bare arrow in the same margin, so it no longer covers text.
