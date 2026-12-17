import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { generateLlmsFullTxt, generateLlmsTxt } from '../src/generate.js'
import type { LlmsTxtPluginOptions } from '../src/types.js'

const lexical = vi.hoisted(() => ({
  convertLexicalToMarkdown: vi.fn(({ data }: { data: unknown }) => `MARKDOWN(${JSON.stringify(data)})`),
  defaultEditorConfig: vi.fn(async () => ({ name: 'default' })),
  fieldEditorConfig: vi.fn(({ field }: { field: { name: string } }) => ({ name: `field:${field.name}` })),
}))

vi.mock('@payloadcms/richtext-lexical', () => ({
  convertLexicalToMarkdown: lexical.convertLexicalToMarkdown,
  editorConfigFactory: {
    default: lexical.defaultEditorConfig,
    fromField: lexical.fieldEditorConfig,
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

const postsDocs = [
  { id: '1', title: 'First Post', slug: 'first-post', meta: { description: 'About the first post' } },
  { id: '2', title: 'Second Post', slug: 'second-post' },
]

const projectsDocs = [
  {
    id: '10',
    title: 'Cool Project',
    slug: 'cool-project',
    content: { root: { children: [] } },
  },
]

function makeFakePayload({
  docsByCollection = { posts: postsDocs, projects: projectsDocs },
  global,
  collections,
  logger,
}: {
  docsByCollection?: Record<string, Record<string, unknown>[]>
  global?: Record<string, unknown>
  collections?: Record<string, unknown>
  logger?: { error: ReturnType<typeof vi.fn>; warn?: ReturnType<typeof vi.fn> }
} = {}) {
  return {
    config: {},
    collections,
    logger,
    find: vi.fn(async ({ collection, where }: { collection: string; where?: Record<string, unknown> }) => {
      const docs = docsByCollection[collection] ?? []
      // Simulate published-only filtering: our fixtures have no `_status`, so a
      // `_status: published` where-clause should exclude everything.
      const filtered = where?._status ? [] : docs
      return { docs: filtered }
    }),
    findGlobal: vi.fn(async () => global ?? {}),
  } as unknown as Payload
}

const baseOptions: LlmsTxtPluginOptions = {
  siteName: 'Test Site',
  siteDescription: 'A site for testing',
  siteURL: 'https://example.com',
  collections: [
    {
      slug: 'posts',
      descriptionField: 'meta.description',
      urlPath: (doc) => `/posts/${doc.slug}`,
      publishedOnly: false,
    },
    {
      slug: 'projects',
      contentField: 'content',
      urlPath: (doc) => `/projects/${doc.slug}`,
      publishedOnly: false,
    },
  ],
}

describe('generateLlmsTxt', () => {
  it('includes the site name, description, and grouped entries', async () => {
    const payload = makeFakePayload()
    const text = await generateLlmsTxt(payload, baseOptions)

    expect(text).toContain('# Test Site')
    expect(text).toContain('> A site for testing')
    expect(text).toContain('## Posts')
    expect(text).toContain('- [First Post](https://example.com/posts/first-post): About the first post')
    expect(text).toContain('- [Second Post](https://example.com/posts/second-post)')
    expect(text).toContain('## Projects')
    expect(text).toContain('- [Cool Project](https://example.com/projects/cool-project)')
  })

  it('excludes drafts when publishedOnly is true (default)', async () => {
    const payload = makeFakePayload()
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [{ slug: 'posts', urlPath: (doc) => `/posts/${doc.slug}` }],
    }

    const text = await generateLlmsTxt(payload, options)

    expect(text).not.toContain('First Post')
  })

  it('skips collections with no matching documents', async () => {
    const payload = makeFakePayload({ docsByCollection: { posts: [], projects: projectsDocs } })
    const text = await generateLlmsTxt(payload, baseOptions)

    expect(text).not.toContain('## Posts')
    expect(text).toContain('## Projects')
  })

  it('falls back to "Untitled" when the title field is missing', async () => {
    const payload = makeFakePayload({
      docsByCollection: { posts: [{ id: '1', slug: 'no-title' }], projects: [] },
    })
    const text = await generateLlmsTxt(payload, baseOptions)

    expect(text).toContain('- [Untitled](https://example.com/posts/no-title)')
  })

  it('returns an empty string when the settings global disables generation', async () => {
    const payload = makeFakePayload({ global: { enabled: false } })
    const options: LlmsTxtPluginOptions = { ...baseOptions, addSettingsGlobal: true }

    const text = await generateLlmsTxt(payload, options)

    expect(text).toBe('')
  })

  it('uses the settings global introOverride instead of siteDescription', async () => {
    const payload = makeFakePayload({ global: { introOverride: 'Overridden intro' } })
    const options: LlmsTxtPluginOptions = { ...baseOptions, addSettingsGlobal: true }

    const text = await generateLlmsTxt(payload, options)

    expect(text).toContain('> Overridden intro')
    expect(text).not.toContain('A site for testing')
  })
})

describe('descriptionField fallback', () => {
  const fallbackDoc = {
    id: '1',
    title: 'Fallback Post',
    slug: 'fallback-post',
    llmsDescription: 'Dedicated LLM description',
    meta: { description: 'SEO description' },
  }

  it('prefers an earlier field in the array over a later one', async () => {
    const payload = makeFakePayload({ docsByCollection: { posts: [fallbackDoc], projects: [] } })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        {
          slug: 'posts',
          descriptionField: ['llmsDescription', 'meta.description'],
          urlPath: (doc) => `/posts/${doc.slug}`,
          publishedOnly: false,
        },
      ],
    }

    const text = await generateLlmsTxt(payload, options)

    expect(text).toContain('Dedicated LLM description')
    expect(text).not.toContain('SEO description')
  })

  it('falls through to a later field when the earlier one is empty', async () => {
    const payload = makeFakePayload({
      docsByCollection: { posts: [{ id: '1', title: 'Fallback Post', slug: 'fallback-post', meta: { description: 'SEO description' } }], projects: [] },
    })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        {
          slug: 'posts',
          descriptionField: ['llmsDescription', 'meta.description'],
          urlPath: (doc) => `/posts/${doc.slug}`,
          publishedOnly: false,
        },
      ],
    }

    const text = await generateLlmsTxt(payload, options)

    expect(text).toContain('SEO description')
  })

  it('omits the description when every field in the array is empty', async () => {
    const payload = makeFakePayload({
      docsByCollection: { posts: [{ id: '1', title: 'Fallback Post', slug: 'fallback-post' }], projects: [] },
    })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        {
          slug: 'posts',
          descriptionField: ['llmsDescription', 'meta.description'],
          urlPath: (doc) => `/posts/${doc.slug}`,
          publishedOnly: false,
        },
      ],
    }

    const text = await generateLlmsTxt(payload, options)

    expect(text).toContain('- [Fallback Post](https://example.com/posts/fallback-post)')
    expect(text).not.toContain('- [Fallback Post](https://example.com/posts/fallback-post):')
  })
})

describe('generateLlmsFullTxt', () => {
  it('converts richtext content for collections with a contentField', async () => {
    const payload = makeFakePayload()
    const text = await generateLlmsFullTxt(payload, baseOptions)

    expect(text).toContain('## Cool Project')
    expect(text).toContain('Source: https://example.com/projects/cool-project')
    expect(text).toContain('MARKDOWN(')
  })

  it('falls back to the description field when no contentField is configured', async () => {
    const payload = makeFakePayload()
    const text = await generateLlmsFullTxt(payload, baseOptions)

    expect(text).toContain('## First Post')
    expect(text).toContain('About the first post')
  })
})

describe('generateLlmsFullTxt editor config', () => {
  const projectsOptions: LlmsTxtPluginOptions = {
    ...baseOptions,
    collections: [
      { slug: 'projects', contentField: 'content', urlPath: (doc) => `/projects/${doc.slug}`, publishedOnly: false },
    ],
  }
  const twoProjects = [
    { id: '10', title: 'One', slug: 'one', content: { root: 'one' } },
    { id: '11', title: 'Two', slug: 'two', content: { root: 'two' } },
  ]
  const collections = {
    projects: { config: { flattenedFields: [{ name: 'content', type: 'richText', editor: {} }] } },
  }

  it("converts with the contentField's own editor config, resolved once per collection", async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: twoProjects }, collections })

    const text = await generateLlmsFullTxt(payload, projectsOptions)

    expect(text).toContain('MARKDOWN({"root":"one"})')
    expect(text).toContain('MARKDOWN({"root":"two"})')
    expect(lexical.fieldEditorConfig).toHaveBeenCalledTimes(1)
    expect(lexical.defaultEditorConfig).not.toHaveBeenCalled()
    expect(lexical.convertLexicalToMarkdown).toHaveBeenCalledWith(
      expect.objectContaining({ editorConfig: { name: 'field:content' } }),
    )
  })

  it('falls back to the default editor config when the field is not found', async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: twoProjects }, collections: {} })

    await generateLlmsFullTxt(payload, projectsOptions)

    expect(lexical.fieldEditorConfig).not.toHaveBeenCalled()
    expect(lexical.defaultEditorConfig).toHaveBeenCalledTimes(1)
    expect(lexical.convertLexicalToMarkdown).toHaveBeenCalledWith(
      expect.objectContaining({ editorConfig: { name: 'default' } }),
    )
  })

  it('resolves each entry\'s own editor config when a collection slug is listed twice', async () => {
    const payload = makeFakePayload({
      docsByCollection: { projects: [{ id: '10', title: 'One', slug: 'one', content: { root: 'one' }, body: { root: 'body' } }] },
      collections: {
        projects: {
          config: {
            flattenedFields: [
              { name: 'content', type: 'richText', editor: {} },
              { name: 'body', type: 'richText', editor: {} },
            ],
          },
        },
      },
    })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        { slug: 'projects', contentField: 'content', urlPath: (doc) => `/projects/${doc.slug}`, publishedOnly: false },
        { slug: 'projects', contentField: 'body', urlPath: (doc) => `/projects/${doc.slug}`, publishedOnly: false },
      ],
    }

    await generateLlmsFullTxt(payload, options)

    expect(lexical.fieldEditorConfig).toHaveBeenCalledTimes(2)
    expect(lexical.fieldEditorConfig).toHaveBeenNthCalledWith(1, { field: expect.objectContaining({ name: 'content' }) })
    expect(lexical.fieldEditorConfig).toHaveBeenNthCalledWith(2, { field: expect.objectContaining({ name: 'body' }) })
    expect(lexical.convertLexicalToMarkdown).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ data: { root: 'one' }, editorConfig: { name: 'field:content' } }),
    )
    expect(lexical.convertLexicalToMarkdown).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: { root: 'body' }, editorConfig: { name: 'field:body' } }),
    )
    expect(lexical.defaultEditorConfig).not.toHaveBeenCalled()
  })

  it('falls back to the default editor config when fromField returns undefined (non-Lexical editor)', async () => {
    lexical.fieldEditorConfig.mockReturnValueOnce(undefined as never)
    const payload = makeFakePayload({ docsByCollection: { projects: twoProjects }, collections })

    const text = await generateLlmsFullTxt(payload, projectsOptions)

    expect(text).toContain('MARKDOWN({"root":"one"})')
    expect(lexical.defaultEditorConfig).toHaveBeenCalledTimes(1)
    expect(lexical.convertLexicalToMarkdown).toHaveBeenCalledWith(
      expect.objectContaining({ editorConfig: { name: 'default' } }),
    )
  })

  it('does not treat a non-richText field with the same name as the contentField', async () => {
    const payload = makeFakePayload({
      docsByCollection: { projects: twoProjects },
      collections: { projects: { config: { flattenedFields: [{ name: 'content', type: 'text' }] } } },
    })

    await generateLlmsFullTxt(payload, projectsOptions)

    expect(lexical.fieldEditorConfig).not.toHaveBeenCalled()
    expect(lexical.defaultEditorConfig).toHaveBeenCalledTimes(1)
  })
})

describe('generateLlmsFullTxt contentToMarkdown', () => {
  const doc = { id: '10', title: 'Cool Project', slug: 'cool-project', content: { root: 'x' }, summary: 'Short summary' }

  function optionsWith(
    contentToMarkdown: NonNullable<LlmsTxtPluginOptions['collections'][number]['contentToMarkdown']>,
    extra: Partial<LlmsTxtPluginOptions['collections'][number]> = {},
  ): LlmsTxtPluginOptions {
    return {
      ...baseOptions,
      collections: [
        {
          slug: 'projects',
          descriptionField: 'summary',
          urlPath: (d) => `/projects/${d.slug}`,
          publishedOnly: false,
          contentToMarkdown,
          ...extra,
        },
      ],
    }
  }

  it('uses a sync contentToMarkdown instead of the Lexical converter', async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })
    const contentToMarkdown = vi.fn(() => 'Custom **markdown**')

    const text = await generateLlmsFullTxt(payload, optionsWith(contentToMarkdown, { contentField: 'content' }))

    expect(text).toContain('Custom **markdown**')
    expect(contentToMarkdown).toHaveBeenCalledWith({
      payload,
      doc,
      data: doc.content,
      collection: 'projects',
    })
    expect(lexical.convertLexicalToMarkdown).not.toHaveBeenCalled()
    expect(lexical.defaultEditorConfig).not.toHaveBeenCalled()
  })

  it('supports an async contentToMarkdown without a contentField', async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })
    const contentToMarkdown = vi.fn(async () => 'Async markdown')

    const text = await generateLlmsFullTxt(payload, optionsWith(contentToMarkdown))

    expect(text).toContain('Async markdown')
    expect(contentToMarkdown).toHaveBeenCalledWith(expect.objectContaining({ data: undefined }))
    expect(lexical.convertLexicalToMarkdown).not.toHaveBeenCalled()
  })

  it('falls back to the description when the result is empty or whitespace', async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })

    const text = await generateLlmsFullTxt(payload, optionsWith(() => '  \n '))

    expect(text).toContain('Short summary')
  })

  it('falls back to the description when the Lexical conversion is empty', async () => {
    lexical.convertLexicalToMarkdown.mockReturnValueOnce('')
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        { slug: 'projects', descriptionField: 'summary', contentField: 'content', urlPath: (d) => `/projects/${d.slug}`, publishedOnly: false },
      ],
    }

    const text = await generateLlmsFullTxt(payload, options)

    expect(text).toContain('Short summary')
  })

  it('logs the error and falls back to the description when conversion throws', async () => {
    const logger = { error: vi.fn() }
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] }, logger })
    const err = new Error('boom')

    const text = await generateLlmsFullTxt(payload, optionsWith(() => { throw err }))

    expect(text).toContain('Short summary')
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ err }))
  })

  it('falls back to the description when conversion throws and there is no logger', async () => {
    lexical.convertLexicalToMarkdown.mockImplementationOnce(() => {
      throw new Error('Lexical error #17')
    })
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [
        { slug: 'projects', descriptionField: 'summary', contentField: 'content', urlPath: (d) => `/projects/${d.slug}`, publishedOnly: false },
      ],
    }

    const text = await generateLlmsFullTxt(payload, options)

    expect(text).toContain('Short summary')
  })
})

describe('generateLlmsFullTxt hardening', () => {
  const doc = { id: '10', title: 'Cool Project', slug: 'cool-project', content: { root: 'x' }, summary: 'Short summary' }
  const entry = { slug: 'projects', descriptionField: 'summary', urlPath: (d: Record<string, unknown>) => `/projects/${d.slug}`, publishedOnly: false }

  it('falls back to the description when contentToMarkdown returns a non-string', async () => {
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] } })
    const options: LlmsTxtPluginOptions = {
      ...baseOptions,
      collections: [{ ...entry, contentToMarkdown: (() => ['a', 'b']) as never }],
    }

    const text = await generateLlmsFullTxt(payload, options)

    expect(text).toContain('Short summary')
  })

  it('logs a config-resolution failure once and falls back to the description for every entry', async () => {
    lexical.fieldEditorConfig.mockImplementationOnce(() => {
      throw new Error('bad config')
    })
    const logger = { error: vi.fn(), warn: vi.fn() }
    const payload = makeFakePayload({
      docsByCollection: { projects: [doc, { ...doc, id: '11', slug: 'other' }] },
      collections: { projects: { config: { flattenedFields: [{ name: 'content', type: 'richText', editor: {} }] } } },
      logger,
    })
    const options: LlmsTxtPluginOptions = { ...baseOptions, collections: [{ ...entry, contentField: 'content' }] }

    const text = await generateLlmsFullTxt(payload, options)

    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(text.match(/Short summary/g)).toHaveLength(2)
  })

  it('warns when the contentField is not a top-level richText field', async () => {
    const logger = { error: vi.fn(), warn: vi.fn() }
    const payload = makeFakePayload({ docsByCollection: { projects: [doc] }, collections: {}, logger })
    const options: LlmsTxtPluginOptions = { ...baseOptions, collections: [{ ...entry, contentField: 'content' }] }

    await generateLlmsFullTxt(payload, options)

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ msg: expect.stringContaining('contentField "content"') }))
  })
})
