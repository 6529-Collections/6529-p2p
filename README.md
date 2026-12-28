# 6529 P2P

**A general-purpose module for testing peer-to-peer communication and relays.**
Any application can use the test structure. Replace the sample message with
an operation your application cares about, interrupt delivery, then inspect
what each participant actually knows.

For 6529, the goal is to integrate P2P and relays into **6529 Desktop** and
**6529 AI**. The motivating question is whether people can keep a Wave, a
shared conversation, going when the website and hosted messaging services
are unavailable. The same question applies to a shared spreadsheet, a game
or a document editor.

**Private research repository.** The examples run from source with disposable
identities. There is no published SDK, automatic release or repository-wide
license. Publication requires owner approval and [distribution review](THIRD_PARTY.md).
Use synthetic data only.

[Try the demo](#try-it) · [Test your application](docs/application-guide.md) ·
[Understand the protocol](docs/architecture.md) · [Review the evidence](results/README.md) ·
[6529 integration plan](docs/6529-integration.md)

## What happens when a peer disappears?

Suppose A sends a message and disappears before a reply arrives. B might
already have the message. A relay might hold the only reachable copy. Or
the message might still be on A's disk. A single “sent” indicator hides
all three possibilities.

This repository separates the question into three experiments.

| Question | Experiment | Evidence to look for |
| --- | --- | --- |
| Can A and B talk directly? | Two browsers exchange signed public messages or MLS-encrypted private messages over WebRTC. | A qualifying UDP route and a matching application receipt in each direction. |
| Can they resume after an outage? | Two paired clients use optional stores, retry a packet after a lost reply and rediscover each other. | One advance of the receiver's saved history, a verified receipt and a fresh direct exchange. |
| Can they repair a broken link? | A third member forwards a message and helps replace the link, then disconnects. | Both remaining peers observe the disconnection, exchange 30 more messages and agree on the final digest. |

Each experiment has its own session format. The demo runs the first.
The others are scripted tests. A store can hold a private packet without
joining the conversation. A group member who helps repair the link already
has membership. [Why that distinction matters](docs/architecture.md).

## Try it

From the repository root, use Node.js 24.16 or newer and npm.

```sh
npm ci --ignore-scripts
npm run build
```

1. Open `dist/Direct-Lab.html` in two Chromium profiles or on two devices.
   No web server is required. Choose **Public • signed** and **Local only**
   on both sides for the first run.
2. On A, select **Create invitation**. On B, select **Answer invitation**.
   Pass A's invitation to B and B's answer back to A over a trusted private
   channel. Keep these values out of issues, logs and screenshots.
3. Compare all six blocks of the safety code by voice or in person. Reset
   both sides if any block differs. If they match, both people select
   **The codes match** within 30 seconds of each other.
4. Wait for **Direct UDP**. Select **Send a test message** once on each side.
   Each side should report one sent, one verified receipt and one received.
5. Select **Leave**. Check that the visible conversations clear. Reset both
   sides and repeat with **Private • MLS** (Messaging Layer Security).

The safety code binds this pairing to the exchanged keys. It says nothing
about a 6529 account. The page has no sign-in, durable history, automatic
reconnection or hosted delivery fallback.

**Different networks** opts into Cloudflare STUN for address discovery.
A direct link can reveal addresses to the other participant, and STUN also
exposes an address to its operator. Some networks prevent direct UDP.
If the route fails, retain the failure as an observation. Changing the
network changes the experiment.

## Run the checks

After installing the locked dependencies above, install the matching browser
and run the suite. Browser tests need working local UDP. The signature tests
need Node's OpenSSL support for ML-DSA and SLH-DSA.

```sh
npx playwright install chromium
npm run check
```

| Command | What it checks |
| --- | --- |
| `npm test` | Application signatures, device grant replacement, membership framing, discovery encoding and startup handshake |
| `npm run test:example` | The [spreadsheet example](docs/application-guide.md) across two browsers |
| `npm run test:driver` | Worker exits before and after a write, with no implicit command replay |
| `npm run test:evidence` | Pinned engine and [both installed-client series](results/README.md) |
| `npm run test:browser` | The standalone demo, receipts, reloads, mailbox retries and rediscovery |
| `npm run test:mesh` | Three local browsers, a broken edge, repair and traffic after the helper disconnects |

The optional `npm run test:engine` command runs two independent Rust builds
and requires both to match the committed WebAssembly bytes. Install the
[engine toolchain](specs/reproduction.md#check-the-webassembly-engine) first.

These checks require no cloud credentials or live 6529 account. The
[reproduction guide](specs/reproduction.md) covers the optional Rust AI peer
pair, Desktop patch, WebAssembly rebuild, cross-build checks and installed
topology. The AI example uses networking and storage. No model processes
messages.

## What the evidence supports

The [five new rounds](results/rebuilt/README.md) used the [reproducible
engine](results/engine/README.md) in a Linux Chromium PWA and a Windows
WebView2 development host on separate cloud machines in one region. All
five passed on the first full attempt. They recorded 20 offline deliveries
with a surviving copy, 20 rediscoveries and 150 messages after the third
peer disconnected. The longest outage in each mode exceeded ten minutes.
Initial pairing and test control came from the harness. The [first five
rounds](results/README.md) remain separate evidence for the earlier engine.

The [auditor](scripts/audit.mjs) recomputes the reported totals and
percentiles. It cannot independently establish the network topology or
authenticate omitted raw logs. Local browser checks exercise the mechanisms
on one machine. The historical 8,000-device relay experiment has a separate
topology and gives no estimate of direct-mesh capacity.

Open questions include residential and cellular reachability, suspension,
storage loss, concurrent edits during partitions, device revocation and
production key custody. The [integration plan](docs/6529-integration.md)
turns these into concrete tests for Desktop and AI.

## Source map

| Area | Implementation | Contract |
| --- | --- | --- |
| Live transport and repair | [Direct](src/direct.mjs), [mesh](src/mesh.mjs), [demo UI](demo/ui.mjs) | [Wire format](specs/transport.md) |
| Recovery and custody | [Browser state](src/recover.mjs), [Rust peer](ai/wave_mail.rs), [pair adapter](ai/pair.cjs) | [Mailbox](specs/mailbox.md) |
| Private sessions | [Device authorization](src/pq.mjs), [MLS source](native/mls-wasm/), [application binding](src/client.mjs), [framing](src/membership.mjs) | [Experimental profile](specs/private.md) |
| Host lifecycle | [Desktop port selection](desktop/desktop-port.patch), [driver supervision](lab/supervisor.cjs) | [Reproduction notes](specs/reproduction.md) |
