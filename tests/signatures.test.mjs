// Interoperability, in both directions. Use Node/OpenSSL to independently
// serialize the test profile, verify noble signatures and sign fresh records.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  randomBytes,
  createHash,
  generateKeyPairSync,
  createPublicKey,
  sign,
  verify,
} from 'node:crypto'
import {
  createIssuer,
  newSigner,
  issue,
  prove,
  authenticate,
  verifyGrant,
  grantId,
  releaseSigner,
} from '../src/pq.mjs'
const buf = (fields) => Buffer.from(JSON.stringify(fields))
const frame = (...fields) =>
  buf(['6529.private.native.draft09.v2', 32, ...fields])
const key = () => '0x' + randomBytes(32).toString('hex')
const id = () => randomBytes(32).toString('base64')
const digest = (fields) =>
  createHash('sha384').update(buf(fields)).digest('base64')
const signedGrant = (g) =>
  frame(
    'device',
    g.root,
    g.identity,
    g.generation,
    g.previous,
    g.device,
    g.publicKey,
    g.expires,
  )
const fingerprint = (g) =>
  digest([signedGrant(g).toString('base64'), g.signature])
const signedMessage = (g, purpose, data) =>
  frame(
    purpose,
    g.root,
    g.identity,
    g.generation,
    g.device,
    fingerprint(g),
    ...data,
  )
const SLH = 'slh-dsa-shake-128s',
  ML = 'ml-dsa-65'
const pub = (pair) =>
  pair.publicKey.export({ format: 'raw-public' }).toString('base64')
const check = (type, pk, payload, signature) =>
  verify(
    null,
    payload,
    createPublicKey({
      format: 'raw-public',
      asymmetricKeyType: type,
      key: Buffer.from(pk, 'base64'),
    }),
    Buffer.from(signature, 'base64'),
  )
const signAs = (pair, payload) =>
  sign(null, payload, pair.privateKey).toString('base64')
test('OpenSSL verifies direct application authorization, recovery and content', () => {
  const issuer = createIssuer(),
    original = newSigner(),
    replacement = newSigner()
  try {
    const a = issue(issuer, key(), original.publicKey)
    const b = issue(issuer, key(), replacement.publicKey, a)
    for (const [g, pk] of [
      [a, issuer.root.authority],
      [b, issuer.root.recovery],
    ]) {
      assert.equal(fingerprint(g), grantId(g))
      assert(check(SLH, pk, signedGrant(g), g.signature))
    }
    assert(!check(SLH, issuer.root.authority, signedGrant(b), b.signature))
    const context = [key(), 'wave', 7, id(), b.device, 'sample 你好']
    const proof = prove(replacement, b, 'message', context)
    assert(check(ML, b.publicKey, signedMessage(b, 'message', context), proof))
    assert(
      !check(ML, b.publicKey, signedMessage(b, 'membership', context), proof),
    )
  } finally {
    releaseSigner(original)
    releaseSigner(replacement)
  }
})
test('application verifies OpenSSL authorization, recovery and content', () => {
  const authority = generateKeyPairSync(SLH),
    recovery = generateKeyPairSync(SLH)
  const first = generateKeyPairSync(ML),
    next = generateKeyPairSync(ML)
  const root = Object.freeze({
    scope: id(),
    mode: 'direct',
    expires: Date.now() + 60000,
    authority: pub(authority),
    recovery: pub(recovery),
  })
  const anchor = digest([
    '6529.private.native.draft09.v2',
    32,
    root.scope,
    root.mode,
    root.expires,
    root.authority,
    root.recovery,
    null,
    null,
  ])
  const identity = id()
  function grant(pair, credential, old) {
    const record = {
      root: anchor,
      suite: 32,
      identity,
      generation: old ? 2 : 1,
      previous: old ? fingerprint(old) : null,
      device: key(),
      publicKey: pub(pair),
      expires: root.expires,
    }
    record.signature = signAs(credential, signedGrant(record))
    return verifyGrant(root, record, old)
  }
  const a = grant(first, authority)
  assert.throws(() => grant(next, authority, a))
  const b = grant(next, recovery, a)
  const context = [key(), 'dm', 5, id(), b.device, 'sample ありがとう']
  const signature = signAs(next, signedMessage(b, 'message', context))
  assert(authenticate(b, 'message', context, signature))
  assert.throws(() => authenticate(a, 'message', context, signature))
  assert.throws(() =>
    authenticate(b, 'message', [...context, 'unexpected'], signature),
  )
})
