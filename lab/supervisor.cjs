'use strict'
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
function launch(dir, root) {
  const child = fork(dir + '/process.cjs', [root], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  let pending,
    dead = false,
    exiting = false
  const fail = (reason) => {
    dead = true
    if (pending) {
      const task = pending
      pending = null
      task.reject(Error(reason))
    }
  }
  const closed = new Promise((done) => {
    child.once('exit', (code, sig) => {
      fail('worker-exit')
      done({ code, sig })
    })
    child.once('error', () => fail('worker-error'))
  })
  child.on('message', (r) => {
    if (!pending) return
    const task = pending
    pending = null
    if (r.error) {
      const e = Error(r.error[0])
      e.detail = r.error
      task.reject(e)
    } else task.resolve(r.value)
  })
  async function receive(q) {
    assert(!dead && !pending && !exiting)
    let timer
    pending = Promise.withResolvers()
    const { promise } = pending
    timer = setTimeout(() => {
      fail('worker-timeout')
      child.kill('SIGKILL')
    }, 125000)
    if (q)
      child.send(q, (e) => {
        if (e) fail('worker-pipe')
      })
    try {
      return await promise
    } finally {
      clearTimeout(timer)
    }
  }
  const ready = receive()
  return {
    ready,
    call: (name, args) => receive({ name, args }),
    dead: () => dead,
    async stop(crash = false) {
      if (!dead && !crash)
        await receive({ name: 'close', args: [] }).catch(() => {})
      exiting = true
      if (child.exitCode === null && child.signalCode === null)
        child.kill(crash ? 'SIGKILL' : 'SIGTERM')
      return await closed
    },
  }
}

module.exports = { launch }
