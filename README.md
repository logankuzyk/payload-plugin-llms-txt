# payload-plugin-llms-txt

Generate [`llms.txt`](https://llmstxt.org/) (and optionally `llms-full.txt`) for a [Payload CMS](https://payloadcms.com) site, straight from your collections.

## Install

```bash
npm install payload-plugin-llms-txt
```

## Usage

Register the plugin in `payload.config.ts` to (optionally) add an admin-editable settings Global:

```ts
import { llmsTxtPlugin } from 'payload-plugin-llms-txt'

export default buildConfig({
  plugins: [
    llmsTxtPlugin({
      siteName: 'My Site',
      siteDescription: 'A site about things.',
      siteURL: 'https://example.com',
      enableFullText: true,
      addSettingsGlobal: true, // adds an "LLMs.txt Settings" admin global
      collections: [
        {
          slug: 'posts',
          // Tries `llmsDescription` first, falls back to the SEO field when empty —
          // useful when you're rolling out a dedicated LLM-facing description field
          // without having to backfill every existing document immediately.
          descriptionField: ['llmsDescription', 'meta.description'],
          contentField: 'content', // richText field, converted to Markdown for llms-full.txt
          urlPath: (doc) => `/posts/${doc.slug}`,
        },
        {
          slug: 'pages',
          urlPath: (doc) => `/${doc.slug}`,
          // no contentField for block-based layouts — the page still appears in the
          // index, just without full-text content in llms-full.txt. Add `contentToMarkdown`
          // (see below) to include it.
        },
      ],
    }),
  ],
})
```

`llms.txt` should be served from your site's **root**, not under `/api`, so in Next.js apps add route handlers using the `/next` export instead of relying on the Payload-native endpoint:

```ts
// app/llms.txt/route.ts
import config from '@payload-config'
import { createLlmsTxtRouteHandler } from 'payload-plugin-llms-txt/next'

export const GET = createLlmsTxtRouteHandler(config, {
  /* same options object as above */
})
```

```ts
// app/llms-full.txt/route.ts
import config from '@payload-config'
import { createLlmsFullTxtRouteHandler } from 'payload-plugin-llms-txt/next'

export const GET = createLlmsFullTxtRouteHandler(config, {
  /* same options object as above */
})
```

For non-Next.js consumers, the plugin also registers `GET /llms.txt` and `GET /llms-full.txt` under Payload's configured API route (e.g. `/api/llms.txt`) automatically.

## Optional caching in Next.js 15

Use the cached integration to share one feed configuration between Payload and the
two Next.js routes. Register its plugin in place of `llmsTxtPlugin(options)`.

```ts
// llms-txt.ts
import { createCachedLlmsTxt } from 'payload-plugin-llms-txt/next'
import { options } from './llms-txt-options'

export const llmsTxt = createCachedLlmsTxt(options, { revalidate: 3600 })
```

```ts
// payload.config.ts
import { llmsTxt } from './llms-txt'

// Add llmsTxt.plugin to buildConfig({ plugins: [...] }).
```

```ts
// app/llms.txt/route.ts
import config from '@payload-config'
import { llmsTxt } from '@/llms-txt'

export const GET = llmsTxt.createLlmsTxtRouteHandler(config)
```

For `app/llms-full.txt/route.ts`, use `llmsTxt.createLlmsFullTxtRouteHandler(config)`.
Use the handlers directly so the Next.js Data Cache controls freshness.

Saves and deletions in configured collections, and saves to the feed settings
Global, invalidate both files when performed through the Next.js-hosted CMS.
Standalone scripts rely on time-based revalidation. The `revalidate` interval
defaults to 3,600 seconds, and the first request after the interval can serve the
old value while Next.js refreshes it. Set `context.disableRevalidate` on a Payload
write to skip invalidation explicitly.

To disable caching, use the original route factories and register
`llmsTxtPlugin(options)` again. The Payload API endpoints always generate on
request.

## Options

| Option               | Type                                 | Default  | Description                                                              |
| -------------------- | ------------------------------------ | -------- | -------------------------------------------------------------------------- |
| `collections`         | `LlmsTxtCollectionConfig[]`          | —        | Which collections to include, and how to read/link each document.        |
| `siteName`            | `string`                             | —        | Heading at the top of the generated file.                                |
| `siteDescription`     | `string`                             | —        | Intro blurb, unless overridden by the settings Global.                   |
| `siteURL`             | `string`                             | —        | Base URL used to build absolute links.                                   |
| `enableFullText`      | `boolean`                            | `false`  | Also generate `llms-full.txt` with full Markdown content inline.         |
| `addSettingsGlobal`   | `boolean \| string`                  | `false`  | Adds an admin-editable Global (enable toggle + intro override). Pass a string to customize its slug. |
| `limitPerCollection`  | `number`                             | `1000`   | Max documents fetched per collection.                                    |

### `LlmsTxtCollectionConfig`

| Option              | Type                                | Default        | Description                                                        |
| ------------------- | ----------------------------------- | -------------- | -------------------------------------------------------------------- |
| `slug`               | `string`                            | —              | Collection slug.                                                   |
| `titleField`         | `string`                            | `'title'`      | Field used as the entry title.                                     |
| `descriptionField`   | `string \| string[]`                | —              | Dot-path field used as the index description (e.g. `'meta.description'`), or an ordered array of fallback fields — the first one with a non-empty value wins (e.g. `['llmsDescription', 'meta.description']`). |
| `contentField`       | `string`                            | —              | richText field name to convert to Markdown for `llms-full.txt`. Omit for block-based layouts (e.g. Payload's block-based Pages) — those entries stay index-only. |
| `contentToMarkdown`  | `({ payload, doc, data, collection }) => string \| Promise<string>` | — | Builds the Markdown for `llms-full.txt` yourself, instead of the built-in Lexical conversion. `data` is the value of `contentField` (`undefined` when it isn't set). An empty result falls back to `descriptionField`. |
| `urlPath`            | `(doc) => string`                   | —              | Builds the document's public path.                                 |
| `publishedOnly`      | `boolean`                           | `true`         | Filter to `_status: 'published'`. Set `false` for collections without drafts/versions. |
| `label`              | `string`                            | Capitalized slug | Section heading in the index.                                    |

### Custom Markdown

`contentField` is converted with the Lexical editor config of that field, so custom Lexical features are supported. Blocks and inline blocks are exported only when they define a `jsx` converter; blocks without one are left out of the Markdown, and a warning is logged once per block type. For block-based layouts, blocks without `jsx`, or content spread over several fields, use `contentToMarkdown`. It runs for every document in the collection, with or without `contentField`, and replaces the built-in conversion (including the handling of blocks above):

```ts
{
  slug: 'pages',
  urlPath: (doc) => `/${doc.slug}`,
  contentToMarkdown: ({ doc }) =>
    (doc.layout as { blockType: string; heading?: string }[])
      .filter((block) => block.blockType === 'hero')
      .map((block) => `# ${block.heading}`)
      .join('\n\n'),
}
```

`contentToMarkdown` receives the document as returned by `find` with `depth: 0`, so relationships and uploads are IDs, not populated documents. Its result is published as it is. If you query inside the callback with `payload.find`, note that the Local API skips access control unless you pass `overrideAccess: false`.

If conversion throws, the error is logged with `payload.logger` and the entry falls back to `descriptionField`.

## Limitations

- Block-based layout fields (e.g. Payload's Pages template with a `layout` array of blocks) aren't flattened to Markdown automatically — use `contentToMarkdown` to serialize them.
- `contentField` must name a top-level `richText` field of the collection. Fields nested in groups, arrays or blocks aren't looked up; handle them with `contentToMarkdown`.

## License

MIT
