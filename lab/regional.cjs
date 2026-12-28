'use strict'
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const fs = require('node:fs')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const [out, howMany = '1', kind = 'both', size = '4', startAt = '1'] =
  process.argv.slice(2)
const autonomous = process.argv[7] === '--autonomous'
const rounds = Number(howMany),
  n = Number(size),
  remote = process.env.REGIONAL_RUN === '1'
assert(
  [4, 8, 12, 16, 20, 24, 28, 32, 48].includes(n) && rounds >= 1 && rounds <= 5,
)
assert(['both', 'public', 'private'].includes(kind))
assert(!autonomous || (remote && n === 48 && rounds === 1 && kind === 'both'))
assert(
  Number.isInteger(rounds) &&
    Number.isInteger(Number(startAt)) &&
    Number(startAt) > 0,
)
const bundles = buildSync({
  entryPoints: ['lab/regional.mjs'],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'stress',
  write: false,
}).outputFiles[0].contents
const wasm = fs.readFileSync('src/engine.wasm')
const hash = (x) => crypto.createHash('sha256').update(x).digest('hex')
const script = Buffer.from(bundles)
const ids = Array.from({ length: n }, (_, i) => i)
const record = {
  version: 1,
  autonomous,
  remote,
  n,
  rounds,
  kind,
  started: new Date().toISOString(),
  sources: Object.fromEntries(
    [
      'lab/regional.mjs',
      'lab/regional.cjs',
      'src/direct.mjs',
      'src/pq.mjs',
      'src/client.mjs',
      'src/glue.mjs',
      'src/engine.wasm',
      'package-lock.json',
    ].map((x) => [x, hash(fs.readFileSync(x))]),
  ),
  script: hash(script),
  results: [],
}
const browsers = [],
  pages = []
let phase = 'start',
  blocked = 0,
  idx
const file = fs.openSync(out, 'wx')
fs.closeSync(file)
function checkpoint(step) {
  phase = step
  fs.writeFileSync(
    out,
    JSON.stringify({ ...record, phase, blocked }, null, 2) + '\n',
  )
  console.log(new Date().toISOString().slice(11, 19), step, idx || '')
}
function safe(e) {
  const s =
    e.message?.split('\n')[0].replace(/^page.evaluate: (Error: )?/, '') || ''
  return /^[a-z0-9-]{1,46}$/.test(s)
    ? s
    : /timeout/i.test(s)
      ? 'timeout'
      : s.includes('closed')
        ? 'closed'
        : s.includes('assert')
          ? 'assertion'
          : e.name
}
async function run() {
  const urls = remote ? JSON.parse(fs.readFileSync(0, 'utf8')) : []
  if (remote)
    assert(
      urls.length >= n &&
        new Set(urls).size === urls.length &&
        urls.every((s) => /^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{56}$/.test(s)),
    )
  checkpoint('browsers')
  await Promise.all(
    ids.map(async (i) => {
      const b = (browsers[i] = remote
        ? await chromium.connect(urls[i], { timeout: 60000 })
        : await chromium.launch({
            headless: true,
            args: ['--disable-background-networking'],
          }))
      const p = (pages[i] = await b.newPage({ serviceWorkers: 'block' }))
      const base = 'http://127.0.0.1:18971/'
      p.on('websocket', () => blocked++)
      await p.route('**/*', (r) => {
        if (r.request().method() === 'GET') {
          switch (r.request().url()) {
            case base:
              return r.fulfill({
                contentType: 'text/html',
                body: '<script src="/app.js"></script>',
              })
            case base + 'app.js':
              return r.fulfill({
                contentType: 'application/javascript',
                body: script,
              })
            case base + 'engine.wasm':
              return r.fulfill({ contentType: 'application/wasm', body: wasm })
          }
        }
        blocked++
        return r.abort()
      })
      await p.goto(base, { timeout: 75000 })
      await p.evaluate(() => {
        if (!window.stress) throw Error('load')
      })
    }),
  )
  record.browser = browsers[0].version()
  assert(browsers.every((b) => b.version() === record.browser))
  const call = async (i, name, ...args) => {
    try {
      return await pages[i].evaluate(
        ([name, ...args]) => peer[name](...args),
        [name, ...args],
      )
    } catch (e) {
      record.problem ??= { i, name, why: safe(e) }
      throw e
    }
  }
  const all = (list, method, ...args) =>
    Promise.all(list.map((i) => call(i, method, ...args)))
  const schedule = []
  const ring = [...ids]
  for (let k = 0; k < n - 1; k++) {
    schedule.push(
      ring
        .slice(0, n / 2)
        .map((i, l) => [i, ring[n - l - 1]].sort((a, b) => a - b)),
    )
    ring.splice(1, 0, ring.pop())
  }
  assert.equal(
    new Set(schedule.flat().map((x) => x.join('-'))).size,
    (n * (n - 1)) / 2,
  )
  for (let r = 0; r < rounds; r++)
    for (const mode of kind === 'both' ? ['public', 'private'] : [kind]) {
      const round = r + Number(startAt)
      idx = round + '-' + mode
      const item = {
        mode,
        round,
        started: new Date().toISOString(),
        attempts: [],
        bursts: [],
      }
      record.results.push(item)
      checkpoint('identities')
      const pins = await Promise.all(
        ids.map((i) =>
          pages[i].evaluate(
            async (a) => {
              window.peer = await stress.member(...a)
              return peer.pin()
            },
            [mode, i, n, remote],
          ),
        ),
      )
      await all(ids, 'config', pins)
      const begun = Date.now()
      async function setup(pairs, retry) {
        const a = ids.map(() => []),
          b = ids.map(() => []),
          both = ids.map(() => [])
        for (const [i, j] of pairs) {
          a[i].push(j)
          both[i].push(j)
          both[j].push(i)
        }
        const step = async (method, input, output) => {
          await Promise.all(
            ids
              .filter((i) => input[i].length)
              .map(async (i) => {
                const reply = await call(i, method, input[i])
                if (output)
                  reply.forEach((x, k) =>
                    output[
                      method === 'offers' ? input[i][k] : input[i][k][0]
                    ].push([i, x]),
                  )
              }),
          )
        }
        const t = Date.now()
        await step('offers', a, b)
        const c = ids.map(() => [])
        await step('answers', b, c)
        await step('confirm', c)
        const status = await Promise.all(
          ids.map((i) => (both[i].length ? call(i, 'ready', both[i]) : [])),
        )
        const reports = (i, j) => status[i][both[i].indexOf(j)]
        const bad = pairs.filter(
          ([i, j]) => reports(i, j) !== 'ok' || reports(j, i) !== 'ok',
        )
        item.attempts.push({
          count: pairs.length,
          retry,
          ms: Date.now() - t,
          failed: bad.map(([i, j]) => [i, j, reports(i, j), reports(j, i)]),
        })
        if (bad.length) {
          checkpoint('unqualified')
          if (retry === 2 || status.flat().includes('invalid'))
            throw Error('links')
          const fix = ids.map(() => [])
          for (const [i, j] of bad) {
            fix[i].push(j)
            fix[j].push(i)
          }
          await Promise.all(
            ids
              .filter((i) => fix[i].length)
              .map((i) => call(i, 'reset', fix[i])),
          )
          await setup(bad, retry + 1)
        }
      }
      for (let k = 0; k < schedule.length; k += 6) {
        checkpoint('links-' + k)
        await setup(schedule.slice(k, k + 6).flat(), 0)
      }
      item.connectMs = Date.now() - begun
      checkpoint('join')
      const tj = Date.now()
      assert.equal(new Set(await all(ids, 'join')).size, 1)
      item.joinMs = Date.now() - tj
      if (autonomous) {
        checkpoint('autonomous')
        const gone = ids.filter((i) => i % 4 === 0)
        const kept = ids.filter((i) => !gone.includes(i))
        const reports = await Promise.all(
          ids.map((i) => call(i, 'autonomous', gone.includes(i))),
        )
        item.gone = gone
        item.observed = reports.map((report, i) => {
          assert.deepEqual(report.gone, gone.includes(i) ? null : gone)
          assert.equal(report.observations.length, gone.includes(i) ? 4 : 10)
          return report.gone
        })
        for (const [k, width] of [1, 4, 8, 8, 4, 8, 4, 8, 4, 8].entries()) {
          const active = k < 4 ? ids : kept
          const rows = active.map((i) => reports[i].observations[k])
          assert.equal(new Set(rows.map((row) => row.head)).size, 1)
          assert(
            rows.every(
              (row, i) =>
                row.id === active[i] &&
                row.verified === width * (active.length - 1),
            ),
          )
          item.bursts.push({ width, rows })
        }
        await all(kept, 'close')
        assert.equal(blocked, 0)
        item.done = new Date().toISOString()
        checkpoint('completed')
        continue
      }
      const burst = async (list, width) => {
        checkpoint('burst-' + item.bursts.length)
        const rows = await all(list, 'burst', width)
        assert.equal(new Set(rows.map((v) => v.head)).size, 1)
        assert(
          rows.every(
            (v, i) =>
              v.id === list[i] &&
              v.verified === width * (list.length - 1) &&
              v.ackMs.length === list.length - 1 &&
              v.tx > 0 &&
              v.rx > 0,
          ),
        )
        item.bursts.push({ width, rows })
      }
      for (const w of [1, 4, 8, 8]) await burst(ids, w)
      const gone = ids.filter((i) => i % 4 === (round - 1) % 4)
      const kept = ids.filter((i) => !gone.includes(i))
      item.gone = gone
      checkpoint('depart')
      await all(gone, 'close')
      await all(kept, 'survivors', gone)
      await burst(kept, 4)
      await burst(kept, 8)
      await all(kept, 'close')
      assert.equal(blocked, 0)
      item.done = new Date().toISOString()
      checkpoint('completed')
    }
}
run()
  .catch((e) => {
    record.failure = { phase, reason: safe(e) }
    console.log('failure', record.failure, record.problem)
    process.exitCode = 1
  })
  .finally(async () => {
    await Promise.allSettled(browsers.map((b) => b?.close()))
    record.finished = new Date().toISOString()
    checkpoint(record.failure ? 'failed' : 'passed')
  })
