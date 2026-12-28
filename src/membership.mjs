// Per-recipient, one-use multiplexing of signed MLS changes on the existing
// authenticated connection. Routing descriptors come from the approved plan.
const check = (ok) => {
  if (!ok) throw Error('membership-frame')
}
const chunk = 32768,
  limit = 1048576
const json = JSON.stringify,
  enc = new TextEncoder()
function validate({ id, g, from, to, epoch }) {
  check(
    /^[a-f0-9]{64}$/.test(id) &&
      from !== to &&
      [from, to, g].every((x) => /^0x[a-f0-9]{64}$/.test(x)),
  )
  check(Number.isSafeInteger(epoch) && epoch > 0)
}
async function checksum(plan, body) {
  const { id, g, from, to, epoch } = plan
  const input = enc.encode(
    json(['membership-v1', id, g, from, to, epoch, body]),
  )
  return [...new Uint8Array(await crypto.subtle.digest('SHA-384', input))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}
export async function transmit(plan, update, send) {
  validate(plan)
  const raw = json(update)
  check(
    update.epoch === plan.epoch &&
      raw.length > 0 &&
      raw.length <= limit &&
      /^[\x20-\x7e]+$/.test(raw),
  )
  const digest = await checksum(plan, raw)
  const { id, g, from, to, epoch } = plan
  for (let offset = 0; offset < raw.length; offset += chunk) {
    const wire = json({
      membership: 1,
      id,
      g,
      from,
      to,
      epoch,
      digest,
      total: raw.length,
      offset,
      data: raw.slice(offset, offset + chunk),
    })
    check(enc.encode(wire).length <= 65536)
    send(wire)
  }
  return raw.length
}
export function receiver(
  plan,
  collect = true,
  clock = () => performance.now(),
) {
  validate(plan)
  const deadline = clock() + 15000
  let offset = 0,
    digest,
    total,
    closed = false
  const parts = []
  return Object.freeze({
    push(frame) {
      check(!closed)
      try {
        const f = frame
        check(
          clock() < deadline &&
            f.membership === 1 &&
            Object.keys(f).length === 10,
        )
        for (const k of ['id', 'g', 'from', 'to', 'epoch'])
          check(f[k] === plan[k])
        check(
          Number.isInteger(f.total) &&
            f.total > 0 &&
            f.total <= limit &&
            f.offset === offset,
        )
        check(
          typeof f.data === 'string' &&
            f.data.length === Math.min(chunk, f.total - offset) &&
            /^[\x20-\x7e]+$/.test(f.data),
        )
        check(typeof f.digest === 'string' && /^[a-f0-9]{96}$/.test(f.digest))
        if (!offset) {
          total = f.total
          digest = f.digest
        }
        check(total === f.total && digest === f.digest)
        if (collect) parts.push(f.data)
        offset += f.data.length
        if (offset !== total) return null
        closed = true
        if (!collect) return true
        const body = parts.join('')
        parts.length = 0
        return checksum(plan, body).then((value) => {
          check(value === digest && clock() < deadline)
          const result = JSON.parse(body)
          check(json(result) === body && result.epoch === plan.epoch)
          return result
        })
      } catch (e) {
        closed = true
        parts.length = 0
        throw e
      }
    },
    close() {
      closed = true
      parts.length = 0
    },
  })
}
