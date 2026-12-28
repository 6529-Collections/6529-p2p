import { MlsDevice } from './glue.mjs'
import { authenticate, prove, suite } from './pq.mjs'
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true })
const assert = (ok, reason) => {
  if (!ok) throw Error(reason)
}
const json = JSON.stringify,
  parse = JSON.parse
export const bytes = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0))
export function device() {
  const d = MlsDevice.create()
  d.setCredential(
    '6529-e2ee-v1:0x' + d.deviceKey().slice(2, 42) + ':' + d.deviceKey(),
  )
  return d
}
export function meta(g, kind) {
  assert(['dm', 'group', 'wave'].includes(kind), 'scope')
  return json({
    v: 1,
    g,
    kind: kind === 'wave' ? 'group' : kind,
    name: kind,
    admins: ['p0'],
    created_by: 'p0',
    history: 'from_join',
  })
}
export const kp = (d) =>
  parse(d.createKeyPackages(1, false, 86400, suite))[0].data
export function checked(summary, g, kind, expected) {
  const sorted = (xs) => json([...xs].sort())
  assert(
    summary.g === g &&
      summary.ciphersuite === suite &&
      summary.metadata.name === kind &&
      summary.metadata.kind === (kind === 'wave' ? 'group' : kind) &&
      summary.metadata.history === 'from_join' &&
      new Set(expected).size === expected.length &&
      sorted(summary.members.map((x) => x.device_key)) === sorted(expected),
    'wrong-roster',
  )
}
const messageContext = (s, g, sender, text) => {
  assert(
    s.g === g &&
      s.ciphersuite === suite &&
      typeof text === 'string' &&
      ['dm', 'group', 'wave'].includes(s.metadata.name) &&
      s.members.some((x) => x.device_key === sender),
    'message-scope',
  )
  return [g, s.metadata.name, s.epoch, s.epoch_fp, sender, text]
}
export function wrap(
  d,
  g,
  text,
  signer,
  grant,
  state = parse(d.groupSummary(g)),
) {
  assert(grant.device === d.deviceKey(), 'sender')
  const proof = prove(
    signer,
    grant,
    'message',
    messageContext(state, g, grant.device, text),
  )
  const encoded = encoder.encode(json([1, text, proof]))
  try {
    const { data, epoch } = parse(d.encryptMessage(g, encoded))
    assert(epoch === state.epoch, 'send-epoch')
    return { type: 'message', epoch, data }
  } finally {
    encoded.fill(0)
  }
}
export function unwrap(
  d,
  g,
  packet,
  sender,
  grant,
  before = parse(d.groupSummary(g)),
) {
  assert(
    grant.device === sender &&
      packet.type === 'message' &&
      packet.epoch === before.epoch,
    'epoch',
  )
  const row = parse(d.decryptMessage(g, json(packet)))
  assert(
    row.sig_ok &&
      row.epoch === before.epoch &&
      row.sender.device_key === sender,
    'untrusted',
  )
  const body = bytes(row.body)
  try {
    const raw = decoder.decode(body),
      fields = parse(raw)
    assert(
      Array.isArray(fields) &&
        fields.length === 3 &&
        fields[0] === 1 &&
        json(fields) === raw,
      'missing-proof',
    )
    const [, text, signature] = fields
    authenticate(
      grant,
      'message',
      messageContext(before, g, sender, text),
      signature,
    )
    return text
  } finally {
    body.fill(0)
  }
}
