'use strict'
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path')
const assert = require('node:assert/strict')
const { launch } = require('../lab/supervisor.cjs')
const mock = `
const fs=require('node:fs')
exports.station=async root=>{
 const file=root+'/count'
 const count=()=>fs.existsSync(file)?Number(fs.readFileSync(file)):0
 const methods={
  count,close(){},quiescent(){return true},
  exitBefore(){process.exit(1)},
  exitAfter(){fs.writeFileSync(file,String(count()+1));process.exit(1)},
  evalFailure(){throw Error('renderer-gone')},
  unhandled(){return new Promise(()=>{setImmediate(()=>{throw Error('interrupted')})})}
 }
 return {methods}
}
`

async function test() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-driver-'))
  let worker
  async function restart() {
    worker = launch(dir, dir)
    assert(await worker.ready)
  }
  try {
    fs.copyFileSync(
      path.join(__dirname, '../lab/process.cjs'),
      dir + '/process.cjs',
    )
    fs.writeFileSync(dir + '/station.cjs', mock)
    await restart()
    for (let i = 0; i < 10; i++) {
      for (const op of ['exitBefore', 'exitAfter', 'unhandled']) {
        await assert.rejects(worker.call(op, []), /worker-exit/)
        await worker.stop()
        await restart()
        assert.equal(
          await worker.call('count', []),
          op === 'exitBefore' ? i : i + 1,
        )
      }
      await assert.rejects(worker.call('evalFailure', []), /renderer-gone/)
      assert.equal(await worker.call('count', []), i + 1)
    }
    console.log('PASS: 30 exits, 10 failed evaluations, 10 writes, no replay')
  } finally {
    if (worker) await worker.stop()
    fs.rmSync(dir, { recursive: true, maxRetries: 5 })
  }
}
test().catch((e) => {
  console.error(e.name)
  process.exitCode = 1
})
