# Direct sessions and group repair

This describes the experimental wire format used by [direct.mjs](../src/direct.mjs) and [mesh.mjs](../src/mesh.mjs). Implementations should use disposable identities. The two-person UI, scripted group exercise and durable mailbox exercise have distinct session formats.

## Pairing

1. Both participants select the same mode and network. The offerer creates an ordered, reliable WebRTC DataChannel named `wave-direct-v1/<mode>`. Mode is `public` or `private`. A second channel, a wrong label, or any retransmission or packet lifetime limit fails the session.
2. Each side constructs a public identity card and computes its pin as lowercase hex SHA-256 of the UTF-8 encoding of `JSON.stringify([mode, card])`. The UI passes base64-encoded JSON invitations and answers containing `{mode, pin, desc}`. Each description carries the SDP type and body. Transfer each invitation privately through an authenticated path.
3. Require a single application media section, the opposite description type, a SHA-256 DTLS fingerprint, a different pin and no relay candidates. Local mode accepts host UDP only. Across networks, the lab explicitly opts in to STUN, offers IPv4 server-reflexive UDP candidates, and checks the nominated endpoint against the advertised address and port. The nominated pair must succeed and DTLS must connect. A transient missing statistics sample gets up to 2.5 seconds. A disallowed route fails.
4. Compare all six four-digit blocks. They are the first 24 hex characters of the SHA-256 digest of `[label, [offerPin, offerFingerprint], [answerPin, answerFingerprint]]` with each fingerprint in the SDP's colon-separated form. Stop on any difference. Each side sends its card and validates the other's card against its pin. This binds the session to the invitation. It supplies no independent proof of a 6529 account.

## Direct messages

The group handle is `0x` followed by the digest of `[label, [offerPin, answerPin]]`. The two send directions have independent counters starting at zero and previous digests starting at the group handle. Each event is `[[label, group, senderPin, sequence, previousDigest], text]`. Verify the expected context before advancing the digest to the hash of the complete event.

* Public cards contain a base64 raw P-256 verification key. Public packets are `[event, signature]` with ECDSA/SHA-256 over the serialized event. Public content has no group-level encryption.
* Private cards contain a root and a device grant. The [MLS profile](private.md) binds device and epoch. Private chat packets contain an encrypted application event.
* The UI wraps test strings as `["test", id, text]` and returns `["ack", id]` in a separate authenticated message. A locally displayed send is counted as confirmed only when the matching receipt arrives. The transport accepts up to 2,048 UTF-8 bytes of JSON-encoded text. The demo applies a shorter input limit.
* The UI retains up to 100 rows in memory. Leave closes the connection and clears the view. An offline mailbox is a separate experiment.

## Three peers

The scripted exercise gives each of three participants the same ordered commitments. The group identifier hashes `["mesh-lab-v1", mode, pins]`. Each author signs or encrypts `[mode, group, authorIndex, sequence, previousDigest, randomValue]`. The test prescribes one author per sequence. It does not resolve simultaneous writes or partitions.

After six messages the first and last peers lose their link. The middle peer relays message seven and two signed descriptions. Both descriptions commit to the old channel, current group and history tip. The answer additionally binds the offer digest. Both endpoints reject a deliberately incorrect context and compare the new link code. Only after the middle peer disconnects do the other two complete 30 further messages. Disconnecting a participant does not revoke that participant's membership.

## Concurrent senders in a full mesh

The [regional experiment](../results/regional/README.md) measures direct distribution when every participant can write. The [controller](../lab/regional.cjs) orders the participants and passes each [browser](../lab/regional.mjs) the same list of identity commitments. It conveys WebRTC descriptions over a trusted test channel. Every pair establishes its own ordered data channel. Both endpoints check the nominated UDP route and the remote address and port against the advertised reflexive candidates. They require connected DTLS, distinct public addresses and increasing transmitted and received byte counters during each batch.

Write `H(x)` for SHA-256 of the UTF-8 encoding of `JSON.stringify(x)`, expressed as lowercase hex. Participant `i` commits to `H([mode, i, card])`. The initial history digest is the group identifier `"0x" + H(["regional-mesh-v1", mode, pins])`. The transport uses the public data channel label in both cases. Messages inside the channel use the selected group mode.

Each participant sends its card directly to every other participant. The receiver checks the commitment before using the card. In private mode, member zero authenticates every KeyPackage and creates one MLS group. It sends each member a signed Welcome split into fragments of at most 60,000 characters. Receivers reassemble the fragments and check the signature, group, epoch, fingerprint and exact roster before accepting the Welcome. Every pair compares the resulting group and epoch commitment.

For a batch with `width` messages per active member, each browser computes

```text
tag      = H([group, active, previous, phase, width])
event    = [tag, authorIndex, sequenceWithinBatch, randomValue]
receipt  = H(eventsFromOneAuthor)
next     = H([tag, active.map(i => eventsFromAuthor[i])])
```

Every pair compares the tag before sending. Each author signs each event in public mode or encrypts and authenticates it with the group's MLS state in private mode. The author sends the same batch directly to each other active member. A recipient checks the author, tag, width and consecutive sequence numbers before returning its receipt over the same channel. This receipt is a digest carried over an authenticated connection. It has no standalone signature. Every pair compares `next` before advancing.

In the scheduled runs the controller prescribes batch boundaries and the active participants. In the autonomous runs the browsers execute a fixed batch sequence locally. After the fourth batch the designated participants close their links. Each remaining browser samples its own channel closures after five seconds and derives its active set in the original roster order. The next tag must match on every remaining channel. The ordering rule depends on receiving every batch from every active author. An unexpected missing author can stall the group. A planned departure closes connections and leaves MLS membership unchanged. This exercise does not resolve partitions, authorize removals or reconcile divergent histories.
