---
"payload-plugin-llms-txt": minor
---

`llms-full.txt` now converts `contentField` with that field's own Lexical editor config instead of the default one, so richText fields with custom features or blocks no longer fail with a silent Lexical error. Adds an optional `contentToMarkdown` collection option to serialize block-based layouts, custom blocks, or several fields yourself, empty Markdown results fall back to `descriptionField`, and conversion errors are now logged through `payload.logger`.
