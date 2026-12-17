# payload-plugin-llms-txt

## 0.3.0

### Minor Changes

- 4ff5368: `llms-full.txt` now converts `contentField` with that field's own Lexical editor config instead of the default one, so richText fields with custom Lexical features no longer fail with a silent Lexical error. Blocks and inline blocks are exported when they define a `jsx` converter; blocks without one are left out of the Markdown with a logged warning instead of being published as placeholder text. Adds an optional `contentToMarkdown` collection option to serialize block-based layouts, custom blocks, or several fields yourself, empty Markdown results fall back to `descriptionField`, and conversion errors are now logged through `payload.logger`.

## 0.2.0

### Minor Changes

- b3f798f: `descriptionField` now accepts an ordered array of fallback fields in addition to a single field path. The first field with a non-empty value wins — e.g. `descriptionField: ['llmsDescription', 'meta.description']` tries a dedicated LLM-facing description first and falls back to an SEO description field when it's empty.
