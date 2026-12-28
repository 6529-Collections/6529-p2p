# 6529 P2P

**Private review draft. Experimental code.** This repository explores whether two people can keep a Wave running when the 6529 website and hosted messaging services are unavailable.

Start with the [five installed-client runs](results/README.md), [wire format](specs/transport.md) or [standalone browser demo](#try-it). There is no automatic release, package publication or production integration.

## What travels where

| Path | Purpose | What has to be reachable |
| --- | --- | --- |
| Direct WebRTC | Live signed public messages or MLS-encrypted private messages | Both participants and a viable UDP route |
| Another group member | Forward one message and help repair a lost link in the three-member test | A member connected to both sides |
| Optional 6529 AI peers | Hold a packet for later delivery and help known peers rediscover one another | A surviving copy and eventually a path to it |
| Trusted invitation | Bind the initial device identities to the people testing | A separate authenticated channel |

Public and private sessions are separate. The mailbox can see public content and delivery metadata. A private packet stays encrypted when held by an outside peer. The AI experiment uses networking and storage only. No model processes messages. The browser demo has no hosted delivery fallback.

## Try it

Use Node.js 24.16 or newer and npm. Run from the repository root.

```sh
npm ci --ignore-scripts
npm run build
```

1. Open `dist/Direct-Lab.html` in two Chromium profiles or on two devices. No web server is required. Use only synthetic messages.
2. Select the same mode on both sides. Start with **Local only**. **Different networks** opts into Cloudflare STUN and can expose addresses to the STUN operator and the other peer. Restrictive NATs may prevent a connection.
3. One person selects **Create invitation**. The other selects **Answer invitation**. Exchange the invitation and answer privately. Compare every safety-code block by voice or in person. Confirm only on an exact match.
4. Send a test message each way and check verified receipts on both sides. Leave, then repeat in the other mode.

The page uses disposable test identities. A safety code cannot prove a 6529 profile. It does not sign in, persist the conversation or run the offline mailbox. Never share invitation data in issues or screenshots.

## Run the checks

```sh
npx playwright install chromium
npm run check
```

The suite uses independent local Chromium processes. The browser checks need working local UDP. They do not provision machines, log in to 6529 or send live messages.

| Command | Exercises |
| --- | --- |
| `npm test` | Signatures, grant replacement, membership framing, discovery and startup handshake |
| `npm run test:driver` | Abrupt worker exits before and after a durable write, without implicit command replay |
| `npm run test:evidence` | Recalculate five installed-client rounds from the [redacted records](results/installed/) |
| `npm run test:browser` | Standalone demo, direct receipts, browser reloads, mailbox retries and rediscovery |
| `npm run test:mesh` | Three local browsers, one broken edge, repair and continued traffic after the helper leaves |

See [reproduction notes](specs/reproduction.md) for the optional Rust AI pair, Desktop patch, independent WebAssembly build and cross-build checks. The original installed Windows and Linux experiment requires additional machines and private orchestration. Local checks do not recreate that topology.

## Review map

* [Direct transport](src/direct.mjs) and [group exercise](src/mesh.mjs) implement the [session protocol](specs/transport.md).
* [Recovery](src/recover.mjs) and the [Rust peer](ai/wave_mail.rs) implement the [mailbox experiment](specs/mailbox.md).
* [Device authorization](src/pq.mjs), [MLS source](native/mls-wasm/) and [framing](src/membership.mjs) implement the [private profile](specs/private.md).
* [Desktop port selection](desktop/desktop-port.patch) and [driver supervision](lab/supervisor.cjs) address two startup and recovery problems.
* [Provenance and distribution review](THIRD_PARTY.md) covers dependencies and the retained test binary.

## Open questions

Real home broadband and cellular connectivity, mobile suspension, long outages, independent recovery after storage loss, concurrent authors during partitions and production device trust remain open. The latest five installed rounds used two cloud machines in one region. Large relay-backed group results are reported separately. No 8,000-peer direct mesh or production security claim follows from these tests.
