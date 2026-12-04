// What `/setup` shows (app/pages/setup.vue). Pure.
//
// The form for the setup code is only for a public server with no admin yet. Once there is
// one the page says so, to everyone, and offers nothing to fill in: the server would refuse
// the code anyway (410), and "Your account becomes the admin" was a false promise to whoever
// opened the address (browser tests of 3 and 4 December 2026). It never says who the admin is.

export type SetupView
  /** `/api/me` has not answered yet. */
  = | 'loading'
  /** Local mode: there is no setup. */
    | 'local'
  /** This server has an admin: nothing to enter. */
    | 'done'
  /** The code was right and nobody is signed in: sign in next. */
    | 'accepted'
  /** No admin yet: the field for the code. */
    | 'form'

export interface SetupFacts {
  /** `GET /api/me`: the mode, and whether the server still has no admin. */
  me: { mode: 'local' | 'public', setupOpen?: boolean } | null
  /** `POST /api/setup` accepted the code on this page, signed out. */
  accepted: boolean
  /** `POST /api/setup` answered 410 on this page. */
  gone: boolean
}

export function setupView({ me, accepted, gone }: SetupFacts): SetupView {
  if (!me) return 'loading'
  if (me.mode === 'local') return 'local'
  if (gone || me.setupOpen === false) return 'done'
  return accepted ? 'accepted' : 'form'
}
