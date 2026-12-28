'use strict'
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const fs = require('node:fs')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const [out, howMany = '5', kind = 'both', startAt = '1'] = process.argv.slice(2)
const rounds = Number(howMany),
  remote = process.env.REGIONAL_RUN === '1'
const { host, size: n, neighbors } = require('./grid.mjs')
assert(remote && Number.isInteger(rounds) && rounds > 0 && rounds <= 5)
assert(
  ['public', 'private', 'both'].includes(kind) &&
    Number.isInteger(+startAt) &&
    +startAt >= 1,
)
const bundles = buildSync({
  entryPoints: ['lab/sparse.mjs'],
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
  machines: 60,
  remote,
  n,
  rounds,
  kind,
  started: new Date().toISOString(),
  sources: Object.fromEntries(
    [
      'lab/sparse.mjs',
      'lab/sparse.cjs',
      'lab/grid.mjs',
      'src/wave-batch.mjs',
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
  for (const key of [
    'Promise was collected',
    'Protocol error',
    'Execution context',
    'Serialization',
    'Connection',
    'Disconnected',
    'Frame was detached',
    'crashed',
    'closed',
    'memory',
    'Maximum call stack',
    'setRemoteDescription',
    'setLocalDescription',
    'OperationError',
    'DOMException',
    'Timeout',
    'RangeError',
    'TypeError',
    'ReferenceError',
    'WebAssembly',
    'invalid',
    'Target page',
    'NetworkError',
    'Cannot read',
    'pc.',
    'Failed to execute',
    'out of bounds',
  ])
    if (s.includes(key)) return key
  return /^[a-zA-Z0-9-]{1,56}$/.test(s)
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
      urls.length === 60 &&
        new Set(urls).size === urls.length &&
        urls.every((s) => /^ws:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{56}$/.test(s)),
    )

  checkpoint('browsers')
  await Promise.all(
    urls.map(async (u, i) => {
      browsers[i] = await chromium.connect(u, { timeout: 90000 })
    }),
  )
  for (let start = 0; start < n; start += 60) {
    checkpoint('pages-' + start)
    await Promise.all(
      ids.slice(start, start + 60).map(async (i) => {
        const b = browsers[host(i)]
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
                return r.fulfill({
                  contentType: 'application/wasm',
                  body: wasm,
                })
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
  }
  record.browser = browsers[0].version()
  assert(browsers.every((b) => b.version() === record.browser))
  const call = async (i, name, ...args) => {
    try {
      return await pages[i].evaluate(
        async ([name, ...args]) => {
          // Retain outstanding operations until the browser has returned the result.
          const pending = (window.pendingCalls ??= new Set())
          const task = Promise.resolve().then(() => peer[name](...args))
          pending.add(task)
          try {
            return await task
          } catch (err) {
            const label = /^[a-z0-9-]{1,46}$/.test(err.message)
              ? err.message
              : err.name
            throw Error('peer-' + label)
          } finally {
            pending.delete(task)
          }
        },
        [name, ...args],
      )
    } catch (e) {
      record.problem ??= { i, name, why: safe(e) }
      throw e
    }
  }
  const all = (list, method, ...args) =>
    Promise.all(list.map((i) => call(i, method, ...args)))

  const pairs = ids.flatMap((i) =>
    neighbors(i)
      .filter((j) => j > i)
      .map((j) => [i, j]),
  )
  assert.equal(new Set(pairs.map((p) => p.join('-'))).size, 1200)
  assert(pairs.every(([a, b]) => host(a) !== host(b)))
  if (kind !== 'public')
    for (let start = 0; start < n; start += 60) {
      checkpoint('wasm-' + start)
      await Promise.all(
        ids
          .slice(start, start + 60)
          .map((i) => pages[i].evaluate(() => stress.warm())),
      )
    }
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
        const missing = ids.map(() => new Set())
        const step = async (method, input, output) => {
          await Promise.all(
            ids
              .filter((i) => input[i].length)
              .map(async (i) => {
                const reply = await call(i, method, input[i])
                if (output)
                  reply.forEach((x, k) => {
                    const j = method === 'offers' ? input[i][k] : input[i][k][0]
                    if (x === null) {
                      missing[i].add(j)
                      missing[j].add(i)
                    } else output[j].push([i, x])
                  })
              }),
          )
        }
        const t = Date.now()
        await step('offers', a, b)
        const c = ids.map(() => [])
        await step('answers', b, c)
        await step('confirm', c)
        for (const i of ids) both[i] = both[i].filter((j) => !missing[i].has(j))
        const status = await Promise.all(
          ids.map((i) => (both[i].length ? call(i, 'ready', both[i]) : [])),
        )
        const reports = (i, j) =>
          missing[i].has(j) ? 'ice-missing' : status[i][both[i].indexOf(j)]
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

      checkpoint('links')
      for (let offset = 0; offset < pairs.length; offset += 120) {
        await setup(pairs.slice(offset, offset + 120), 0)
      }
      item.connectMs = Date.now() - begun
      checkpoint('directory')
      await all(ids, 'directory')
      checkpoint('membership')
      const roster = await all(ids, 'join')
      assert.equal(new Set(roster).size, 1)
      item.roster = roster[0]
      item.joinMs = Date.now() - begun - item.connectMs
      for (const [count, width] of [
        [1, 1],
        [1, 8],
        ...(round === 1 ? [[8, 1]] : []),
      ]) {
        checkpoint('send-' + count + 'x' + width)
        const rows = await all(ids, 'burst', count, width)
        assert.equal(new Set(rows.map((x) => x.head)).size, 1)
        assert(
          rows.every(
            (x) =>
              x.applied === (n - 1) * width * count &&
              x.repeats === 9 * count &&
              x.tx > 0 &&
              x.rx > 0,
          ),
        )
        item.bursts.push({
          count,
          width,
          head: rows[0].head,
          rows: rows.map(({ head, ...rest }) => rest),
        })
      }
      await all(ids, 'close')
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
