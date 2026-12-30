import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { batch, stream } from '../src/wave-batch.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/client-event-references.json', import.meta.url)))
const texts = fixture.events.map((event) => event.id)
const wave = 'a'.repeat(64)
const author = 'b'.repeat(64)
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const open = async (packet) => JSON.parse(JSON.stringify(packet))

function expected(mode, previous, offset, values) {
  return values.reduce(
    (head, text, i) => digest(['wave-batch-v1', wave, mode, author, offset + i, head, text]),
    previous,
  )
}

test('the pinned Client event-reference projection covers each source kind', () => {
  assert.equal(fixture.events.length, 417)
  assert.equal(new Set(texts).size, texts.length)
  assert.ok(texts.every((id) => /^0x[0-9a-f]{64}$/.test(id)))
  assert.deepEqual(
    Object.fromEntries([...new Set(fixture.events.map((event) => event.kind))].sort().map((kind) => [
      kind, fixture.events.filter((event) => event.kind === kind).length,
    ])),
    { 1: 180, 2: 117, 3: 47, 4: 73 },
  )
  // These are opaque event references, not an agreed transport encoding.
  assert.match(fixture.sampleWave, /-/)
  assert.throws(() => batch(fixture.sampleWave, 'public', author, 0, wave, [texts[0]]), /context/)
  assert.ok(fixture.rawFixtureRecordsOver2048 > 0)
})

for (const mode of ['public', 'private']) {
  test(mode + ': all fixture references retain the same history under different batching and retries', async () => {
    for (const width of [1, 2, 4, 8]) {
      const receiver = stream(wave, mode, author, () => true)
      let next = 0
      let head = wave
      let applied = 0
      while (next < texts.length) {
        const values = texts.slice(next, next + width)
        const packet = batch(wave, mode, author, next, head, values)
        const result = await receiver.accept(packet, open)
        applied += result.applied
        head = expected(mode, head, next, values)
        next += values.length
        assert.deepEqual(result.receipt, { author, next, head })
        const copy = await receiver.accept(packet, async () => {
          throw Error('exact retry must not reopen')
        })
        assert.equal(copy.applied, 0)
        assert.deepEqual(copy.receipt, result.receipt)
      }
      assert.equal(applied, texts.length)
      assert.deepEqual(receiver.position(), {
        next: texts.length,
        head: expected(mode, wave, 0, texts),
      })
    }
  })

  test(mode + ': lost prefix and volatile restart do not allow a later reference to apply early', async () => {
    const first = batch(wave, mode, author, 0, wave, texts.slice(0, 4))
    const head = expected(mode, wave, 0, texts.slice(0, 4))
    const later = batch(wave, mode, author, 4, head, texts.slice(4, 8))
    const receiver = stream(wave, mode, author, () => true)
    await assert.rejects(receiver.accept(later, open), /order-or-context/)
    assert.deepEqual(receiver.position(), { next: 0, head: wave })
    await receiver.accept(first, open)
    await receiver.accept(later, open)
    const restarted = stream(wave, mode, author, () => true)
    await assert.rejects(restarted.accept(later, open), /order-or-context/)
    assert.deepEqual(restarted.position(), { next: 0, head: wave })
    await restarted.accept(first, open)
    await restarted.accept(later, open)
    assert.deepEqual(restarted.position(), receiver.position())
  })
}
