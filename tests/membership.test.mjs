import test from 'node:test'
import assert from 'node:assert/strict'
import { transmit, receiver } from '../src/membership.mjs'
const plan = {
  id: 'a'.repeat(64),
  g: '0x' + 'b'.repeat(64),
  from: '0x' + 'c'.repeat(64),
  to: '0x' + 'd'.repeat(64),
  epoch: 2,
}
async function frames(length) {
  const data = { epoch: 2, body: '' }
  data.body = 'x'.repeat(length - JSON.stringify(data).length)
  const wires = []
  assert.equal(await transmit(plan, data, (wire) => wires.push(wire)), length)
  assert(wires.every((wire) => Buffer.byteLength(wire) <= 65536))
  return wires.map((wire) => JSON.parse(wire))
}
test('64 KiB boundary, previous 156485-byte envelope and 1 MiB logical limit', async () => {
  for (const size of [32768, 32769, 65535, 65536, 65537, 156485, 1048576]) {
    const packets = await frames(size)
    const input = receiver(plan),
      relay = receiver(plan, false)
    for (const part of packets.slice(0, -1)) {
      assert.equal(input.push(part), null)
      assert.equal(relay.push(part), null)
    }
    assert.equal(relay.push(packets.at(-1)), true)
    const result = await input.push(packets.at(-1))
    assert.equal(JSON.stringify(result).length, size)
    assert.throws(() => input.push(packets[0]))
  }
  await assert.rejects(frames(1048577))
})
test('fragment loss, duplicate, cross-role, stale generation and altered payload fail closed', async () => {
  const a = await frames(72000)
  for (const mod of [
    { g: plan.to },
    { to: plan.g },
    { from: plan.to },
    { id: 'b'.repeat(64) },
    { epoch: 1 },
    { total: 72001 },
    { offset: 0 },
    { digest: 'f'.repeat(96) },
    { extra: 1 },
    { data: '' },
  ]) {
    const input = receiver(plan)
    assert.equal(input.push(a[0]), null)
    assert.throws(() => input.push({ ...a[1], ...mod }))
    assert.throws(() => input.push(a[1]))
  }
  for (const bad of [a[0], a[2]]) {
    const input = receiver(plan)
    input.push(a[0])
    assert.throws(() => input.push(bad))
  }
  const input = receiver(plan)
  input.push(a[0])
  input.push({ ...a[1], data: 'y' + a[1].data.slice(1) })
  await assert.rejects(input.push(a[2]))
  const dropped = receiver(plan)
  dropped.push(a[0])
  dropped.close()
  assert.throws(() => dropped.push(a[1]))
})
test('expired partial transfers cannot be resumed', async () => {
  let now = 0
  const input = receiver(plan, true, () => now)
  const a = await frames(65537)
  input.push(a[0])
  now = 15000
  assert.throws(() => input.push(a[1]))
  now = 1
  assert.throws(() => input.push(a[1]))
})
