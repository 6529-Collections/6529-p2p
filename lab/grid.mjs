// Participant coordinates: region, local triple, and two local rings of five.
// The first digit changes fastest. No neighbors share a machine.
export const dimensions = [4, 3, 5, 5]
export const size = dimensions.reduce((a, b) => a * b, 1)
const assert = (v, msg) => {
  if (!v) throw Error(msg)
}
export const host = (id) =>
  (id % 12) + 12 * (((Math.floor(id / 12) % 5) + Math.floor(id / 60)) % 5)
export function step(id, axis, direction) {
  const stride = dimensions.slice(0, axis).reduce((a, b) => a * b, 1)
  const length = dimensions[axis],
    digit = Math.floor(id / stride) % length
  return id + (((digit + direction + length) % length) - digit) * stride
}
export const neighbors = (id) =>
  dimensions.flatMap((_, axis) => [step(id, axis, 1), step(id, axis, -1)])

// Both ends exchange data in bounded windows on the existing ordered channel.
async function swap(link, label, items) {
  const body = JSON.stringify(items)
  const limit = 120000
  const parts = Math.ceil(body.length / limit)
  assert(parts > 0 && parts <= 192, 'out-size')
  link.send(label, parts)
  const count = await link.receive(label)
  assert(Number.isInteger(count) && count >= 1 && count <= 192, 'in-size')
  let read = ''
  const window = 3
  for (let i = 0; i < Math.max(count, parts); i += window) {
    for (let j = i; j < Math.min(i + window, parts); j++) {
      const str = body.slice(j * limit, (j + 1) * limit)
      link.send(label + '-data', str)
    }
    for (let j = i; j < Math.min(i + window, count); j++) {
      const part = await link.receive(label + '-data')
      assert(typeof part === 'string' && part.length <= limit, 'frame')
      read += part
    }
    link.send(label + '-end', i)
    assert((await link.receive(label + '-end')) === i, 'boundary')
  }
  const out = JSON.parse(read)
  assert(Array.isArray(out) && out.length === items.length, 'bundle')
  return out
}

// Propagate one record per author. Only neighbors exchange bytes.
// The even ring deliberately delivers the opposite record along two routes.
// A second hop on the triangle exercises a direct packet followed by a forwarded copy.
export async function gather(
  id,
  links,
  label,
  item,
  repeat = false,
  transfer = swap,
) {
  const values = new Map([[id, item]]),
    duplicates = []
  for (const [axis, len] of dimensions.entries()) {
    const initial = [...values.entries()]
    const ahead = step(id, axis, 1),
      behind = step(id, axis, -1)
    let positive = initial,
      negative = initial
    for (
      let hop = 1;
      hop <= (repeat && len === 3 ? 2 : Math.floor(len / 2));
      hop++
    ) {
      const mark = label + '-' + axis + '-' + hop
      const [fromAhead, fromBehind] = await Promise.all([
        transfer(links[ahead], mark, positive),
        transfer(links[behind], mark, negative),
      ])
      for (const [i, received] of [fromAhead, fromBehind].entries()) {
        assert(initial.length === received.length, 'count')
        for (let j = 0; j < received.length; j++) {
          const [who, value] = received[j]
          assert(
            who === step(initial[j][0], axis, i === 0 ? hop : -hop),
            'source',
          )
          if (values.has(who)) {
            assert(
              JSON.stringify(values.get(who)) === JSON.stringify(value),
              'conflict',
            )
            duplicates.push([who, value])
          } else values.set(who, value)
        }
      }
      positive = fromBehind
      negative = fromAhead
    }
  }
  assert(values.size === size, 'incomplete')
  return {
    values: Array.from({ length: size }, (_, i) => values.get(i)),
    duplicates,
  }
}
