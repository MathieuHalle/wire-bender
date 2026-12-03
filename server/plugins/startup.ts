import { closeDb, dataDir, useDb } from '../db'
import { setupNotice } from '../utils/accounts'
import { insecureCookieWarning } from '../utils/cookieSecure'
import { schedulePurge } from '../utils/lifecycle'
import { parseTrustProxy } from '../utils/clientAddress'
import { contactEmailSetting, exploreSetting, reportEmailSetting } from '../utils/exploreSettings'
import { limitSettings } from '../utils/limits'
import { checkMode, publicBase, startupSecretProblem } from '../utils/mode'
import { previewMarkSetting } from '../utils/previewMark'

// The mode is checked before the database is opened: a wrong mode creates nothing.
// Closing it on shutdown releases the data folder's lock.
//
// Sessions (nuxt-auth-utils 0.6) are sealed with a key derived from Nuxt's `appSecret`,
// which Nitro reads from NUXT_APP_SECRET when it loads and then freezes. In public mode the
// session secret (NUXT_APP_SECRET, NUXT_SESSION_PASSWORD, or `<data>/session-secret`, made
// once by `nuxt dev`, never here) must be that value: the server does not start otherwise,
// and says what to set.
// `nuxt dev` sets it (modules/session-secret.ts). Local mode reads no session: no secret.
export default defineNitroPlugin((nitroApp) => {
  try {
    const mode = checkMode(process.env)
    // A wrong WIREBENDER_TRUST_PROXY stops the server here, not at the first visitor.
    if (mode === 'public') parseTrustProxy(process.env.WIREBENDER_TRUST_PROXY)
    // So does a wrong limit setting (WIREBENDER_MAX_BOARDS, _MAX_STORAGE_MB, _MAX_STORAGE_MB_PREMIUM, _RATE_LIMIT*). Local mode has no limits.
    if (mode === 'public') limitSettings(process.env)
    // And a wrong WIREBENDER_PREVIEW_MARK. Local mode never draws the mark.
    if (mode === 'public') previewMarkSetting(process.env)
    // And a wrong WIREBENDER_EXPLORE, WIREBENDER_REPORT_EMAIL or WIREBENDER_CONTACT_EMAIL. Local mode has neither a browse page nor public pages, nor accounts to write about.
    if (mode === 'public') {
      exploreSetting(process.env)
      reportEmailSetting(process.env)
      contactEmailSetting(process.env)
    }
    useDb()
    const problem = startupSecretProblem(mode, useRuntimeConfig().appSecret, dataDir(), process.env)
    if (problem) throw new Error(problem)
  } catch (e) {
    // Shown in the terminal too: under `nuxt dev` the error otherwise only reaches requests.
    console.error(`[wirebender] ${(e as Error).message}`)
    throw e
  }
  const mode = checkMode(process.env)
  const insecure = insecureCookieWarning(mode, process.env)
  if (insecure) console.warn(insecure)
  // Public mode with no admin yet: a new setup code at every start (the last one stops
  // working). The log is the only place it is ever shown; the database keeps its sha256.
  const notice = setupNotice(useDb(), mode, publicBase(process.env))
  if (notice) console.log(notice)
  // Trashed boards and deleted accounts past their 30 days: at start, then once a day (an
  // unref'd timer: it never keeps the process alive). Never under the test runner.
  if (!process.env.VITEST) {
    const stop = schedulePurge(useDb(), {
      log: (r) => {
        if (r.boards > 0 || r.users > 0) console.log(`[wirebender] purged ${r.boards} board(s) and ${r.users} account(s)`)
      }
    })
    nitroApp.hooks.hook('close', stop)
  }
  nitroApp.hooks.hook('close', closeDb)
})
