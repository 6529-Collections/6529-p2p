'use strict'
// Real WebRTC and IndexedDB in independent browser processes. The mailbox here
// is a deterministic local test double for the Rust peer, never a live relay.
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const { readFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const { isDeepStrictEqual } = require('node:util')
const script = buildSync({
  entryPoints: ['src/recover.mjs'],
  bundle: true,
  globalName: 'lab',
  write: false,
  platform: 'browser',
  format: 'iife',
}).outputFiles[0].text
const wasm = readFileSync('src/engine.wasm')
function sorted(obj) {
  if (Array.isArray(obj)) return obj.map(sorted)
  if (!obj || typeof obj !== 'object') return obj
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((k) => [k, sorted(obj[k])]),
  )
}
async function trial(mode, browsers, ai) {
  const mail = [new Map(), new Map()]
  let lost = 0,
    blocked = 0
  const pages = await Promise.all(
    browsers.map(async (browser, i) => {
      const p = await browser.newPage({ serviceWorkers: 'block' })
      const base = 'http://127.0.0.1:' + (19910 + i)
      await p.route('**/*', async (route) => {
        const request = route.request()
        switch (request.url()) {
          case base + '/':
            return route.fulfill({
              contentType: 'text/html',
              body: '<script src="/app.js"></script>',
            })
          case base + '/app.js':
            return route.fulfill({
              contentType: 'application/javascript',
              body: script,
            })
          case base + '/engine.wasm':
            return route.fulfill({
              contentType: 'application/wasm',
              body: wasm,
            })
          case base + '/wave-mail': {
            const { op, box, packet } = request.postDataJSON()
            assert.match(box, /^[0-9a-f]{64}$/)
            if (ai) {
              if (op === 'put' && mode === 'private')
                assert(!JSON.stringify(packet).includes('candidate:'))
              const result = await ai.ask(i, { op, box, packet })
              const drop = op === 'put' && result === 'stored' && !lost++
              return route.fulfill({
                contentType: 'application/json',
                body: JSON.stringify(drop ? 'unavailable' : result),
              })
            }
            const dst = op === 'put' ? mail[1 - i] : mail[i]
            let result
            if (op === 'get') result = dst.get(box) ?? null
            else if (op === 'ack') {
              assert(isDeepStrictEqual(packet, dst.get(box)))
              dst.delete(box)
              result = 'removed'
            } else {
              assert.equal(op, 'put')
              if (mode === 'private')
                assert(!JSON.stringify(packet).includes('candidate:'))
              if (dst.has(box)) {
                assert(isDeepStrictEqual(packet, dst.get(box)))
                result = 'duplicate'
              } else {
                dst.set(box, sorted(packet))
                result = 'stored'
                if (!lost++) {
                  result = 'unavailable'
                }
              }
            }
            return route.fulfill({
              contentType: 'application/json',
              body: JSON.stringify(result),
            })
          }
          default:
            blocked++
            return route.abort()
        }
      })
      await p.goto(base + '/')
      return p
    }),
  )
  const open = (resume) =>
    Promise.all(
      pages.map(async (p, i) => {
        if (resume) await p.reload()
        return p.evaluate(
          async (a) => {
            window.peer = await lab.recover(...a)
            return peer.commitment()
          },
          [mode, i, resume, false],
        )
      }),
    )
  const call = (i, method, ...args) =>
    pages[i].evaluate(([f, ...a]) => peer[f](...a), [method, ...args])
  const both = (...a) => Promise.all([0, 1].map((i) => call(i, ...a)))
  const pins = await open(false)
  assert.notEqual(pins[0], pins[1])
  await call(0, 'confirm', await call(1, 'answer', await call(0, 'offer')))
  assert.deepEqual(await both('prepare', 12000), ['connected', 'connected'])
  await both('setup', pins)
  for (let from = 0; from < 2; from++) {
    const to = 1 - from
    await both('disconnect')
    assert((await call(from, 'enqueue')).queued)
    assert.equal(await call(from, 'flush'), from ? 'stored' : 'unavailable')
    await both('close')
    if (ai) await ai.restart()
    assert.deepEqual(await open(true), pins)
    assert((await call(from, 'status')).queued)
    assert.equal(await call(from, 'flush'), 'duplicate')
    const first = await call(to, 'receive')
    assert.equal(first.next, from + 1)
    assert.equal(await call(from, 'flush'), 'stored')
    const again = await call(to, 'receive')
    assert.equal(again.next, first.next)
    assert.equal(again.tip, first.tip)
    const ack = await call(from, 'confirmRead')
    assert.equal(ack.tip, first.tip)
    assert(!ack.queued && !ack.cleanup)
    const result = await both('discover')
    assert(result.every((x) => x.found && x.encrypted === (mode === 'private')))
    const routes = await both('probe')
    assert(
      routes.every(
        (x) =>
          x.protocol === 'udp' && x.local === 'host' && x.remote === 'host',
      ),
    )
    if (!ai) assert(mail.every((m) => m.size === 0))
  }
  assert.equal(blocked, 0)
  await both('close')
  for (const p of pages) await p.context().close()
  console.log(
    mode,
    'PASS: lost reply, reload, delivery, deduplication and direct rediscovery in both directions',
  )
}
async function main() {
  const clients = []
  try {
    for (let i = 0; i < 2; i++)
      clients.push(
        await chromium.launch({
          headless: true,
          args: ['--disable-background-networking'],
        }),
      )
    for (const mode of ['public', 'private']) {
      const ai = process.argv[2]
        ? await require('../ai/pair.cjs').pair(process.argv[2])
        : null
      try {
        await trial(mode, clients, ai)
      } finally {
        await ai?.close()
      }
    }
  } finally {
    await Promise.all(clients.map((b) => b.close()))
  }
}
main().catch((e) => {
  console.error(e.name, e.stack?.match(/restart.cjs:\d+/g))
  process.exitCode = 1
})
