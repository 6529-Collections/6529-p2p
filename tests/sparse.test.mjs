import test from 'node:test'
import assert from 'node:assert/strict'
import { batch, stream } from '../src/wave-batch.mjs'
import { gather, host, neighbors, size } from '../lab/grid.mjs'

import { readFileSync } from 'node:fs'
import { loadEngine, publicRole, random, digest } from '../src/direct.mjs'
import { device, meta, kp, bytes, wrap, unwrap } from '../src/client.mjs'
import {
  issue,
  newSigner,
  releaseSigner,
  suite,
  createIssuer,
  verifyGrant,
} from '../src/pq.mjs'

const wave = 'a'.repeat(64),
  author = 'b'.repeat(64)
const make = (start, head, values) =>
  batch(wave, 'private', author, start, head, values)
const receiver = (check = () => true) => stream(wave, 'private', author, check)

test('A forwarded copy returns the original receipt without consuming a second MLS generation', async () => {
  let live = true
  const s = receiver(() => live)
  const m = make(0, wave, ['A', 'B'])
  const { receipt } = await s.accept('a', () => m)
  const never = () => assert.fail('packet reopened')
  assert.equal((await s.accept('a', never)).receipt, receipt)
  await assert.rejects(
    s.accept('other', () => m),
    /order-or-context/,
  )
  for (const [field, value] of [
    [1, author],
    [2, 'public'],
    [3, wave],
    [4, 3],
    [5, wave],
  ]) {
    const changed = make(2, receipt.head, ['C'])
    changed[field] = value
    await assert.rejects(
      s.accept('other', () => changed),
      /order-or-context/,
    )
  }
  await assert.rejects(
    s.accept('other', async () => {
      live = false
      return make(2, receipt.head, ['C'])
    }),
    /unavailable/,
  )
  await assert.rejects(s.accept('a', never), /unavailable/)
  assert.deepEqual(s.position(), { next: 2, head: receipt.head })
})

test('Batch boundaries do not change author history', async () => {
  const a = receiver(),
    b = receiver()
  const xs = Array.from({ length: 8 }, (_, i) => String(i))
  await a.accept('all', () => make(0, wave, xs))
  for (const [i, x] of xs.entries())
    await b.accept(i, () => make(i, b.position().head, [x]))
  assert.deepEqual(a.position(), b.position())
  for (const values of [
    [],
    [...xs, 'more'],
    ['\u{1F30D}'.repeat(513)],
    ['x'.repeat(1900), 'y'.repeat(1950)],
  ])
    assert.throws(() => make(0, wave, values))
  const first = b.accept('second', async () =>
    make(8, b.position().head, ['next']),
  )
  await assert.rejects(
    b.accept('second', () => null),
    /busy/,
  )
  await first
})

test('Single-message batches enforce both raw UTF-8 and 3,500-byte serialized limits after JSON escaping', () => {
  const serializedBytes = (v) =>
    new TextEncoder().encode(JSON.stringify(v)).length
  const one = (mode, seq, text) => batch(wave, mode, author, seq, wave, [text])
  assert.equal(serializedBytes(one('public', 0, '"'.repeat(1633))), 3500)
  assert.throws(() => one('public', 0, '"'.repeat(1634)), /batch-size/)
  assert.equal(serializedBytes(one('private', 0, '"'.repeat(1632))), 3499)
  assert.throws(() => one('private', 0, '"'.repeat(1633)), /batch-size/)
  assert.equal(serializedBytes(one('public', 10, '"'.repeat(1632))), 3499)
  assert.throws(() => one('public', 10, '"'.repeat(1633)), /batch-size/)
  assert.throws(() => one('public', 0, '"'.repeat(2048)), /batch-size/)
  assert.equal(serializedBytes(one('public', 0, '\u{1F642}'.repeat(512))), 2282)
})

test('300 participants converge over 1200 cross-machine links with direct and forwarded duplicates', async () => {
  const ids = Array.from({ length: size }, (_, i) => i)
  const pending = new Map()
  let swaps = 0
  function exchange([a, b], label, data) {
    swaps++
    const k = [label, Math.min(a, b), Math.max(a, b)].join(':')
    return new Promise((resolve) => {
      if (!pending.has(k)) pending.set(k, { resolve, data })
      else {
        const other = pending.get(k)
        pending.delete(k)
        resolve(other.data)
        other.resolve(data)
      }
    })
  }
  assert.equal(new Set(ids.map(host)).size, 60)
  await Promise.all(
    ids.map(async (i) => {
      const adj = neighbors(i)
      assert.equal(new Set(adj).size, 8)
      const links = []
      for (const j of adj) {
        assert.notEqual(host(i), host(j))
        assert(neighbors(j).includes(i))
        links[j] = [i, j]
      }
      const result = await gather(i, links, 'packet', i, true, exchange)
      assert.deepEqual(result.values, ids)
      assert.equal(result.duplicates.length, 9)
      assert.equal(result.duplicates.filter(([j]) => adj.includes(j)).length, 2)
    }),
  )
  assert.equal(pending.size, 0)
  assert.equal(swaps, 300 * 16)
})

async function pair(mode, g) {
  if (mode === 'public') {
    const a = await publicRole(),
      b = await publicRole()
    await b.bind(a.card)
    return [a, b]
  }
  await loadEngine(readFileSync(new URL('../src/engine.wasm', import.meta.url)))
  const a = device(),
    b = device()
  const signer = newSigner(),
    issuer = createIssuer('direct')
  const mine = issue(issuer, a.deviceKey(), signer.publicKey)
  issuer.approval.fill(0)
  issuer.replacement.fill(0)
  const grant = verifyGrant(
    Object.freeze(structuredClone(issuer.root)),
    structuredClone(mine),
  )
  a.createGroup(g, meta(g, 'wave'), suite)
  const commit = JSON.parse(
    a.createCommit(g, JSON.stringify({ add_key_packages: [kp(b)] })),
  )
  a.mergePending(g)
  b.joinWelcome(g, bytes(commit.welcome))
  b.acceptWelcome(g)
  return [
    {
      card: mine,
      seal: (v) => wrap(a, g, JSON.stringify(v), signer, mine),
      close() {
        releaseSigner(signer)
        a.free()
      },
    },
    {
      open: (p) => JSON.parse(unwrap(b, g, p, a.deviceKey(), grant)),
      close() {
        b.free()
      },
    },
  ]
}
for (const mode of ['public', 'private']) {
  test(
    mode + ' envelopes authenticate the full batch and recognize a second path',
    async () => {
      const group = random()
      const [a, b] = await pair(mode, '0x' + group)
      try {
        const pin = await digest([mode, 0, a.card])
        const target = stream(group, mode, pin, () => true)
        const event = batch(
          group,
          mode,
          pin,
          0,
          group,
          Array.from({ length: 8 }, () => random()),
        )
        const wire = await a.seal(event),
          wrong = structuredClone(wire)
        if (mode === 'private') {
          assert.equal(Buffer.from(wire.data, 'base64').length, 16384)
          assert(!JSON.stringify(wire).includes(event[6][0]))
          wrong.data = (wrong.data[0] === 'A' ? 'B' : 'A') + wrong.data.slice(1)
          await assert.rejects(
            target.accept({ ...wire, epoch: wire.epoch + 1 }, b.open),
            /epoch/,
          )
        } else wrong[0][6][7] = random()
        await assert.rejects(target.accept(wrong, b.open))
        assert.equal(target.position().next, 0)
        const accepted = await target.accept(wire, b.open)
        assert.equal(accepted.applied, 8)
        const delayed = await target.accept(
          JSON.parse(JSON.stringify(wire)),
          b.open,
        )
        assert.equal(delayed.applied, 0)
        assert.equal(delayed.receipt, accepted.receipt)
        const next = batch(group, mode, pin, 8, accepted.receipt.head, [
          random(),
        ])
        assert.equal(
          (await target.accept(await a.seal(next), b.open)).receipt.next,
          9,
        )
      } finally {
        a.close()
        b.close()
      }
    },
  )
}

test('An evicted copy has to pass authentication and ordering again', async () => {
  const s = receiver()
  const initial = make(0, wave, ['initial'])
  await s.accept(0, () => initial)
  for (let i = 1; i <= 64; i++)
    await s.accept(i, () => make(i, s.position().head, ['entry']))
  const before = s.position()
  await assert.rejects(
    s.accept(0, () => initial),
    /order-or-context/,
  )
  assert.deepEqual(s.position(), before)
})

test('A relay cannot substitute a different position or a conflicting copy', async () => {
  const links = Array.from({ length: 300 }, (_, i) => i)
  await assert.rejects(
    gather(0, links, 'bad-id', 0, false, async () => [[0, 0]]),
    /source/,
  )
  await assert.rejects(
    gather(0, links, 'wrong-copy', 0, false, async (neighbor, label) => {
      if (label.endsWith('-1')) return [[neighbor, neighbor]]
      return [[2, neighbor]]
    }),
    /conflict/,
  )
  await assert.rejects(
    gather(0, links, 'missing', 0, false, async () => []),
    /count/,
  )
})
test('Each host receives one distinct position per local ring and no same-machine edge', () => {
  const counts = new Map()
  for (let i = 0; i < size; i++) {
    counts.set(host(i), (counts.get(host(i)) ?? 0) + 1)
    assert.equal(host(i) % 4, i % 4)
    assert.equal(
      neighbors(i).filter((j) => host(i) % 4 !== host(j) % 4).length,
      2,
    )
  }
  assert.deepEqual(Array.from(counts.values()), Array(60).fill(5))
  const seen = new Set([0])
  let frontier = [0],
    diameter = 0
  while (seen.size < size) {
    frontier = [
      ...new Set(frontier.flatMap(neighbors).filter((i) => !seen.has(i))),
    ]
    assert(frontier.length)
    frontier.forEach((i) => seen.add(i))
    diameter++
  }
  assert.equal(diameter, 7)
})
