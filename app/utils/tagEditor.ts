// The tag editor's state (components/TagEditor.vue), apart from its markup so it can be tested.
//
// Rules, from a data loss seen on 3 and 4 December 2026 (the editor was handed an empty list
// for a board that had tags, and its next add replaced them all) and from its review:
//
// 1. "No tags" is something the editor only says once the server has said it. Until the
//    board's tags are read the state is `loading`, and `failed` if the read failed; in both
//    nothing can be added or removed, so a partial list is never written.
// 2. A write says what it was made from: `{ tags, base }`, `base` being the list as last read.
//    The server answers 409 with the list as it is when that differs (another tab, an
//    assistant, an admin). The one change (add or remove a tag) is then redone on that list
//    and sent once more: a tag the person never saw is never dropped.
// 3. Everything is of one board. Opening another board starts over; an answer that comes back
//    late for the board before is ignored, and never holds up or discards the new board's read.
// 4. What the person does while a change is being saved waits its turn and is then applied
//    to the list as the server has it by then. Nothing they did is dropped without a word.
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
  read(board: string): Promise<string[]>
  /** PUT /api/boards/:id/tags `{ tags, base }`. Never rejects. */
  write(board: string, tags: string[], base: string[]): Promise<TagWrite>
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

/**
 * What the field holds once an add it sent has settled. The field was emptied when the tag
 * was sent, so the next one can be typed at once. An add that did not go through puts its
 * text back, unless the person has typed something else meanwhile (the error names the tag).
 */
export const fieldAfterAdd = (now: string, sent: string, ok: boolean): string => (ok || now !== '' ? now : sent)

export const TOO_MANY_TAGS = `A board has at most ${MAX_TAGS} tags. Remove one first.`

/**
 * A refusal of the tags API as the editor shows it. The API's sentence ends with what a program
 * should do next ("Send the list without it."); a person in the editor sent no list, so that
 * part becomes what happened here: nothing was changed. Any other message is shown as it is.
 */
export function tagRefusal(message: string): string {
  const forPrograms = / ?Send the list without it\.$/
  return forPrograms.test(message) ? `${message.replace(forPrograms, '')} The board's tags were not changed.` : message
}
export const TAGS_CHANGED_ELSEWHERE = 'The tags were changed somewhere else just now. This is the list as it is; try again.'

/** A failed change, said with the tag it was about: the field may hold something else by now. */
const failure = (c: TagChange, why: string): string => ('add' in c ? `"${c.add}" was not added. ${why}` : `"${c.remove}" was not removed. ${why}`)

export interface TagEditorModel {
  state: Ref<TagsState>
  /** A change of this board is being saved, or waits its turn. */
  saving: Ref<boolean>
  error: Ref<string | null>
  /** Shows `board`: another board than before starts over as `loading`. Reads its tags either way. */
  open(board: string): Promise<void>
  /** Reads the open board's tags again. A list already known stays on show meanwhile, and if the read fails. */
  load(): Promise<void>
  /**
   * Adds or removes one tag of the open board. While another change is being saved it waits
   * its turn. False when nothing was written (the tags are not known, a refusal, another board opened meanwhile).
   */
  change(change: TagChange): Promise<boolean>
}

export function createTagEditor(deps: TagEditorDeps): TagEditorModel {
  const state = ref<TagsState>({ kind: 'loading' })
  const saving = ref(false)
  const error = ref<string | null>(null)

  /** The board on show, and a count that goes up each time another one is opened: an answer from an earlier count is not this board's. */
  let board: string | null = null
  let epoch = 0
  /** Counts this board's reads: only the newest one's answer is used. */
  let reads = 0
  /** Counts this board's finished writes: a read that began before one ended is older than what the write answered. */
  let writes = 0
  /** A read of this board came back too early to use (a write was out): read again once the writes settle. */
  let readAgain = false
  /** This board's changes waiting their turn. */
  let queue: { change: TagChange, done: (ok: boolean) => void }[] = []
  let running = false

  async function load() {
    const id = board
    if (id === null) return
    const at = epoch
    const n = ++reads
    const w = writes
    if (state.value.kind === 'failed') state.value = { kind: 'loading' }
    try {
      const tags = await deps.read(id)
      if (at !== epoch || n !== reads) return
      // Read while a write of this board was out: its answer may be the older list. Not shown, and read again after.
      if (running || w !== writes) {
        readAgain = true
        if (!running) void settle()
        return
      }
      state.value = { kind: 'known', tags: [...tags] }
    } catch {
      if (at === epoch && n === reads && state.value.kind === 'loading') state.value = { kind: 'failed' }
    }
  }

  /** After the writes: if the tags are not known, or a read was set aside, read them. Never left on `loading` with nothing under way. */
  async function settle() {
    if (running) return
    if (readAgain || state.value.kind !== 'known') {
      readAgain = false
      await load()
    }
  }

  function open(id: string) {
    if (id !== board) {
      // The board before: its waiting changes were for it and are let go (their callers are told), its answers ignored.
      for (const q of queue) q.done(false)
      queue = []
      board = id
      epoch++
      reads = 0
      writes = 0
      readAgain = false
      running = false
      saving.value = false
      error.value = null
      state.value = { kind: 'loading' }
    }
    return load()
  }

  /** One change, against the list as it is known now. */
  async function apply(id: string, at: number, c: TagChange): Promise<boolean> {
    // The whole guard: without a list from the server there is nothing to make a list from.
    if (state.value.kind !== 'known') return false
    let base = state.value.tags
    for (let attempt = 0; attempt < 2; attempt++) {
      const next = withTagChange(base, c)
      if (same(next, base)) return true
      if ('add' in c && !isReservedTag(c.add) && ownCount(next) > MAX_TAGS) {
        error.value = failure(c, TOO_MANY_TAGS)
        return false
      }
      const r = await deps.write(id, next, base)
      // Another board was opened while the write was out: its answer is not this board's.
      if (at !== epoch) return false
      writes++
      if (r.ok) {
        state.value = { kind: 'known', tags: [...r.tags] }
        return true
      }
      if (!('conflict' in r)) {
        error.value = failure(c, tagRefusal(r.message))
        return false
      }
      // Someone else changed the list: show theirs, and redo the one change on it.
      base = [...r.conflict]
      state.value = { kind: 'known', tags: base }
    }
    error.value = failure(c, TAGS_CHANGED_ELSEWHERE)
    return false
  }

  async function run() {
    const id = board
    const at = epoch
    if (running || id === null) return
    running = true
    saving.value = true
    // A new go: what an earlier one could not do has been read by now.
    error.value = null
    while (at === epoch && queue.length > 0) {
      const next = queue.shift()!
      next.done(await apply(id, at, next.change))
    }
    // Another board's run took over meanwhile: its flags are its own.
    if (at !== epoch) return
    running = false
    saving.value = false
    await settle()
  }

  function change(c: TagChange): Promise<boolean> {
    if (board === null || state.value.kind !== 'known') return Promise.resolve(false)
    return new Promise<boolean>((done) => {
      queue.push({ change: c, done })
      void run()
    })
  }

  return { state, saving, error, open, load, change }
}
