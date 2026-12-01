import { useDb } from '../db'
import { publicBase } from '../utils/mode'
import { sitemap } from '../utils/sitemap'

/** `GET /sitemap.xml` (server/utils/sitemap.ts). Public mode only: local mode shares nothing, so there is none (404). */
export default defineEventHandler((event) => {
  const base = publicBase()
  if (base === null) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  setResponseHeaders(event, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=300' })
  return sitemap(useDb(), base)
})
