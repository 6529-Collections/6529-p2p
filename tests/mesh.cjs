'use strict'
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const { readFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const script = buildSync({
  entryPoints: ['src/mesh.mjs'],
  bundle: true,
  globalName: 'lab',
  write: false,
  platform: 'browser',
  format: 'iife',
}).outputFiles[0].text
const wasm = readFileSync('src/engine.wasm')
async function trial(mode, browsers) {
  let blocked = 0
  const pages = await Promise.all(
    browsers.map(async (b, i) => {
      const page = await b.newPage({ serviceWorkers: 'block' })
      const base = 'http://127.0.0.1:' + (19920 + i)
      await page.route('**/*', (route) => {
        switch (route.request().url()) {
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
          default:
            blocked++
            return route.abort()
        }
      })
      await page.goto(base + '/')
      return page
    }),
  )
  const pins = await Promise.all(
    pages.map((page, id) =>
      page.evaluate(
        async (a) => {
          window.peer = await lab.groupSession(a.mode, a.id, [0, 0, 0])
          return peer.commitment()
        },
        { mode, id },
      ),
    ),
  )
  const call = (i, method, ...args) =>
    pages[i].evaluate(
      ([name, ...params]) => peer[name](...params),
      [method, ...args],
    )
  const all = (...a) => Promise.all(pages.map((_, i) => call(i, ...a)))
  await all('config', pins)
  const edges = [
    [0, 2],
    [0, 1],
    [1, 2],
  ]
  async function connect(i, j) {
    const offer = await call(i, 'offer', j)
    const answer = await call(j, 'answer', i, offer)
    await call(i, 'confirm', j, answer)
  }
  for (const pair of edges) await connect(...pair)
  // Chromium can nominate a peer-reflexive route while resolving a local candidate.
  // Replace only an unqualified link, before identities or messages are exchanged.
  for (let n = 0; n < 4; n++) {
    const states = await all('report')
    const current = (i, j) => states[i].find((x) => x.j === j).current
    const pending = edges.filter(
      ([i, j]) =>
        current(i, j) !== 'connected' || current(j, i) !== 'connected',
    )
    if (!pending.length) break
    if (n === 3) throw Error('no qualifying local route')
    for (const [i, j] of pending) {
      console.log(
        'Replacing unqualified link',
        i,
        j,
        current(i, j),
        current(j, i),
      )
      await Promise.all([call(i, 'replace', j), call(j, 'replace', i)])
      await connect(i, j)
    }
  }
  const [a, b, c] = await all('run')
  assert.equal(a.head, c.head)
  assert.equal(a.forwarded, b.forwarded)
  assert.equal(b.forwarded, c.forwarded)
  assert.equal(b.stopped, 2)
  assert.equal(a.written + b.written + c.written, 37)
  for (const end of [a, c]) {
    assert(
      end.repair.renewed &&
        end.repair.wrongContextRejected &&
        end.repair.matched,
    )
    assert.equal(end.after, 30)
    assert.equal(end.final.protocol, 'udp')
  }
  assert.equal(blocked, 0)
  await all('close')
  for (const p of pages) await p.context().close()
  console.log(
    mode,
    'PASS: signed forwarding, link repair and 30 messages after the middle peer disconnected',
  )
}
async function main() {
  const clients = []
  try {
    for (let i = 0; i < 3; i++)
      clients.push(
        await chromium.launch({
          headless: true,
          args: ['--disable-background-networking'],
        }),
      )
    for (const mode of ['public', 'private']) await trial(mode, clients)
  } finally {
    await Promise.all(clients.map((b) => b.close()))
  }
}
main().catch((e) => {
  console.error(
    e.name,
    e.stack?.match(/mesh.cjs:\d+/g),
    e.message?.match(/(?:Error|ReferenceError): [A-Za-z0-9-]{1,40}/)?.[0],
  )
  process.exitCode = 1
})
