# Integrating P2P and relays into 6529 Desktop and AI

The goal is for the members of a Wave to run their own communications network. Members should be able to choose a client, operate a node and agree on who can participate. They should be able to replace a relay without asking its operator to transfer their identities, their keys or the group's history.

We plan to use direct peer connections for ordinary traffic between reachable Desktop clients. Operators of 6529 AI nodes could offer forwarding and temporary storage to participants who choose them. The [application guide](application-guide.md) shows how another application can use the same direct messaging module.

The central design decision is to separate the identity of a message from the route a packet takes. A participant can change relays without having to start a new conversation or ask the original author to sign again.

## What exists today

| Area | In this repository | Still required for the proposed integration |
| --- | --- | --- |
| Desktop | A standalone browser demo, a [port-selection patch](../desktop/desktop-port.patch) and [installed development-client observations](../results/README.md) | Product UI, authenticated device binding, durable state ownership and lifecycle integration |
| AI | A [Rust example](../ai/wave_mail.rs) for the separate AI networking library and a [local pair runner](../ai/pair.cjs) | Operator opt-in, protected identities, admission, quotas, retention, upgrades and recovery |
| Delivery | The [Wave receiver](../src/wave-batch.mjs) recognizes forwarded copies within a live session. The paired mailbox example persists a separate transcript. | Persist the Wave receiver's decision with the message, its MLS state and the receipt. Carry the original envelope through a mailbox. |
| Privacy | An [experimental private group profile](../specs/private.md) and separate public signatures | Independent review, enrollment and revocation policy, protected storage and migration tests |

The AI example uses no model or inference service. The Desktop patch concerns which local origin a webview can load. Neither artifact installs a messaging feature in a released application.

## Proposed division of responsibility

```mermaid
flowchart TB
    subgraph A["Alice's device"]
        DA["Desktop · account, policy, state"]
    end
    subgraph B["Bob's device"]
        DB["Desktop · account, policy, state"]
    end
    DA <-->|"Direct when reachable"| DB
    DA <-->|"Local bridge"| RA["Selected AI relay A"]
    DB <-->|"Local bridge"| RB["Selected AI relay B"]
    RA <-->|"Bounded deposits in both directions"| RB
```

**Desktop owns the user decision.** Bind the intended Wave, mode, author, device and operation to the same authorization decision on every route. Preserve pending work across process restarts. Distinguish “queued here”, “stored by a relay” and “confirmed by the receiving device”. Show a separate read indicator only if readers explicitly participate in such a protocol.

**AI owns a bounded storage and forwarding decision.** An operator decides whether to accept custody, from whom, for how long and at what cost. An outside relay needs no group key. It can observe public content, packet sizes, timing and traffic patterns. It can delay or discard a packet. A node that stores private ciphertext gains no right to read the conversation or submit its contents to a model.

**Wave members need independently verifiable membership rules.** A connection proves reachability. A signed event links bytes to a key. Each client also needs evidence that the key belongs to an authorized device under the rules of that Wave. The design must specify who can change membership, how long cached decisions remain valid and what happens to messages composed before a removal. Two isolated replicas cannot learn about a revocation that neither has received.

## What happens when a route changes?

Suppose Alice's laptop sends message 42 directly to Bob. Bob accepts it and his acknowledgement gets lost. Alice's laptop retries through a third peer. The forwarding peer can change the route, but it cannot change the author, content or position of message 42 without invalidating the authentication.

In the [sparse network experiment](../lab/sparse.mjs), the identity of a message consists of the Wave, public or private mode, author device and sequence number. Each author's history commits to the previous message. Alice's message 42 follows her message 41. Bob can send his own message 42 concurrently. Two recipients who observe those messages in opposite orders can agree on both author histories.

The receiver checks that the author is still eligible before consulting its receipt cache. If it recognizes the exact packet, it returns the cached receipt. For a new packet it verifies the signature or opens and authenticates the MLS ciphertext, checks the sequence and predecessor, then advances the author's history. A gap or conflicting update stops that stream. The experiment keeps the latest 64 packet receipts per author in memory. Its Wave ID derives from a fixed test roster. A deployed client needs a stable Wave ID across membership changes and an independently verified record of each membership epoch.

Desktop should commit its outbox before the first send. On receipt it should persist the message, history, resulting cryptographic state and acknowledgement in one transaction. If an acknowledgement is lost, the sender can retry the original bytes over any authorized path. This would let an AI node carry an encrypted message without becoming a member. The experiment below tests the additional guarantees needed after a restart.

## Verifying independence

Begin with all hosted services available. Trace which systems introduce peers, authorize devices, carry each message and retain the copies needed to recover. Identify any shared dependency that can exclude a participant across otherwise independent clients or relays.

Next, have one relay selectively refuse a sender's packets while continuing to serve everyone else. Have the participants replace it with a node they operate. Retry the packets from the sender's saved outbox. Verify that recipients can authenticate the same sender and recover the missing messages without the old relay's cooperation. Repeat with private messages and check that the new relay receives no group keys.

Finally, repeat the exchange with all hosted 6529 services disconnected. Record separately what existing members can do, whether a new member can join and whether a removed member can regain access. An established session can survive an outage even when new members cannot join.

## Client event references and transport batches

The [Client event-reference characterization](../tests/client-event-references.test.mjs) carries opaque event IDs projected from the [Client's pinned public test vectors](https://github.com/6529-Collections/6529-client/blob/c1be805ff131b29e73d0a2c3f17312bcb30ab2ef/crates/events/tests/vectors/interim-v1/events.json). The test-only packet-open callback does not authenticate packets. It exercises the public and private mode labels, not their cryptography, and checks that the same references produce the same author history across batching, exact retries and missing-prefix recovery. A new receiver still needs replay; this is not persisted-state recovery.

To reproduce the projection, run `node scripts/project-client-event-references.mjs events.json` with the local copy of the pinned Client fixture. It refuses a different Git blob and makes no network requests.

A Client event names a Wave with a UUID, while the laboratory batch takes a lowercase 32-byte hexadecimal Wave ID. A full fixture record can also exceed the batch's per-text byte limit, although that record is not a proposed on-wire representation. The integration needs a versioned representation and an authenticated mapping of Wave, device and author identifiers. Keep signed Client event bytes and application validation separate from transport delivery; do not count a receipt as acceptance of a Client event unless its authentication and authorization checks passed and the result was persisted.

## Next experiment for Desktop and AI

Start with two already authorized devices and one synthetic operation. This experiment deliberately spans the direct and mailbox paths. The existing tests exercise its components separately.

1. **Persist before transmission.** Desktop A assigns a stable operation ID and saves the approved operation before trying a route. Record which authorization and group epoch it used.
2. **Lose a reply.** Desktop B accepts the operation directly and commits its effect. Cut the link before A sees a receipt. Restart A with its original store.
3. **Change the route.** Submit the pending operation through the selected relays. B must recognize the previous operation, preserve its revision and produce the same logical receipt. Change the content under the same ID in a separate negative case and require rejection.
4. **Remove both relays.** After reconciling pending work, rediscover the peer, close the relay processes and exchange another message. Check the direct path and both replicas' histories independently.
5. **Change membership.** Repeat with removal or expiry before redelivery. Assert the documented policy for the original operation. Require fresh approval for any new operation by a replacement device.

The difficult step is number three. Private delivery may advance an MLS state machine. A recipient that has already accepted a packet must be able to recognize an exact retransmission without consuming it a second time. If a design allows different envelopes for the same operation, it must also define how each envelope proves the same operation identity and authority. The current [mailbox](../specs/mailbox.md) handles an exact saved packet in a two-party schedule. It does not resolve that general case.

## What would justify a wider trial?

| Decision | Experiment that could change it |
| --- | --- |
| When is a relay worth using? | Compare direct-only, relay-only and explicitly selected fallback across home broadband, cellular and restrictive networks. Count failed attempts in the denominator. Measure time to a verified receipt and relay bytes per delivered item. |
| Can Desktop recover its state? | Interrupt the process before and after each local commit. Reopen the same profile, then separately test storage loss and an older restored profile. A new empty profile cannot count as recovery. |
| Can an AI node safely offer capacity? | Fill the store, expire a packet, stop the process during deposit and restart under the intended identity. Check quota enforcement, cleanup and the sender's unconfirmed state after loss of the final copy. |
| What does going offline mean? | Compare an unfocused window, application exit, machine suspension and absence of any network. Measure time until the receiver can actually verify the first item after return. |
| How do groups converge? | Partition writers, admit concurrent operations, then reconnect in different orders. Define what agreement means before comparing histories. Test member removal separately from disconnection. |

For each run, identify the exact build, topology, mode, fault schedule and assumptions about surviving state. Count distinct application effects, matching receipts, failed attempts and unresolved outcomes. Retain redacted observations without invitation contents, device profiles or message bodies. The [reproduction notes](../specs/reproduction.md) and [results](../results/README.md) provide a starting point for that evidence.
