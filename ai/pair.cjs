'use strict'
// Each process owns one mailbox. Only deposits travel to the other process.
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const { spawn } = require('node:child_process'),
  readline = require('node:readline')
const assert = require('node:assert/strict')
async function bounded(p) {
  let t
  try {
    return await Promise.race([
      p,
      new Promise((_, fail) => {
        t = setTimeout(() => fail(Error('mailbox timeout')), 15000)
      }),
    ])
  } finally {
    clearTimeout(t)
  }
}
function peer(exe, root, role) {
  const cwd = path.join(root, role)
  fs.mkdirSync(cwd, { recursive: true })
  const p = spawn(exe, [role], {
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    env:
      process.platform === 'win32'
        ? { SystemRoot: process.env.SystemRoot }
        : {},
  })
  p.stdin.on('error', () => {})
  const closed = new Promise((done) => {
    p.once('error', () => done(-1))
    p.once('exit', (code) => done(code))
  })
  const lines = readline
    .createInterface({ input: p.stdout })
    [Symbol.asyncIterator]()
  const read = async () => {
    const { done, value } = await bounded(lines.next())
    if (done) throw Error('mailbox closed')
    return JSON.parse(value)
  }
  let tail = Promise.resolve()
  function ask(item) {
    const task = tail.then(async () => {
      p.stdin.write(JSON.stringify(item) + '\n')
      return read()
    })
    tail = task.catch(() => {})
    return task
  }
  return {
    ask,
    read,
    async close() {
      try {
        await tail
        p.stdin.end()
        assert.equal(await bounded(closed), 0)
      } finally {
        if (p.exitCode === null) p.kill()
        await closed
      }
    },
  }
}
async function pair(file) {
  const exe = fs.realpathSync(file)
  assert(fs.statSync(exe).isFile())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'peer-mail-'))
  let peers = []
  async function stop() {
    const stopped = await Promise.allSettled(peers.map((p) => p.close()))
    peers = []
    for (const r of stopped) if (r.status === 'rejected') throw r.reason
  }
  async function start() {
    peers.push(peer(exe, dir, 'split-store'), peer(exe, dir, 'split-dial'))
    const [a, b] = await Promise.all(peers.map((p) => p.read()))
    assert(a[1] && a[0] !== b[0])
    assert.deepEqual(await Promise.all([peers[0].ask(b), peers[1].ask(a)]), [
      'hybrid',
      'hybrid',
    ])
  }
  async function close() {
    try {
      await stop()
    } finally {
      fs.rmSync(dir, { recursive: true, maxRetries: 4 })
    }
  }
  try {
    await start()
  } catch (e) {
    await close()
    throw e
  }
  return {
    ask: (i, item) => peers[i].ask(item),
    async restart() {
      await stop()
      await start()
    },
    close,
  }
}
module.exports = { pair }
