# Test your application over a real peer link

Suppose two people share a spreadsheet. Alice sets cell B7 to 42. Her browser returns from `post()`. What can the interface truthfully say?

It can say that the local channel accepted the send. To say that Bob's copy changed, Alice needs evidence from Bob's application. To say the change survives a crash, she needs to know **when** Bob sends that evidence relative to the write. These are three different tests.

This guide uses the [direct messaging module](../src/direct.mjs) to send Alice's edit to Bob and confirm that his browser applied it. It then shows when Bob's application would need to save the edit to survive a crash. The examples run from this private checkout with its locked dependencies in a disposable test environment. There is no published SDK.

## Run a one-cell replication test

Use Node.js 24.16 or newer. Run from the repository root.

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run test:example
```

The [last command](../tests/guide.mjs) runs the JavaScript below. To experiment with your own operation, save a copy as `cell-example.mjs` in that same directory and run `node cell-example.mjs`. The two browsers use local WebRTC. Playwright supplies the empty test pages and the invitation exchange. No running server, existing profile, STUN service or 6529 account is required.

```js
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const bundle = await build({
  entryPoints: ['src/direct.mjs'],
  platform: 'browser',
  bundle: true,
  format: 'iife',
  globalName: 'lab',
  write: false,
})
const browsers = []
const id = randomUUID()
const update = JSON.stringify(['set/v1', id, 'B7', 42])
const receipt = JSON.stringify(['applied/v1', id, 'B7', 42])

async function open(writer) {
  const browser = await chromium.launch({ headless: true })
  browsers.push(browser)
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const url = 'http://127.0.0.1:18989/'
  await page.route('**/*', route =>
    route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body: '<title>Cell test</title>' })
      : route.abort(),
  )
  await page.goto(url)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(async writer => {
    window.peer = await window.lab.endpoint('public', writer)
  }, writer)
  return page
}

try {
  const a = await open(true)
  const b = await open(false)
  const offer = await a.evaluate(() => peer.offer())
  const answer = await b.evaluate(offer => peer.answer(offer), offer)
  await a.evaluate(answer => peer.confirm(answer), answer)
  assert.equal(await a.evaluate(() => peer.code()), await b.evaluate(() => peer.code()))

  // Both chat calls wait for the other side's identity card.
  await Promise.all([a, b].map((page, i) => page.evaluate(
    async ({ writer, update, receipt }) => {
      await peer.ready()
      window.state = { cell: null, applied: 0, confirmed: 0, lost: false }
      window.link = await peer.chat(raw => {
        if (writer && raw === receipt && !state.confirmed) {
          state.confirmed++
        } else if (!writer && raw === update && !state.applied) {
          state.cell = JSON.parse(raw)[3]
          state.applied++
        } else {
          throw Error('unexpected event')
        }
      }, () => { state.lost = true })
    }, { writer: i === 0, update, receipt },
  )))

  await a.evaluate(value => link.post(value), update)
  await b.waitForFunction(() => state.applied === 1 || state.lost)
  assert.deepEqual(await b.evaluate(() => state),
    { cell: 42, applied: 1, confirmed: 0, lost: false })
  await b.evaluate(value => link.post(value), receipt)
  await a.waitForFunction(() => state.confirmed === 1 || state.lost)
  assert.deepEqual(await a.evaluate(() => state),
    { cell: null, applied: 0, confirmed: 1, lost: false })
  console.log('B7 applied once at B and confirmed at A')
  await Promise.all([a, b].map(page => page.evaluate(() => peer.close())))
} finally {
  await Promise.all(browsers.map(browser => browser.close()))
}
```

The test injects the expected wire values into both pages as its oracle. Only the writer sends the update. The reader changes its own state from the incoming frame. The harness inspects that state **before** ordering the reader to reply. An echo server that simply returns the input cannot pass. Even a matching receipt by itself would be insufficient evidence of the state change.

This is one successful path if the assertions pass. A duplicate observed during the exchange is an error. A duplicate after the final observation, a crash and a concurrent edit are outside this test. The callback holds the cell in memory. The test coordinator controls both identities and can compare their codes directly. People using separate devices need the trusted exchange described in [Try it](../README.md#try-it).

## How the current module behaves

| Call on a browser endpoint | Caller responsibility |
| --- | --- |
| `await endpoint(mode, leader, raw, across)` | Choose `'public'` or `'private'`. Give exactly one side the leader role. The example omits `raw` and uses the default local route. |
| `offer()`, `answer(offer)`, `confirm(answer)` | Await each in that order. Preserve the invitation objects. Exchange them privately and authenticate the participants independently. |
| `await code()` | Verify every block at both ends before entering chat. Calling `chat()` alone does not perform this comparison for you. |
| `await ready()` | Require a qualifying route on both sides. A connecting or open channel alone is insufficient. |
| `await chat(show, lost)` | Start on both sides concurrently. Handle a verified string synchronously in `show`. On loss, retire the session and close the endpoint. |
| `await link.post(text)` | Submit one nonblank string at a time. Serialize **all** writes in each direction, including receipts. Observe the result at the peer separately. |
| `peer.close()` | End this endpoint. Start a new pairing to run another direct session. |

For private mode, supply the pinned `src/engine.wasm` bytes as `raw` or serve them at `/engine.wasm` in the isolated harness. The [demo builder](../scripts/build.mjs) embeds the bytes. [The restart test](../tests/restart.cjs) intercepts the request. Both paths check the engine digest. Read the [experimental private profile](../specs/private.md) before interpreting the result.

Two details matter when replacing the spreadsheet with your own application.

* The size limit applies to the UTF-8 encoding of `JSON.stringify(text)`, up to 2,048 bytes. For JSON carried in a string, the outer quoting and escaping count too. The demo has an additional 300-code-unit input limit.
* The transport serializes incoming verification but calls `show(value)` without awaiting a returned promise. An async database write in that callback needs a separate, bounded application queue and explicit error handling. Send a persistence receipt only after the transaction commits. [The demo](../demo/ui.mjs) shows how to serialize outbound writes.

## Add a restart boundary

For a durable application, define a transaction in your own store. The following is **design pseudocode**. The lab's [mailbox](../src/recover.mjs) uses alternating synthetic items and cannot accept arbitrary spreadsheet operations through `enqueue()`.

```text
verify sender, authorization, conversation, operation shape and history
begin transaction
  look up (conversation, author, operation ID)
  if known:
    require the saved digest to match the incoming operation
    select the saved receipt
  otherwise:
    require the next permitted version
    apply the edit and save the new version
    record the ID, digest and receipt together
commit
send the selected or newly saved receipt
```

Now kill the reader **after commit and before sending the receipt**. Reopen the same store and retransmit the original packet. Assert that the saved version advances once, that a second application of the edit never occurs, and that the writer clears its outbox only for the matching receipt. To make the test discriminating, count applications or increment a revision. Setting B7 to 42 twice leaves the same cell value.

Then vary one assumption at a time.

| Change | Required observation |
| --- | --- |
| Repeat an operation ID with different content | Reject the conflict and preserve the earlier value and receipt. |
| Interrupt the sender after a deposit | Restore the original pending packet. A store acknowledgment cannot clear it. |
| Remove every surviving copy before the reader returns | Report the operation as unconfirmed. Do not fabricate a successful receipt. |
| Let both editors write B7 while disconnected | State a conflict policy first. Test that both replicas implement it under opposite delivery orders. |
| Trigger an external side effect | Give the downstream system its own idempotency contract. A local transaction cannot guarantee a single remote effect. |

These are proposed tests for the adopting application. For the cases already implemented here, see the [delivery trace](architecture.md#the-lost-reply) and [driver interruption test](../tests/driver.cjs).

## Substitute your own relay

To test storage independently of the application, start with the existing [restart harness](../tests/restart.cjs). It intercepts `POST /wave-mail` in each browser. That path is a test boundary. This repository does not run a public HTTP service. The harness sends JSON requests with a 64-character hexadecimal `box` value and expects JSON responses.

| Request fields | Where it acts, relative to the caller | Normal result |
| --- | --- | --- |
| `op: "put", box, packet` | Other peer's store | `"stored"` on insertion or `"duplicate"` for an equal packet in that slot |
| `op: "get", box` | Local store | The packet or `null` |
| `op: "ack", box, packet` | Local store | `"removed"` only on an exact match |

In a copy of the harness, replace the backing maps with your adapter. Derive the caller's role from the test page, keep each store across page reloads, and refuse substitutions for occupied slots. Preserve the injection of `"unavailable"` **after** the first successful deposit. Returning it before writing would skip the ambiguous outcome under test. Keep the browser assertions unchanged. Compare [the Rust implementation](../ai/wave_mail.rs) and [its process adapter](../ai/pair.cjs) for a second implementation.

The mailbox operation named `ack` deletes a matching packet. A **delivery receipt** is a different packet, signed by the receiving endpoint and sent back using `put`. Reporting a successful deletion as a delivery receipt would let a store decide what the user interface calls delivered.
