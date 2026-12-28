// Exercise both directions across two independent wasm-bindgen modules.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { bytes, kp, meta, checked, wrap, unwrap } from '../src/client.mjs'
import {
  suite,
  newSigner,
  releaseSigner,
  createIssuer,
  issue,
  verifyGrant,
} from '../src/pq.mjs'

const baseline = await import('../src/glue.mjs?baseline')
const candidate = await import('../src/glue.mjs?candidate')
const pinned = readFileSync(new URL('../src/engine.wasm', import.meta.url))
assert.equal(
  createHash('sha256').update(pinned).digest('hex'),
  '4f0209df1aa451cfb693b84c4f095340b39fbb69361595082c511b98008dd22e',
)
await baseline.default({ module_or_path: new Uint8Array(pinned) })
await candidate.default({
  module_or_path: new Uint8Array(readFileSync(process.argv[2])),
})

function participant(engine) {
  const d = engine.MlsDevice.create()
  d.setCredential(
    '6529-e2ee-v1:0x' + d.deviceKey().slice(2, 42) + ':' + d.deviceKey(),
  )
  const signer = newSigner(),
    issuer = createIssuer('direct')
  const grant = issue(issuer, d.deviceKey(), signer.publicKey)
  issuer.approval.fill(0)
  issuer.replacement.fill(0)
  const peerGrant = verifyGrant(Object.freeze(issuer.root), grant)
  return { d, signer, grant, peerGrant }
}

for (const [leader, joiner] of [
  [baseline, candidate],
  [candidate, baseline],
]) {
  const a = participant(leader),
    b = participant(joiner)
  try {
    const g = '0x' + randomBytes(32).toString('hex')
    const roster = [a.d.deviceKey(), b.d.deviceKey()]
    const data = kp(b.d)
    const info = JSON.parse(leader.keyPackageInfo(bytes(data)))
    assert.equal(info.device, roster[1])
    assert.equal(info.ciphersuite, suite)
    a.d.createGroup(g, meta(g, 'wave'), suite)
    const commit = JSON.parse(
      a.d.createCommit(g, JSON.stringify({ add_key_packages: [data] })),
    )
    a.d.mergePending(g)
    const first = JSON.parse(a.d.groupSummary(g))
    const second = JSON.parse(b.d.joinWelcome(g, bytes(commit.welcome)))
    for (const state of [first, second]) checked(state, g, 'wave', roster)
    assert.equal(first.epoch_fp, second.epoch_fp)
    assert.equal(first.epoch, second.epoch)
    b.d.acceptWelcome(g)
    for (const [sender, receiver] of [
      [a, b],
      [b, a],
    ]) {
      const text = randomBytes(24).toString('hex')
      const packet = wrap(sender.d, g, text, sender.signer, sender.grant)
      const open = (value) =>
        unwrap(receiver.d, g, value, sender.d.deviceKey(), sender.peerGrant)
      assert.throws(() => open({ ...packet, epoch: packet.epoch - 1 }), /epoch/)
      assert.equal(open(packet), text)
      assert.throws(() => open(packet))
    }
  } finally {
    for (const peer of [a, b]) {
      releaseSigner(peer.signer)
      peer.d.free()
    }
  }
}
console.log(
  'Cross-build checks passed with both creators, both senders, stale epochs and replay rejection',
)
