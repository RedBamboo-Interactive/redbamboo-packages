# Leaf UI localization

Use the shared language registry in this folder when adding or reviewing a translation. It records the supported display languages, their names, fallback and formality rules. German and Spanish have draft register rules in the registry. They become display options when Leaf adds them and ships their core catalogues.

| Term | English | French | Meaning |
| --- | --- | --- | --- |
| Leaf, RedLeaf, Nova, RedCompute | Keep the name | Garder le nom | Product and Agent names |
| Today | Today | Aujourd’hui | Title of Nova’s pinned daily discussion |
| Pulse | Pulse | Pulse | Nova’s animated work-steps display mode |
| Work steps | Work steps | Étapes du travail | Nova preference for how ongoing work is shown |
| Discussion | Discussion | Discussion | A saved conversation in Nova |
| Appearance | Appearance | Apparence | Section of RedLeaf settings |

Keep ICU variable names, value types and select keys. Write the whole message naturally and use the target locale’s plural categories. Check context or ask the owning team when copy is ambiguous. French UI addresses the reader as « vous ». The draft policies for German and Spanish use « Sie » and « usted » respectively. Review term choices with a native speaker when the platform adds either locale.

To draft in an owning package or extension, run `pnpm --silent locales:draft <locale>`. Give its output to the drafting model. It includes the registry rule, shared glossary, English keys, context, and existing translations. Review the resulting `src/locales/<locale>.json` with a native speaker, including representative screens and ICU values. Use `pnpm locales:sync --review <locale> <key>` to record that the translation was reviewed against the current source, then run `pnpm locales:check` and the application tests. If a revised translation is pending, remove the stale entry so English covers the gap. The pull request records who reviewed the copy. The reviewed hashes track source compatibility.

An extension using this tooling sets `leafLocalization.owner` to its existing plugin ID in `web/package.json`. The sync command emits a small coverage summary in its normal frontend assets. Run sync whenever a locale file changes. The extension releases its translations through its regular pipeline.
