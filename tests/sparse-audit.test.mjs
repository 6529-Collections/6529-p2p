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

test('Sparse burst regional and per-round p95 breakdown matches run-1.json', () => {
  const p95 = (xs) =>
    [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]
  const run = records[0].results
  const expectedRegional = [
    ['public', 1, 1015, [1039, 812, 914, 942]],
    ['public', 8, 1074, [1076, 958, 947, 1090]],
    ['private', 1, 4057, [4090, 3593, 3803, 4127]],
    ['private', 8, 4171, [4176, 3692, 3922, 4239]],
  ]
  for (const [mode, width, pooled, byRegion] of expectedRegional) {
    const rounds = run.filter((r) => r.mode === mode)
    const rows = rounds.flatMap((r) =>
      r.bursts
        .find((b) => b.count === 1 && b.width === width)
        .rows.map((v, id) => ({ ...v, region: id % 4 })),
    )
    assert.equal(p95(rows.map((v) => v.ms)), pooled)
    assert.deepEqual(
      [0, 1, 2, 3].map((reg) =>
        p95(rows.filter((v) => v.region === reg).map((v) => v.ms)),
      ),
      byRegion,
    )
  }
  const privateRounds = run
    .filter((r) => r.mode === 'private')
    .map((r) =>
      p95(
        r.bursts
          .find((b) => b.count === 1 && b.width === 8)
          .rows.map((v) => v.ms),
      ),
    )
  assert.deepEqual(privateRounds, [4183, 4153, 4212, 4145, 4129])
})
