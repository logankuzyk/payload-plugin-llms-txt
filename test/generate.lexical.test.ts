// Runs against the real @payloadcms/richtext-lexical (no mock), unlike generate.test.ts.
import { buildConfig } from 'payload'
import type { Payload } from 'payload'
import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { generateLlmsFullTxt } from '../src/generate.js'
import type { LlmsTxtPluginOptions } from '../src/types.js'

const withJsx = {
  slug: 'withJsx',
  fields: [{ name: 'text', type: 'text' as const }],
  jsx: {
    export: ({ fields }: { fields: Record<string, unknown> }) => ({ props: { text: fields.text } }),
    import: () => false as const,
  },
}
const noJsx = { slug: 'noJsx', fields: [{ name: 'text', type: 'text' as const }] }
const inlineNoJsx = { slug: 'inlineNoJsx', fields: [{ name: 'text', type: 'text' as const }] }

const text = (value: string) => ({ type: 'text', version: 1, text: value, format: 0, mode: 'normal', style: '', detail: 0 })
const paragraph = (...children: unknown[]) => ({ type: 'paragraph', version: 1, direction: 'ltr', format: '', indent: 0, children })
const block = (blockType: string) => ({
  type: 'block',
  version: 2,
  format: '',
  fields: { id: `b-${blockType}`, blockType, blockName: '', text: `hello ${blockType}` },
})
const inlineBlock = (blockType: string) => ({
  type: 'inlineBlock',
  version: 1,
  fields: { id: `i-${blockType}`, blockType, text: `hello ${blockType}` },
})
const lexicalDoc = (...children: unknown[]) => ({
  root: { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0, children },
})

const options: LlmsTxtPluginOptions = {
  siteName: 'Test Site',
  siteURL: 'https://example.com',
  collections: [
    {
      slug: 'pages',
      contentField: 'content',
      descriptionField: 'summary',
      urlPath: (doc) => `/${doc.slug}`,
      publishedOnly: false,
    },
  ],
}

let flattenedFields: unknown[]

beforeAll(async () => {
  const config = await buildConfig({
    secret: 'test',
    // Only the config is sanitized here, no database is ever used.
    db: { init: () => ({}), defaultIDType: 'text' } as never,
    editor: lexicalEditor({}),
    collections: [
      {
        slug: 'pages',
        fields: [
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({
              features: ({ defaultFeatures }) => [
                ...defaultFeatures,
                BlocksFeature({ blocks: [withJsx, noJsx], inlineBlocks: [inlineNoJsx] }),
              ],
            }),
          },
        ],
      },
    ],
  })

  flattenedFields = config.collections[0].flattenedFields
  fakeConfig = config
})

let fakeConfig: unknown

function makePayload(content: unknown) {
  const logger = { error: vi.fn(), warn: vi.fn() }
  const payload = {
    config: fakeConfig,
    collections: { pages: { config: { flattenedFields } } },
    logger,
    find: vi.fn(async () => ({
      docs: [{ id: '1', title: 'Page', slug: 'page', summary: 'Page summary', content }],
    })),
  } as unknown as Payload
  return { payload, logger }
}

describe('generateLlmsFullTxt with the real Lexical converter', () => {
  it('converts plain text', async () => {
    const { payload } = makePayload(lexicalDoc(paragraph(text('Just text'))))

    expect(await generateLlmsFullTxt(payload, options)).toContain('Just text')
  })

  it('exports a block that defines jsx', async () => {
    const { payload, logger } = makePayload(lexicalDoc(paragraph(text('Before')), block('withJsx'), paragraph(text('After'))))

    const out = await generateLlmsFullTxt(payload, options)

    expect(out).toContain('Before')
    expect(out).toContain('<withJsx text="hello withJsx"/>')
    expect(out).toContain('After')
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('leaves out a block without jsx, keeps the surrounding text, and warns once', async () => {
    const data = lexicalDoc(
      paragraph(text('Before')),
      block('noJsx'),
      block('noJsx'),
      paragraph(text('After')),
    )
    const { payload, logger } = makePayload(data)

    const out = await generateLlmsFullTxt(payload, options)

    expect(out).not.toContain('Block Field')
    expect(out).toContain('Before')
    expect(out).toContain('After')
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ msg: expect.stringContaining('noJsx') }))
    // The stored document is not mutated.
    expect(data.root.children).toHaveLength(4)
  })

  it('leaves out an inline block without jsx', async () => {
    const { payload } = makePayload(lexicalDoc(paragraph(text('Before '), inlineBlock('inlineNoJsx'), text(' after'))))

    const out = await generateLlmsFullTxt(payload, options)

    expect(out).not.toContain('Block Field')
    expect(out).toContain('Before')
    expect(out).toContain('after')
  })

  it('falls back to the description when only blocks without jsx remain', async () => {
    const { payload } = makePayload(lexicalDoc(block('noJsx')))

    const out = await generateLlmsFullTxt(payload, options)

    expect(out).not.toContain('Block Field')
    expect(out).toContain('Page summary')
  })
})
