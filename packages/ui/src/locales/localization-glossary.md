# Leaf UI localization

The shared language registry declares Leaf’s display languages, native names, fallbacks, and register. Spanish has a draft register rule for future use.

| Term | English | French | German | Italian | Meaning |
| --- | --- | --- | --- | --- | --- |
| Leaf, RedLeaf, Nova, RedCompute | Keep the name | Garder le nom | Namen beibehalten | Mantenere il nome | Product and Agent names |
| Today | Today | Aujourd’hui | Heute | Oggi | Title of Nova’s pinned daily discussion |
| Journal | Journal | Journal | Tagebuch | Diario | Nova’s journal tab |
| Pulse | Pulse | Pulse | Pulse | Pulse | Nova’s animated work-steps display mode |
| Work steps | Work steps | Étapes du travail | Arbeitsschritte | Passaggi di lavoro | Nova preference for how ongoing work is shown |
| Discussion | Discussion | Discussion | Unterhaltung | Conversazione | A saved conversation in Nova |
| Appearance | Appearance | Apparence | Darstellung | Aspetto | Section of RedLeaf settings |

Keep ICU variable names, value types and select keys. Write the whole message naturally and use the target locale’s plural categories. Check context or ask the owning team when copy is ambiguous. French UI uses « vous », German uses „Sie“ and German quotation marks, and Italian uses formal « Lei » with a capital when stated and typographic apostrophes (’). Keep technical identifiers and commands intact.

To draft in an owning package or extension, run `pnpm --silent locales:draft <locale>`. It provides English source text, translator context, language rules, the glossary, and any existing translation in the target language. Save the result as `src/locales/<locale>.json`. Use `pnpm locales:sync --draft <locale> <key>` (or `"*"` for the whole catalogue) to record machine-drafted text. After a native speaker reviews the text and representative screens, use `pnpm locales:sync --review <locale> <key>` to record native review. Both record the current English source and context hash. Run `pnpm locales:check` and application tests. If a source change invalidates a translation and its replacement is pending, remove the stale entry so English covers the gap.

An extension using this tooling sets `leafLocalization.owner` to its existing plugin ID in `web/package.json`. Sync emits a coverage summary in the normal frontend assets. Coverage measures available translations, including machine drafts. Extensions release their translations through their regular pipeline.
