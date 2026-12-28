# What survives a broken connection?

Imagine disconnecting every machine between Alice and Bob. Can Bob still receive an update that Alice made yesterday?

The answer depends on where the update was when the machines stopped. If Alice saved the packet and can return, she can retry. If her laptop never returns, Bob needs a surviving copy somewhere else. If Bob already applied the update, the thing missing from the system may be a **receipt**.

This suggests three independent experiments. Change the route. Change the set of machines that are online. Change which processes remember the past. Keep track of the evidence that survives each change.

## Delivery and recovery experiments

| Experiment | Participants | Ordering rule | What can survive |
| --- | --- | --- | --- |
| [Direct chat](../src/direct.mjs) | Two endpoints | One chain per direction | Simultaneous sends in a live session |
| [Group repair](../src/mesh.mjs) | Three group members | One prescribed author per turn | Loss of one edge, then disconnection of the helper |
| [Mailbox](../src/recover.mjs) | Two endpoints and two selected stores | Alternating authors, one pending item | Reload and retransmission with retained state |
| [Wave forwarding](../specs/forwarding.md) | 300 participants with eight neighbors each | A sequence and history digest per author | Delivery of the same packet over more than one path in a live session |

The examples have separate session formats. The [6529 design](6529-integration.md) places identity and ordering above delivery. A device creates one authenticated message and retains it for retransmission. The [experimental receiver](../src/wave-batch.mjs) checks the Wave, visibility, author, sequence and preceding history digest. It recognizes an exact repeat before consuming another MLS generation. The client still needs to persist the accepted history and receipt across restarts and implement this contract in the mailbox adapter.

## An open channel is only the first observation

```mermaid
flowchart LR
    A["Alice"] <-->|"Private exchange of invitation and answer"| B["Bob"]
    A <-->|"Direct WebRTC data channel"| B
    A -.->|"Optional address discovery"| S["STUN"]
    B -.->|"Optional address discovery"| S
```

There are four questions a test runner can answer independently.

1. **Which keys were expected?** Each invitation commits to a mode and a device card. The comparison code binds the ordered pins to the two DTLS fingerprints. Both humans must compare all six blocks using a trusted path. A matching code alone cannot identify an account.
2. **What route did the browser select?** Inspect the nominated candidate pair, successful connection state, DTLS state and UDP transport. In local mode both candidates must be host candidates. Across networks the remote address and port must match an advertised reflexive candidate. A missing statistics sample can be transient. A reported TCP or relay candidate fails the route check. There is no TURN fallback.
3. **Did the expected peer send this event?** The card sent over the link must match the invitation. The receiver verifies a public signature or checks the private group, epoch, sender and application proof. It also checks the next sequence and previous digest.
4. **What did the receiving application do?** The demo displays the message and returns an authenticated acknowledgment for its ID. The sender counts a verified receipt only for a pending ID. Neither endpoint persists the demo conversation. A human may never have looked at the screen.

The direct chat keeps a separate head for each direction. For one direction, write `H(x)` for SHA-256 of the UTF-8 bytes of `JSON.stringify(x)`. With `previous[0] = group`, the sender constructs

```text
event[i]      = [[label, group, senderPin, i, previous[i]], text]
previous[i+1] = H(event[i])
```

Each peer can send its own event zero immediately. Alice may display hers first and Bob may display his first. Both transcripts can satisfy every check. The protocol enforces order within each direction and leaves interleaving to the application. A spreadsheet with simultaneous edits to the same cell needs an additional rule.

The [wire specification](../specs/transport.md) describes encoding. The [private profile](../specs/private.md) distinguishes Messaging Layer Security (MLS) group state from the application signatures. Public messages have transport protection on the WebRTC hop and no end-to-end group encryption.

## The lost reply

Consider the first item in [the restart test](../tests/restart.cjs). A store accepts a deposit, then the test discards its successful reply. From Alice's perspective this is indistinguishable from a failed deposit. A correct retry must work in both cases.

```mermaid
sequenceDiagram
    participant A as Alice
    participant MA as Alice's store
    participant MB as Bob's store
    participant B as Bob
    A->>A: Save pending packet P
    A->>MB: Deposit P
    MB--xA: Stored reply lost
    A->>A: Reload the original outbox
    A->>MB: Deposit the same P
    MB-->>A: Duplicate
    B->>MB: Fetch P
    B->>B: Commit next tip, packet hash, receipt R and cleanup
    B->>MA: Deposit R
    B->>MB: Remove matching P
    A->>MB: Deposit P again before collecting R
    B->>MB: Fetch P again
    B->>B: Match saved hash and reuse R
    B->>MA: Deposit the same R
    B->>MB: Remove matching P
    A->>MA: Fetch R
    A->>A: Verify R and commit cleared outbox
    A->>MA: Remove matching R
```

The arrows describe logical mailbox operations. In the Rust split example each client gives a deposit to its **local** custody peer, which forwards it to the other store. Reads and removals stay local. The default browser test implements the same directionality with two in-memory maps.

The most revealing line is the **third deposit of P**. The store has already removed the body, so it can return `stored` again. At this point the store has no evidence of a duplicate. Only Bob's durable state knows the answer. This is why deduplication at a relay cannot substitute for deduplication at the application.

### The two local state machines

| Side | Saved state | Operation that permits progress |
| --- | --- | --- |
| Sender | Ready for turn `n` | Save one packet and its expected item digest before attempting delivery. |
| Sender | Pending `P` | Retry that packet. Only the other endpoint's valid receipt for this group, recipient, sequence and digest permits advancement. |
| Sender | Advanced, receipt cleanup due | Remove the matching receipt if present. Save completion of cleanup. |
| Receiver | Expecting turn `n` | Verify the packet and its place in history. Commit the new tip, next sequence, packet hash, signed receipt and cleanup intent together. |
| Receiver | Advanced, body cleanup due | Deposit the receipt first. Save that fact, remove the matching body if present, then save completion of cleanup. |
| Receiver | Advanced, previous body appears again | Match the previous packet hash and sequence. Reuse the saved receipt without advancing or decrypting the item again. |

Two digests have different jobs. The **item digest** commits to the decoded event and becomes the next history tip. The **packet hash** identifies the stored representation of that item. Re-encrypting or signing a fresh packet for the same logical item can change the latter. The saved packet is the unit of retry.

The IndexedDB transaction compares the previous record version before committing. A conflicting writer must stop and restore authoritative state. The version and the test keys live in the same profile, so a restored old profile can also restore an old version. A successful recovery test assumes the latest committed state survives. It cannot establish rollback resistance.

### Where progress can stop

The receiver can be one turn ahead while a receipt is in flight. If the sender loses the receipt, it can retransmit the previous body while the receiver still remembers it. The receiver retains just the last received packet and receipt. This is a narrow retry protocol for the scripted alternation. It provides neither arbitrary replay history nor a general exactly-once service for external effects.

The [Rust mailbox](../ai/wave_mail.rs) limits each store to 32 files and each serialized packet to 65,536 bytes. It checks for files at least 1,200 seconds old when handling requests. Capacity, deletion, clock errors and a missing peer can all prevent progress. The last copy might disappear. The in-memory double does not exercise these disk or expiry limits.

## Returning to a direct path

After both endpoints restore a common nonempty history and clear outstanding work, they can exchange fresh WebRTC descriptions through the stores. The exchange binds the mode, group, tip, next sequence, role, challenge and time. The answer must echo the challenge. Each peer checks the remote timestamp and its own elapsed time against 45 seconds. A large clock offset can stop an otherwise healthy reconnection.

One small encoding choice matters. JSON object order may change in storage. The lab signs the **serialized description string** inside a fixed-order array. A store may sort its outer objects without changing the signed string. The [regression case](../tests/discovery.cjs) demonstrates the earlier failure and checks substitutions in each field.

`discover()` returns once a new route is ready. The subsequent `probe()` exchanges authenticated confirmations tied to the channel code and shared history, verifies acknowledgments, checks byte counters in both directions and saves state. A report of `found: true` alone is incomplete evidence.

## A member can help, then disappear

```text
   1. All connected       2. A–C cut         3. B disconnected

           B                  B                       B
          / \                / \
         A---C              A   C                    A===C

       6 messages        1 via B, repair        30 on a new link
```

In [the mesh test](../tests/mesh.cjs), both endpoints observe the old edge closing before A sends message seven. B verifies the original packet and forwards it unchanged. A and C then exchange signed descriptions through B. Each description binds the prior channel and current history. The answer also commits to the offer. Both endpoints reject an incorrect context, check that the new channel code differs from the old one and compare the new code with each other. Only after observing B disconnect do they continue.

B is an authorized **member** in this test, including in private mode. B can read message seven. An outside mailbox carrying an encrypted item occupies a different trust position. Disconnecting B changes a route, leaves the roster intact and supplies no evidence of revocation.

## Reading a result

The [installed records](../results/README.md) let a reviewer recompute counts and percentiles. Treat an endpoint probe as a measurement of an exchange including verification, route inspection and persistence. It is neither a one-way packet latency nor a throughput estimate. The two ends of an exchange and repeated probes in a single round share conditions.

Likewise, five successful rounds in one region do not estimate the chance that two random phones can connect. A full mesh of `n` participants would need `n(n−1)/2` simultaneous links. Three participants require three links. The [regional experiment](../results/regional/README.md) established all 1,128 links between 48 machines. At 8,000 a full mesh would require 31,996,000. The historical 8,000-device experiment used a relay and simulated most devices. Its recipient count answers a different question.
