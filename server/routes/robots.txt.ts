import { checkMode, publicBase } from '../utils/mode'
import { robotsTxt } from '../utils/robots'

/** `GET /robots.txt` (server/utils/robots.ts). */
export default defineEventHandler((event) => {
  setResponseHeaders(event, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' })
  return robotsTxt(checkMode(), publicBase())
})
