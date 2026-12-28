// Test candidate. Only public keys cross the trust boundary. A device never
// chooses its own authority. The caller supplies the previously pinned root.
import { ml_dsa65 as ml } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_shake_128s as slh } from '@noble/post-quantum/slh-dsa.js'
import { sha384 } from '@noble/hashes/sha2.js'
const encoder = new TextEncoder()
export const suite = 0x0020
const profile = '6529.private.native.draft09.v2'
function requireOk(value) {
  if (!value) throw Error('authorization-denied')
}
const serialize = (a) => encoder.encode(JSON.stringify(a))
export const pack = (b) =>
  b.toBase64 ? b.toBase64() : btoa(String.fromCharCode(...b))
export function unpack(s, n) {
  requireOk(typeof s === 'string' && s.length === 4 * Math.ceil(n / 3))
  const b = Uint8Array.fromBase64
    ? Uint8Array.fromBase64(s)
    : Uint8Array.from(atob(s), (x) => x.charCodeAt(0))
  requireOk(b.length === n && pack(b) === s)
  return b
}
function exact(x, fields) {
  requireOk(x && typeof x === 'object' && !Array.isArray(x))
  const keys = fields.split(' ')
  requireOk(
    Reflect.ownKeys(x).length === keys.length &&
      keys.every(
        (k) =>
          Object.hasOwn(x, k) &&
          Object.getOwnPropertyDescriptor(x, k).enumerable &&
          Object.hasOwn(Object.getOwnPropertyDescriptor(x, k), 'value'),
      ),
  )
}
const random = (n) => crypto.getRandomValues(new Uint8Array(n))
const verified = new WeakSet()
const rootCache = new WeakMap()
const hash = (x) => pack(sha384(serialize(x)))
const label = (purpose, ...parts) =>
  serialize([profile, suite, purpose, ...parts])
const sign = (alg, secret, bytes) => pack(alg.sign(bytes, secret))
const check = (alg, key, bytes, sig) =>
  requireOk(
    alg.verify(
      unpack(sig, alg === slh ? 7856 : 3309),
      bytes,
      unpack(key, alg === slh ? 32 : 1952),
    ),
  )
const handle = (x) => {
  requireOk(typeof x === 'string' && /^0x[a-f0-9]{64}$/.test(x))
  return x
}

export function newSigner(seed = random(32)) {
  const { publicKey, secretKey } = ml.keygen(seed)
  return { publicKey: pack(publicKey), secretKey, seed }
}
export function releaseSigner(s) {
  s?.secretKey.fill(0)
  s?.seed.fill(0)
}

// A load worker gets two independently certified short-lived authorities.
// Real runtime roles require the two SLH keys directly. Keep roots separate.
export function createIssuer(mode = 'direct', recoveryPublic = null) {
  requireOk(mode === 'load' || mode === 'direct')
  const scope = pack(random(32))
  const expires = Date.now() + 3600000
  requireOk(!recoveryPublic || mode === 'direct')
  const authority = slh.keygen(),
    recovery = recoveryPublic
      ? { publicKey: unpack(recoveryPublic, 32) }
      : slh.keygen()
  const root = {
    scope,
    mode,
    expires,
    authority: pack(authority.publicKey),
    recovery: pack(recovery.publicKey),
  }
  const issuer = { root, latest: new Map(), retired: new Set() }
  for (const name of ['approval', 'replacement']) {
    const k = name === 'approval' ? authority : recovery
    if (mode === 'load') {
      const key = newSigner()
      root[name] = key.publicKey
      root[name + 'Proof'] = sign(
        slh,
        k.secretKey,
        label(
          'delegation',
          scope,
          mode,
          expires,
          root.authority,
          root.recovery,
          name,
          key.publicKey,
        ),
      )
      issuer[name] = key.secretKey
      k.secretKey.fill(0)
      key.seed.fill(0)
    } else if (k.secretKey) issuer[name] = k.secretKey
  }
  Object.freeze(root)
  validateRoot(root)
  return issuer
}
export function validateRoot(root) {
  requireOk(Number.isSafeInteger(root?.expires) && Date.now() < root.expires)
  if (rootCache.has(root)) return rootCache.get(root)
  const { scope, mode, expires, authority, recovery } = root
  requireOk(mode === 'load' || mode === 'direct')
  exact(
    root,
    'scope mode expires authority recovery' +
      (mode === 'load'
        ? ' approval approvalProof replacement replacementProof'
        : ''),
  )
  requireOk(authority !== recovery)
  for (const x of [scope, authority, recovery]) unpack(x, 32)
  if (mode === 'load') {
    requireOk(root.approval !== root.replacement)
    for (const name of ['approval', 'replacement']) {
      unpack(root[name], 1952)
      check(
        slh,
        name === 'approval' ? authority : recovery,
        label(
          'delegation',
          scope,
          mode,
          expires,
          authority,
          recovery,
          name,
          root[name],
        ),
        root[name + 'Proof'],
      )
    }
  }
  const id = hash([
    profile,
    suite,
    scope,
    mode,
    expires,
    authority,
    recovery,
    root.approval ?? null,
    root.replacement ?? null,
  ])
  if (Object.isFrozen(root)) rootCache.set(root, id)
  return id
}
const fields =
  'root suite identity generation previous device publicKey expires signature'
function message(g) {
  return label(
    'device',
    g.root,
    g.identity,
    g.generation,
    g.previous,
    g.device,
    g.publicKey,
    g.expires,
  )
}
export function grantId(g) {
  requireOk(verified.has(g))
  return hash([pack(message(g)), g.signature])
}
function checkRecord(root, g) {
  exact(g, fields)
  requireOk(
    g.root === validateRoot(root) &&
      g.suite === suite &&
      g.expires === root.expires,
  )
  unpack(g.identity, 32)
  handle(g.device)
  unpack(g.publicKey, 1952)
  requireOk(Number.isSafeInteger(g.generation) && g.generation > 0)
  const first = g.generation === 1
  if (first) requireOk(g.previous === null)
  else unpack(g.previous, 48)
  const delegated = root.mode === 'load'
  const pk = delegated
    ? first
      ? root.approval
      : root.replacement
    : first
      ? root.authority
      : root.recovery
  check(delegated ? ml : slh, pk, message(g), g.signature)
  const result = Object.freeze({ ...g })
  verified.add(result)
  return result
}
// Replays of earlier records must fail against the caller's exact current tip.
export function verifyGrant(root, g, prior) {
  const value = checkRecord(root, g)
  if (!prior) requireOk(value.generation === 1)
  else {
    const old = verified.has(prior) ? prior : checkRecord(root, prior)
    requireOk(
      old.root === value.root &&
        value.identity === old.identity &&
        value.generation === old.generation + 1 &&
        value.previous === grantId(old) &&
        value.device !== old.device &&
        value.publicKey !== old.publicKey,
    )
  }
  return value
}
export function issue(issuer, device, publicKey, prior) {
  const { root, latest, retired } = issuer
  if (prior) requireOk(issuer.replacement)
  const old = prior ? checkRecord(root, prior) : null
  if (old) requireOk(latest.get(old.identity) === grantId(old))
  handle(device)
  unpack(publicKey, 1952)
  requireOk(!retired.has(device) && !retired.has(publicKey))
  const g = {
    root: validateRoot(root),
    suite,
    identity: old?.identity ?? pack(random(32)),
    generation: (old?.generation ?? 0) + 1,
    previous: old ? grantId(old) : null,
    device,
    publicKey,
    expires: root.expires,
  }
  g.signature = sign(
    root.mode === 'direct' ? slh : ml,
    old ? issuer.replacement : issuer.approval,
    message(g),
  )
  const approved = verifyGrant(root, g, old)
  retired.add(device)
  retired.add(publicKey)
  latest.set(g.identity, grantId(approved))
  return approved
}
function frame(g, purpose, values) {
  requireOk(verified.has(g) && Date.now() < g.expires)
  requireOk(
    [
      'message',
      'key-package',
      'membership',
      'possession',
      'migration',
    ].includes(purpose),
  )
  return label(
    purpose,
    g.root,
    g.identity,
    g.generation,
    g.device,
    grantId(g),
    ...values,
  )
}
export function prove(signer, g, purpose, values) {
  requireOk(signer.publicKey === g.publicKey)
  return sign(ml, signer.secretKey, frame(g, purpose, values))
}
export function authenticate(g, purpose, values, signature) {
  check(ml, g.publicKey, frame(g, purpose, values), signature)
  return true
}
export function directory(root, history) {
  requireOk(
    root.mode === 'direct' &&
      Array.isArray(history) &&
      history.length > 0 &&
      history.length <= 4096,
  )
  const anchor = validateRoot(root),
    byIdentity = new Map(),
    byDevice = new Map(),
    past = new Set(),
    all = []
  for (const raw of history) {
    const prior = byIdentity.get(raw.identity)
    const g = verifyGrant(root, raw, prior)
    requireOk(!past.has(g.device) && !past.has(g.publicKey))
    past.add(g.device)
    past.add(g.publicKey)
    if (prior) byDevice.delete(prior.device)
    byIdentity.set(g.identity, g)
    byDevice.set(g.device, g)
    all.push(g)
  }
  return Object.freeze({
    root: Object.freeze({ ...root }),
    history: Object.freeze(all),
    tip: hash([anchor, ...all.map(grantId)]),
    lookup(key) {
      const g = byDevice.get(key)
      requireOk(g && Date.now() < g.expires)
      return g
    },
    recover(g) {
      requireOk(byIdentity.has(g.identity))
      return directory(root, [...all, g])
    },
  })
}

export function signCheckpoint(signer, kind, fields) {
  requireOk(
    ['read', 'write', 'receipt', 'authorize-replacement'].includes(kind),
  )
  return sign(ml, signer.secretKey, label('checkpoint', kind, ...fields))
}
export function verifyCheckpoint(pk, kind, fields, sig) {
  check(ml, pk, label('checkpoint', kind, ...fields), sig)
  return true
}
export function createRecoveryCustodian(seed) {
  const secret = slh.keygen(seed)
  const publicKey = pack(secret.publicKey)
  return Object.freeze({
    publicKey,
    replace(root, prior, device, signer) {
      requireOk(root.mode === 'direct' && root.recovery === publicKey)
      const old = checkRecord(root, prior)
      const g = {
        root: validateRoot(root),
        suite,
        identity: old.identity,
        generation: old.generation + 1,
        previous: grantId(old),
        device,
        publicKey: signer,
        expires: root.expires,
      }
      g.signature = sign(slh, secret.secretKey, message(g))
      return verifyGrant(root, g, old)
    },
    close() {
      secret.secretKey.fill(0)
    },
  })
}
