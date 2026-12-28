# Integrating P2P and relays into 6529 Desktop and AI

The goal is for the members of a Wave to run their own communications network. Members should be able to choose a client, operate a node and agree on who can participate. They should be able to replace a relay without asking its operator to transfer their identities, their keys or the group's history.

We plan to use direct peer connections for ordinary traffic between reachable Desktop clients. Operators of 6529 AI nodes could offer forwarding and temporary storage to participants who choose them. The [application guide](application-guide.md) shows how another application can use the same direct messaging module.

The first integration test changes the route while preserving who authored a message, who may read it and how many times it affects the conversation.

## What exists today

| Area | In this repository | Still required for the proposed integration |
| --- | --- | --- |
| Desktop | A standalone browser demo, a [port-selection patch](../desktop/desktop-port.patch) and [installed development-client observations](../results/README.md) | Product UI, authenticated device binding, durable state ownership and lifecycle integration |
| AI | A [Rust example](../ai/wave_mail.rs) for the separate AI networking library and a [local pair runner](../ai/pair.cjs) | Operator opt-in, protected identities, admission, quotas, retention, upgrades and recovery |
| Delivery | Direct chat, three-member repair and paired mailbox tests with different formats | A shared identity for the same logical operation across routes and an explicit conflict policy |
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

## Verifying independence

Begin with all hosted services available. Trace which systems introduce peers, authorize devices, carry each message and retain the copies needed to recover. Identify any shared dependency that can exclude a participant across otherwise independent clients or relays.

Next, have one relay selectively refuse a sender's packets while continuing to serve everyone else. Have the participants replace it with a node they operate. Retry the packets from the sender's saved outbox. Verify that recipients can authenticate the same sender and recover the missing messages without the old relay's cooperation. Repeat with private messages and check that the new relay receives no group keys.

Finally, repeat the exchange with all hosted 6529 services disconnected. Record separately what existing members can do, whether a new member can join and whether a removed member can regain access. Continuing an established session answers only the first question.

## The first integration experiment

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
