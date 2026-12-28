import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { measure } from '../scripts/regional-audit.mjs'

const baseline = JSON.parse(
  readFileSync(new URL('../results/regional/24.json', import.meta.url)),
)

test('regional evidence counts remote readers and surviving links independently', () => {
  const stats = measure(baseline)
  for (const mode of ['public', 'private']) {
    const g = stats[mode]
    assert.equal(g.links, (5 * 24 * 23) / 2)
    assert.equal(g.sends, 5 * (24 * 21 + 18 * 12))
    assert.equal(g.after, 5 * 18 * 17 * 12)
    assert.equal(g.reads, 5 * 24 * 23 * 21 + g.after)
    assert.equal(g.same.count, 5 * 24 * 5)
    assert.equal(g.far.count, 5 * 24 * 18)
  }
})

test('regional evidence rejects incomplete or inconsistent observations', () => {
  const mutations = [
    (v) => {
      v.remote = false
    },
    (v) => {
      v.blocked++
    },
    (v) => {
      v.phase = 'failed'
    },
    (v) => {
      v.results[0].attempts[0].count--
    },
    (v) => {
      v.results[0].attempts.at(-1).failed.push([0, 1, 'open', 'open'])
    },
    (v) => {
      v.results[1].bursts[0].rows.pop()
    },
    (v) => {
      v.results[1].bursts[2].rows[1].head = 'a'.repeat(64)
    },
    (v) => {
      v.results[2].bursts[1].rows[2].ackMs.pop()
    },
    (v) => {
      v.results[2].bursts[4].rows[0].id = 1
    },
    (v) => {
      v.results[3].bursts[5].rows[1].verified--
    },
    (v) => {
      v.results[3].bursts[0].rows[1].tx = 0
    },
    (v) => {
      v.results[4].bursts[2].rows[1].rx = 0
    },
    (v) => {
      v.results[4].bursts[3] = v.results[4].bursts[2]
    },
    (v) => {
      v.results[7].gone.pop()
    },
    (v) => {
      v.results[9].bursts.pop()
    },
  ]
  for (const mutate of mutations) {
    const copy = structuredClone(baseline)
    mutate(copy)
    assert.throws(() => measure(copy), assert.AssertionError, mutate.toString())
  }
})

test('each survivor independently reported the complete set of departures', () => {
  const record = JSON.parse(
    readFileSync(
      new URL('../results/regional/autonomous.json', import.meta.url),
    ),
  )
  const result = measure(record)
  for (const mode of ['public', 'private']) {
    assert.equal(result[mode].after, 36 * 35 * 36)
    assert.equal(result[mode].reads, 48 * 47 * 21 + 36 * 35 * 36)
  }
  record.results[1].observed[1].pop()
  assert.throws(() => measure(record), assert.AssertionError)
})
