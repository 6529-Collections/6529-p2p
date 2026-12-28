// Experimental Wave operations independent of the delivery path.
// Callers provide a verified roster and a private MLS or public signing adapter.
import { sha256 } from '@noble/hashes/sha2.js'
const encoder = new TextEncoder()
const fail = (test, why) => {
  if (!test) throw Error(why)
}
const hex = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const hash = (v) =>
  Array.from(sha256(encoder.encode(JSON.stringify(v))), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
const label = 'wave-batch-v1'

export function batch(wave, mode, author, start, previous, values) {
  fail(
    hex(wave) &&
      ['private', 'public'].includes(mode) &&
      hex(author) &&
      hex(previous),
    'context',
  )
  fail(
    Number.isSafeInteger(start) &&
      start >= 0 &&
      Number.isSafeInteger(start + 8),
    'sequence',
  )
  fail(
    Array.isArray(values) && values.length >= 1 && values.length <= 8,
    'width',
  )
  for (const text of values)
    fail(
      typeof text === 'string' &&
        text.length > 0 &&
        encoder.encode(text).length <= 2048,
      'text',
    )
  const v = [label, wave, mode, author, start, previous, [...values]]
  fail(encoder.encode(JSON.stringify(v)).length <= 3500, 'batch-size')
  return v
}

// One ordered receiver per authorized author. All state here is volatile.
// The exact-packet cache is consulted only after the current eligibility check.
export function stream(wave, mode, author, current) {
  batch(wave, mode, author, 0, wave, ['check'])
  const receipts = new Map()
  let next = 0,
    head = wave,
    locked = false
  return {
    position: () => ({ next, head }),
    async accept(packet, open) {
      fail(!locked, 'busy')
      locked = true
      try {
        fail(current() === true, 'unavailable')
        const key = hash([wave, mode, author, packet])
        const known = receipts.get(key)
        if (known) return { receipt: known, applied: 0 }
        const event = await open(packet)
        fail(current() === true, 'unavailable')
        fail(Array.isArray(event) && event.length === 7, 'shape')
        const expected = batch(wave, mode, author, next, head, event[6])
        fail(
          JSON.stringify(event) === JSON.stringify(expected),
          'order-or-context',
        )
        // An operation ID is (wave, mode, author, sequence). A route is never part of it.
        let h = head
        for (const [i, text] of event[6].entries())
          h = hash([label, wave, mode, author, next + i, h, text])
        next += event[6].length
        head = h
        const receipt = Object.freeze({ author, next, head })
        receipts.set(key, receipt)
        if (receipts.size > 64) receipts.delete(receipts.keys().next().value)
        return { receipt, applied: event[6].length }
      } finally {
        locked = false
      }
    },
  }
}
