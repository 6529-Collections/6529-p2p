// Recompute the published aggregates from the redacted per-round observations.
import assert from 'node:assert/strict'
import { auditSparse } from './sparse-audit.mjs'
import { auditRegional } from './regional-audit.mjs'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const source = (name) => readFileSync(new URL('../' + name, import.meta.url))
const logs = new Set()

function auditRounds(series) {
  const read = (file) =>
    JSON.parse(
      readFileSync(
        new URL('../results/' + series + '/' + file + '.json', import.meta.url),
      ),
    )
  const summary = read('summary')
  if (series === 'rebuilt') {
    for (const [key, file] of Object.entries({
      engine: 'src/engine.wasm',
      bindings: 'src/glue.mjs',
      mailboxExample: 'ai/wave_mail.rs',
    })) {
      assert.equal(summary.build[key], digest(source(file)))
    }
  }
  const stats = {
    startsEach: 0,
    interruptedPages: 0,
    driverExitsRecovered: 0,
    rediscovered: 0,
    delivered: 0,
    injectedCuts: 0,
    aiLinks: 0,
    backgroundSessions: 0,
    groupMessages: 0,
    groupNegotiations: 0,
    linkReplacements: 0,
  }
  const samples = { public: [], private: [] }
  const times = [125, 185, 245, 365, 605]
  assert.equal(summary.accepted.length, 5)
  assert.deepEqual(summary.failedFullAttempts, [])
  assert.deepEqual(
    [summary.last.action, summary.last.verified],
    ['retired', true],
  )
  let last = 0
  for (const [i, rec] of summary.accepted.entries()) {
    const r = read('round-' + (i + 1))
    if (series === 'rebuilt') {
      const file = 'results/rebuilt/round-' + (i + 1) + '.json'
      assert.equal(digest(source(file)), rec.projectionSha256)
    }
    assert.equal(rec.round, i + 1)
    assert.equal(r.round, rec.round)
    assert.equal(r.source, rec.sha256)
    assert.match(r.source, /^[a-f0-9]{64}$/)
    assert(!logs.has(r.source), 'duplicate source log')
    logs.add(r.source)
    const start = Date.parse(r.started)
    const end = Date.parse(r.finished)
    assert(start > last && end - start >= times[i] * 2000 + 4 * 35000)
    last = end
    assert.equal(r.closed.length, 2 * r.desktopStarts)
    assert.equal(r.desktopStarts, r.standaloneStarts)
    assert.equal(r.desktopRestarts, 0)
    for (const j of [0, 1])
      assert.equal(r.closed.filter((x) => x === j).length, r.desktopStarts)
    stats.startsEach += r.desktopStarts
    assert.equal(r.pageInterrupts, 2)
    stats.interruptedPages += r.pageInterrupts
    assert.equal(r.initialAnswersLost, 2)
    assert.deepEqual(r.workerRestarts.slice().sort(), ['private', 'public'])
    stats.driverExitsRecovered += r.workerRestarts.length
    assert.equal(r.cuts.length, 12)
    for (const edge of ['before', 'after']) {
      assert.equal(r.cuts.filter((x) => x === 'put-' + edge).length, 2)
      assert.equal(r.cuts.filter((x) => x === 'ack-' + edge).length, 4)
    }
    stats.injectedCuts += r.cuts.length
    assert.equal(r.mailboxPaths.length, 16)
    assert(r.mailboxPaths.every((x) => x === true))
    stats.aiLinks += r.mailboxPaths.length
    assert.equal(r.offline.length, 2)
    assert.equal(r.pair.length, 4)
    for (const mode of Object.keys(samples)) {
      const pause = r.offline.find((x) => x.mode === mode)
      assert.equal(pause.sender, (i + 1 + Number(mode === 'private')) % 2)
      assert(pause.offlineMs >= 1000 * times[i] && pause.offlineMs < 1150000)
      assert.equal(pause.offlineMs, rec.perModeOfflineMs[mode])
      let probes = 0
      for (const sender of [0, 1]) {
        const p = r.pair.find((x) => x.mode === mode && x.sender === sender)
        assert(p.hidden && p.persisted && p.dedup && p.rediscovered)
        assert.equal(p.encrypted, mode === 'private')
        assert.deepEqual(p.direct, [true, true])
        assert.equal(p.probeMs.length, 2)
        assert.equal(p.probeMs[0].length, p.probeMs[1].length)
        for (const a of p.probeMs) {
          assert(
            a.length > 0 && a.every((v) => Number.isSafeInteger(v) && v >= 0),
          )
          samples[mode].push(...a)
          probes += a.length
        }
        stats.backgroundSessions++
        stats.delivered++
        stats.rediscovered++
      }
      assert.equal(probes, rec.backgroundProbes[mode])
    }
    const g = r.group
    assert.equal(g.mode, rec.group)
    assert.equal(g.mode, i % 2 === 0 ? 'private' : 'public')
    assert.equal(g.setupCount, i === 4 ? 26 : 8)
    assert(g.tipsMatch && g.forwardedMatch)
    assert.deepEqual(g.after, [30, 30])
    assert.deepEqual(g.route, [true, true])
    assert.equal(g.middleClosed, 2)
    assert.equal(g.repair.length, 2)
    assert(
      g.repair.every((x) => x.matched && x.renewed && x.wrongContextRejected),
    )
    const sum = (a) => a.reduce((x, y) => x + y, 0)
    assert.equal(sum(g.written), 37)
    assert.equal(sum(g.read), 44)
    stats.groupMessages += sum(g.written)
    stats.groupNegotiations += g.setupCount
    stats.linkReplacements += g.replacements
  }
  assert.deepEqual(stats, summary.metrics)
  for (const [mode, l] of Object.entries(samples)) {
    l.sort((x, y) => x - y)
    const p = (q) => l[Math.ceil(q * l.length) - 1]
    assert.deepEqual(summary.probeMs[mode], {
      samples: l.length,
      p50: p(0.5),
      p95: p(0.95),
      p99: p(0.99),
      max: p(1),
    })
  }
  assert(Date.parse(summary.last.at) > last)
  console.log(series, 'five rounds agree with the recorded totals', stats)
}

function auditBuilds() {
  const engine = source('src/engine.wasm')
  const pin = digest(engine)
  const bindings = source('src/glue.mjs')
    .toString('utf8')
    .replaceAll('\r\n', '\n')
  const js = digest(bindings.split('\n').slice(2).join('\n'))
  const lock = digest(source('native/mls-wasm/Cargo.lock'))
  for (const path of [
    'scripts/build.mjs',
    'src/direct.mjs',
    'tests/engine-cross.mjs',
  ]) {
    assert(
      source(path).toString('utf8').includes(pin),
      'engine pin missing from ' + path,
    )
  }
  const started = new Set()
  for (const name of ['reference', 'relocated', 'fresh-clone']) {
    const { cleanBuilds } = JSON.parse(
      source('results/engine/' + name + '.json'),
    )
    assert.equal(cleanBuilds.length, name === 'fresh-clone' ? 1 : 2)
    for (const build of cleanBuilds) {
      assert(!started.has(build.started), 'duplicate build record')
      started.add(build.started)
      assert(Date.parse(build.finished) > Date.parse(build.started))
      assert.equal(build.host, 'x86_64-pc-windows-msvc')
      assert.match(build.rustc, /^rustc 1\.96\.0 /)
      assert.equal(build.engine, pin)
      assert.equal(build.lock, lock)
      assert.equal(build.bytes, engine.length)
      assert.equal(build.normalizedBindings, js)
      assert.equal(build.target, 'wasm32-unknown-unknown')
      assert.equal(build.wasmBindgen, '0.2.129')
      assert.equal(build.crossBuildPassed, true)
    }
  }
  console.log(
    'Five clean builds match the pinned WebAssembly and normalized bindings.',
    pin,
  )
}

auditBuilds()
auditRounds('installed')
auditRounds('rebuilt')
auditRegional()
auditSparse()
