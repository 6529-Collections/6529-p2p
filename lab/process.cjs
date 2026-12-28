'use strict'
const { station } = require('./station.cjs')
const root = process.argv[2]
const ready = station(root, __dirname + '/wave_mail')
const safe = (e) => {
  const label =
    e.message?.match(/^(?:page.evaluate: Error: )?([a-z-]{2,55})$/)?.[1] ||
    'remote'
  return [
    label,
    e.stack
      ?.match(/(?:web-app.cjs|station.cjs|start.mjs|process.cjs):\d+/g)
      ?.slice(0, 3) || [],
  ]
}
let busy = false
process.on('disconnect', () => process.exit(0))
process.on('message', async (q) => {
  if (busy) process.exit(82)
  busy = true
  try {
    const { methods } = await ready
    if (!Object.hasOwn(methods, q.name)) throw Error('operation')
    const value = await methods[q.name](...q.args)
    process.send({ value: value ?? null })
  } catch (e) {
    process.send({ error: safe(e) })
  } finally {
    busy = false
  }
})
ready.then(
  () => process.send({ value: true }),
  () => process.exit(83),
)
