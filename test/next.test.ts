import type { CollectionConfig, Config, GlobalConfig, PayloadRequest, SanitizedConfig } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createCachedLlmsTxt, createLlmsTxtRouteHandler } from '../src/exports/next.js'
import type { LlmsTxtPluginOptions } from '../src/types.js'

const { revalidateTag, unstableCache, generateIndex, generateFull } = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  unstableCache: vi.fn((read: () => Promise<string>) => read),
  generateIndex: vi.fn(async () => 'index'),
  generateFull: vi.fn(async () => 'full'),
}))

vi.mock('next/cache.js', () => ({ revalidateTag, unstable_cache: unstableCache }))
vi.mock('payload', () => ({ getPayload: vi.fn(async () => ({})) }))
vi.mock('../src/generate.js', () => ({
  generateLlmsTxt: generateIndex,
  generateLlmsFullTxt: generateFull,
}))

const options: LlmsTxtPluginOptions = {
  siteName: 'Example',
  siteURL: 'https://example.com',
  enableFullText: true,
  addSettingsGlobal: 'feed-settings',
  collections: [{ slug: 'posts', urlPath: (doc) => `/posts/${doc.slug}` }],
}
const baseConfig = { secret: 'test-secret', db: {} as Config['db'] }

describe('Next.js feed cache', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses separate cache keys, a shared tag, and the configured fallback interval', async () => {
    const integration = createCachedLlmsTxt(options, { revalidate: 120 })
    const config = {} as SanitizedConfig

    const index = await integration.createLlmsTxtRouteHandler(config)()
    const full = await integration.createLlmsFullTxtRouteHandler(config)()

    expect(index.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    expect(await index.text()).toBe('index')
    expect(await full.text()).toBe('full')
    const tag = expect.stringContaining('payload-plugin-llms-txt:v1:')
    expect(unstableCache).toHaveBeenNthCalledWith(1, expect.any(Function), [tag, 'llms.txt'], {
      revalidate: 120,
      tags: [tag],
    })
    expect(unstableCache).toHaveBeenNthCalledWith(2, expect.any(Function), [tag, 'llms-full.txt'], {
      revalidate: 120,
      tags: [tag],
    })
  })

  it('invalidates both formats for configured writes while preserving existing hooks', () => {
    const integration = createCachedLlmsTxt(options)
    const existing = vi.fn()
    const other: CollectionConfig = { slug: 'users', fields: [] }
    const unrelatedGlobal: GlobalConfig = { slug: 'homepage', fields: [] }
    const input: Config = {
      ...baseConfig,
      collections: [
        { slug: 'posts', fields: [], hooks: { afterChange: [existing], afterDelete: [existing] } },
        other,
      ],
      globals: [unrelatedGlobal],
    }
    const config = integration.plugin(input) as Config
    const posts = config.collections![0]
    const settings = config.globals!.find(({ slug }) => slug === 'feed-settings')!
    const afterChange = posts.hooks!.afterChange!
    const afterDelete = posts.hooks!.afterDelete!
    const afterSettingsChange = settings.hooks!.afterChange![0]

    expect(afterChange[0]).toBe(existing)
    expect(afterDelete[0]).toBe(existing)
    expect(input.collections![0].hooks!.afterChange).toEqual([existing])
    expect(config.collections![1]).toBe(other)
    expect(config.globals![0]).toBe(unrelatedGlobal)

    const req = { context: {} }
    afterChange[1]({ req } as Parameters<(typeof afterChange)[number]>[0])
    afterDelete[1]({ req } as Parameters<(typeof afterDelete)[number]>[0])
    afterSettingsChange({ req } as Parameters<typeof afterSettingsChange>[0])

    expect(revalidateTag).toHaveBeenCalledTimes(3)
    integration.createLlmsTxtRouteHandler({} as SanitizedConfig)
    expect(unstableCache).toHaveBeenCalledWith(expect.any(Function), expect.any(Array), {
      revalidate: 3600,
      tags: [revalidateTag.mock.calls[0][0]],
    })
  })

  it('skips explicitly disabled invalidation and logs cache errors without throwing', () => {
    const integration = createCachedLlmsTxt({ ...options, addSettingsGlobal: false })
    const config = integration.plugin({
      ...baseConfig,
      collections: [{ slug: 'posts', fields: [] }],
    }) as Config
    const hook = config.collections![0].hooks!.afterChange![0]
    const warn = vi.fn()
    const req = {
      context: { disableRevalidate: true },
      payload: { logger: { warn } },
    } as unknown as PayloadRequest
    const error = new Error('No Next.js work store')

    expect(config.globals).toBeUndefined()
    hook({ req } as Parameters<typeof hook>[0])
    expect(revalidateTag).not.toHaveBeenCalled()

    revalidateTag.mockImplementationOnce(() => {
      throw error
    })
    req.context = {}
    expect(() => hook({ req } as Parameters<typeof hook>[0])).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ err: error }))
  })

  it('keeps the original route factory uncached', async () => {
    const GET = createLlmsTxtRouteHandler({} as SanitizedConfig, options)

    await GET()
    await GET()

    expect(generateIndex).toHaveBeenCalledTimes(2)
    expect(unstableCache).not.toHaveBeenCalled()
  })
})
