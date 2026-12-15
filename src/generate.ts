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

/**
 * Resolves the Lexical editor config of the collection's `contentField`, so custom features
 * and blocks serialize. Falls back to the default editor config when the field can't be
 * found or has no Lexical editor of its own. `@payloadcms/richtext-lexical` is only loaded
 * when this is called.
 */
async function resolveEditorConfig(
  payload: Payload,
  collectionConfig: LlmsTxtCollectionConfig,
): Promise<SanitizedServerEditorConfig> {
  const { editorConfigFactory } = await import('@payloadcms/richtext-lexical')

  const field = payload.collections?.[collectionConfig.slug as keyof Payload['collections']]?.config.flattenedFields?.find(
    (candidate) => candidate.name === collectionConfig.contentField && candidate.type === 'richText',
  )

  return (
    (field && 'editor' in field && field.editor
      ? editorConfigFactory.fromField({ field: field as RichTextField })
      : undefined) ?? editorConfigFactory.default({ config: payload.config })
  )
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

    let editorConfig: Promise<SanitizedServerEditorConfig> | undefined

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
          editorConfig ??= resolveEditorConfig(payload, collectionConfig)
          markdown = convertLexicalToMarkdown({
            data: richTextData as Parameters<typeof convertLexicalToMarkdown>[0]['data'],
            editorConfig: await editorConfig,
          })
        }
      } catch (err) {
        payload.logger?.error({
          err,
          msg: `llms-full.txt: failed to convert "${title}" (${collectionConfig.slug}) to Markdown`,
        })
      }

      const content = markdown?.trim() ? markdown : resolveDescription(doc, collectionConfig.descriptionField)
      if (content) lines.push(content, '')
    }
  }

  return lines.join('\n').trim() + '\n'
}
