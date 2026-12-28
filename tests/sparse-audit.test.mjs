import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { summarize } from '../scripts/sparse-audit.mjs'

const dir = new URL('../results/sparse/', import.meta.url)
const read = (name) => JSON.parse(readFileSync(new URL(name, dir)))
const records = read('summary.json').files.map((x) => read(x.name))

test('Forwarding counts each remote effect once and records replayed packets separately', () => {
  const { public: open, private: closed } = summarize(records)
  for (const stats of [open, closed]) {
    assert.equal(stats.sent, 300 * (5 * 9 + 8))
    assert.equal(stats.delivered, stats.sent * 299)
    assert.equal(stats.copies, 300 * 9 * (5 * 2 + 8))
    assert.equal(stats.metrics['1x8'].ms.samples, 1500)
    assert.equal(stats.metrics['8x1'].ms.samples, 300)
  }
  assert.equal(
    closed.metrics['1x8'].packetBytes.p50,
    closed.metrics['1x1'].packetBytes.p50,
  )
})

test('Missing recipients, duplicate rounds, skipped links or replay effects invalidate the evidence', () => {
  for (const alter of [
    (r) => r.bursts[0].rows.pop(),
    (r) => r.round++,
    (r) => r.attempts.pop(),
    (r) => r.bursts[1].rows[17].applied++,
    (r) => r.bursts[1].rows[1].repeats--,
    (r) => (r.bursts[0].rows[0].rx = 0),
    (r) => (r.bursts[1].head = r.bursts[0].head),
    (r) => r.bursts.shift(),
  ]) {
    const changed = structuredClone(records)
    alter(changed[0].results[0])
    assert.throws(() => summarize(changed))
  }
})
