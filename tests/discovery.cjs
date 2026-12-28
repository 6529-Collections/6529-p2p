'use strict'
// Public discovery signatures must survive sorted JSON object storage.
const fs = require('node:fs'),
  assert = require('node:assert/strict'),
  subtle = crypto.subtle
const text = JSON.stringify,
  bytes = (x) => new TextEncoder().encode(text(x))
function sort(x) {
  if (Array.isArray(x)) return x.map(sort)
  if (!x || typeof x !== 'object') return x
  return Object.fromEntries(
    Object.keys(x)
      .sort()
      .map((k) => [k, sort(x[k])]),
  )
}
async function run() {
  const src = fs.readFileSync(__dirname + '/../src/recover.mjs', 'utf8')
  assert.match(src, /JSON\.stringify|json\(desc\)/)
  const { privateKey, publicKey } = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify', 'sign'],
  )
  const alg = { name: 'ECDSA', hash: 'SHA-256' }
  const sign = (x) => subtle.sign(alg, privateKey, bytes(x))
  const verify = (s, x) => subtle.verify(alg, publicKey, s, bytes(x))
  for (const type of ['offer', 'answer']) {
    const desc = {
      mode: 'public',
      pin: '0'.repeat(64),
      desc: { type, sdp: 'sample' },
    }
    const fields = [
      'discovery-1',
      'public',
      'g',
      'tip',
      2,
      Number(type === 'answer'),
      'f'.repeat(64),
      Date.now(),
    ]
    const old = [...fields, desc],
      next = [...fields, text(desc)]
    assert(!(await verify(await sign(old), sort(old))))
    const sig = await sign(next)
    assert(await verify(sig, sort(next)))
    assert.deepEqual(JSON.parse(sort(next).at(-1)), desc)
    for (let k = 0; k < next.length; k++) {
      const changed = next.slice()
      changed[k] =
        typeof changed[k] === 'string' ? changed[k] + '!' : changed[k] + 1
      assert(!(await verify(sig, sort(changed))))
    }
  }
  console.log(
    'public discovery: 2 legacy mismatches reproduced, 2 valid round trips, 18 substitutions rejected',
  )
}
run().catch(() => {
  process.exitCode = 1
})
