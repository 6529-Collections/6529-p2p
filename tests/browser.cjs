const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  crypto = require('node:crypto'),
  path = require('node:path')
const file = path.join(__dirname, '../dist/Direct-Lab.html')
const url = require('node:url').pathToFileURL(file).href
const sha = crypto
  .createHash('sha256')
  .update(fs.readFileSync(file))
  .digest('hex')
let browser,
  remote,
  step = 'launch',
  network = 0
const reports = []
async function make(phone) {
  const ctx = await (phone ? remote : browser).newContext({
    serviceWorkers: 'block',
    ...(phone
      ? {
          viewport: { width: 360, height: 740 },
          isMobile: true,
          hasTouch: true,
        }
      : {}),
  })
  await ctx.route(/^https?:/i, (r) => {
    network++
    return r.abort()
  })
  const page = await ctx.newPage()
  page.on('websocket', () => network++)
  page.on('pageerror', (e) => console.log('UI', e.name))
  page.setDefaultTimeout(30000)
  if (phone) {
    await page.route('http://127.0.0.1:18991/', (r) =>
      r.fulfill({ contentType: 'text/html', body: fs.readFileSync(file) }),
    )
    await page.goto('http://127.0.0.1:18991/')
  } else await page.goto(url)
  await page.waitForFunction(
    () => typeof document.getElementById('offer').onclick === 'function',
  )
  return page
}
async function test(mode) {
  step = mode + '-load'
  const [a, b] = await Promise.all([make(false), make(true)])
  for (const p of [a, b]) {
    await p.selectOption('#mode', mode)
    await p.selectOption('#network', 'lan')
  }
  step = mode + '-start'
  await Promise.all([a.click('#offer'), b.click('#answer')])
  await a.waitForSelector('#out')
  step = mode + '-pair'
  await b.fill('#in', await a.inputValue('#out'))
  await b.click('#accept')
  await b.waitForSelector('#out')
  await a.fill('#in', await b.inputValue('#out'))
  await a.click('#accept')
  await Promise.all([
    a.waitForSelector('#confirm'),
    b.waitForSelector('#confirm'),
  ])
  assert.equal(await a.textContent('#safety'), await b.textContent('#safety'))
  assert.match(await a.textContent('#safety'), /^[a-f0-9]{4}( [a-f0-9]{4}){5}$/)
  step = mode + '-verify'
  await Promise.all([a.click('#confirm'), b.click('#confirm')])
  await Promise.all([a.waitForSelector('#chat'), b.waitForSelector('#chat')])
  for (const p of [a, b])
    assert.match(await p.textContent('#status'), /Direct UDP/)
  step = mode + '-concurrent'
  for (let i = 1; i <= 5; i++) {
    const values = ['A', 'B'].map((k) => k + crypto.randomUUID())
    const pages = [a, b]
    await Promise.all(
      pages.map(async (p, j) => {
        await p.fill('#text', values[j])
        await p.click('#post')
        await p.waitForFunction(
          (n) => document.querySelectorAll('#messages div').length === 2 * n,
          i,
        )
        assert.equal(
          (await p.locator('#messages div:not(.mine)').allTextContents()).at(
            -1,
          ),
          values[1 - j],
        )
      }),
    )
  }
  step = mode + '-confirm'
  const measured = []
  for (const p of [a, b]) {
    await p.waitForFunction(
      () =>
        JSON.parse(document.getElementById('evidence').value).confirmed === 5,
    )
    await p.click('#probe')
  }
  for (const p of [a, b]) {
    await p.waitForFunction(
      () =>
        JSON.parse(document.getElementById('evidence').value).confirmed === 6,
    )
    const r = JSON.parse(await p.inputValue('#evidence'))
    assert.equal(r.sent, 6)
    assert.equal(r.received, 6)
    assert.equal(r.route, 'udp')
    assert.equal(r.remoteCandidate, 'host')
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
    measured.push(r)
  }
  step = mode + '-leave'
  await b.click('#end')
  for (const p of [a, b]) {
    await p.waitForFunction(() =>
      document
        .querySelector('#status')
        .textContent.startsWith('Session closed'),
    )
    assert.equal(await p.locator('#messages div').count(), 0)
    await p.context().close()
  }
  reports.push({
    mode,
    independentContexts: 2,
    measured,
    signedAndRead: 12,
    cleared: 2,
  })
}
async function run() {
  browser = await chromium.launch({
    headless: true,
    args: ['--disable-background-networking'],
  })
  try {
    remote = await chromium.launch({
      headless: true,
      args: ['--disable-background-networking'],
    })
    await test('public')
    await test('private')
    assert.equal(network, 0)
    const rec = {
      sha,
      network,
      reports,
      version: browser.version(),
      remote: remote.version(),
    }
    await remote.close()
    remote = null
    console.log(JSON.stringify(rec))
    console.log('PASS', sha, network, reports.length)
  } finally {
    await remote?.close()
    await browser.close()
  }
}
run().catch((e) => {
  console.log('FAIL', step, e.name)
  process.exitCode = 1
})
