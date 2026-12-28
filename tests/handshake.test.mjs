import { test } from 'node:test'
import assert from 'node:assert/strict'
import { announceReady } from '../lab/handshake.mjs'
test('a missing startup response and a busy listener recover with the identical request', async () => {
  let called = 0
  const attempt = await announceReady(async (url, options) => {
    assert.equal(url, '/fixture')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.body, 'ready')
    if (++called === 1) throw new TypeError('lost')
    if (called === 2) return new Response(null, { status: 503 })
    return Response.json(true)
  }, 'ready')
  assert.equal(attempt, 3)
})
test('explicit refusal and unexpected replies stop startup immediately', async () => {
  for (const response of [
    new Response(null, { status: 403 }),
    Response.json(false),
  ]) {
    let called = 0
    await assert.rejects(
      announceReady(async () => {
        called++
        return response
      }, 'ready'),
      /refused|malformed/,
    )
    assert.equal(called, 1)
  }
})
