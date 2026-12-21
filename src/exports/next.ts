import { createHash } from 'node:crypto'
import { revalidateTag, unstable_cache } from 'next/cache.js'
import type { PayloadRequest, Plugin, SanitizedConfig } from 'payload'
import { getPayload } from 'payload'

import type { LlmsTxtPluginOptions } from '../types.js'
import { generateLlmsFullTxt, generateLlmsTxt } from '../generate.js'
import { getSettingsGlobalSlug } from '../globals/LlmsTxtSettings.js'
import { llmsTxtPlugin } from '../plugin.js'

type ConfigInput = SanitizedConfig | Promise<SanitizedConfig>

const TEXT_HEADERS = { 'Content-Type': 'text/plain; charset=utf-8' }

type Generate = typeof generateLlmsTxt

function textRoute(read: () => Promise<string>) {
  return async function GET() {
    return new Response(await read(), { headers: TEXT_HEADERS })
  }
}

function readFeed(config: ConfigInput, options: LlmsTxtPluginOptions, generate: Generate) {
  return async () => generate(await getPayload({ config }), options)
}

/**
 * Creates a Next.js Route Handler for llms.txt. Place at `app/llms.txt/route.ts`
 * (or `app/(frontend)/llms.txt/route.ts` in a route-grouped app) so it's served
 * from the site root, e.g.:
 *
 * ```ts
 * import config from '@payload-config'
 * import { createLlmsTxtRouteHandler } from 'payload-plugin-llms-txt/next'
 * export const GET = createLlmsTxtRouteHandler(config, options)
 * ```
 */
export function createLlmsTxtRouteHandler(config: ConfigInput, options: LlmsTxtPluginOptions) {
  return textRoute(readFeed(config, options, generateLlmsTxt))
}

/** Same as {@link createLlmsTxtRouteHandler}, for `app/llms-full.txt/route.ts`. */
export function createLlmsFullTxtRouteHandler(config: ConfigInput, options: LlmsTxtPluginOptions) {
  return textRoute(readFeed(config, options, generateLlmsFullTxt))
}

export interface LlmsTxtCacheOptions {
  /** Time in seconds before Next.js revalidates on a subsequent request. @default 3600 */
  revalidate?: number
}

/** Registers invalidation hooks and creates cached Next.js route handlers with the same options. */
export function createCachedLlmsTxt(
  options: LlmsTxtPluginOptions,
  { revalidate = 3600 }: LlmsTxtCacheOptions = {},
) {
  if (!Number.isSafeInteger(revalidate) || revalidate <= 0) {
    throw new RangeError('llms.txt cache revalidate must be a positive integer in seconds')
  }

  const site = createHash('sha256').update(options.siteURL.replace(/\/$/, '')).digest('hex')
  const tag = `payload-plugin-llms-txt:v1:${site}`
  const collections = new Set(options.collections.map(({ slug }) => slug))
  const settingsSlug = getSettingsGlobalSlug(options)
  const basePlugin = llmsTxtPlugin(options)

  // Next.js 15 queues invalidation in the route's work store. Standalone Payload
  // scripts have no work store and can recover via time-based revalidation.
  const invalidate = ({ req }: { req: PayloadRequest }) => {
    if (req.context.disableRevalidate) return
    try {
      revalidateTag(tag)
    } catch (error) {
      req.payload.logger.warn({ err: error, msg: 'Could not invalidate the llms.txt cache' })
    }
  }

  const plugin: Plugin = (incoming) => {
    const config = basePlugin(incoming)
    return {
      ...config,
      collections: config.collections?.map((collection) =>
        collections.has(collection.slug)
          ? {
              ...collection,
              hooks: {
                ...collection.hooks,
                afterChange: [...(collection.hooks?.afterChange ?? []), invalidate],
                afterDelete: [...(collection.hooks?.afterDelete ?? []), invalidate],
              },
            }
          : collection,
      ),
      globals: settingsSlug
        ? config.globals?.map((global) =>
            global.slug === settingsSlug
              ? {
                  ...global,
                  hooks: {
                    ...global.hooks,
                    afterChange: [...(global.hooks?.afterChange ?? []), invalidate],
                  },
                }
              : global,
          )
        : config.globals,
    }
  }

  const cachedRoute = (config: ConfigInput, format: string, generate: Generate) =>
    textRoute(
      unstable_cache(readFeed(config, options, generate), [tag, format], {
        revalidate,
        tags: [tag],
      }),
    )

  return {
    plugin,
    createLlmsTxtRouteHandler: (config: ConfigInput) =>
      cachedRoute(config, 'llms.txt', generateLlmsTxt),
    createLlmsFullTxtRouteHandler: (config: ConfigInput) =>
      cachedRoute(config, 'llms-full.txt', generateLlmsFullTxt),
  }
}
