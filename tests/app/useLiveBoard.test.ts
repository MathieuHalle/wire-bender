// The live board store, against a fake y-websocket provider and a server doc in the test.
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { ObservableV2 } from 'lib0/observable'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { BoardFile } from '~core/schema'
import { boardToDoc, writeBoard } from '#shared/yboard'
import { createLiveBoard, NO_ACCESS, type LiveProvider, type Peer, type RoleRead } from '../../app/composables/useLiveBoard'
import { mk, trail } from '../core/helpers'

/* eslint-disable @typescript-eslint/no-explicit-any -- the fake's event map */
class FakeProvider extends ObservableV2<any> implements LiveProvider {
  readonly doc = new Y.Doc()
  readonly awareness = new Awareness(this.doc)
  wsconnected = false
  synced = false
  destroyed = false
  /** What the store sent on the socket. */
  readonly sent: Uint8Array[] = []
  ws: { send: (data: Uint8Array) => void } | null = { send: d => this.sent.push(d) }
  messageHandlers: ((encoder: encoding.Encoder, decoder: decoding.Decoder, provider: never, emitSynced: boolean, type: number) => void)[] = []

  constructor(readonly id: string) {
    super()
  }

  /** The socket opens and the server's state arrives. */
  goLive(server: Y.Doc) {
    this.wsconnected = true
    this.emit('status', [{ status: 'connected' }])
    Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(server), 'server')
    this.synced = true
    this.emit('sync', [true])
  }

  /** The server closes the socket. */
  close(code = 1006, reason = '') {
    this.wsconnected = false
    this.synced = false
    this.emit('connection-close', [{ code, reason }, this])
    this.emit('status', [{ status: 'disconnected' }])
  }

  /** The commands sent so far, decoded. */
  commands(): { op: string, id: number }[] {
    return this.sent.map((d) => {
      const dec = decoding.createDecoder(d)
      expect(decoding.readVarUint(dec)).toBe(3)
      return JSON.parse(decoding.readVarString(dec))
    })
  }

  /** The server answers a command, as y-websocket would deliver it. */
  answer(reply: { id: number, ok: boolean, reason?: string }) {
    const e = encoding.createEncoder()
    encoding.writeVarUint(e, 3)
    encoding.writeVarString(e, JSON.stringify(reply))
    const dec = decoding.createDecoder(encoding.toUint8Array(e))
    const type = decoding.readVarUint(dec)
    this.messageHandlers[type]!(encoding.createEncoder(), dec, this as never, true, type)
  }

  override destroy() {
    this.destroyed = true
    super.destroy()
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function serverDoc(board: BoardFile, state = { revision: 3, canUndo: true, canRedo: false }) {
  const doc = new Y.Doc()
  boardToDoc(doc, board)
  const map = doc.getMap('server')
  for (const [k, v] of Object.entries(state)) map.set(k, v)
  return doc
}

/** Server-side changes reach the client doc as one update. */
function push(server: Y.Doc, client: Y.Doc, change: () => void) {
  const before = Y.encodeStateVector(client)
  change()
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server, before), 'server')
}

function setup() {
  const providers: FakeProvider[] = []
  const notes: string[] = []
  const live = createLiveBoard(ref('b1'), {
    connect: (id) => {
      const p = new FakeProvider(id)
      providers.push(p)
      return p
    },
    notify: m => notes.push(m)
  })
  live.start()
  return { live, providers, notes, last: () => providers.at(-1)! }
}

const start = mk({ trails: [trail('T1', ['A1', 'A2'])] })
const withT2 = (b: BoardFile): BoardFile => ({ ...b, trails: [...b.trails, trail('T2', ['C1', 'C3'])] })

describe('useLiveBoard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('apply is refused while offline', () => {
    const { live, last } = setup()
    expect(live.status.value).toBe('connecting')
    expect(live.readOnly.value).toBe(true)
    expect(live.apply(withT2(start))).toBe(false)

    const server = serverDoc(start)
    last().goLive(server)
    expect(live.status.value).toBe('live')
    expect(live.readOnly.value).toBe(false)

    const doc = last().doc
    last().close()
    expect(live.status.value).toBe('offline')
    expect(live.readOnly.value).toBe(true)
    let writes = 0
    doc.on('update', () => writes++)
    expect(live.apply(withT2(live.board.value!))).toBe(false)
    expect(writes).toBe(0)
    // The board stays on screen while offline.
    expect(live.board.value!.trails.map(t => t.id)).toEqual(['T1'])
  })

  it('apply writes only the diff', () => {
    const { live, last } = setup()
    last().goLive(serverDoc(start))
    const changed: string[] = []
    const doc = last().doc
    for (const [name, type] of doc.share) {
      (type as Y.Map<unknown>).observe(e => changed.push(...[...e.keysChanged].map(k => `${name}:${k}`)))
    }
    const next = withT2(live.board.value!)
    expect(live.apply(next)).toBe(true)
    expect(changed).toEqual(['trails:T2'])
    expect(live.board.value).toBe(next)
  })

  it('a remote change updates board', () => {
    const { live, last } = setup()
    const server = serverDoc(start)
    last().goLive(server)
    expect(live.board.value!.trails.map(t => t.id)).toEqual(['T1'])
    push(server, last().doc, () => writeBoard(server, start, withT2(start)))
    expect(live.board.value!.trails.map(t => t.id)).toEqual(['T1', 'T2'])
  })

  it('server map drives revision, canUndo, canRedo', () => {
    const { live, last } = setup()
    const server = serverDoc(start)
    last().goLive(server)
    expect([live.revision.value, live.canUndo.value, live.canRedo.value]).toEqual([3, true, false])
    push(server, last().doc, () => {
      const map = server.getMap('server')
      server.transact(() => {
        map.set('revision', 4)
        map.set('canUndo', false)
        map.set('canRedo', true)
      })
    })
    expect([live.revision.value, live.canUndo.value, live.canRedo.value]).toEqual([4, false, true])
  })

  it('every reconnect gets a fresh doc; 4400 shows the reason; 4404 stops', async () => {
    const { live, providers, notes, last } = setup()
    last().goLive(serverDoc(start))
    const first = last()

    first.close(1006)
    expect(first.destroyed).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(providers).toHaveLength(2)
    expect(last().doc).not.toBe(first.doc)
    expect(live.status.value).toBe('connecting')

    last().goLive(serverDoc(start))
    last().close(4400, 'trails.T9: bad hole')
    expect(notes).toEqual(['trails.T9: bad hole'])
    await vi.advanceTimersByTimeAsync(3000)
    expect(providers).toHaveLength(3)

    last().close(4404, 'no such board')
    await vi.advanceTimersByTimeAsync(3000)
    expect(providers).toHaveLength(3)
    expect(live.missing.value).toBe(true)
    expect(live.status.value).toBe('offline')
  })

  it('undo and redo are commands on the socket, and say why when there is nothing to do', async () => {
    const { live, notes, last } = setup()
    last().goLive(serverDoc(start))
    const undone = live.undo()
    const redone = live.redo()
    const [u, r] = last().commands()
    expect([u!.op, r!.op]).toEqual(['undo', 'redo'])
    expect(u!.id).not.toBe(r!.id)
    last().answer({ id: u!.id, ok: true })
    last().answer({ id: r!.id, ok: false, reason: 'nothing to redo' })
    await undone
    await redone
    expect(notes).toEqual(['nothing to redo'])
  })

  it('a command still waiting when the socket closes is reported', async () => {
    const { live, notes, last } = setup()
    last().goLive(serverDoc(start))
    const undone = live.undo()
    last().close()
    await undone
    expect(notes).toEqual(['undo may not have reached the server; check the history'])
  })

  it('closing on purpose (unmount, another board) reports no waiting command', async () => {
    const id = ref('b1')
    const providers: FakeProvider[] = []
    const notes: string[] = []
    const live = createLiveBoard(id, {
      connect: (b) => {
        const p = new FakeProvider(b)
        providers.push(p)
        return p
      },
      notify: m => notes.push(m)
    })
    live.start()
    providers.at(-1)!.goLive(serverDoc(start))
    const first = live.undo()
    id.value = 'b2'
    await nextTick()
    await first
    expect(providers).toHaveLength(2)
    providers.at(-1)!.goLive(serverDoc(start))
    const second = live.redo()
    live.stop()
    await second
    expect(notes).toEqual([])
  })

  it('undo and redo do nothing, and send nothing, while read-only', async () => {
    const { live, last } = setup()
    expect(live.readOnly.value).toBe(true)
    await live.undo()
    await live.redo()
    expect(last().sent).toEqual([])
  })

  it('a new id resets the board, the revision and the undo state', async () => {
    const id = ref('b1')
    const providers: FakeProvider[] = []
    const live = createLiveBoard(id, {
      connect: (b) => {
        const p = new FakeProvider(b)
        providers.push(p)
        return p
      },
      notify: () => {}
    })
    live.start()
    providers.at(-1)!.goLive(serverDoc(start, { revision: 4, canUndo: true, canRedo: true }))
    expect(live.revision.value).toBe(4)
    expect(live.canUndo.value).toBe(true)
    id.value = 'b2'
    await nextTick()
    expect(live.board.value).toBeNull()
    expect(live.revision.value).toBe(0)
    expect(live.canUndo.value).toBe(false)
    expect(live.canRedo.value).toBe(false)
  })

  it('peers come from awareness; the local user is "Local · This computer"', () => {
    const { live, last } = setup()
    last().goLive(serverDoc(start))
    const local = last().awareness.getLocalState() as { user: { name: string, color: string } }
    expect(local.user.name).toBe('Local · This computer')
    expect(local.user.color).toMatch(/^#[0-9a-f]{6}$/)

    const other = new Awareness(new Y.Doc())
    other.setLocalStateField('user', { name: 'Local · Tablet', color: '#123456' })
    applyAwarenessUpdate(last().awareness, encodeAwarenessUpdate(other, [other.clientID]), 'remote')
    expect(live.peers.value).toEqual([{ name: 'Local · Tablet', color: '#123456' }])
  })

  it('a token in presence is a token, with no avatar', () => {
    const { live, last } = setup()
    last().goLive(serverDoc(start))
    const token = new Awareness(new Y.Doc())
    token.setLocalStateField('user', { name: 'Claude', kind: 'token', avatar: 'https://avatars.githubusercontent.com/u/1' })
    applyAwarenessUpdate(last().awareness, encodeAwarenessUpdate(token, [token.clientID]), 'remote')
    expect(live.peers.value).toEqual([{ name: 'Claude', color: '#64748b', kind: 'token' }])
    token.destroy()
  })

  it('setDevice names this device in presence, now and after a reconnect', () => {
    const { live, last, providers } = setup()
    last().goLive(serverDoc(start))
    live.setDevice('Bench tablet')
    const name = () => (last().awareness.getLocalState() as { user: { name: string } }).user.name
    expect(name()).toBe('Local · Bench tablet')
    last().close()
    vi.advanceTimersByTime(3000)
    expect(providers).toHaveLength(2)
    expect(name()).toBe('Local · Bench tablet')
  })

  it('close 4401 (unpaired) calls unpaired and stops reconnecting', () => {
    const providers: FakeProvider[] = []
    let unpaired = 0
    const live = createLiveBoard(ref('b1'), {
      connect: (id) => {
        const p = new FakeProvider(id)
        providers.push(p)
        return p
      },
      notify: () => {},
      unpaired: () => unpaired++
    })
    live.start()
    providers[0]!.goLive(serverDoc(start))
    providers[0]!.close(4401, 'device unpaired')
    vi.advanceTimersByTime(10_000)
    expect(unpaired).toBe(1)
    expect(providers).toHaveLength(1)
    expect(live.status.value).toBe('offline')
  })
})

describe('useLiveBoard roles', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const meta = (role: 'owner' | 'edit' | 'view') => ({ role, name: 'B', owner: { name: 'Ada' }, signInToEdit: false, forkedFrom: null })

  /** A store whose role reads come from `reads`, one per call (the last repeats). */
  function withRoles(reads: RoleRead[]) {
    const providers: FakeProvider[] = []
    const notes: string[] = []
    const asked: string[] = []
    const live = createLiveBoard(ref('k1'), {
      connect: (id) => {
        const p = new FakeProvider(id)
        providers.push(p)
        return p
      },
      notify: m => notes.push(m),
      readRole: async (id) => {
        asked.push(id)
        return reads[Math.min(asked.length - 1, reads.length - 1)]!
      }
    })
    live.start()
    return { live, providers, notes, asked, last: () => providers.at(-1)! }
  }

  it('reads the role before it connects', async () => {
    const { live, providers, asked } = withRoles([{ ok: true, info: meta('edit') }])
    expect(providers).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual(['k1'])
    expect(providers).toHaveLength(1)
    expect(live.role.value).toBe('edit')
    expect(live.meta.value).toMatchObject({ owner: { name: 'Ada' } })
  })

  it('a view client never writes: no edits, no undo or redo on the socket', async () => {
    const { live, last } = withRoles([{ ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.readOnly.value).toBe(false)
    expect(live.canEdit.value).toBe(false)
    let writes = 0
    last().doc.on('update', () => writes++)
    expect(live.apply(withT2(live.board.value!))).toBe(false)
    await live.undo()
    await live.redo()
    expect(writes).toBe(0)
    expect(last().sent).toEqual([])
  })

  it('4403 reconnects once, then stops on 4404', async () => {
    const { live, providers, asked, last } = withRoles([{ ok: true, info: meta('edit') }, { ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.canEdit.value).toBe(true)

    // Access changed: a fresh connection, with the role read again.
    const first = last()
    first.close(4403, 'access changed')
    expect(first.destroyed).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toEqual(['k1', 'k1'])
    expect(providers).toHaveLength(2)
    expect(last().doc).not.toBe(first.doc)
    expect(live.role.value).toBe('view')

    // Still denied: it says so and stops.
    last().close(4404, 'no such board')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(providers).toHaveLength(2)
    expect(asked).toHaveLength(2)
    expect(live.noAccess.value).toBe(true)
    expect(live.missing.value).toBe(false)
    expect(live.status.value).toBe('offline')
    expect(NO_ACCESS).toBe('You no longer have access to this board.')
  })

  it('a second 4403 in a row stops; one after a good sync reconnects again', async () => {
    const { live, providers, last } = withRoles([{ ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    last().close(4403)
    await vi.advanceTimersByTimeAsync(0)
    expect(providers).toHaveLength(2)
    // Synced again: a later sharing change gets its own reconnect.
    last().goLive(serverDoc(start))
    last().close(4403)
    await vi.advanceTimersByTimeAsync(0)
    expect(providers).toHaveLength(3)
    // Denied before it ever syncs: stop.
    last().close(4403)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(providers).toHaveLength(3)
    expect(live.noAccess.value).toBe(true)
  })

  it('a role read that finds the board gone after 4403 stops with no access; a password asks for it', async () => {
    const gone = withRoles([{ ok: true, info: meta('view') }, { ok: false, reason: 'missing' }])
    await vi.advanceTimersByTimeAsync(0)
    gone.last().goLive(serverDoc(start))
    gone.last().close(4403)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(gone.providers).toHaveLength(1)
    expect(gone.live.noAccess.value).toBe(true)
    expect(gone.live.missing.value).toBe(false)

    const locked = withRoles([{ ok: false, reason: 'password' }, { ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    expect(locked.providers).toHaveLength(0)
    expect(locked.live.needsPassword.value).toBe(true)
    // Unlocked: read again and connect.
    locked.live.retry()
    await vi.advanceTimersByTimeAsync(0)
    expect(locked.live.needsPassword.value).toBe(false)
    expect(locked.providers).toHaveLength(1)
  })

  // Two-account browser test, 2026-12-03, "Not tested": the owner changes the link while a visitor has the board open.
  it('the link goes private (or to the trash) while open: the page stops on "no access", nothing connects again', async () => {
    const { live, providers, last } = withRoles([{ ok: true, info: meta('view') }, { ok: false, reason: 'missing' }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.board.value).not.toBeNull()
    last().close(4403, 'access changed')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(live.noAccess.value).toBe(true)
    expect(live.status.value).toBe('offline')
    expect(live.canEdit.value).toBe(false)
    expect(providers).toHaveLength(1)
    expect(providers[0]!.destroyed).toBe(true)
  })

  it('a password is added while open: the page asks for it, and connects again once it is entered', async () => {
    const { live, providers, last } = withRoles([{ ok: true, info: meta('view') }, { ok: false, reason: 'password' }, { ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    last().close(4403, 'access changed')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(live.needsPassword.value).toBe(true)
    expect(live.noAccess.value).toBe(false)
    expect(live.status.value).toBe('offline')
    expect(providers).toHaveLength(1)
    live.retry()
    await vi.advanceTimersByTimeAsync(0)
    expect(live.needsPassword.value).toBe(false)
    expect(providers).toHaveLength(2)
  })

  it('View to Edit and back while open: the tools follow the role, each time on a fresh connection', async () => {
    const { live, providers, last } = withRoles([{ ok: true, info: meta('view') }, { ok: true, info: meta('edit') }, { ok: true, info: meta('view') }])
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.canEdit.value).toBe(false)
    last().close(4403, 'access changed')
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.role.value).toBe('edit')
    expect(live.canEdit.value).toBe(true)
    last().close(4403, 'access changed')
    await vi.advanceTimersByTimeAsync(0)
    last().goLive(serverDoc(start))
    expect(live.role.value).toBe('view')
    expect(live.canEdit.value).toBe(false)
    expect(live.noAccess.value).toBe(false)
    expect(providers).toHaveLength(3)
  })

  it('an unknown key is missing; a failed role read tries again', async () => {
    const unknown = withRoles([{ ok: false, reason: 'missing' }])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(unknown.live.missing.value).toBe(true)
    expect(unknown.asked).toHaveLength(1)

    const flaky = withRoles([{ ok: false, reason: 'error' }, { ok: true, info: meta('owner') }])
    await vi.advanceTimersByTimeAsync(0)
    expect(flaky.providers).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(3000)
    expect(flaky.providers).toHaveLength(1)
  })

  it('presence carries the name and avatar it is given', () => {
    const { live, last } = setup()
    live.setPresence('Guest')
    expect((last().awareness.getLocalState() as { user: Peer }).user).toMatchObject({ name: 'Guest' })
    live.setPresence('Ada', 'https://avatars.githubusercontent.com/u/1')
    expect((last().awareness.getLocalState() as { user: Peer }).user).toMatchObject({ name: 'Ada', avatar: 'https://avatars.githubusercontent.com/u/1' })
  })
})
