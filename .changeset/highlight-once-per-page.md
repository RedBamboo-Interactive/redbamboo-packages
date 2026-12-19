---
"@redbamboo/chat": patch
---

Code highlighting builds its highlight.js grammars once per page instead of on every render. `rehype-highlight` created a new lowlight instance each time react-markdown attached its plugins, so every render of a message with a code block compiled the grammars again. A local rehype plugin now shares one instance with the same languages and writes the same `hljs` and `language-*` classes. `lowlight`, `hast-util-to-text` and `unist-util-visit` are now direct dependencies.
