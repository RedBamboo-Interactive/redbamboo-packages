---
"@redbamboo/ui": patch
---

The locale formatter builds each Intl formatter once per language and options instead of on every call. Transcripts format a date per message on every render, and building `Intl.DateTimeFormat` was the largest remaining cost of a streamed delta with several chats on screen.
