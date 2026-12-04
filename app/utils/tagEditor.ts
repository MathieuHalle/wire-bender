// The tag editor's state (components/TagEditor.vue), apart from its markup so it can be tested.
//
// Two rules, both from a data loss seen on 3 and 4 December 2026 (the editor was handed an
// empty list for a board that had tags, and its next add replaced them all):
//
// 1. "No tags" is something the editor only says once the server has said it. Until the
//    board's tags are read the state is `loading`, and `failed` if the read failed; in both
//    nothing can be added or removed, so a partial list is never written.
// 2. A write says what it was made from: `{ tags, base }`, `base` being the list as last read.
//    The server answers 409 with the list as it is when that differs (another tab, an
//    assistant, an admin). The one change (add or remove a tag) is then redone on that list
//    and sent once more: a tag the person never saw is never dropped.
import { ref, type Ref } from 'vue'
import { MAX_TAGS, isReservedTag } from '~core/tags'

/** What the editor knows of the board's tags. */
export type TagsState = { kind: 'loading' } | { kind: 'failed' } | { kind: 'known', tags: string[] }

/** The one thing a person does at a time. */
export type TagChange = { add: string } | { remove: string }

/** What a write answered: the list now stored, the list that was in the way (409), or a refusal. */
export type TagWrite = { ok: true, tags: string[] } | { ok: false, conflict: string[] } | { ok: false, message: string }

export interface TagEditorDeps {
  /** GET /api/boards/:id/tags. Rejects when the tags could not be read. */
  read(): Promise<string[]>
  /** PUT /api/boards/:id/tags `{ tags, base }`. Never rejects. */
  write(tags: string[], base: string[]): Promise<TagWrite>
}

/** `tags` after `change`: sorted, as the server keeps them. */
export function withTagChange(tags: readonly string[], change: TagChange): string[] {
  if ('add' in change) return tags.includes(change.add) ? [...tags] : [...tags, change.add].sort()
  return tags.filter(t => t !== change.remove)
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ')
const ownCount = (tags: readonly string[]) => tags.filter(t => !isReservedTag(t)).length

/**
 * Whether the tag field takes typing: as soon as the tags are known, and all through a save.
 * A field disabled while its change is saved loses the focus to the page, and what is typed
 * next goes to the editor's one-letter tool keys.
 */
export const tagFieldEnabled = (state: TagsState): boolean => state.kind === 'known'

export const TOO_MANY_TAGS = `A board has at most ${MAX_TAGS} tags. Remove one first.`
export const TAGS_CHANGED_ELSEWHERE = 'The tags were changed somewhere else just now. This is the list as it is; try again.'

export interface TagEditorModel {
  state: Ref<TagsState>
  saving: Ref<boolean>
  error: Ref<string | null>
  /** Reads the tags. A list already known stays on show while it is read again, and if that read fails. */
  load(): Promise<void>
  /** Forgets everything (another board): `loading` until the next `load`. */
  reset(): void
  /** Adds or removes one tag. False when nothing was written. */
  change(change: TagChange): Promise<boolean>
}

export function createTagEditor(deps: TagEditorDeps): TagEditorModel {
  const state = ref<TagsState>({ kind: 'loading' })
  const saving = ref(false)
  const error = ref<string | null>(null)
  /** Counts loads and resets: an answer to an older one is dropped. */
  let seq = 0
  /** Counts writes: a read that began before a write ended is older than what the write answered. */
  let writes = 0

  async function load() {
    const n = ++seq
    const w = writes
    if (state.value.kind === 'failed') state.value = { kind: 'loading' }
    try {
      const tags = await deps.read()
      if (n !== seq || w !== writes || saving.value) return
      state.value = { kind: 'known', tags: [...tags] }
    } catch {
      if (n === seq && state.value.kind === 'loading') state.value = { kind: 'failed' }
    }
  }

  function reset() {
    seq++
    state.value = { kind: 'loading' }
    error.value = null
  }

  async function change(c: TagChange): Promise<boolean> {
    // The whole guard: without a list from the server there is nothing to make a list from.
    if (state.value.kind !== 'known' || saving.value) return false
    const n = seq
    let base = state.value.tags
    saving.value = true
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const next = withTagChange(base, c)
        if (same(next, base)) {
          error.value = null
          return true
        }
        if ('add' in c && !isReservedTag(c.add) && ownCount(next) > MAX_TAGS) {
          error.value = TOO_MANY_TAGS
          return false
        }
        const r = await deps.write(next, base)
        writes++
        // The board changed while the write was out: its answer is not this board's.
        if (n !== seq) return false
        if (r.ok) {
          state.value = { kind: 'known', tags: [...r.tags] }
          error.value = null
          return true
        }
        if (!('conflict' in r)) {
          error.value = r.message
          return false
        }
        // Someone else changed the list: show theirs, and redo the one change on it.
        base = [...r.conflict]
        state.value = { kind: 'known', tags: base }
      }
      error.value = TAGS_CHANGED_ELSEWHERE
      return false
    } finally {
      saving.value = false
    }
  }

  return { state, saving, error, load, reset, change }
}
