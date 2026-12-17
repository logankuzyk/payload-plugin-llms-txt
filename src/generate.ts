import type { SanitizedServerEditorConfig } from '@payloadcms/richtext-lexical'
import type { Payload, RichTextField } from 'payload'

import type { LlmsTxtCollectionConfig, LlmsTxtPluginOptions, LlmsTxtSettingsData } from './types.js'
import { getSettingsGlobalSlug } from './globals/LlmsTxtSettings.js'

function getFieldValue(doc: Record<string, unknown>, path: string): string | undefined {
  const value = path
    .split('.')
    .reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined), doc)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function resolveDescription(
  doc: Record<string, unknown>,
  descriptionField?: string | string[],
): string | undefined {
  if (!descriptionField) return undefined
  const paths = Array.isArray(descriptionField) ? descriptionField : [descriptionField]
  for (const path of paths) {
    const value = getFieldValue(doc, path)
    if (value) return value
  }
  return undefined
}

type LexicalNode = Record<string, unknown>

interface ResolvedEditor {
  editorConfig: SanitizedServerEditorConfig
  /** Slugs of the blocks and inline blocks that define a `jsx` converter, the only ones that export. */
  exportableBlocks: Set<string>
}

/**
 * Collects the slugs of the blocks and inline blocks of an editor config that define a `jsx`
 * converter. Payload registers a Markdown transformer only for those, every other block would
 * be exported as the literal text "Block Field".
 */
function collectExportableBlocks(editorConfig: SanitizedServerEditorConfig): Set<string> {
  const props = editorConfig.resolvedFeatureMap?.get?.('blocks')?.sanitizedServerFeatureProps as
    | { blocks?: { slug: string; jsx?: unknown }[]; inlineBlocks?: { slug: string; jsx?: unknown }[] }
    | undefined

  const slugs = new Set<string>()
  for (const block of [...(props?.blocks ?? []), ...(props?.inlineBlocks ?? [])]) {
    if (block.jsx) slugs.add(block.slug)
  }
  return slugs
}

/**
 * Returns a copy of the Lexical state without the `block` and `inlineBlock` nodes that can't be
 * exported to Markdown (see `collectExportableBlocks`). The input is not mutated.
 */
function stripUnexportableBlocks(
  data: unknown,
  exportable: Set<string>,
  onSkip: (blockType: string) => void,
): unknown {
  const walk = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    const children = (node as LexicalNode).children
    if (!Array.isArray(children)) return node
    return {
      ...(node as LexicalNode),
      children: children
        .filter((child: LexicalNode) => {
          if (child?.type !== 'block' && child?.type !== 'inlineBlock') return true
          const blockType = (child.fields as { blockType?: unknown } | undefined)?.blockType
          if (typeof blockType === 'string' && exportable.has(blockType)) return true
          onSkip(typeof blockType === 'string' ? blockType : 'unknown')
          return false
        })
        .map(walk),
    }
  }

  if (!data || typeof data !== 'object' || !('root' in data)) return data
  return { ...data, root: walk((data as { root: unknown }).root) }
}

/**
 * Resolves the Lexical editor config of the collection's `contentField`, so custom features
 * and blocks serialize. Falls back to the default editor config when the field can't be
 * found or has no Lexical editor of its own. `@payloadcms/richtext-lexical` is only loaded
 * when this is called. Failures are logged here, once, and resolve to `undefined`, so the
 * entries fall back to their description.
 */
async function resolveEditor(
  payload: Payload,
  collectionConfig: LlmsTxtCollectionConfig,
): Promise<ResolvedEditor | undefined> {
  try {
    const { editorConfigFactory } = await import('@payloadcms/richtext-lexical')

    const field = payload.collections?.[collectionConfig.slug as keyof Payload['collections']]?.config.flattenedFields?.find(
      (candidate) => candidate.name === collectionConfig.contentField && candidate.type === 'richText',
    )

    if (!field) {
      payload.logger?.warn({
        msg: `llms-full.txt: contentField "${collectionConfig.contentField}" is not a top-level richText field of "${collectionConfig.slug}", using the default editor config. Use contentToMarkdown for nested fields.`,
      })
    }

    const editorConfig =
      (field && 'editor' in field && field.editor
        ? editorConfigFactory.fromField({ field: field as RichTextField })
        : undefined) ?? (await editorConfigFactory.default({ config: payload.config }))

    return { editorConfig, exportableBlocks: collectExportableBlocks(editorConfig) }
  } catch (err) {
    payload.logger?.error({
      err,
      msg: `llms-full.txt: failed to resolve the editor config for "${collectionConfig.slug}", its entries fall back to their description`,
    })
    return undefined
  }
}

function labelFor(config: LlmsTxtCollectionConfig): string {
  if (config.label) return config.label
  const slug = config.slug.replace(/-/g, ' ')
  return slug.charAt(0).toUpperCase() + slug.slice(1)
}

async function fetchDocs(payload: Payload, config: LlmsTxtCollectionConfig, limit: number) {
  const publishedOnly = config.publishedOnly ?? true

  const result = await payload.find({
    collection: config.slug as Parameters<Payload['find']>[0]['collection'],
    overrideAccess: false,
    draft: false,
    depth: 0,
    limit,
    pagination: false,
    ...(publishedOnly
      ? {
          where: {
            _status: {
              equals: 'published',
            },
          },
        }
      : {}),
  })

  return result.docs as Record<string, unknown>[]
}

async function getSettings(
  payload: Payload,
  options: LlmsTxtPluginOptions,
): Promise<LlmsTxtSettingsData | undefined> {
  const slug = getSettingsGlobalSlug(options)
  if (!slug) return undefined

  return (await payload.findGlobal({
    slug: slug as Parameters<Payload['findGlobal']>[0]['slug'],
    depth: 0,
  })) as LlmsTxtSettingsData
}

export async function generateLlmsTxt(payload: Payload, options: LlmsTxtPluginOptions): Promise<string> {
  const settings = await getSettings(payload, options)
  if (settings?.enabled === false) return ''

  const limit = options.limitPerCollection ?? 1000
  const intro = settings?.introOverride || options.siteDescription

  const lines: string[] = [`# ${options.siteName}`, '']
  if (intro) lines.push(`> ${intro}`, '')

  for (const collectionConfig of options.collections) {
    const docs = await fetchDocs(payload, collectionConfig, limit)
    if (docs.length === 0) continue

    lines.push(`## ${labelFor(collectionConfig)}`)
    for (const doc of docs) {
      const title = getFieldValue(doc, collectionConfig.titleField ?? 'title') ?? 'Untitled'
      const url = `${options.siteURL.replace(/\/$/, '')}${collectionConfig.urlPath(doc)}`
      const description = resolveDescription(doc, collectionConfig.descriptionField)

      lines.push(description ? `- [${title}](${url}): ${description}` : `- [${title}](${url})`)
    }
    lines.push('')
  }

  return lines.join('\n').trim() + '\n'
}

export async function generateLlmsFullTxt(payload: Payload, options: LlmsTxtPluginOptions): Promise<string> {
  const settings = await getSettings(payload, options)
  if (settings?.enabled === false) return ''

  const limit = options.limitPerCollection ?? 1000
  const intro = settings?.introOverride || options.siteDescription

  const lines: string[] = [`# ${options.siteName}`, '']
  if (intro) lines.push(`> ${intro}`, '')

  for (const collectionConfig of options.collections) {
    const docs = await fetchDocs(payload, collectionConfig, limit)
    if (docs.length === 0) continue

    let editor: Promise<ResolvedEditor | undefined> | undefined
    const skippedBlocks = new Set<string>()

    for (const doc of docs) {
      const title = getFieldValue(doc, collectionConfig.titleField ?? 'title') ?? 'Untitled'
      const url = `${options.siteURL.replace(/\/$/, '')}${collectionConfig.urlPath(doc)}`

      lines.push(`## ${title}`, '', `Source: ${url}`, '')

      const richTextData = collectionConfig.contentField
        ? (doc as Record<string, unknown>)[collectionConfig.contentField]
        : undefined

      let markdown: string | undefined
      try {
        if (collectionConfig.contentToMarkdown) {
          markdown = await collectionConfig.contentToMarkdown({
            payload,
            doc,
            data: richTextData,
            collection: collectionConfig.slug,
          })
        } else if (richTextData) {
          const { convertLexicalToMarkdown } = await import('@payloadcms/richtext-lexical')
          editor ??= resolveEditor(payload, collectionConfig)
          const resolved = await editor
          if (resolved) {
            let removedBlocks = false
            const data = stripUnexportableBlocks(richTextData, resolved.exportableBlocks, (blockType) => {
              removedBlocks = true
              if (skippedBlocks.has(blockType)) return
              skippedBlocks.add(blockType)
              payload.logger?.warn({
                msg: `llms-full.txt: block "${blockType}" in "${collectionConfig.slug}" is left out of the Markdown because it has no \`jsx\` converter. Add \`jsx\` to the block, or use contentToMarkdown.`,
              })
            })
            const rootChildren = (data as { root?: { children?: unknown } } | undefined)?.root?.children
            // Lexical rejects an empty root, so when only unexportable blocks were there the description is used.
            if (!removedBlocks || !Array.isArray(rootChildren) || rootChildren.length > 0) {
              markdown = convertLexicalToMarkdown({
                data: data as Parameters<typeof convertLexicalToMarkdown>[0]['data'],
                editorConfig: resolved.editorConfig,
              })
            }
          }
        }
      } catch (err) {
        payload.logger?.error({
          err,
          msg: `llms-full.txt: failed to convert "${title}" (${collectionConfig.slug}) to Markdown`,
        })
      }

      const content =
        typeof markdown === 'string' && markdown.trim()
          ? markdown
          : resolveDescription(doc, collectionConfig.descriptionField)
      if (content) lines.push(content, '')
    }
  }

  return lines.join('\n').trim() + '\n'
}
