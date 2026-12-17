import type { Payload } from 'payload'

export interface LlmsTxtCollectionConfig {
  /** Collection slug, e.g. 'posts' */
  slug: string
  /** Field to use as the entry title. @default 'title' */
  titleField?: string
  /**
   * Dot-path field (e.g. 'meta.description'), or an ordered list of fallback fields,
   * used as the entry description. When given an array, the first field with a
   * non-empty value wins — e.g. ['llmsDescription', 'meta.description'].
   */
  descriptionField?: string | string[]
  /**
   * Name of a richText field to convert to Markdown for llms-full.txt.
   * Omit for collections without a single richText field (e.g. block-based layouts) —
   * those entries still appear in the index, just without full-text content.
   * Converted with the field's own Lexical editor config, so custom features are supported. Blocks
   * are exported only when they define a `jsx` converter; use `contentToMarkdown` for the rest.
   */
  contentField?: string
  /**
   * Custom Markdown for llms-full.txt, used instead of the built-in Lexical conversion.
   * Runs for every document, with or without `contentField` — use it to serialize custom
   * blocks, combine several fields, or handle block-based layouts. `data` is the value of
   * `contentField` (`undefined` when it's not set). An empty result falls back to `descriptionField`.
   */
  contentToMarkdown?: (args: {
    payload: Payload
    doc: Record<string, unknown>
    data: unknown
    collection: string
  }) => string | Promise<string>
  /** Build the public URL for a document. */
  urlPath: (doc: Record<string, unknown>) => string
  /**
   * Only include documents with `_status: 'published'`.
   * Set to false for collections without drafts/versions enabled.
   * @default true
   */
  publishedOnly?: boolean
  /** Label used for this collection's section heading. Defaults to a capitalized slug. */
  label?: string
}

export interface LlmsTxtPluginOptions {
  collections: LlmsTxtCollectionConfig[]
  siteName: string
  siteDescription?: string
  siteURL: string
  /** Also generate llms-full.txt with full Markdown content inline. @default false */
  enableFullText?: boolean
  /**
   * Add an admin-editable Global for the intro copy and per-collection toggles.
   * Pass a string to customize the Global's slug. @default false
   */
  addSettingsGlobal?: boolean | string
  /** Max documents fetched per collection. @default 1000 */
  limitPerCollection?: number
}

export interface LlmsTxtSettingsData {
  enabled?: boolean | null
  introOverride?: string | null
}
