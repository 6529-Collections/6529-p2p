import test from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { recover } from '../src/recover.mjs'
import { b64, digest, enc, parse } from '../src/direct.mjs'

// Two paired public clients. The disk and the mailboxes are in memory and
// survive a crash. Every save and mailbox request is a numbered step. A fault
// can hit any of them.
const algo = { name: 'ECDSA', namedCurve: 'P-256' }
const { subtle } = crypto
let world
const sealed = (id, iv) => ({
  name: 'AES-GCM',
  iv,
  additionalData: enc(['wave-lab-public-' + id, 'offline-v1']),
})
async function load(id) {
  const { key, iv, cipher } = world.disk[id]
  const clear = await subtle.decrypt(sealed(id, iv), key, cipher)
  return parse(new TextDecoder().decode(clear))[0]
}
async function start(fault = () => null) {
  world = { disk: [], mail: [new Map(), new Map()], steps: 0, fault }
  const pairs = await Promise.all(
    [0, 1].map(() => subtle.generateKey(algo, false, ['sign', 'verify'])),
  )
  const cards = await Promise.all(
    pairs.map(async (p) => b64(await subtle.exportKey('raw', p.publicKey))),
  )
  const tip = await digest(['pair', cards])
  for (const id of [0, 1]) {
    const key = await subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const state = {
      g: '0x' + tip,
      own: cards[id],
      remote: cards[1 - id],
      seq: 0,
      tip,
      pending: null,
      received: null,
    }
    const cipher = await subtle.encrypt(
      sealed(id, iv),
      key,
      enc([state, null, null]),
    )
    const signing = pairs[id].privateKey
    world.disk[id] = { version: 1, key, signing, iv, cipher }
  }
}
// A crashed client never hears back. Its pending call stays open for good.
const never = () => new Promise(() => {})
function crash() {
  world.crashed()
  return never()
}
async function mailbox(id, { op, box, packet }) {
  const fault = world.fault(world.steps++, op)
  if (fault === 'crash before') return crash()
  if (fault === 'lost') throw Error('offline')
  if (fault === 'unavailable') return fault
  let result
  if (op === 'put') {
    const { pending, received } = await load(id)
    assert(
      [pending?.packet, received?.ack].some((x) =>
        isDeepStrictEqual(x, packet),
      ),
      'sent before it was saved',
    )
    const target = world.mail[1 - id]
    result = target.has(box) ? 'duplicate' : 'stored'
    if (target.has(box)) assert.deepEqual(packet, target.get(box))
    target.set(box, packet)
  } else if (op === 'get') result = world.mail[id].get(box) ?? null
  else {
    assert.deepEqual(packet, world.mail[id].get(box))
    world.mail[id].delete(box)
    result = 'removed'
  }
  if (fault === 'crash after') return crash()
  if (fault === 'answer lost') throw Error('offline')
  return result
}
function database(id) {
  const reply = (r, result) => {
    r.result = result
    queueMicrotask(() => r.onsuccess?.({ target: r }))
    return r
  }
  return {
    close() {},
    transaction(_, mode) {
      let next
      const tx = { objectStore: () => store, abort: () => (next = null) }
      const store = {
        put: (value) => (next = value),
        get: () => {
          if (mode === 'readwrite') setImmediate(commit)
          return reply({}, world.disk[id])
        },
      }
      function commit() {
        const fault = next && world.fault(world.steps++, 'save')
        if (fault === 'crash before') return crash()
        if (!next || fault === 'full') return tx.onabort()
        world.disk[id] = next
        if (fault === 'crash after') return crash()
        tx.oncomplete()
      }
      return tx
    },
  }
}
globalThis.RTCPeerConnection = class {
  createDataChannel = (label) => ({
    label,
    ordered: true,
    maxRetransmits: null,
    maxPacketLifeTime: null,
    addEventListener() {},
    close() {},
  })
  close() {}
}
async function open(id) {
  globalThis.indexedDB = {
    open() {
      const r = { result: database(id) }
      queueMicrotask(() => r.onsuccess())
      return r
    },
  }
  return recover('public', id, true)
}
// Runs one call. The two clients take turns, so one mailbox route is enough.
async function call(peers, id, method) {
  peers[id] ??= await open(id)
  globalThis.fetch = async (_, { body }) =>
    Response.json(await mailbox(id, parse(body)))
  const stopped = new Promise((resolve) => {
    world.crashed = () => resolve('crashed')
  })
  const result = await Promise.race([peers[id][method](), stopped])
  if (result === 'crashed') peers[id] = null
  return result
}
// Both applications restart. From here on nothing fails: they retry what is
// pending, answer or read. Then both sides must hold the same history. A retry
// can leave a copy of a saved receipt in a mailbox, but never a message.
async function finish(goal) {
  world.fault = () => null
  const peers = []
  for (let round = 0; round < 6; round++)
    for (const id of [0, 1]) {
      const { seq, pending, cleanup } = await load(id)
      const own = seq % 2 === id && seq < goal
      const steps = cleanup
        ? ['reconcile']
        : pending
          ? ['receive', 'confirmRead', 'flush']
          : own
            ? ['receive', 'enqueue', 'flush']
            : ['receive']
      for (const step of steps) {
        const result = await call(peers, id, step).catch((e) =>
          assert.match(e.message, /^(missing|order|pending)$/),
        )
        // The receipt was there. Another copy of the body would only produce
        // a second receipt that nobody collects.
        if (step === 'confirmRead' && result) break
      }
    }
  const [a, b] = [await load(0), await load(1)]
  assert.deepEqual([a.seq, b.seq], [goal, goal])
  assert.equal(a.tip, b.tip)
  for (const [id, reader] of [b, a].entries())
    for (const packet of world.mail[id].values())
      assert.deepEqual(packet, reader.received.ack)
}

const saves = (kind) => (_, op) => (op === 'save' ? kind : null)

test('A sender stops after a failed save and sends nothing', async () => {
  await start(saves('full'))
  const peers = []
  await assert.rejects(call(peers, 0, 'enqueue'), /state-conflict/)
  await assert.rejects(call(peers, 0, 'flush'), /closed/)
  await assert.rejects(call(peers, 0, 'probe'), /closed/)
  assert.equal(world.mail[1].size, 0)
  await finish(1)
})

test('A reader stops after a failed save and sends no receipt', async () => {
  await start()
  const peers = []
  await call(peers, 0, 'enqueue')
  await call(peers, 0, 'flush')
  world.fault = saves('full')
  await assert.rejects(call(peers, 1, 'receive'), /state-conflict/)
  for (let i = 0; i < 3; i++)
    await assert.rejects(call(peers, 1, 'receive'), /closed/)
  assert.deepEqual([world.mail[0].size, world.mail[1].size], [0, 1])
  await finish(1)
})

for (const queued of [false, true])
  test(
    'A reader sends an expired receipt again ' +
      (queued ? 'beside a queued reply' : 'before it replies'),
    async () => {
      await start()
      const peers = []
      for (const step of ['enqueue', 'flush']) await call(peers, 0, step)
      // Nothing has arrived here yet, so there is no receipt to repeat.
      await assert.rejects(call(peers, 0, 'receive'), /pending/)
      await call(peers, 1, 'receive')
      if (queued)
        for (const step of ['enqueue', 'flush']) await call(peers, 1, step)
      const tip = (await load(1)).pending?.tip
      world.mail.forEach((m) => m.clear())
      await call(peers, 0, 'flush')
      await call(peers, 1, 'receive')
      assert.equal((await call(peers, 0, 'confirmRead')).next, 1)
      assert.equal((await load(1)).pending?.tip, tip)
      await finish(2)
      if (queued) assert.equal((await load(0)).tip, tip)
    },
  )

test('A reader keeps a repeated body until its receipt is accepted', async () => {
  await start()
  const peers = []
  for (const step of ['enqueue', 'flush']) await call(peers, 0, step)
  for (const step of ['receive', 'enqueue']) await call(peers, 1, step)
  world.mail.forEach((m) => m.clear())
  await call(peers, 0, 'flush')
  world.fault = (_, op) => (op === 'put' ? 'unavailable' : null)
  await call(peers, 1, 'receive')
  assert.deepEqual([world.mail[0].size, world.mail[1].size], [0, 1])
  await finish(2)
})

test('A reader with a queued reply refuses another body in the same place', async () => {
  await start()
  const peers = []
  for (const step of ['enqueue', 'flush']) await call(peers, 0, step)
  const [[box, body]] = world.mail[1]
  for (const step of ['receive', 'enqueue']) await call(peers, 1, step)
  world.mail[1].set(box, [body[0], b64(new Uint8Array(64))])
  await assert.rejects(call(peers, 1, 'receive'), /substitution/)
})

test('One stop, lost request or failed save loses and repeats no message', async () => {
  const script = [0, 1].flatMap((from) => [
    [from, 'enqueue'],
    [from, 'flush'],
    [1 - from, 'receive'],
    [from, 'confirmRead'],
  ])
  const exchange = async (fault) => {
    await start(fault)
    const peers = []
    for (const [id, method] of script)
      await call(peers, id, method).catch((e) => {
        if (e instanceof assert.AssertionError) throw e
      })
    await finish(2)
  }
  const ops = []
  await exchange((_, op) => void ops.push(op))
  assert.equal(ops.length, 28)
  assert.deepEqual([world.mail[0].size, world.mail[1].size], [0, 0])
  for (const [at, op] of ops.entries())
    for (const kind of [
      'crash before',
      'crash after',
      ...(op === 'save' ? ['full'] : ['lost', 'answer lost']),
    ])
      await exchange((n) => (n === at ? kind : null)).catch((e) => {
        throw Error(`${kind} at step ${at} (${op})`, { cause: e })
      })
})
